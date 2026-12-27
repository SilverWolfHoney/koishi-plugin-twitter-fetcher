import type { Image, SKRSContext2D as Pen } from '@napi-rs/canvas'
import { imageSize } from 'image-size'
import { BODY, LEFT, WIDTH, ellipsis, font, layout, singleLine, type CardContent, type Page } from './card-layout'
import { avatarUrl, type TweetData } from './tweet-api'

const ink = '#172431'
const muted = '#607181'
const accent = '#087C8C'
const right = LEFT + BODY
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })

// Keep native code optional and lazy, including when the host only uses text.
function canvasKit(): typeof import('@napi-rs/canvas') {
  return require('@napi-rs/canvas')
}

function panel(ctx: Pen, x: number, y: number, w: number, h: number, radius: number, color: string) {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, radius)
  ctx.fill()
}

function label(ctx: Pen, value: string, x: number, y: number, color: string, size: number, bold = false) {
  ctx.font = font(size, bold)
  ctx.fillStyle = color
  ctx.fillText(value, x, y)
}

const icons = {
  replies: 'M20 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.5 0-2.7-.3-3.9-.9L3 21l1.7-4.7a8.5 8.5 0 1 1 15.3-4.8Z',
  reposts: 'M2 8l4-4 4 4M6 4v11q0 3 3 3h4M22 16l-4 4-4-4M18 20V9q0-3-3-3h-4',
  likes: 'M12 21C10 19 2 14 2 8.6 2 3 9 1.6 12 6c3-4.4 10-3 10 2.6C22 14 14 19 12 21Z',
  translation: 'M2 5h12M8 2v3M11.5 5Q10 13 3 16M5 8q2 4 6 6M12 21l5-12 5 12M14 17h6',
  check: 'M6.5 12l3.6 3.6 7.6-7.6',
}
function icon(ctx: Pen, key: keyof typeof icons, x: number, y: number, size: number, color: string) {
  const { Path2D } = canvasKit()
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(size / 24, size / 24)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.lineWidth = key === 'check' ? 3 : 1.85
  ctx.strokeStyle = color
  ctx.stroke(new Path2D(icons[key]))
  ctx.restore()
}

function badge(ctx: Pen, x: number, y: number, size: number) {
  ctx.beginPath()
  for (let i = 0; i < 80; i++) {
    const a = i * Math.PI / 40
    const r = size * (.47 + .03 * Math.cos(10 * a))
    ctx.lineTo(x + r * Math.cos(a), y + r * Math.sin(a))
  }
  ctx.closePath()
  ctx.fillStyle = '#208AD9'
  ctx.fill()
  icon(ctx, 'check', x - size / 2, y - size / 2, size, '#fff')
}

function avatar(ctx: Pen, user: TweetData, photo: Image | undefined, x: number, y: number, size: number) {
  ctx.save()
  ctx.beginPath()
  ctx.arc(x + size / 2, y + size / 2, size / 2, 0, 2 * Math.PI)
  ctx.clip()
  if (photo) {
    const side = Math.min(photo.width, photo.height)
    ctx.drawImage(photo, (photo.width - side) / 2, (photo.height - side) / 2, side, side, x, y, size, size)
  } else {
    const fill = ctx.createLinearGradient(x, y, x + size, y + size)
    fill.addColorStop(0, '#138994')
    fill.addColorStop(1, '#264567')
    ctx.fillStyle = fill
    ctx.fillRect(x, y, size, size)
    ctx.textAlign = 'center'
    const initials = (user.author || user.userScreenName || 'X').match(/[\p{L}\p{N}]/u)?.[0] || 'X'
    label(ctx, initials.toUpperCase(), x + size / 2, y + size * .68, '#fff', Math.floor(size * .5), true)
  }
  ctx.restore()
}

