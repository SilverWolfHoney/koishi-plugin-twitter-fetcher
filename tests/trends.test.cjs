const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { h } = require('koishi')
const source = fs.readFileSync(require.resolve('../lib'), 'utf8')
const { TrendFeed, parseTrends, formatTrends, registerTrends, trendClock, TRENDS_URL } =
  new Function('module', 'require', '__dirname', source +
    '\nreturn { TrendFeed, parseTrends, formatTrends, registerTrends, trendClock, TRENDS_URL }')({}, require, __dirname)
const hour = 3600000
const start = Date.UTC(2026, 11, 27, 0, 30)
const zone = 'Asia/Shanghai'
const list = (...names) => ({ code: 200, timeline_type: 'trending', trends: names.map(name => ({ name, rank: null })) })
const ok = list('#Skol', 'Ryan Clark', 'Donnarumma', 'Anthony Richardson', 'Vikings', 'Harry Potter')

test('actual nullable-rank format: no fabricated positions, duplicate names, or grouped subtopics', () => {
  const sample = structuredClone(ok)
  sample.trends[4].grouped_topics = [{ name: 'not a separate trend' }]
  sample.trends.push({ name: 'ryan  clark' })
  const current = parseTrends(JSON.stringify(sample), start)
  assert.equal(current.rows.length, 6)
  assert.equal(current.ordered, true)
  assert.deepEqual(current.rows.map(x => x.rank), [1, 2, 3, 4, 5, 6])
  const text = formatTrends({ current }, 20, zone)
  assert.match(text, /按返回顺序/)
  assert.match(text, /2026-12-27 08:30/)
  assert.doesNotMatch(text, /新上榜|not a separate trend|↑|↓/)
})

test('validated provider ranks sort correctly and changes compare only like-for-like snapshots', () => {
  const ranked = rows => ({ ...ok, trends: rows.map(([name, rank]) => ({ name, rank })) })
  const previous = parseTrends(ranked([['A', '1'], ['B', '3'], ['W', '9']]), start)
  const current = parseTrends(ranked([['C', 2], ['b', '1'], ['A', '4']]), start + hour)
  const text = formatTrends({ current, previous }, 10, zone)
  assert.match(text, /01  b  ↑2[\s\S]+02  C  新上榜[\s\S]+04  A  ↓3/)
  assert.doesNotMatch(text, /按返回顺序/)
  assert.doesNotMatch(formatTrends({ current, previous: parseTrends(ok, start) }, 2, zone), /↑|↓|新上榜|04  A/)
})

test('a full simulated day, 50 readers each minute, one request per hour across reloads', async () => {
  let now = start, calls = 0, disk
  const create = () => new TrendFeed(async () => { calls++; return ok }, async s => { disk = JSON.stringify(s) }, assert.fail, () => now)
  let feed = create()
  for (let minute = 0; minute < 1440; minute++) {
    now = start + minute * 60000
    if (minute === 247) {
      await feed.dispose()
      feed = create()
      feed.restore(disk)
    }
    const states = await Promise.all(Array.from({ length: 50 }, () => feed.read()))
    assert.ok(states.every(s => s === states[0]))
    assert.equal(calls, 1 + Math.floor(minute / 60))
  }
  assert.equal(calls, 24)
  assert.equal(TRENDS_URL, 'https://api.fxtwitter.com/2/trends?type=trending&count=20')
})

