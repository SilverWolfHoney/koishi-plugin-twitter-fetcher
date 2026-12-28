const assert = require('node:assert/strict')
const test = require('node:test')
const path = require('node:path')
const fs = require('node:fs')
const { buildSync } = require('esbuild')
const { createCanvas, loadImage } = require('@napi-rs/canvas')
function load(file) {
  const script = buildSync({
    entryPoints: [path.join(__dirname, '../src/' + file + '.ts')],
    bundle: true, platform: 'node', format: 'cjs', external: ['@napi-rs/canvas'], write: false,
  }).outputFiles[0].text
  const mod = { exports: {} }
  new Function('module', 'exports', 'require', script)(mod, mod.exports, require)
  return mod.exports
}
const { layout, font, wrapText, singleLine, normalizeDecorativeText, splitText, shouldRender, BODY } = load('card-layout')
const { createCardRenderer } = load('tweet-card')
const pen = createCanvas(1080, 1).getContext('2d')
const url = 'https://pbs.twimg.com/profile_images/123/sample.jpg'
const sample = { author: 'Sample', userScreenName: 'example', avatarUrl: url, verified: true,
  createdAt: 1687000000000, stats: { replies: 0, reposts: 15, likes: 5000 }, text: 'Hello world!', media: [] }
const words = s => s.replace(/\s+/gu, '')

test('hard breaks are resolved before measurement and pagination in all three sections', () => {
  const content = sep => {
    const text = ['🔹Qwen4-35B-A3B @ 1,048,576 tokens：', '完整注意力 KV 25 GiB 降至 10 MiB（2560×），GPU 峰值平坦 30.97 GiB，主机 RAM 0 MiB，解码 60.4 tok/s，1M 完美召回'].join(sep)
    return { tweet: { ...sample, text, quote: { ...sample, text } }, translation: { text, target: 'zh-CN', source: 'google' } }
  }
  const expected = layout(pen, content('\n'))
  const seen = []
  const strictPen = { set font(s) { pen.font = s }, measureText(s) {
    assert.doesNotMatch(s, /[\r\n\v\f\u0085\u2028\u2029]/u)
    seen.push(s)
    return pen.measureText(s)
  } }
  for (const sep of ['\u2028', '\u2029', '\r\n', '\r', '\u0085', '\v', '\f']) {
    assert.deepEqual(layout(strictPen, content(sep)), expected)
    assert.equal(singleLine('Display' + sep + 'Name'), 'Display Name')
  }
  assert.ok(seen.length > 30)
  assert.equal(expected.flatMap(p => p.blocks).length, 3)
})

test('normalizes only mathematical decorative letters while preserving emoji, CJK and source data', () => {
  const original = '🚨 𝗖𝗥𝗨𝗦𝗛𝗘𝗦 𝘋𝘢𝘯𝘨𝘦𝘳𝘰𝘶𝘴 中文 日本語 한국어'
  const rendered = normalizeDecorativeText(original)
  assert.equal(rendered, '🚨 CRUSHES Dangerous 中文 日本語 한국어')
  assert.equal(original, '🚨 𝗖𝗥𝗨𝗦𝗛𝗘𝗦 𝘋𝘢𝘯𝘨𝘦𝘳𝘰𝘶𝘴 中文 日本語 한국어')
  assert.deepEqual(wrapText(pen, original, 2000).flatMap(line => line.text), [rendered])
})

test('normalizes the saved FxTwitter theaidesk sample without changing its source text', () => {
  const source = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/fxtwitter-theaidesk.json'), 'utf8'))
  const raw = source.tweet.text
  assert.match(raw, /[\u{1d400}-\u{1d7ff}]/u)
  assert.doesNotMatch(normalizeDecorativeText(raw), /[\u{1d400}-\u{1d7ff}]/u)
  assert.match(normalizeDecorativeText(raw), /CRUSHES/)
  assert.match(normalizeDecorativeText(raw), /DANGEROUS/)
  assert.match(normalizeDecorativeText(raw), /🚨/)
})

test('auto only renders at the threshold, text always stays text', () => {
  assert.equal(shouldRender('text', 'a'.repeat(1234), 600), false)
  assert.equal(shouldRender('auto', '12345', 6), false)
  assert.equal(shouldRender('auto', '123456', 6), true)
  assert.equal(shouldRender('image', 'hi', 600), true)
})

