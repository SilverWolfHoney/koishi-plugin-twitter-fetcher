export type ApiProvider = 'vxtwitter' | 'fxtwitter'
export type MediaType = 'image' | 'video' | 'gif'

export type TweetMedia = {
  url: string
  type: MediaType
  mime?: string
}

export type TweetData = {
  id?: string
  url?: string
  userScreenName?: string
  author?: string
  avatarUrl?: string
  verified?: boolean
  stats?: { replies?: number, reposts?: number, likes?: number }
  createdAt?: number
  text?: string
  language?: string
  translation?: { text: string, target: string, provider?: string }
  media: TweetMedia[]
  quote?: TweetData
  quoteUrl?: string
  incomplete?: boolean
  missingMedia?: number
}

// Both APIs add fields independently. Only read the fields we actually display.
type Entry = Record<string, any>
const list = (value: unknown): any[] => Array.isArray(value) ? value : []
const str = (value: unknown): string => typeof value === 'string' ? value.trim() : ''
const statusId = (url: string) => url.match(/^https?:\/\/(?:www\.)?(?:x|twitter)\.com\/(?:\w+|i\/web)\/status\/(\d+)(?:[/?#]|$)/i)?.[1]
const statusHandle = (url: string) => url.match(/^https?:\/\/(?:www\.)?(?:x|twitter)\.com\/(?!i\/)(\w+)\/status\/\d+(?:[/?#]|$)/i)?.[1]

// Only forward the public status path to API providers. Drop tracking parameters,
// attachment indices, and the wrapper domain from copied mobile / embed links.
export function extractTweetLink(content: string) {
  const match = content?.match(/https?:\/\/(?:(?:www|mobile|m)\.)?(?:twitter|x|fxtwitter|vxtwitter|fixupx)\.com\/(i\/web|\w{1,32})\/status(?:es)?\/(\d{1,20})(?![\w])/i)
  if (match) return 'https://x.com/' + (match[1].toLowerCase() === 'i/web' ? 'i' : match[1]) + '/status/' + match[2]
}

// Avatars are decoration only. Never add them to the post's media list.
export function avatarUrl(value: unknown) {
  const url = str(value)
  if (/^https:\/\/pbs\.twimg\.com\/profile_images\/\d+\/[\w.-]+\.(?:png|jpe?g|webp)$/i.test(url)) return url
}

function count(value: unknown): number | undefined {
  if (typeof value === 'string' && /^\d+$/.test(value)) value = Number(value)
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value
}

function timestamp(tweet: Entry) {
  const seconds = tweet.created_timestamp ?? tweet.date_epoch
  const time = Number(seconds) > 0 ? Number(seconds) * 1000 : Date.parse(str(tweet.created_at ?? tweet.date))
  if (Number.isFinite(new Date(time).getTime())) return time
}

function rawText(raw: Entry) {
  let text = str(raw?.text)
  for (const facet of list(raw?.facets)) {
    const from = str(facet?.original)
    if (!/^https?:\/\/t\.co\/\w+$/.test(from)) continue
    if (facet.type === 'media') text = text.replaceAll(from, '')
    else if (facet.type === 'url' && str(facet.replacement)) text = text.replaceAll(from, () => facet.replacement)
  }
  return text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim()
}

function readText(tweet: Entry) {
  const article = tweet.article
  const note = tweet.note_tweet?.note_tweet_results?.result ?? tweet.note_tweet
  const expanded = str(note?.text) || str(tweet.full_text)
  const ordinary = str(tweet.text)
  // raw_text can be longer solely because it contains escaped HTML and t.co media links.
  const shortened = tweet.truncated === true || /(?:…|\.\.\.)\s*https?:\/\/t\.co\/\w+$/.test(ordinary)
  const raw = !ordinary || shortened ? rawText(tweet.raw_text) : ''
  const full = expanded || raw
  const useFull = full && (!ordinary || shortened || (full.startsWith(ordinary) && full.length > ordinary.length))
  const text = useFull ? full : ordinary
  if (!article) return { text, incomplete: shortened && (!useFull || full === ordinary) }

  const body = list(article.content?.blocks ?? article.content_state?.blocks)
    .map(block => str(block?.text)).filter(Boolean).join('\n') || str(article.content)
  const title = str(article.title)
  const preview = str(article.preview_text)
  if (!title && !body && !preview) return { text, incomplete: true }
  const intro = text === preview || text === title || /^https?:\/\/(?:x|twitter)\.com\/i\/article\/\d+$/.test(text) ? '' : text
  return { text: [intro, title, body || preview].filter(Boolean).join('\n\n'), incomplete: !body }
}

function cdnUrl(value: unknown) {
  try {
    const url = new URL(str(value).replace(/&amp;/g, '&'))
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return
    if (url.hostname === 'pbs.twimg.com' && /^\/(?:media|article_cover)\//.test(url.pathname)) return url
    if (url.hostname === 'video.twimg.com' && /\.mp4$/i.test(url.pathname)) return url
  } catch {
    // Malformed or missing URLs count as unavailable media, never as download targets.
  }
}

function readMediaItem(item: any, original: boolean): TweetMedia | undefined {
  const entry = item?.media_info ?? item
  let url = cdnUrl(typeof entry === 'string' ? entry : entry?.url ?? entry?.original_img_url)
  // A preview or an HLS manifest cannot be sent as a QQ video.
  if (!url || (url.hostname === 'pbs.twimg.com' && /^(video|gif|animated_gif)$/.test(entry?.type))) {
    const formats = list(entry?.formats ?? entry?.video_info?.variants ?? entry?.variants)
    url = formats.filter(v => v?.codec !== 'hevc').sort((a, b) => (b?.bitrate || 0) - (a?.bitrate || 0))
      .map(v => cdnUrl(v?.url)).find(u => u?.hostname === 'video.twimg.com')
  }
  if (!url) return
  if (url.hostname === 'pbs.twimg.com') {
    if (original && url.pathname.startsWith('/media/')) url.searchParams.set('name', 'orig')
    return { type: 'image', url: url.href }
  }
  const gif = ['gif', 'animated_gif'].includes(entry?.type) || url.pathname.startsWith('/tweet_video/')
  return { type: gif ? 'gif' : 'video', url: url.href }
}

function uniqueMedia(items: TweetMedia[]) {
  const seen = new Set<string>()
  return items.filter(({ url }) => {
    const { pathname } = new URL(url)
    const videoId = pathname.match(/^\/(?:amplify_video|ext_tw_video)\/(\d+)\//)?.[1]
    const key = videoId ? 'video:' + videoId : pathname.replace(/\.(jpe?g|png|webp)$/i, '')
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function readMedia(tweet: Entry, original: boolean) {
  const media = tweet.media
  const all = Array.isArray(media) ? media : list(media?.all)
  const split = [...list(media?.photos), ...list(media?.videos)]
  const detailed = list(tweet.media_extended)
  const urls = list(tweet.mediaURLs)
  const cover = tweet.article?.cover_media ?? tweet.article?.image
  const article = [...(cover ? [cover] : []), ...list(tweet.article?.media_entities)]
  const entries = [...all, ...split, ...detailed, ...urls, ...article]
  const items = uniqueMedia(entries.map(e => readMediaItem(e, original)).filter(Boolean))
  // all/photos/videos and media_extended/mediaURLs are alternative views of the same attachments.
  const expected = Math.max(all.length, split.length, detailed.length, urls.length, tweet.hasMedia === true ? 1 : 0)
  return { media: items, missingMedia: Math.max(0, expected - items.length) }
}

function normalize(tweet: Entry, requestedId: string | undefined, original: boolean, includeQuote: boolean, requestedUrl = ''): TweetData | null {
  if (!tweet || typeof tweet !== 'object' || tweet.type === 'tombstone' || tweet.error) return null
  const id = str(tweet.id ?? tweet.tweetID) || statusId(str(tweet.url ?? tweet.tweetURL)) || requestedId
  if (id && (!/^\d+$/.test(id) || (requestedId && id !== requestedId))) return null
  const link = str(tweet.url ?? tweet.tweetURL)
  const sourceUrl = statusId(link) && statusId(link) === id ? link : requestedUrl
  const handle = str(tweet.author?.screen_name ?? tweet.user_screen_name ?? tweet.user?.screen_name)
    || statusHandle(sourceUrl)
  const userScreenName = /^\w+$/.test(handle) ? handle : undefined
  const verified = tweet.author?.verification?.verified ?? tweet.author?.verified ?? tweet.user_verified
  const data: TweetData = {
    id, userScreenName,
    url: sourceUrl || (id ? `https://x.com/${userScreenName || 'i'}/status/${id}` : undefined),
    author: str(tweet.author?.name ?? tweet.user_name ?? tweet.user?.name) || undefined,
    avatarUrl: avatarUrl(tweet.author?.avatar_url ?? tweet.user_profile_image_url ?? tweet.user?.profile_image_url_https),
    verified: typeof verified === 'boolean' ? verified : undefined,
    stats: { replies: count(tweet.replies), reposts: count(tweet.retweets), likes: count(tweet.likes) },
    createdAt: timestamp(tweet),
    language: str(tweet.lang ?? tweet.language) || undefined,
    translation: str(tweet.translation?.text) && str(tweet.translation?.target_lang) ? {
      text: str(tweet.translation.text), target: str(tweet.translation.target_lang),
      provider: str(tweet.translation.provider).toLowerCase(),
    } : undefined,
    ...readText(tweet),
    ...readMedia(tweet, original),
  }
  if (includeQuote) {
    const quoted = tweet.quote ?? tweet.qrt
    const quoteId = statusId(str(tweet.qrtURL ?? quoted?.url ?? quoted?.tweetURL)) || str(quoted?.id ?? quoted?.tweetID)
    if (!quoteId || quoteId !== id) {
      data.quote = normalize(quoted, quoteId, original, false, data.quoteUrl || '') ?? undefined
      data.quoteUrl = data.quote?.url || (/^\d+$/.test(quoteId) ? `https://x.com/i/status/${quoteId}` : undefined)
    }
  }
  return data.text || data.media.length || data.quote || data.quoteUrl ? data : null
}

export function normalizeApiTweet(response: unknown, tweetUrl: string, useOriginal: boolean): TweetData | null {
  const payload = response as Entry
  if (!payload || payload.error || Number(payload.code) >= 400) return null
  const tweet = payload.tweet ?? payload.data?.tweet ?? payload.data ?? payload
  return normalize(tweet, statusId(tweetUrl), useOriginal, true, tweetUrl)
}

export function needsApiFallback(tweet: TweetData): boolean {
  return !!(tweet.incomplete || tweet.missingMedia || (tweet.quoteUrl && !tweet.quote)
    || (tweet.quote && needsApiFallback(tweet.quote)))
}

export function mergeApiTweets(primary: TweetData, secondary: TweetData): TweetData {
  if (primary.id && secondary.id && primary.id !== secondary.id) return primary
  const replaceText = !!secondary.text && (!primary.text || (primary.incomplete &&
    (!secondary.incomplete || secondary.text.length > primary.text.length)))
  const media = secondary.media.length > primary.media.length
    ? uniqueMedia([...secondary.media, ...primary.media])
    : uniqueMedia([...primary.media, ...secondary.media])
  const expected = Math.max(primary.media.length + (primary.missingMedia || 0), secondary.media.length + (secondary.missingMedia || 0))
  const quote = primary.quote && secondary.quote ? mergeApiTweets(primary.quote, secondary.quote) : primary.quote ?? secondary.quote
  return {
    ...primary,
    userScreenName: primary.userScreenName || secondary.userScreenName,
    author: primary.author || secondary.author,
    avatarUrl: primary.avatarUrl || secondary.avatarUrl,
    verified: primary.verified ?? secondary.verified,
    stats: {
      replies: primary.stats?.replies ?? secondary.stats?.replies,
      reposts: primary.stats?.reposts ?? secondary.stats?.reposts,
      likes: primary.stats?.likes ?? secondary.stats?.likes,
    },
    createdAt: primary.createdAt ?? secondary.createdAt,
    url: primary.url || secondary.url,
    language: primary.language || secondary.language,
    text: replaceText ? secondary.text : primary.text,
    incomplete: replaceText ? secondary.incomplete : primary.incomplete,
    media, missingMedia: Math.max(0, expected - media.length),
    quote, quoteUrl: quote?.url || primary.quoteUrl || secondary.quoteUrl,
  }
}
