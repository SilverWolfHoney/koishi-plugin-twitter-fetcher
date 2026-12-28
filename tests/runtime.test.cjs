const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { EventEmitter } = require('node:events')
const { h } = require('koishi')

// Exercise the built middleware and scheduled job, with no network or real sends.
function setup(options = {}, noCanvas = false) {
  const state = { id: '200', sent: [], rows: {}, api: { text: 'ok' }, ids: [], commands: {}, requests: [], canvasLoads: 0 }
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
  )({}, id => {
    if (id === '@napi-rs/canvas') {
      state.canvasLoads++
      if (noCanvas) throw Object.assign(new Error('missing native library'), { code: 'MODULE_NOT_FOUND' })
    }
    return mocks[id] || require(id)
  }, __dirname)

  const http = async (url, options) => state.download(url, options)
  http.extend = () => http
  http.get = async url => {
    state.requests.push(url)
    if (state.api instanceof Error) throw state.api
    if (typeof state.api === 'function') return JSON.stringify(await state.api(url))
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
      if (state.rejectOnce) {
        const error = state.rejectOnce
        state.rejectOnce = null
        throw error
      }
      if (group === state.fail) throw new Error('offline')
      return ['message-id']
    },
  }
  const ctx = {
    model: { extend: noop }, inject: (deps, fn) => { if (deps.includes('database')) fn(ctx) }, on: noop, http,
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
    get(name) { return ctx[name] },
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

const fx = { apiProvider: 'fxtwitter', useForward: true, textMode: 'image' }
const bilingual = { ...fx, translationProvider: 'fxtwitter', parse_enableTranslation: true, parse_targetLang: 'zh-CN' }
const avatar = 'https://pbs.twimg.com/profile_images/123/abc_200x200.jpg'
function items(figure) {
  assert.equal(figure.type, 'figure')
  return figure.children.map(n => {
    assert.equal(n.type, 'message')
    assert.equal(n.children.length, 1)
    return n.children[0]
  })
}
const pngHeight = image => {
  assert.ok(image.attrs.src.startsWith('data:image/png;base64,'))
  const bytes = Buffer.from(image.attrs.src.split(',')[1], 'base64')
  assert.equal(bytes.readUInt32BE(16), 1080)
  return bytes.readUInt32BE(20)
}

test('text is the default, auto honors the threshold and hidden text never generates a card', async () => {
  for (const cfg of [{}, { textMode: 'auto', cardThreshold: 100 }, { textMode: 'image', sendText: false }]) {
    const s = setup(cfg)
    s.api = { text: 'A'.repeat(99), user_profile_image_url: avatar }
    await s.parse()
    assert.equal(s.canvasLoads, 0)
    assert.doesNotMatch(String(s.sent[0].message), /<img/)
    if (cfg.sendText === false) assert.doesNotMatch(String(s.sent[0].message), /AAAA/)
  }
  const s = setup({ textMode: 'auto', cardThreshold: 100, parse_showLink: false, sendMedia: false })
  s.api = { text: 'A'.repeat(100) }
  await s.parse()
  const [img] = h.normalize(s.sent[0].message)
  assert.ok(pngHeight(img) > 350)
})

test('cards, captions, original and quoted media are distinct QQ nodes, even if the avatar fails', async () => {
  const s = setup(fx)
  const files = []
  s.api = { tweet: { id: '200', text: 'Main', author: { name: 'Example', avatar_url: avatar },
    media: { photos: [{ url: photo }] },
    quote: { id: '201', text: 'Quote', author: { screen_name: 'q' }, mediaURLs: [photo] } } }
  s.download = async (url, options) => {
    files.push([url, options.redirect, options.timeout])
    if (url === avatar) throw new Error('avatar offline')
    return new Response(bytes, { headers: { 'content-type': 'image/jpeg' } })
  }
  await s.parse()
  const nodes = items(s.sent[0].message)
  assert.deepEqual(nodes.map(n => n.type), ['img', 'text', 'img', 'img'])
  assert.ok(pngHeight(nodes[0]) > 530)
  assert.match(nodes[1].attrs.content, /status\/200[\s\S]+status\/201/)
  assert.doesNotMatch(nodes[1].attrs.content, /Main|Quote/)
  assert.deepEqual(files.find(([url]) => url === avatar), [avatar, 'error', 4000])
  assert.equal(files.filter(([url]) => url === photo).length, 1)
})

test('localized fxTwitter response is reused, with no Google or model request and no second API hit', async () => {
  const s = setup(bilingual)
  s.api = { tweet: { id: '200', text: 'Read this.', lang: 'en', translation: {
    text: '请阅读这段话。', target_lang: 'zh-cn', provider: 'grok',
  } } }
  await s.parse()
  assert.deepEqual(s.requests, ['https://api.fxtwitter.com/u/status/200/zh-CN'])
  const height = pngHeight(items(s.sent[0].message)[0])
  for (const change of [{ lang: 'zh' }, { translation: null }, { translation: { text: 'incorrect', target_lang: 'fr' } }]) {
    const t = setup(bilingual)
    t.api = { tweet: { ...s.api.tweet, ...change } }
    await t.parse()
    assert.ok(pngHeight(items(t.sent[0].message)[0]) < height)
    assert.equal(t.requests.length, 1)
  }
  const t = setup({ ...bilingual, textMode: 'text' })
  t.api = s.api
  await t.parse()
  assert.match(items(t.sent[0].message)[0].attrs.content, /Grok 翻译[\s\S]+请阅读/)
  assert.equal(t.canvasLoads, 0)
})

test('localized route failure falls back to the ordinary endpoint and retains the post', async () => {
  const s = setup(bilingual)
  s.api = url => {
    if (url.endsWith('/zh-CN')) throw new Error('translation offline')
    return { tweet: { id: '200', text: 'Ordinary API still works.' } }
  }
  await s.parse()
  assert.deepEqual(s.requests, ['https://api.fxtwitter.com/u/status/200/zh-CN', 'https://api.fxtwitter.com/u/status/200'])
  assert.ok(pngHeight(items(s.sent[0].message)[0]) > 350)
})

test('native library missing: long text is split without losing markup, emoji or any original media', async () => {
  for (const useForward of [true, false]) {
    const s = setup({ ...fx, useForward }, true)
    const text = ('<b>literal</b> 👩🏻‍💻 ' + 'a'.repeat(189) + '\n').repeat(12).trim()
    s.api = { text, mediaURLs: [photo] }
    s.download = () => new Response(bytes, { headers: { 'content-type': 'image/jpeg' } })
    await s.parse()
    const nodes = useForward ? items(s.sent[0].message) : s.sent.map(m => m.message)
    const body = nodes.filter(n => n.type === 'text')
    assert.ok(body.length > 2 && body.every(n => n.attrs.content.length <= 700))
    assert.ok(body.map(n => n.attrs.content).join('').endsWith(text))
    assert.equal(nodes.at(-1).type, 'img')
    assert.equal(s.canvasLoads, 1)
  }
})

test('an explicit card rejection retries text once, timeout is never retried', async () => {
  for (const error of ['rejected', 'timeout']) {
    const s = setup(fx)
    s.api = { text: 'One body' }
    s.rejectOnce = new Error(error)
    await s.parse()
    assert.equal(s.sent.length, error === 'timeout' ? 1 : 2)
    if (s.sent.length === 2) {
      const nodes = items(s.sent[1].message)
      assert.equal(nodes.length, 1)
      assert.match(nodes[0].attrs.content, /One body/)
      assert.doesNotMatch(nodes[0].attrs.content, /媒体发送失败/)
    }
  }
})

test('separate originals, download warnings, hidden links and subscription cards have independent controls', async () => {
  const s = setup({ ...fx, parse_showLink: false, separateMediaSend: true, sub_textMode: 'text' })
  s.api = { text: 'photo', mediaURLs: [photo, 'https://pbs.twimg.com/media/missing.jpg'] }
  s.download = url => url === photo ? new Response(bytes, { headers: { 'content-type': 'image/jpeg' } }) : new Response(null, { status: 404 })
  await s.parse()
  assert.equal(s.sent.length, 2)
  const [card, warning] = items(s.sent[0].message)
  assert.ok(pngHeight(card))
  assert.match(warning.attrs.content, /媒体下载或转换失败/)
  assert.doesNotMatch(warning.attrs.content, /https/)
  assert.equal(s.sent[1].message.type, 'img')
  const t = setup({ textMode: 'text', sub_textMode: 'image', sub_useForward: true })
  await t.tick()
  assert.ok(pngHeight(items(t.sent[0].message)[0]))
  await t.parse()
  assert.doesNotMatch(String(t.sent.at(-1).message), /<img/)
})
