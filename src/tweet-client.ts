import { needsApiFallback, normalizeApiTweet, type TweetData } from './tweet-api'

export function retryDelay(error: any, fallback: number) {
  const headers = error?.response?.headers
  const raw = headers?.get?.('retry-after') ?? headers?.['retry-after']
  if (!raw) return fallback
  const ms = /^\d+$/.test(raw) ? Number(raw) * 1000 : Date.parse(raw) - Date.now()
  return Number.isFinite(ms) ? Math.max(1000, Math.min(ms, 24 * 3600_000)) : fallback
}

// Reuse only an unfinished operation. In particular, never retain a completed
// video or a large OneBot base64 payload in the tweet cache.
export function coalesce<T>() {
  const pending = new Map<string, Promise<T>>()
  return (key: string, load: () => Promise<T>) => {
    const task = pending.get(key)
    if (task) return task
    const next = Promise.resolve().then(load).finally(() => pending.delete(key))
    pending.set(key, next)
    return next
  }
}

export function createTweetReader(request: (url: string) => Promise<string>, ttl: number, clock = Date.now) {
  const cache = new Map<string, { tweet: TweetData, expires: number }>()
  const blockedUntil = new Map<string, number>()
  const shared = coalesce<TweetData>()
  return (url: string, tweetUrl: string, original: boolean) => {
    const key = url + (original ? '|original' : '')
    const cached = cache.get(key)
    if (cached?.expires > clock()) return Promise.resolve(cached.tweet)
    cache.delete(key)
    return shared(key, async () => {
      const host = new URL(url).hostname
      if (blockedUntil.get(host) > clock()) throw new Error('该推文 API 正在限流冷却中')
      try {
        const raw = await request(url)
        const data = normalizeApiTweet(typeof raw === 'string' ? JSON.parse(raw) : raw, tweetUrl, original)
        if (!data) throw new Error('未取得推文正文或媒体')
        if (ttl > 0 && !needsApiFallback(data) && JSON.stringify(data).length <= 32768) {
          if (cache.size >= 64) cache.delete(cache.keys().next().value)
          cache.set(key, { tweet: data, expires: clock() + ttl })
        }
        return data
      } catch (error) {
        if (error?.response?.status === 429 || error?.status === 429) {
          blockedUntil.set(host, clock() + retryDelay(error, 60_000))
          throw new Error('该推文 API 暂时限流')
        }
        if (error instanceof SyntaxError) throw new Error('推文 API 返回的不是有效 JSON')
        throw error
      }
    })
  }
}
