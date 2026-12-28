import type { TweetData } from './tweet-api'

type Metrics = { font: string, measureText(text: string): { width: number } }
export type TextMode = 'text' | 'auto' | 'image'
export interface CardContent {
  tweet: TweetData
  translation?: { text: string, source: 'google' | 'chatluna' | 'translator' | 'fxtwitter' | 'grok', target: string }
}
export const WIDTH = 1080
export const LEFT = 84
export const BODY = WIDTH - 2 * LEFT
export const TOP = 204
export const FOOT = 148
const ROOM = 1920 - TOP - FOOT
const MAX_PAGES = 12
const fontStack = '"Inter", "Arial", "DejaVu Sans", "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "Noto Sans CJK JP", "Noto Color Emoji", "Segoe UI Emoji", sans-serif'
export const font = (size: number, bold = false) => (bold ? 'bold ' : '') + size + 'px ' + fontStack
const segmenter = new Intl.Segmenter('zh', { granularity: 'grapheme' })
const glyphs = (s: string) => Array.from(segmenter.segment(s), g => g.segment)

// Skia lays out hard line breaks itself, but measureText returns only the
// widest run. Give our paginator ownership of every hard break before measuring.
const hardBreak = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/u
const mathematicalAlphanumeric = /[\u{1d400}-\u{1d7ff}]/gu

// Some Linux images have CJK and emoji fonts but no Mathematical Alphanumeric
// font. NFKC maps only this decorative Unicode block back to its Latin or
// numeric equivalent. The original TweetData remains untouched and all other
// Unicode, including emoji, is preserved byte-for-byte.
export function normalizeDecorativeText(value: string) {
  return value.replace(mathematicalAlphanumeric, char => char.normalize('NFKC'))
}

export const singleLine = (value: string) => normalizeDecorativeText(value.split(hardBreak).join(' ')).trim()

export function shouldRender(mode: TextMode, text: string, threshold: number) {
  return mode === 'image' || (mode === 'auto' && text.length >= threshold)
}

// Native rendering can be missing on a host. Keep the text fallback readable on QQ too.
export function splitText(text: string, limit = 700): string[] {
  if (text.length <= limit) return text ? [text] : []
  const result: string[] = []
  let part = ''
  for (const { segment } of segmenter.segment(text)) {
    if (part.length + segment.length > limit && part) {
      const line = Math.max(part.lastIndexOf('\n'), part.lastIndexOf('。'), part.lastIndexOf(' '))
      const pos = line >= limit * .6 ? line + 1 : part.length
      result.push(part.slice(0, pos))
      part = part.slice(pos)
    }
    part += segment
  }
  if (part) result.push(part)
  return result
}