test('measured wrapping keeps graphemes, words, hashtags, paragraph gaps and CJK punctuation', () => {
  pen.font = font(39)
  const emoji = '👨‍👩‍👧‍👦'
  const text = '看看今晚的月亮。🌙\n\nEnglish words #NightSky and ' + emoji.repeat(13) +
    '\n' + 'https://example.org/' + 'very-long-path'.repeat(45) + '\n' + '这是一句测试，排版真的好吗？'.repeat(10)
  const lines = wrapText(pen, text, 470)
  assert.equal(words(lines.map(l => l.text).join('')), words(text))
  assert.ok(lines.some(l => l.gap >= 20))
  for (const line of lines) {
    assert.ok(pen.measureText(line.text).width <= 470.01, line.text)
    assert.doesNotMatch(line.text, /^[，。！？）》]/)
    assert.doesNotMatch(line.text, /[#@（《]$/)
    assert.doesNotMatch(line.text.replaceAll(emoji, ''), /[👨👩👧👦‍]/u)
  }
})

test('balanced pages are bounded and retain the full original, translation and quote in order', () => {
  const tweet = { ...sample, text: 'A thoughtful paragraph with a full stop and a URL https://example.org/abc.\n\n'.repeat(42),
    quote: { ...sample, text: '被引用的原文，还有一些中文标点。\n'.repeat(40) } }
  const translation = { text: '这是中文译文，也要按照阅读顺序排版。\n\n'.repeat(43), target: 'zh-CN', source: 'google' }
  const pages = layout(pen, { tweet, translation })
  assert.ok(pages.length > 3 && pages.length <= 12)
  const out = { original: '', translation: '', quote: '' }
  for (const page of pages) {
    assert.ok(page.height <= 1920 && page.height > 350)
    let end = 0
    for (const block of page.blocks) {
      assert.ok(block.y >= end)
      end = block.y + block.height
      assert.ok(end <= page.height - 140)
      pen.font = font(block.fontSize)
      for (const l of block.lines) {
        assert.ok(pen.measureText(l.text).width <= BODY - (block.kind === 'original' ? 0 : 64) + .01)
        out[block.kind] += l.text
      }
    }
  }
  assert.equal(words(out.original), words(tweet.text))
  assert.equal(words(out.translation), words(translation.text))
  assert.equal(words(out.quote), words(tweet.quote.text))
  assert.throws(() => layout(pen, { tweet: { text: 'hello\n'.repeat(500) } }), /上限/)
})

test('text fallback is lossless across emoji and paragraph boundaries', () => {
  const text = ('a'.repeat(698) + '👩🏽‍🚀\n最后一行\n').repeat(7)
  const chunks = splitText(text)
  assert.equal(chunks.join(''), text)
  assert.ok(chunks.every(c => c.length <= 700 && !/[👩🏽🚀‍]/u.test(c.replaceAll('👩🏽‍🚀', ''))))
})

test('real PNG, optional avatar, cached downloads, no URL or filesystem image loads', async () => {
  let calls = 0
  const photo = createCanvas(80, 80)
  const ctx = photo.getContext('2d')
  ctx.fillStyle = '#ff0000'
  ctx.fillRect(0, 0, 80, 80)
  const render = createCardRenderer(async src => {
    calls++
    assert.equal(src, url)
    return photo.toBuffer('image/png')
  })
  const [bytes] = await render({ tweet: sample })
  assert.equal(bytes.toString('ascii', 1, 4), 'PNG')
  const image = await loadImage(bytes)
  assert.equal(image.width, 1080)
  assert.ok(image.height <= 1920)
  const output = createCanvas(1080, image.height).getContext('2d')
  output.drawImage(image, 0, 0)
  assert.deepEqual([...output.getImageData(134, 122, 1, 1).data], [255, 0, 0, 255])
  await render({ tweet: sample })
  assert.equal(calls, 1)
  const [fallback] = await render({ tweet: { ...sample, avatarUrl: 'file:///tmp/a' } })
  assert.equal(calls, 1)
  for (const bad of [Buffer.alloc(600000), Buffer.from('<svg></svg>'), createCanvas(1025, 20).toBuffer('image/png')]) {
    const [safe] = await createCardRenderer(async () => bad)({ tweet: sample })
    assert.ok(safe.equals(fallback))
  }
})

test('PNG output retains all pages of a long post, including distinct first and last lines', async () => {
  const tweet = { ...sample, text: Array.from({ length: 58 }, (_, i) => 'Paragraph number ' + i).join('\n') }
  const pages = layout(pen, { tweet })
  const result = await createCardRenderer(async () => { throw Error('unavailable') })({ tweet })
  assert.equal(result.length, pages.length)
  assert.ok(result.length >= 3)
  assert.ok(!result[0].equals(result.at(-1)))
  for (const [i, image] of result.entries()) {
    assert.equal(image.readUInt32BE(16), 1080)
    assert.equal(image.readUInt32BE(20), pages[i].height)
  }
})
