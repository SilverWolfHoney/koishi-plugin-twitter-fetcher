const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const source = fs.readFileSync(require.resolve('../lib'), 'utf8')
const { createTweetReader, retryDelay } = new Function('module', 'require', '__dirname',
  source + '\nreturn { createTweetReader, retryDelay }')({}, require, __dirname)

const post = 'https://x.com/example/status/222'
const fx = 'https://api.fxtwitter.com/example/status/222'
const vx = 'https://api.vxtwitter.com/example/status/222'

test('concurrent requests share work, cache separates translated / original variants and expires', async () => {
  let now = 10, calls = 0
  const read = createTweetReader(async () => {
    calls++
    return JSON.stringify({ tweet: { id: '222', text: 'ready' } })
  }, 90000, () => now)
  const results = await Promise.all(Array.from({ length: 50 }, () => read(fx, post, false)))
  assert.ok(results.every(t => t.text === 'ready'))
  await read(fx, post, false)
  assert.equal(calls, 1)
  await read(fx, post, true)
  await read(fx + '/zh-CN', post, false)
  await read(vx, post, false)
  assert.equal(calls, 4)
  now += 90000
  await read(fx, post, false)
  assert.equal(calls, 5)
})

test('429 observes Retry-After per origin and recovers without blocking another source', async () => {
  let now = 0, calls = 0
  const read = createTweetReader(async url => {
    calls++
    if (url.startsWith(fx) && now < 45000) {
      throw Object.assign(new Error('limited'), { response: { status: 429, headers: new Headers({ 'Retry-After': '45' }) } })
    }
    return '{"text":"ok"}'
  }, 0, () => now)
  await assert.rejects(read(fx + '/zh-CN', post, false), /限流/)
  now = 44999
  await assert.rejects(read(fx, post, false), /冷却/)
  assert.equal((await read(vx, post, false)).text, 'ok')
  assert.equal(calls, 2)
  now++
  assert.equal((await read(fx, post, false)).text, 'ok')
  assert.equal(calls, 3)
  assert.equal(retryDelay({}, 7000), 7000)
  assert.ok(retryDelay({ response: { headers: { 'retry-after': new Date(Date.now() + 60000).toUTCString() } } }, 100) > 55000)
})

test('failed, malformed, incomplete and oversized payloads are never success-cached', async () => {
  const inputs = ['not JSON', '{"code":404}', '{"text":"snippet","truncated":true}',
    JSON.stringify({ text: 'z'.repeat(34000) }), '{"text":"fixed"}']
  const read = createTweetReader(async () => inputs.shift(), 60000)
  await assert.rejects(read(fx, post, false), /JSON/)
  await assert.rejects(read(fx, post, false), /正文/)
  assert.equal((await read(fx, post, false)).incomplete, true)
  assert.equal((await read(fx, post, false)).text.length, 34000)
  assert.equal((await read(fx, post, false)).text, 'fixed')
  assert.equal((await read(fx, post, false)).text, 'fixed')
  assert.equal(inputs.length, 0)
})

test('zero TTL still coalesces in-flight requests, cache has a hard entry bound', async () => {
  let calls = 0
  const fetch = async () => { calls++; return '{"text":"ok"}' }
  const read = createTweetReader(fetch, 0)
  await Promise.all([read(fx, post, false), read(fx, post, false)])
  await read(fx, post, false)
  assert.equal(calls, 2)
  const cache = createTweetReader(fetch, 60000)
  for (let n = 0; n <= 64; n++) await cache(fx + '?v=' + n, post, false)
  await cache(fx + '?v=0', post, false)
  assert.equal(calls, 68)
})
