const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const manifest = require('../package.json')

// Run the published middleware without a browser, network access or an active bot.
function setup(options = {}, puppeteer) {
  const sent = [], warnings = [], browserModules = [], commands = {}
  const noop = () => {}
  const source = fs.readFileSync(require.resolve('../lib'), 'utf8')
  const plugin = new Function('module', 'require', '__dirname', source + '\nreturn module.exports')({}, id => {
    if (id === 'koishi') return { ...require(id), Logger: class { info() {} warn(...args) { warnings.push(args.join(' ')) } } }
    if (id.includes('puppeteer')) {
      browserModules.push(id)
      throw new Error('unexpected browser dependency')
    }
    return require(id)
  }, __dirname)
  const http = {
    extend: () => http,
    async get(url) {
      if (url.startsWith('https://syndication.twitter.com/')) {
        const tweet = { id_str: '200', created_at: new Date().toUTCString() }
        const data = { props: { pageProps: { timeline: { entries: [{ content: { tweet } }] } } } }
        return `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(data)}</script>`
      }
      return JSON.stringify({ tweetID: '200', user_screen_name: 'u', text: 'API text' })
    },
  }
  const session = {
    content: 'https://x.com/u/status/200', channelId: 'private:1', platform: 'onebot', send: noop,
    bot: { sendMessage: async (_, message) => sent.push(String(message)) },
  }
  let parse
  plugin.apply({
    puppeteer, http, model: { extend: noop }, on: noop, inject: noop, setInterval: noop,
    command: name => ({ action: fn => { commands[name] = fn } }),
    middleware: fn => { parse = () => fn(session, noop) },
  }, plugin.Config({ apiProvider: 'vxtwitter', silentParsing: true, ...options }))
  return { sent, warnings, browserModules, commands, session, parse }
}

test('Puppeteer is optional for both the manifest and runtime loader', () => {
  for (const services of [manifest.koishi.service, require('../lib').inject]) {
    assert.ok(!services.required.includes('puppeteer'))
    assert.ok(services.optional.includes('puppeteer'))
  }
  assert.equal(manifest.peerDependenciesMeta['koishi-plugin-puppeteer'].optional, true)
})

test('API parsing skips screenshots without a service, including when proxying media', async () => {
  for (const isProxy of [false, true]) {
    const s = setup({ isProxy, proxyApi: false, showScreenshot: true })
    await s.parse()
    assert.match(s.sent[0], /API text/)
    assert.deepEqual(s.browserModules, [])
  }
})

test('an explicit browser fetch without the service reports the missing dependency', async () => {
  const s = setup({ tweetFetchMode: 'browser', mediaFetchMode: 'browser' })
  await s.parse()
  assert.match(s.warnings.join(' '), /koishi-plugin-puppeteer/)
  assert.doesNotMatch(s.sent[0], /API text/)
})

test('a missing browser service leaves the user timeline fallback available', async () => {
  const s = setup({ enableSubscription: true, platform: 'onebot', selfId: '1' })
  const command = Object.entries(s.commands).find(([name]) => name.startsWith('测试推特用户推送'))?.[1]
  assert.equal(typeof command, 'function')
  await command({ session: s.session }, 'u')
  assert.match(s.sent[0], /API text/)
  assert.deepEqual(s.browserModules, [])
})

test('a fresh instance resolves public links without database, canvas, browser, search client or host HTTP', async () => {
  const source = fs.readFileSync(require.resolve('../lib'), 'utf8')
  const noop = () => {}
  const modules = []
  const plugin = new Function('module', 'require', '__dirname', source + '\nreturn module.exports')({}, id => {
    modules.push(id)
    if (id === 'koishi') return { ...require(id), Logger: class { info() {} warn() {} } }
    return require(id)
  }, __dirname)
  const original = global.fetch
  let parse, output, requests = 0
  global.fetch = async url => {
    requests++
    assert.equal(url, 'https://api.fxtwitter.com/u/status/200')
    return Response.json({ tweet: { text: 'public post', author: { screen_name: 'u' } } })
  }
  try {
    const config = plugin.Config({})
    assert.equal(config.isProxy, false)
    assert.equal(config.showScreenshot, false)
    assert.equal(config.enableSubscription, false)
    assert.equal(config.textMode, 'auto')
    assert.equal(config.parse_enableTranslation, false)
    assert.equal(manifest.koishi.service.required.length, 0)
    plugin.apply({ on: noop, inject: noop, setInterval: noop, command: () => ({ action: noop }), middleware: fn => { parse = fn } }, config)
    await parse({ platform: 'onebot', content: 'https://mobile.twitter.com/u/status/200?foo=1',
      send: async () => { throw Error('quotes not supported') },
      bot: { sendMessage: async (_, message) => { output = message } } }, noop)
    assert.match(String(output), /public post/)
    assert.match(String(output), /public post/)
    assert.equal(requests, 1)
    assert.ok(!modules.some(m => /canvas|twitter-scraper|puppeteer/.test(m)))
  } finally {
    global.fetch = original
  }
})