function author(ctx: Pen, tweet: TweetData, photo: Image | undefined, y: number, quote = false) {
  const x = LEFT + (quote ? 32 : 0)
  const size = quote ? 64 : 100
  const name = singleLine(tweet.author || '') || (tweet.userScreenName ? '@' + tweet.userScreenName : 'X')
  const handle = tweet.author && tweet.userScreenName ? '@' + tweet.userScreenName : ''
  const tx = x + size + (quote ? 18 : 24)
  const labelSize = quote ? 32 : 41
  const ny = y + (quote ? 43 : handle ? 41 : 64)
  avatar(ctx, tweet, photo, x, y, size)
  ctx.font = font(labelSize, true)
  const nick = ellipsis(ctx, name, quote ? 376 : 557)
  label(ctx, nick, tx, ny, ink, labelSize, true)
  let end = tx + ctx.measureText(nick).width
  if (tweet.verified === true) {
    const d = quote ? 29 : 36
    badge(ctx, end + 10 + d / 2, ny - labelSize * .36, d)
    end += 10 + d
  }
  if (handle) {
    ctx.font = font(quote ? 26 : 31)
    if (quote) label(ctx, ellipsis(ctx, handle, right - end - 143), end + 14, ny, muted, 26)
    else label(ctx, ellipsis(ctx, handle, 620), tx, y + 86, muted, 31)
  }
  if (quote) label(ctx, '引用', right - 86, y + 41, muted, 26)
}

// Draw a light, editorial paper surface. No remote HTML, scripts or web fonts.
function paper(ctx: Pen, height: number) {
  const fill = ctx.createLinearGradient(0, 0, WIDTH, height)
  fill.addColorStop(0, '#D9EBE9')
  fill.addColorStop(.56, '#EDF0F1')
  fill.addColorStop(1, '#E6E8F2')
  ctx.fillStyle = fill
  ctx.fillRect(0, 0, WIDTH, height)
  ctx.save()
  ctx.shadowColor = '#132C4620'
  ctx.shadowBlur = 22
  ctx.shadowOffsetY = 8
  panel(ctx, 28, 28, WIDTH - 56, height - 56, 36, '#FFFFFF')
  ctx.restore()
  const { Path2D } = canvasKit()
  ctx.save()
  ctx.translate(right - 47, 100)
  ctx.scale(2, 2)
  ctx.fillStyle = '#273746'
  ctx.fill(new Path2D('M1 2H7.8L13.4 9.6 20 2H22.4L14.5 11.1 23 22H16.3L10.3 14 3.4 22H1L9.2 12.5ZM4.4 3.7 17.1 20.3H19.7L7 3.7Z'))
  ctx.restore()
}

