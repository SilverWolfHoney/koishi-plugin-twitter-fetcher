const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const esbuild = require('esbuild')
const source = fs.readFileSync(path.resolve(__dirname, '../src/tweet-api.ts'), 'utf8')
const code = esbuild.transformSync(source, { loader: 'ts', format: 'cjs', target: 'node18' }).code
const loaded = { exports: {} }
new Function('module', 'exports', code)(loaded, loaded.exports)
const { normalizeApiTweet, needsApiFallback, mergeApiTweets, extractTweetLink } = loaded.exports
const URL = 'https://x.com/NASAWebb/status/1546621080298835970'
const avatar = 'https://pbs.twimg.com/profile_images/123/abc_200x200.jpg'
const photo = 'https://pbs.twimg.com/media/example.jpg'

test('canonicalizes shared tweet links without trusting the wrapper host or a forged API link', () => {
  for (const link of ['https://x.com/u/status/42?s=20', 'HTTP://MOBILE.TWITTER.COM/u/status/42/photo/2',
    'https://www.x.com/u/status/42#comments', 'https://vxtwitter.com/u/status/42/video/1',
    'https://fxtwitter.com/u/status/42', 'https://fixupx.com/u/statuses/42']) {
    assert.equal(extractTweetLink('分享一下 ' + link + '。'), 'https://x.com/u/status/42')
  }
  assert.equal(extractTweetLink('https://x.com/i/web/status/42'), 'https://x.com/i/status/42')
  for (const bad of ['https://badx.com/u/status/42', 'https://x.com.example/u/status/42',
    'https://x.com/u/status/42oops', 'https://x.com/u/status/123456789012345678901', '', undefined]) {
    assert.equal(extractTweetLink(bad), undefined)
  }
  const result = normalizeApiTweet({ tweet: { text: 'a', url: 'https://example.com/redirect' } }, URL, false)
  assert.equal(result.url, URL)
})

test('normalizes vxTwitter text and media', () => {
  const tweet = normalizeApiTweet({
    tweetID: '1546621080298835970', user_screen_name: 'NASAWebb', user_profile_image_url: avatar,
    text: 'The deepest & sharpest infrared view', mediaURLs: [photo],
  }, URL, false)
  assert.equal(tweet.id, '1546621080298835970')
  assert.equal(tweet.userScreenName, 'NASAWebb')
  assert.equal(tweet.avatarUrl, avatar)
  assert.match(tweet.text, /deepest & sharpest infrared/)
  assert.equal(tweet.media.length, 1)
  assert.equal(tweet.media[0].type, 'image')
  assert.equal(needsApiFallback(tweet), false)
})

test('normalizes fxTwitter media and removes media t.co links', () => {
  const tweet = normalizeApiTweet({ tweet: {
    id: '1546621080298835970', author: { avatar_url: avatar, verification: { verified: true } },
    raw_text: { text: 'Hello https://t.co/image', facets: [{ type: 'media', original: 'https://t.co/image' }] },
    replies: 0, retweets: '47', likes: 172, media: { photos: [{ url: photo }] },
  } }, URL, true)
  assert.equal(tweet.id, '1546621080298835970')
  assert.equal(tweet.avatarUrl, avatar)
  assert.equal(tweet.verified, true)
  assert.deepEqual(tweet.stats, { replies: 0, reposts: 47, likes: 172 })
  assert.equal(tweet.text, 'Hello')
  assert.equal(tweet.media.length, 1)
  assert.match(tweet.media[0].url, /name=orig$/)
  assert.doesNotMatch(tweet.text, /t\.co\//)
})

test('cards use only Twitter avatars, boolean verification and valid counts', () => {
  for (const url of ['http://pbs.twimg.com/profile_images/123/a.jpg', avatar + '?url=x',
    'https://pbs.twimg.com@example.org/profile_images/1/a.jpg', 'file:///etc/passwd', photo,
    'https://pbs.twimg.com/profile_images/1/f.svg']) {
    const tweet = normalizeApiTweet({ tweet: { text: 'hi', author: { avatar_url: url, verified: 'false' },
      likes: -7, retweets: 'garbage', replies: 1.5 } }, URL, false)
    assert.equal(tweet.avatarUrl, undefined)
    assert.equal(tweet.verified, undefined)
    assert.ok(Object.values(tweet.stats).every(x => x == null))
  }
  const merged = mergeApiTweets({ media: [], stats: { likes: 0 }, verified: false },
    { media: [], avatarUrl: avatar, stats: { reposts: 3, likes: 1 }, verified: true })
  assert.equal(merged.avatarUrl, avatar)
  assert.equal(merged.verified, false)
  assert.equal(merged.stats.likes, 0)
  assert.equal(merged.stats.reposts, 3)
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
