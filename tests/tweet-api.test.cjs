const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const esbuild = require(path.resolve(__dirname, '../../koishi-plugin-twitter-fetcher/node_modules/esbuild'))
const source = fs.readFileSync(path.resolve(__dirname, '../src/tweet-api.ts'), 'utf8')
const code = esbuild.transformSync(source, { loader: 'ts', format: 'cjs', target: 'node18' }).code
const loaded = { exports: {} }
new Function('module', 'exports', code)(loaded, loaded.exports)
const { normalizeApiTweet, needsApiFallback, mergeApiTweets } = loaded.exports
const review = path.resolve(__dirname, '../../twitter-review')
const read = name => JSON.parse(fs.readFileSync(path.join(review, name), 'utf8'))
const URL = 'https://x.com/NASAWebb/status/1546621080298835970'

test('normalizes vxTwitter text and media', () => {
  const tweet = normalizeApiTweet(read('vxNASAWebb.json'), URL, false)
  assert.equal(tweet.id, '1546621080298835970')
  assert.equal(tweet.userScreenName, 'NASAWebb')
  assert.match(tweet.text, /deepest & sharpest infrared/)
  assert.equal(tweet.media.length, 1)
  assert.equal(tweet.media[0].type, 'image')
  assert.equal(needsApiFallback(tweet), false)
})

test('normalizes fxTwitter media and removes media t.co links', () => {
  const tweet = normalizeApiTweet(read('fxNASAWebb.json'), URL, true)
  assert.equal(tweet.id, '1546621080298835970')
  assert.equal(tweet.media.length, 1)
  assert.match(tweet.media[0].url, /name=orig$/)
  assert.doesNotMatch(tweet.text, /t\.co\//)
})

test('does not download arbitrary or non-Twitter URLs', () => {
  const tweet = normalizeApiTweet({
    tweet: {
      id: '42',
      author: { screen_name: 'u' },
      text: 'safe',
      media: { all: [
        { type: 'photo', url: 'https://example.com/a.jpg' },
        { type: 'video', url: 'https://video.twimg.com/ext_tw_video/1/pu/vid/a.mp4' },
        { type: 'photo', url: 'https://pbs.twimg.com/profile_images/1/a.jpg' },
      ] },
    },
  }, 'https://x.com/u/status/42', false)
  assert.deepEqual(tweet.media.map(x => x.url), ['https://video.twimg.com/ext_tw_video/1/pu/vid/a.mp4'])
  assert.equal(tweet.missingMedia, 2)
  assert.equal(needsApiFallback(tweet), true)
})

test('recovers a longer primary text and media from a fallback source', () => {
  const short = normalizeApiTweet({ text: 'A long post… https://t.co/foo', tweetID: '42', user_screen_name: 'u' },
    'https://x.com/u/status/42', false)
  const full = normalizeApiTweet({ text: 'A long post with a complete body', tweetID: '42', user_screen_name: 'u',
    mediaURLs: ['https://pbs.twimg.com/media/a.jpg'] }, 'https://x.com/u/status/42', false)
  assert.equal(short.incomplete, true)
  assert.equal(needsApiFallback(short), true)
  const merged = mergeApiTweets(short, full)
  assert.equal(merged.text, full.text)
  assert.equal(merged.media.length, 1)
  assert.equal(merged.incomplete, false)
})

test('preserves quote URL and normalizes embedded quote one level', () => {
  const tweet = normalizeApiTweet({
    tweet: {
      id: '42', author: { screen_name: 'u' }, text: 'hello',
      qrtURL: 'https://twitter.com/i/status/43',
      quote: { id: '43', author: { screen_name: 'v' }, text: 'quoted',
        media: { photos: [{ url: 'https://pbs.twimg.com/media/q.jpg', type: 'image' }] } },
    },
  }, 'https://x.com/u/status/42', false)
  assert.equal(tweet.quote.id, '43')
  assert.equal(tweet.quote.text, 'quoted')
  assert.equal(tweet.quote.media.length, 1)
  assert.equal(tweet.quoteUrl, tweet.quote.url)
})

test('article content blocks are preferred over preview text', () => {
  const tweet = normalizeApiTweet({
    tweet: {
      id: '42', author: { screen_name: 'u' }, text: 'Preview',
      article: { title: 'Article title', preview_text: 'Preview',
        content: { blocks: [{ text: 'First paragraph' }, { text: 'Second paragraph' }] } },
    },
  }, 'https://x.com/u/status/42', false)
  assert.match(tweet.text, /Article title/)
  assert.match(tweet.text, /First paragraph/)
  assert.equal(tweet.incomplete, false)
})

test('deleted or malformed API results fail closed', () => {
  assert.equal(normalizeApiTweet({ code: 404, message: 'Not found' }, URL, false), null)
  assert.equal(normalizeApiTweet({ tweet: { id: 'not-a-number', text: 'x' } }, URL, false), null)
})

test('uses the API or request URL when an author field is absent', () => {
  const fromApi = normalizeApiTweet({ tweet: { id: '42', url: 'https://twitter.com/fallback/status/42', text: 'x' } }, 'https://x.com/fallback/status/42', false)
  assert.equal(fromApi.userScreenName, 'fallback')
  assert.equal(fromApi.url, 'https://twitter.com/fallback/status/42')
  const fromRequest = normalizeApiTweet({ text: 'x' }, 'https://x.com/requested/status/42', false)
  assert.equal(fromRequest.userScreenName, 'requested')
  assert.equal(fromRequest.url, 'https://x.com/requested/status/42')
})
