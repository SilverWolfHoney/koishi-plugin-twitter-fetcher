const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { EventEmitter } = require('node:events')
const { h } = require('koishi')

// Exercise the built middleware and scheduled job, with no network or real sends.
function setup(options = {}) {
  const state = { id: '200', sent: [], rows: {}, api: { text: 'ok' }, ids: [], commands: {} }
  const noop = () => {}
  const mocks = {
    koishi: { ...require('koishi'), sleep: noop, Logger: class { info() {} warn() {} } },
    '@the-convocation/twitter-scraper': {
      SearchMode: { Latest: 1 },
      Scraper: class {
        async setCookies() {}
        async isLoggedIn() { return true }
        async fetchSearchTweets() { return { tweets: state.ids.map(id => ({ id, username: 'u' })) } }
      },
    },
  }
  const source = fs.readFileSync(require.resolve('../lib'), 'utf8')
  const plugin = new Function('module', 'require', '__dirname', source +
    '\nreturn { ...module.exports, BrowserManager, createKoishiFetch, getTweetDataByBrowser }'
  )({}, id => mocks[id] || require(id), __dirname)

  const http = async (url, options) => state.download(url, options)
  http.extend = () => http
  http.get = async () => {
    if (state.api instanceof Error) throw state.api
    return JSON.stringify(state.api)
  }
  const page = {
    goto: noop, close: noop, waitForFunction: noop, setCookie: noop,
    cookies: async () => ['auth_token', 'ct0'].map(name => ({ name, value: 'test', domain: '.x.com' })),
    evaluate: async (_, ...args) => args.length ? 'https://x.com/u/status/' + state.id : null,
  }
  const bot = {
    online: true, platform: 'onebot',
    async sendMessage(group, message) {
      state.sent.push({ group, message })
      if (group === state.fail) throw new Error('offline')
      return ['message-id']
    },
  }
  const ctx = {
    model: { extend: noop }, inject: noop, on: noop, http,
    command: name => ({ action: fn => { state.commands[name] = fn } }),
    middleware: fn => { state.parse = () => fn({ bot, channelId: 'A', platform: 'onebot', content: 'https://x.com/u/status/200' }, noop) },
    setInterval: fn => { state.tick = fn },
    puppeteer: { page: async () => page }, bots: { 'onebot:1': bot },
    database: {
      async get(table, query) {
        return Object.values(state.rows[table] || {}).filter(row => !query.id || row.id === query.id).map(row => ({ ...row }))
      },
      async upsert(table, [row]) { (state.rows[table] ??= {})[row.id] = { ...row } },
    },
  }
  plugin.apply(ctx, plugin.Config({
    enableSubscription: true, platform: 'onebot', selfId: '1', cookie: 'test',
    subscriptions: [{ username: 'u', groupIds: ['A', 'B'] }],
    sub_showScreenshot: false, showScreenshot: false, silentParsing: true, ...options,
  }))
  return Object.assign(state, plugin)
}

const photo = 'https://pbs.twimg.com/media/example.jpg'
const bytes = Buffer.from([255, 216, 255, 217])
for (const [name, response] of Object.entries({
  native: () => new Response(bytes, { headers: { 'content-type': 'image/jpeg' } }),
  legacy: () => ({ data: bytes, headers: new Headers() }),
  stream: () => ({ data: new Response(bytes).body, headers: new Headers() }),
  buffer: () => bytes,
})) {
  test('media without http.file: ' + name, async () => {
    const s = setup()
    s.api = { text: '<b>literal</b>', mediaURLs: [photo] }
    s.download = response
    await s.parse()
    const parts = h.normalize(s.sent[0].message)
    assert.deepEqual(parts.map(part => part.type), ['text', 'img'])
    assert.match(parts[1].attrs.src, /\/9j\/2Q==$/)
  })
}

test('fxTwitter video-only list and size cap without Content-Length', async () => {
  // The dedicated undici dispatcher is intentionally not mocked here. Proxy
  // transport is covered by the server integration test, while this test
  // exercises the media parser without an external network dependency.
  const s = setup({ apiProvider: 'fxtwitter', isProxy: false, proxyApi: false, maxVideoMB: 1 })
  s.api = { tweet: { text: 'video', media: { videos: [{ type: 'video', url: 'https://video.twimg.com/demo.mp4' }] } } }
  let size = 10
  const proxies = []
  s.download = (_, options) => {
    proxies.push(options.proxyAgent)
    return new Response(Buffer.alloc(size), { headers: { 'content-type': 'video/mp4' } })
  }
  await s.parse()
  assert.deepEqual(proxies, [undefined, undefined])
  assert.match(s.sent[0].message, /<video/)
  size = 1024 * 1024 + 1
  await s.parse()
  assert.doesNotMatch(s.sent[1].message, /<video/)
})

