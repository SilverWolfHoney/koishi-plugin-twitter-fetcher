import { retryDelay } from './tweet-client'

export const TRENDS_URL = 'https://api.fxtwitter.com/2/trends?type=trending&count=20'
export const HOUR = 3600_000
type Row = { name: string, rank: number }
export type Snapshot = { at: number, ordered: boolean, rows: Row[] }
export type TrendState = { current?: Snapshot, previous?: Snapshot, nextAt: number, stale: boolean }

const clean = (s: string) => s.replace(/[\s\u0000-\u001f\u007f-\u009f]+/gu, ' ').trim()
const identity = (name: string) => clean(name).normalize('NFKC').toLowerCase()

// FxTwitter may return fewer rows than requested and null ranks for the
// entire response. Never mix API ranks with invented ranks in the same list.
export function parseTrends(raw: unknown, at: number): Snapshot {
  if (typeof raw === 'string' && raw.length > 131072) throw new Error('热榜响应过大')
  const data = typeof raw === 'string' ? JSON.parse(raw) : raw as any
  if (data?.code !== 200 || data.timeline_type !== 'trending' || !Array.isArray(data.trends)
    || !data.trends.length || data.trends.length > 50) throw new Error('热榜为空或结构异常')
  const names = new Set<string>()
  const ranks = new Set<number>()
  const rows: Row[] = []
  let ordered = false
  for (const item of data.trends) {
    const name = typeof item?.name === 'string' ? clean(item.name) : ''
    if (!name || name.length > 256) throw new Error('热榜名称异常')
    const key = identity(name)
    if (names.has(key)) continue
    names.add(key)
    const rank = /^\d{1,4}$/.test(String(item.rank)) ? Number(item.rank) : 0
    if (!rank || ranks.has(rank)) ordered = true
    ranks.add(rank)
    rows.push({ name, rank })
  }
  if (ordered) rows.forEach((row, index) => { row.rank = index + 1 })
  else rows.sort((a, b) => a.rank - b.rank)
  return { at, ordered, rows }
}

function validSnapshot(s: Snapshot) {
  return s && Number.isSafeInteger(s.at) && typeof s.ordered === 'boolean' && Array.isArray(s.rows)
    && s.rows.length > 0 && s.rows.length <= 50 && s.rows.every(r =>
      typeof r?.name === 'string' && r.name.length > 0 && r.name.length <= 256 && Number.isSafeInteger(r.rank) && r.rank > 0)
}

// One feed per plugin instance, independent of bot, chat, subscription and
// display count. Keep two successful snapshots and the cooldown across reloads.
export class TrendFeed {
  state: TrendState = { nextAt: 0, stale: false }
  private pending?: Promise<TrendState>
  private controller = new AbortController()
  constructor(
    private request: (signal: AbortSignal) => Promise<unknown>,
    private save: (state: TrendState) => Promise<void>,
    private warn: (message: string) => void,
    private now = Date.now,
  ) {}

  restore(payload: string) {
    try {
      const s: TrendState = JSON.parse(payload)
      if (!Number.isSafeInteger(s.nextAt) || s.nextAt > this.now() + 24 * HOUR || s.nextAt < this.state.nextAt
        || typeof s.stale !== 'boolean' || (!s.current && !s.stale)
        || (s.current && !validSnapshot(s.current)) || (s.previous && !validSnapshot(s.previous))) return
      this.state = s
    } catch {
      this.warn('已忽略损坏的热榜缓存。')
    }
  }

  async read() {
    if (this.pending) return this.pending
    if (this.controller.signal.aborted || this.now() < this.state.nextAt) return this.state
    this.pending = this.refresh().finally(() => { this.pending = undefined })
    return this.pending
  }

  private async refresh() {
    const started = this.now()
    let state: TrendState
    try {
      const data = await this.request(this.controller.signal)
      const current = parseTrends(data, this.now())
      state = { current, previous: this.state.current, nextAt: started + HOUR, stale: false }
    } catch (error) {
      if (this.controller.signal.aborted) return this.state
      const delay = Math.max(HOUR, retryDelay(error, HOUR))
      state = { ...this.state, nextAt: started + delay, stale: true }
      this.warn('热榜刷新失败，保留上次有效数据。下次尝试将在 ' + Math.ceil(delay / 60000) + ' 分钟后。')
    }
    if (!this.controller.signal.aborted) {
      this.state = state
      try { await this.save(state) } catch { this.warn('热榜写入数据库失败，本次仍可使用内存缓存。') }
    }
    return this.state
  }

  async dispose() {
    this.controller.abort()
    await this.pending
  }
}

export function trendClock(zone: string) {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
    hourCycle: 'h23', hour: '2-digit', minute: '2-digit',
  })
  return (at: number) => {
    const p = Object.fromEntries(fmt.formatToParts(at).map(t => [t.type, t.value]))
    return { day: p.year + '-' + p.month + '-' + p.day, time: p.hour + ':' + p.minute }
  }
}

export function formatTrends(state: TrendState, limit: number, zone: string) {
  const { current, previous, stale } = state
  if (!current) return 'X 热榜暂时不可用，尚无有效缓存。请稍后再试。'
  const clock = trendClock(zone)
  const stamp = clock(current.at)
  const rows = current.rows.slice(0, limit)
  const result = [
    'X 热榜 · ' + rows.length + ' 条',
    '最近获取 ' + stamp.day + ' ' + stamp.time + '（' + (zone === 'Asia/Shanghai' ? '北京时间' : zone) + '）',
  ]
  if (stale) result.push('⚠ 刷新失败，以下为上次成功获取的榜单。')
  if (current.ordered) result.push('接口未提供完整排名，按返回顺序排列。')
  const comparable = previous && current.ordered === previous.ordered
  if (comparable) {
    const prior = clock(previous.at)
    result.push('变化对比 ' + (prior.day === stamp.day ? '' : prior.day + ' ') + prior.time)
  }
  const previousRanks = new Map(previous?.rows.map(row => [identity(row.name), row.rank]))
  const maxLength = Math.min(80, Math.floor(480 / rows.length))
  result.push('')
  for (const row of rows) {
    let change = ''
    if (comparable) {
      const old = previousRanks.get(identity(row.name))
      if (old == null) change = '  新上榜'
      else if (old !== row.rank) change = (old > row.rank ? '  ↑' : '  ↓') + Math.abs(old - row.rank)
    }
    const chars = Array.from(row.name)
    const name = chars.length > maxLength ? chars.slice(0, maxLength - 1).join('') + '…' : row.name
    result.push(String(row.rank).padStart(2, '0') + '  ' + name + change)
  }
  return result.join('\n')
}