test('invalid responses retain the last successful observation, survive restart and later recover', async () => {
  let now = start, raw = ok, disk, calls = 0
  const create = () => new TrendFeed(async () => { calls++; return raw }, async s => { disk = JSON.stringify(s) }, () => {}, () => now)
  const feed = create()
  await feed.read()
  for (raw of [null, {}, list(), { ...ok, code: 404 }, { ...ok, timeline_type: 'other' }, list(null), '{', list('   ')]) {
    now += hour
    const state = await feed.read()
    assert.equal(state.current.at, start)
    assert.equal(state.stale, true)
    assert.equal(state.previous, undefined)
    assert.match(formatTrends(state, 10, zone), /08:30[\s\S]+刷新失败/)
  }
  const restored = create()
  restored.restore(disk)
  const before = calls
  assert.equal((await restored.read()).stale, true)
  assert.equal(calls, before)
  now += hour
  raw = list('New', '#Skol')
  const state = await restored.read()
  assert.equal(state.stale, false)
  assert.match(formatTrends(state, 10, zone), /New  新上榜[\s\S]+#Skol  ↓1/)
})

test('cold 429 respects long retry-after, concurrent disposal aborts a pending refresh', async () => {
  let now = start, calls = 0
  const feed = new TrendFeed(async () => {
    calls++
    throw Object.assign(Error('limit'), { response: { headers: { 'retry-after': '7200' } } })
  }, async () => {}, () => {}, () => now)
  assert.match(formatTrends(await feed.read(), 10, zone), /尚无有效缓存/)
  now += hour
  await feed.read()
  assert.equal(calls, 1)
  const slow = new TrendFeed(signal => new Promise((_, reject) => signal.addEventListener('abort', reject)), assert.fail, assert.fail)
  const pending = slow.read()
  await slow.dispose()
  assert.equal((await pending).current, undefined)
})

function harness({ tables = {}, hasDatabase = true, zoneName = zone, request, failSend = false } = {}) {
  const commands = {}, callbacks = [], sent = [], warnings = []
  let now = start, tick, calls = 0
  const bot = { online: true, sendMessage: async (id, message, guild) => {
    sent.push({ id, guild, message })
    if (failSend) throw Error('timeout')
  } }
  const ctx = {
    model: { extend() {} },
    bots: { 'onebot:100': bot, 'onebot:200': bot },
    database: {
      get: async table => structuredClone(Object.values(tables[table] || {})),
      upsert: async (table, [row]) => { (tables[table] ??= {})[row.id] = structuredClone(row) },
      remove: async (table, { id }) => { delete tables[table][id] },
    },
    command: name => ({ action: fn => { commands[name.split(' ')[0]] = fn } }),
    setInterval(fn, delay) { assert.ok(delay <= 60000); tick = fn },
    inject(names, cb) { if (hasDatabase && names.includes('database')) cb(ctx) },
    on(event, cb) { if (event === 'dispose') callbacks.push(cb) },
  }
  registerTrends(ctx, { zone: zoneName, limit: 10, warn: msg => warnings.push(msg), now: () => now,
    request: async signal => { calls++; return request ? request(signal) : ok } })
  return {
    tick, sent, warnings, tables, bot,
    set(at) { now = at }, count: () => calls,
    run: (command, session, arg) => commands[command]({ session }, arg),
    close: () => Promise.all(callbacks.map(fn => fn())),
  }
}
const dm = { platform: 'onebot', selfId: '100', userId: 'a', isDirect: true, channelId: 'private:a' }
const group = { ...dm, isDirect: false, guildId: 'room', channelId: 'room', event: { member: { roles: [{ id: 'member' }] } } }
const admin = { ...group, event: { member: { roles: [{ id: 'admin' }] } } }

test('queries and opt-in subscriptions share the feed, timer and persistence without cross-chat writes', async () => {
  const a = harness()
  await a.tick()
  assert.equal(a.count(), 0)
  assert.match(await a.run('x热榜', dm, '21'), /用法/)
  assert.match(await a.run('x热榜订阅', dm, '24:00'), /24 小时/)
  assert.match(await a.run('x热榜订阅', group, '08:30'), /只有群主/)
  assert.equal(a.count(), 0)
  await a.run('x热榜订阅', admin, '08:30')
  assert.match(await a.run('x热榜订阅', group), /08:30/)
  assert.match(await a.run('x热榜退订', group), /只有群主/)
  await a.run('x热榜订阅', dm, '08:31')
  assert.equal(a.sent.length, 0)
  const [, small] = await Promise.all([a.tick(), a.run('x热榜', dm, '2'), a.run('x热榜', group)])
  assert.match(small.attrs.content, /2 条/)
  assert.doesNotMatch(small.attrs.content, /Donnarumma/)
  assert.equal(a.count(), 1)
  assert.deepEqual(a.sent.map(x => x.id), ['room'])
  await Promise.all([a.tick(), a.tick()])
  assert.equal(a.sent.length, 1)
  await a.close()
  const b = harness({ tables: a.tables })
  await b.tick()
  assert.equal(b.sent.length, 0)
  assert.equal(b.count(), 0)
  b.set(start + 60000)
  await b.tick()
  assert.deepEqual(b.sent.map(x => x.id), ['private:a'])
  await b.run('x热榜退订', dm)
  b.set(start + 24 * hour + 60000)
  await b.tick()
  assert.equal(b.sent.length, 1)
  await b.close()
})

test('time changes, UTC+8 day boundaries, two bots, and an ambiguous send never cause a duplicate', async () => {
  assert.deepEqual(trendClock(zone)(Date.UTC(2026, 11, 31, 16, 0)), { day: '2027-01-01', time: '00:00' })
  const a = harness({ failSend: true })
  await a.run('x热榜订阅', dm, '06:00')
  await a.run('x热榜订阅', dm, '08:30')
  await a.run('x热榜订阅', { ...dm, selfId: '200' }, '08:30')
  await a.tick()
  await a.tick()
  assert.equal(a.sent.length, 2)
  assert.equal(a.count(), 1)
  a.set(start + 24 * hour)
  await a.tick()
  assert.equal(a.sent.length, 4)
  assert.equal(a.warnings.length, 4)
})

test('without a database queries still work, text cannot inject a QQ tag, and subscriptions fail clearly', async () => {
  const s = harness({ hasDatabase: false, request: () => list('<at type="all"/>', '#X') })
  assert.match(await s.run('x热榜订阅', dm, '09:00'), /数据库/)
  const message = await s.run('x热榜', dm)
  assert.deepEqual(h.normalize(message).map(x => x.type), ['text'])
  assert.match(message.attrs.content, /<at type=/)
  assert.doesNotMatch(String(message), /<at /)
  assert.equal(s.count(), 1)
})

test('unsubscribe while the shared request is in flight cancels this target', async () => {
  let finish
  const a = harness({ request: () => new Promise(resolve => { finish = resolve }) })
  await a.run('x热榜订阅', dm, '08:30')
  const tick = a.tick()
  await new Promise(resolve => setImmediate(resolve))
  await a.run('x热榜退订', dm)
  finish(ok)
  await tick
  assert.deepEqual(a.sent, [])
})