test('HTTP errors, HTML and empty media do not advance subscription state', async () => {
  const s = setup()
  s.api = { text: 'ok', media_extended: [{ type: 'image', url: photo }] }
  for (const response of [
    () => new Response(bytes, { status: 404 }),
    () => new Response('oops', { headers: { 'content-type': 'text/html' } }),
    () => new Response(null),
  ]) {
    s.download = response
    await s.tick()
    assert.equal(s.rows.twitter_subscriptions, undefined)
  }
  s.download = () => new Response(bytes)
  await s.tick()
  assert.equal(s.sent.length, 2)
})

test('search preserves both response formats', async () => {
  const { createKoishiFetch } = setup()
  for (const raw of [new Response('ok'), { data: Buffer.from('ok'), status: 200 }]) {
    const response = await createKoishiFetch({ http: async () => raw })('https://example.invalid')
    assert.equal(await response.text(), 'ok')
  }
})

test('only retry the failed group, ignore stale snapshots', async () => {
  const s = setup()
  s.fail = 'B'
  await s.tick()
  s.fail = null
  for (s.id of ['200', '190', '200']) await s.tick()
  assert.deepEqual(s.sent.map(x => x.group), ['A', 'B', 'B'])
})

test('separate subscription rows, legacy baseline and provider recovery', async () => {
  const s = setup({ subscriptions: ['A', 'B'].map(group => ({ username: 'u', groupIds: [group] })) })
  s.rows.twitter_subscriptions = { u: { id: 'u', last_tweet_url: 'https://x.com/u/status/200' } }
  await s.tick()
  s.id = '201'
  s.api = new Error('offline')
  await s.tick()
  assert.deepEqual(s.sent, [])
  s.api = { text: 'ok' }
  await s.tick()
  assert.deepEqual(s.sent.map(x => x.group), ['A', 'B'])
})

test('manual group test is scoped and never saves a watermark', async () => {
  const s = setup()
  const session = { platform: 'onebot', selfId: '1', guildId: 'B', send: async () => {} }
  await s.commands['测试群组推送']({ session })
  assert.deepEqual(s.sent.map(x => x.group), ['B'])
  assert.deepEqual(s.rows, {})
})

test('a stale hashtag snapshot cannot rewind the baseline', async () => {
  const s = setup({ subscriptions: [], hashtagSubscriptions: [{ hashtag: 'ai', groupIds: ['A'] }] })
  for (s.ids of [['200'], ['190'], ['200', '190'], ['201', '200']]) await s.tick()
  assert.equal(s.sent.length, 1)
  assert.match(s.sent[0].message, /status\/201/)
})

test('thumbnail received before MP4 cannot replace it', async () => {
  const { getTweetDataByBrowser } = setup()
  const thumb = 'https://pbs.twimg.com/ext_tw_video_thumb/111/pu/img/a.jpg'
  const video = 'https://video.twimg.com/ext_tw_video/111/pu/vid/a.mp4'
  const page = {
    on: (_, fn) => [thumb, video].forEach(url => fn({ url: () => url })),
    goto() {}, waitForFunction() {}, close() {}, evaluate: async () => ({ urls: [video] }),
  }
  const result = await getTweetDataByBrowser({ page: async () => page }, 'https://x.com/u/status/1')
  assert.deepEqual(result.media, [{ type: 'video', url: video }])
})

test('opening a page cancels idle shutdown and disposal prevents relaunch', async () => {
  const { BrowserManager } = setup()
  const manager = new BrowserManager('', null)
  const page = new EventEmitter()
  page.close = async () => page.emit('close')
  manager.browser = { connected: true, newPage: async () => page, close: page.close }
  await (await manager.page()).close()
  assert.ok(manager.idleTimer)
  await manager.page()
  assert.equal(manager.idleTimer, null)
  await manager.dispose()
  await assert.rejects(manager.page())
})
