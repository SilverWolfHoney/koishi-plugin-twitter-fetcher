import { createHash } from 'node:crypto'
import { Context, h, type Session } from 'koishi'
import { formatTrends, trendClock, TrendFeed } from './trends'

type Target = {
  id: string
  platform: string
  self_id: string
  channel_id: string
  guild_id: string
  time: string
  last_day: string
}

declare module 'koishi' {
  interface Tables {
    twitter_trend_cache: { id: string, payload: string }
    twitter_trend_targets: Target
  }
}

const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/

function destination(session: Session): Omit<Target, 'time' | 'last_day'> | undefined {
  if (!session?.channelId || !session.platform || !session.selfId) return
  if (!session.isDirect && !session.guildId) return
  const key = [session.platform, session.selfId, session.guildId || '', session.channelId, session.isDirect ? session.userId : '']
  return {
    id: createHash('sha256').update(JSON.stringify(key)).digest('hex'),
    platform: session.platform, self_id: session.selfId, channel_id: session.channelId,
    guild_id: session.isDirect ? '' : session.guildId,
  }
}

function canManage(session: Session) {
  if (session.isDirect) return true
  const roles: unknown[] = session.event?.member?.roles ?? []
  return roles.some(role => ['owner', 'admin', 'administrator'].includes(
    typeof role === 'string' ? role : (role as { id?: string })?.id,
  )) || Number((session.user as { authority?: number })?.authority) >= 3
}

export function registerTrends(ctx: Context, options: {
  zone: string
  limit: number
  request: (signal: AbortSignal) => Promise<string>
  warn: (message: string) => void
  now?: () => number
}) {
  const { limit, request, warn } = options
  const now = options.now || Date.now
  let zone = options.zone
  try { trendClock(zone) } catch {
    warn('热榜时区无效，使用北京时间。')
    zone = 'Asia/Shanghai'
  }
  const clock = trendClock(zone)
  const zoneName = zone === 'Asia/Shanghai' ? '北京时间' : zone
  const targets = new Map<string, Target>()
  let storage: Context['database'] | undefined
  let ready = Promise.resolve()
  let stopped = false
  let running: Promise<void> | undefined
  const feed = new TrendFeed(request, async state => {
    if (storage) await storage.upsert('twitter_trend_cache', [{ id: 'global', payload: JSON.stringify(state) }])
  }, warn, now)

  // Database support is optional for lookups. Never acknowledge a subscription
  // until it has been saved to durable storage.
  ctx.inject(['database'], scope => {
    scope.model.extend('twitter_trend_cache', { id: 'string', payload: 'text' }, { primary: 'id' })
    scope.model.extend('twitter_trend_targets', {
      id: 'string', platform: 'string', self_id: 'string', channel_id: 'string',
      guild_id: 'string', time: 'string', last_day: 'string',
    }, { primary: 'id' })
    let attached = true
    scope.on('dispose', () => {
      attached = false
      storage = undefined
      targets.clear()
    })
    ready = (async () => {
      try {
        const [saved, subscriptions] = await Promise.all([
          scope.database.get('twitter_trend_cache', { id: 'global' }),
          scope.database.get('twitter_trend_targets', {}),
        ])
        if (!attached || stopped) return
        if (saved[0]?.payload) feed.restore(saved[0].payload)
        for (const row of subscriptions) if (TIME.test(row.time)) targets.set(row.id, row)
        storage = scope.database
      } catch {
        warn('热榜存储初始化失败。仍可查询，定时订阅暂不可用。')
      }
    })()
  })

  async function lookup(count?: string) {
    if (count != null && !/^(?:[1-9]|1\d|20)$/.test(count)) return '用法：X热榜 [1-20]'
    await ready
    const state = await feed.read()
    return h.text(formatTrends(state, count ? Number(count) : limit, zone))
  }

  // Serialize the short DB mutations, including the daily delivery claim.
  // A later change / cancellation must not be overwritten by an earlier send.
  let writes = Promise.resolve()
  function update<T>(fn: () => Promise<T>) {
    const result = writes.then(fn)
    writes = result.then(() => {}, () => {})
    return result
  }

  async function subscribe(session: Session, time?: string, remove = false) {
    const dest = destination(session)
    if (!dest) return '无法识别当前会话。'
    if (time != null && !TIME.test(time)) return '请用 24 小时制设置时间，例如 X热榜订阅 08:30（' + zoneName + '）。'
    if ((time || remove) && !canManage(session)) return '只有群主、群管理员或机器人管理员可以更改本群的热榜订阅。'
    await ready
    const where = session.isDirect ? '当前私聊' : '本群'
    return update(async () => {
      if (!storage || stopped) return '定时订阅需要可用的数据库服务。仍可发送 X热榜 查询。'
      const existing = targets.get(dest.id)
      if (remove) {
        if (!existing) return where + '尚未订阅 X 热榜。'
        await storage.remove('twitter_trend_targets', { id: dest.id })
        targets.delete(dest.id)
        return '已取消' + where + '的 X 热榜订阅。'
      }
      if (!time) return existing
        ? where + '每天 ' + existing.time + '（' + zoneName + '）接收 X 热榜。发送 X热榜退订 可取消。'
        : where + '尚未订阅。发送 X热榜订阅 08:30 可设置每日推送时间（' + zoneName + '）。'
      const row = { ...dest, time, last_day: existing?.last_day || '' }
      await storage.upsert('twitter_trend_targets', [row])
      targets.set(row.id, row)
      return where + '已订阅 X 热榜，每天 ' + time + '（' + zoneName + '）推送一次。发送 X热榜退订 可取消。'
    }).catch(() => '热榜订阅保存失败，请稍后重试。')
  }

  async function tick() {
    await ready
    // Lazy start: unused installations make no calls. One clock serves all chats.
    if (stopped || (!targets.size && !feed.state.nextAt)) return
    const stamp = clock(now())
    const state = await feed.read()
    if (stopped || !storage || !state.current || !targets.size) return
    for (const [id, target] of targets) {
      if (target.time !== stamp.time || target.last_day === stamp.day) continue
      const bot = ctx.bots[target.platform + ':' + target.self_id]
      if (!bot?.online) continue
      try {
        // Commit before sending so timeouts, reloads and DST cannot duplicate a push.
        const claimed = await update(async () => {
          if (!storage || stopped || targets.get(id) !== target) return false
          const row = { ...target, last_day: stamp.day }
          await storage.upsert('twitter_trend_targets', [row])
          if (stopped || targets.get(id) !== target) return false
          targets.set(id, row)
          return true
        })
        if (claimed && !stopped) {
          await bot.sendMessage(target.channel_id, h.text(formatTrends(state, limit, zone)), target.guild_id || undefined)
        }
      } catch {
        warn('一条热榜推送未获确认，本轮不重复发送。')
      }
    }
  }

  ctx.command('x热榜 [count:string]', '查看 X 热榜及与上次获取相比的变化（1–20 条）')
    .action((_, count) => lookup(count))
  ctx.command('x热榜订阅 [time:string]', '查看或设置每天的 X 热榜推送时间，例如 08:30')
    .action(({ session }, time) => subscribe(session, time))
  ctx.command('x热榜退订', '取消当前会话的 X 热榜每日推送')
    .action(({ session }) => subscribe(session, undefined, true))

  ctx.setInterval(() => {
    if (!running) {
      running = tick().catch(() => warn('热榜定时检查异常，将在下一轮恢复。')).finally(() => { running = undefined })
    }
    return running
  }, 30_000)
  ctx.on('dispose', async () => {
    stopped = true
    await feed.dispose()
    await Promise.allSettled([ready, writes, running])
  })
}