const utc8 = (time: number) => new Date(time + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ')

function footer(ctx: Pen, tweet: TweetData, height: number) {
  const y = height - 76
  let x = right
  const time = tweet.createdAt && utc8(tweet.createdAt)
  const stats = (['likes', 'reposts', 'replies'] as const).filter(k => tweet.stats?.[k] != null)
  if (!time && !stats.length) return
  panel(ctx, LEFT, y - 40, BODY, 2, 1, '#E4EBEF')
  if (time) {
    label(ctx, time, LEFT, y + 10, muted, 28)
    label(ctx, 'UTC+8', LEFT + ctx.measureText(time).width + 17, y + 10, muted, 23)
  }
  for (const key of stats) {
    const value = compact.format(tweet.stats[key])
    ctx.font = font(27)
    x -= ctx.measureText(value).width
    label(ctx, value, x, y + 9, muted, 27)
    icon(ctx, key, x - 40, y - 16, 31, muted)
    x -= 68
  }
}

function bodyLine(ctx: Pen, text: string, x: number, y: number, color: string, size: number) {
  ctx.font = font(size)
  let offset = 0
  for (const match of text.matchAll(/https?:\/\/\S+|[#@][\p{L}\p{N}_]+/gu)) {
    label(ctx, text.slice(offset, match.index), x + ctx.measureText(text.slice(0, offset)).width, y, color, size)
    label(ctx, match[0], x + ctx.measureText(text.slice(0, match.index)).width, y, accent, size)
    offset = match.index + match[0].length
  }
  label(ctx, text.slice(offset), x + ctx.measureText(text.slice(0, offset)).width, y, color, size)
}

function draw(ctx: Pen, input: CardContent, page: Page, index: number, total: number, photos: Image[]) {
  const { tweet, translation } = input
  paper(ctx, page.height)
  author(ctx, tweet, photos[0], 72)
  if (total > 1) {
    ctx.textAlign = 'right'
    label(ctx, (index + 1) + ' / ' + total, right - 78, 132, muted, 27)
    ctx.textAlign = 'left'
  }
  for (const block of page.blocks) {
    let { y } = block
    const { kind, fontSize, leading } = block
    if (kind === 'translation') {
      panel(ctx, LEFT, y, BODY, block.height, 24, '#EFF8F7')
      icon(ctx, 'translation', LEFT + 32, y + 22, 33, accent)
      const title = translation.target === 'zh-CN' ? '中文译文' : '译文 · ' + translation.target
      label(ctx, title, LEFT + 80, y + 49, accent, 27, true)
      if (translation.source !== 'translator') {
        ctx.textAlign = 'right'
        const name = { google: 'Google', chatluna: 'ChatLuna', fxtwitter: 'fxTwitter', grok: 'Grok' }[translation.source]
        label(ctx, name + ' 翻译', right - 32, y + 48, muted, 24)
        ctx.textAlign = 'left'
      }
      y += 70
    }
    if (kind === 'quote') {
      panel(ctx, LEFT, y, BODY, block.height, 24, '#F4F6FA')
      author(ctx, tweet.quote, photos[1], y + 22, true)
      if (tweet.quote.createdAt) label(ctx, utc8(tweet.quote.createdAt) + '  UTC+8', LEFT + 32, y + block.height - 29, muted, 24)
      y += 101
    }
    const x = LEFT + (kind === 'original' ? 0 : 32)
    const color = kind === 'original' && translation ? '#46596A' : ink
    for (const line of block.lines) {
      y += line.gap
      bodyLine(ctx, line.text, x, y + Math.round(leading * .5 + fontSize * .35), color, fontSize)
      y += leading
    }
  }
  footer(ctx, tweet, page.height)
}

export function createCardRenderer(download: (url: string) => Promise<Buffer>) {
  const cache = new Map<string, { data: Buffer, expires: number }>()
  let active = 0
  async function loadAvatar(tweet?: TweetData) {
    const url = avatarUrl(tweet?.avatarUrl)
    if (!url) return
    try {
      const cached = cache.get(url)
      const data = cached?.expires > Date.now() ? cached.data : await download(url)
      if (!data.length || data.length > 512 * 1024) return
      const { type, width, height } = imageSize(data)
      if (!['jpg', 'png', 'webp'].includes(type) || !width || !height || width > 1024 || height > 1024) return
      const image = await canvasKit().loadImage(data)
      if (cache.size >= 24) cache.delete(cache.keys().next().value)
      cache.set(url, { data, expires: Date.now() + 15 * 60_000 })
      return image
    } catch {
      // A missing avatar should never prevent delivery of a tweet.
    }
  }

  return async (input: CardContent) => {
    if (active >= 2) throw new Error('卡片渲染繁忙')
    active++
    try {
      const { createCanvas, GlobalFonts } = canvasKit()
      const { tweet, translation } = input
      const text = [tweet.author, tweet.text, translation?.text, tweet.quote?.author, tweet.quote?.text].join('')
      if ((translation || tweet.quote || /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(text))
        && !GlobalFonts.families.some(({ family }) => /CJK|YaHei|PingFang|SimHei|WenQuanYi|Source Han|Noto Sans (SC|TC|JP|KR)|Hiragino|Droid Sans Fallback/i.test(family))) {
        throw new Error('缺少中日韩字体，请安装 Noto Sans CJK')
      }
      const canvas = createCanvas(WIDTH, 1)
      const pages = layout(canvas.getContext('2d'), input)
      const photos = await Promise.all([loadAvatar(tweet), loadAvatar(tweet.quote)])
      const result: Buffer[] = []
      for (const [i, page] of pages.entries()) {
        canvas.height = page.height
        draw(canvas.getContext('2d'), input, page, i, pages.length, photos)
        result.push(await canvas.encode('png'))
      }
      return result
    } finally {
      active--
    }
  }
}
