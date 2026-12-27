const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const undici = require('undici')

function loadHttp() {
  const source = fs.readFileSync(require.resolve('../lib'), 'utf8')
  return new Function('module', 'require', '__dirname', source + '\nreturn { createKoishiFetch, parseProxy }')({}, require, __dirname)
}

test('plugin-owned HTTP proxy uses its own dispatcher', async () => {
  const { createKoishiFetch, parseProxy } = loadHttp()
  assert.equal(parseProxy(false, 'not a URL'), undefined)
  assert.throws(() => parseProxy(true, 'socks5://127.0.0.1:1'), /HTTP\(S\)/)

  const originalFetch = undici.fetch
  let seenDispatcher
  undici.fetch = async (url, init) => {
    seenDispatcher = init.dispatcher
    return new Response('proxied response')
  }
  let dispose
  try {
    const fetch = createKoishiFetch({ on: (_, callback) => { dispose = callback } }, new URL('http://127.0.0.1:3128'))
    const response = await fetch('https://api.fxtwitter.com/example')
    assert.equal(await response.text(), 'proxied response')
    assert.ok(seenDispatcher, 'expected a dedicated undici ProxyAgent')
  } finally {
    undici.fetch = originalFetch
    await dispose?.()
  }
})
