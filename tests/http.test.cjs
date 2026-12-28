const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const net = require('node:net')
const path = require('node:path')

function loadHttp() {
  const entry = require.resolve('../lib')
  const source = fs.readFileSync(entry, 'utf8')
  return new Function('module', 'require', '__dirname', source + '\nreturn { createKoishiFetch, parseProxy }')({}, id => {
    assert.notEqual(id, 'undici', 'standalone bundle must not depend on host undici')
    return require(id)
  }, path.dirname(entry))
}

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve(server.address().port))
  })
}
function close(server) {
  return new Promise(resolve => server.close(resolve))
}

test('standalone plugin HTTP proxy uses the bundled dispatcher', async () => {
  const { createKoishiFetch, parseProxy } = loadHttp()
  assert.equal(parseProxy(false, 'not a URL'), undefined)
  assert.throws(() => parseProxy(true, 'socks5://127.0.0.1:1'), /HTTP\(S\)/)

  let seen = 0, dispose
  const sockets = new Set()
  const origin = http.createServer((req, res) => {
    assert.equal(req.url, '/example')
    res.end('proxied response')
  })
  const originPort = await listen(origin)
  const proxy = http.createServer()
  proxy.on('connect', (req, client, head) => {
    seen++
    assert.equal(req.url, '127.0.0.1:' + originPort)
    const upstream = net.connect(originPort, '127.0.0.1')
    for (const socket of [client, upstream]) {
      sockets.add(socket)
      socket.on('close', () => sockets.delete(socket))
      socket.on('error', () => socket.destroy())
    }
    upstream.once('connect', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (head.length) upstream.write(head)
      client.pipe(upstream).pipe(client)
    })
  })
  const proxyPort = await listen(proxy)
  try {
    const fetch = createKoishiFetch({ on: (_, callback) => { dispose = callback } }, new URL('http://127.0.0.1:' + proxyPort))
    const response = await fetch('http://127.0.0.1:' + originPort + '/example', { signal: AbortSignal.timeout(5000) })
    assert.equal(await response.text(), 'proxied response')
    assert.equal(seen, 1)
  } finally {
    await dispose?.()
    for (const socket of sockets) socket.destroy()
    origin.closeAllConnections()
    await Promise.all([close(proxy), close(origin)])
  }
})