const closing = /^[，。！？、；：）》】」』”’…,.!?:;%)\]}]/
const opening = /[（《【「『“‘([{#@]$/
const word = /[\p{Script=Latin}\p{N}_’'-]/u
type Line = { text: string, gap: number }
type Kind = 'original' | 'translation' | 'quote'
export type Block = { kind: Kind, lines: Line[], y: number, height: number, fontSize: number, leading: number }
export type Page = { height: number, blocks: Block[] }

// Use the same font metrics as the final canvas. Prefer word / CJK punctuation
// boundaries, but allow a long URL to wrap at any complete grapheme.
export function wrapText(ctx: Metrics, text: string, width: number): Line[] {
  const lines: Line[] = []
  let gap = 0
  for (const paragraph of normalizeDecorativeText(text).split(hardBreak)) {
    if (!paragraph.trim()) {
      if (lines.length) gap = 24
      continue
    }
    const chars = glyphs(paragraph)
    for (let i = 0; i < chars.length;) {
      let lo = i + 1, hi = Math.min(i + 96, chars.length)
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2)
        if (ctx.measureText(chars.slice(i, mid).join('')).width <= width) lo = mid
        else hi = mid - 1
      }
      let end = lo
      if (end < chars.length) {
        // Prefer a new line for links that fit there. A URL longer than a
        // full line still has to wrap; never hide its path or query.
        const link = chars.slice(i, end).join('').match(/https?:\/\/\S*$/i)?.[0]
        const linkStart = link ? end - glyphs(link).length : -1
        if (linkStart > i && /\S/.test(chars[end])) {
          const whole = chars.slice(linkStart, end + 96).join('').match(/^\S+/)?.[0]
          if (whole && ctx.measureText(whole).width <= width) end = linkStart
        }
        // Move a few characters with a lone final glyph or emoji.
        if (chars.length - end <= 2 && end - i > 8) end -= 3
        while (end > i && (closing.test(chars[end]) || opening.test(chars[end - 1])
          || (word.test(chars[end - 1]) && word.test(chars[end])))) end--
        if (end === i) end = lo
      }
      const line = chars.slice(i, end).join('').trimEnd()
      if (line) {
        lines.push({ text: line, gap })
        gap = 0
      }
      i = end
      while (i < chars.length && !chars[i].trim()) i++
      if (lines.length > 400) throw new Error('正文超出卡片页数上限')
    }
    if (lines.length) gap = 6
  }
  return lines
}

export function ellipsis(ctx: Metrics, value: string, width: number) {
  if (ctx.measureText(value).width <= width) return value
  const chars = glyphs(value.slice(0, 256))
  while (chars.length && ctx.measureText(chars.join('') + '…').width > width) chars.pop()
  return chars.join('') + '…'
}

export function layout(ctx: Metrics, { tweet, translation }: CardContent): Page[] {
  const pages: Page[] = []
  if ((tweet.text?.length || 0) + (tweet.quote?.text?.length || 0) + (translation?.text.length || 0) > 24000) {
    throw new Error('正文超出卡片排版上限')
  }
  let used = ROOM
  const newPage = () => {
    if (pages.length >= MAX_PAGES) throw new Error('正文超出卡片页数上限')
    pages.push({ height: TOP + FOOT, blocks: [] })
    used = 0
  }
  function section(kind: Kind, text: string, fontSize: number, leading: number, inset: number, extra: number) {
    ctx.font = font(fontSize)
    const lines = wrapText(ctx, text, BODY - inset)
    if (!lines.length && kind !== 'quote') return
    if (!lines.length) lines.push({ text: '', gap: 0 })
    let start = 0
    while (start < lines.length) {
      const restHeight = lines.slice(start).reduce((h, line) => h + leading + line.gap, 0) - lines[start].gap
      // Keep a short translation or quote together instead of stranding its heading.
      if (ROOM - used < extra + 3 * leading + 32 ||
          (restHeight + extra <= ROOM && used + 32 + restHeight + extra > ROOM)) newPage()
      const before = used ? 32 : 0
      const available = ROOM - used - before - extra
      let limit = available
      if (!used && restHeight > available) {
        // Balance the pages of a single long section.
        limit = Math.min(available, Math.ceil(restHeight / Math.ceil(restHeight / available)) + leading - 1)
      }
      let end = start, height = 0, lastBreak = 0
      while (end < lines.length) {
        const next = height + leading + (end === start ? 0 : lines[end].gap)
        if (next > limit) break
        height = next
        end++
        if (lines[end]?.gap && height >= limit * .8) lastBreak = end
      }
      if (end < lines.length && lastBreak) end = lastBreak
      if (lines.length - end === 1 && end - start > 2) end--
      const slice = lines.slice(start, end)
      slice[0] = { ...slice[0], gap: 0 }
      height = slice.reduce((h, line) => h + leading + line.gap, extra)
      const page = pages[pages.length - 1]
      page.blocks.push({ kind, lines: slice, fontSize, leading, y: TOP + used + before, height })
      used += before + height
      page.height = TOP + used + FOOT
      start = end
      if (start < lines.length) newPage()
    }
  }

  const short = tweet.text && tweet.text.length <= 65
  section('original', tweet.text || '', short ? 46 : 39, short ? 68 : 59, 0, 0)
  if (translation?.text) section('translation', translation.text, 40, 62, 64, 96)
  if (tweet.quote) section('quote', tweet.quote.text || '', 37, 57, 64, tweet.quote.createdAt ? 168 : 121)
  return pages
}
