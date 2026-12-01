import type { CronDoc, FieldItem, FieldKey, PreviewItem, PreviewResult, WallTime } from './types'
import { DIALECTS, WEEKDAY_LABELS, fromWeekday0, toWeekday0 } from './dialects'
import { hasErrors, validate } from './validate'

const WEEKDAY_SHORT: Record<string, number> = {
  Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
}

interface CalendarCtx {
  daysInMonth: number
  nearestWeekday: (day: number) => number
  lastWeekday: number
}

function buildFormatter(timezone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
  })
}

function zoned(date: Date, formatter: Intl.DateTimeFormat): WallTime {
  const parts = formatter.formatToParts(date)
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? '0'
  const weekday = parts.find((part) => part.type === 'weekday')?.value ?? 'Sun'
  return {
    year: Number(value('year')),
    month: Number(value('month')),
    day: Number(value('day')),
    hour: Number(value('hour')) % 24,
    minute: Number(value('minute')),
    second: Number(value('second')),
    weekday: WEEKDAY_SHORT[weekday] ?? 0,
  }
}

function wallAsUtc(w: WallTime): number {
  return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second)
}

function sameWall(a: WallTime, b: WallTime): boolean {
  return a.year === b.year && a.month === b.month && a.day === b.day &&
    a.hour === b.hour && a.minute === b.minute && a.second === b.second
}

function normalize(w: WallTime): void {
  const date = new Date(wallAsUtc(w))
  w.year = date.getUTCFullYear()
  w.month = date.getUTCMonth() + 1
  w.day = date.getUTCDate()
  w.hour = date.getUTCHours()
  w.minute = date.getUTCMinutes()
  w.second = date.getUTCSeconds()
  w.weekday = date.getUTCDay()
}

function wallToEpoch(w: WallTime, formatter: Intl.DateTimeFormat): number | null {
  let guess = wallAsUtc(w)
  for (let i = 0; i < 4; i += 1) {
    const actual = zoned(new Date(guess), formatter)
    const delta = wallAsUtc(w) - wallAsUtc(actual)
    if (Math.abs(delta) < 1000) break
    guess += delta
  }
  return sameWall(zoned(new Date(guess), formatter), w) ? guess : null
}

function offsetOf(date: Date, formatter: Intl.DateTimeFormat): string {
  const part = formatter.formatToParts(date).find((item) => item.type === 'timeZoneName')?.value ?? 'GMT'
  return part === 'GMT' ? 'UTC' : part.replace('GMT', 'UTC')
}

function makeCtx(w: WallTime): CalendarCtx {
  const daysInMonth = new Date(Date.UTC(w.year, w.month, 0)).getUTCDate()
  const weekdayOf = (day: number) => new Date(Date.UTC(w.year, w.month - 1, day)).getUTCDay()
  const nearestWeekday = (day: number): number => {
    if (day < 1 || day > daysInMonth) return Math.min(Math.max(day, 1), daysInMonth)
    const weekday = weekdayOf(day)
    if (weekday === 6) return day === 1 ? 3 : day - 1
    if (weekday === 0) return day === daysInMonth ? day - 2 : day + 1
    return day
  }
  let lastWeekday = daysInMonth
  while (weekdayOf(lastWeekday) === 0 || weekdayOf(lastWeekday) === 6) lastWeekday -= 1
  return { daysInMonth, nearestWeekday, lastWeekday }
}

function matchesItems(
  items: FieldItem[],
  key: FieldKey,
  value: number,
  dialect: CronDoc['dialect'],
  w: WallTime,
  ctx: CalendarCtx,
): boolean {
  const spec = DIALECTS[dialect]
  const isDow = key === 'dow'
  const base = spec.weekdayBase
  const aliasSunday = isDow && base === 'sun0' && w.weekday === 0
  const testValue = isDow ? fromWeekday0(w.weekday, base) : value

  for (const item of items) {
    switch (item.kind) {
      case 'any':
        return true
      case 'value':
        if (item.value === testValue || (aliasSunday && item.value === 7)) return true
        break
      case 'range':
        if (
          (testValue >= item.from && testValue <= item.to) ||
          (aliasSunday && item.from <= 7 && item.to >= 7)
        ) return true
        break
      case 'step': {
        const hit = testValue >= item.from && testValue <= item.to &&
          (testValue - item.from) % item.every === 0
        const aliasHit = aliasSunday && 7 >= item.from && 7 <= item.to &&
          (7 - item.from) % item.every === 0
        if (hit || aliasHit) return true
        break
      }
      case 'last':
        if (w.day === ctx.daysInMonth) return true
        break
      case 'lastOffset':
        if (w.day === ctx.daysInMonth - item.offset) return true
        break
      case 'weekday':
        if (w.day === ctx.nearestWeekday(item.day)) return true
        break
      case 'lastWeekday':
        if (w.day === ctx.lastWeekday) return true
        break
      case 'lastDow':
        if (toWeekday0(item.dow, base) === w.weekday && w.day + 7 > ctx.daysInMonth) return true
        break
      case 'nthDow':
        if (toWeekday0(item.dow, base) === w.weekday && Math.floor((w.day - 1) / 7) + 1 === item.n) return true
        break
      case 'raw':
        break
    }
  }
  return false
}

function fieldValue(key: FieldKey, w: WallTime): number {
  switch (key) {
    case 'second': return w.second
    case 'minute': return w.minute
    case 'hour': return w.hour
    case 'dom': return w.day
    case 'month': return w.month
    case 'dow': return w.weekday
    case 'year': return w.year
  }
}

function matchField(doc: CronDoc, key: FieldKey, w: WallTime, ctx: CalendarCtx): boolean {
  const model = doc.fields[key]
  if (!model) return true
  return matchesItems(model.items, key, fieldValue(key, w), doc.dialect, w, ctx)
}

function matchDay(doc: CronDoc, w: WallTime, ctx: CalendarCtx): boolean {
  const dom = doc.fields.dom
  const dow = doc.fields.dow
  const domMatch = dom ? matchesItems(dom.items, 'dom', w.day, doc.dialect, w, ctx) : true
  const dowMatch = dow
    ? matchesItems(dow.items, 'dow', fromWeekday0(w.weekday, DIALECTS[doc.dialect].weekdayBase), doc.dialect, w, ctx)
    : true
  const domRestricted = !!dom && !(dom.items.length === 1 && dom.items[0].kind === 'any')
  const dowRestricted = !!dow && !(dow.items.length === 1 && dow.items[0].kind === 'any')

  if (DIALECTS[doc.dialect].dayRule === 'exclusive') return domMatch && dowMatch
  if (domRestricted && dowRestricted) return domMatch || dowMatch
  if (domRestricted) return domMatch
  if (dowRestricted) return dowMatch
  return true
}

function relativeTime(epoch: number, nowMs: number): string {
  const minutes = Math.max(0, Math.floor((epoch - nowMs) / 60000))
  if (minutes < 1) return '不到 1 分钟'
  if (minutes < 60) return `还有 ${minutes} 分钟`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `还有 ${hours} 小时 ${minutes % 60} 分钟`
  const days = Math.floor(hours / 24)
  return `还有 ${days} 天 ${hours % 24} 小时`
}

export function formatWall(w: WallTime, withSeconds = false): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  const base = `${w.year}-${pad(w.month)}-${pad(w.day)} ${pad(w.hour)}:${pad(w.minute)}`
  return withSeconds ? `${base}:${pad(w.second)}` : base
}

/** 按字段跳跃求未来 N 次理论触发时刻；带 IANA 时区与 DST 标记。 */
export function preview(doc: CronDoc, count = 10, now: Date = new Date()): PreviewResult {
  const issues = validate(doc)
  if (hasErrors(issues)) return { items: [], reason: '表达式存在错误，修正后再显示未来执行时间' }

  const spec = DIALECTS[doc.dialect]
  const timezone = spec.fixedTimezone ?? doc.timezone
  let formatter: Intl.DateTimeFormat
  let offsetFormatter: Intl.DateTimeFormat
  try {
    formatter = buildFormatter(timezone)
    offsetFormatter = new Intl.DateTimeFormat('en-US', { timeZone: timezone, timeZoneName: 'longOffset' })
  } catch {
    return { items: [], reason: `时区 ${timezone} 无效，请重新选择` }
  }

  const hasSeconds = spec.fields.includes('second')
  const start = zoned(now, formatter)
  if (hasSeconds) start.second += 1
  else {
    start.minute += 1
    start.second = 0
  }
  normalize(start)

  const horizon = wallAsUtc(start) + 366 * 86400 * 1000
  const items: PreviewItem[] = []
  const w: WallTime = { ...start }
  let iterations = 0

  const advance = () => {
    if (hasSeconds) w.second += 1
    else {
      w.minute += 1
      w.second = 0
    }
    normalize(w)
  }

  while (items.length < count && iterations < 20000 && wallAsUtc(w) <= horizon) {
    iterations += 1
    const ctx = makeCtx(w)
    const checks: Record<'year' | 'month' | 'hour' | 'minute' | 'second', boolean> = {
      year: matchField(doc, 'year', w, ctx),
      month: matchField(doc, 'month', w, ctx),
      hour: matchField(doc, 'hour', w, ctx),
      minute: matchField(doc, 'minute', w, ctx),
      second: hasSeconds ? matchField(doc, 'second', w, ctx) : true,
    }
    const dayMatch = matchDay(doc, w, ctx)

    if (Object.values(checks).every(Boolean) && dayMatch) {
      const epoch = wallToEpoch(w, formatter)
      let dst: PreviewItem['dst'] = null
      if (epoch === null) dst = 'skipped'
      else {
        const baseOffset = offsetOf(new Date(epoch), offsetFormatter)
        for (const shift of [-3600000, 3600000]) {
          const alternative = new Date(epoch + shift)
          if (
            sameWall(zoned(alternative, formatter), w) &&
            offsetOf(alternative, offsetFormatter) !== baseOffset
          ) {
            dst = 'repeated'
            break
          }
        }
      }
      const displayEpoch = epoch ?? wallAsUtc(w)
      items.push({
        epoch: displayEpoch,
        wall: { ...w },
        offset: offsetOf(new Date(displayEpoch), offsetFormatter),
        dst,
        relative: relativeTime(displayEpoch, now.getTime()),
        weekdayLabel: WEEKDAY_LABELS[w.weekday],
      })
      advance()
      continue
    }

    if (!checks.year) {
      w.year += 1
      w.month = 1
      w.day = 1
      w.hour = 0
      w.minute = 0
      w.second = 0
    } else if (!checks.month) {
      w.month += 1
      w.day = 1
      w.hour = 0
      w.minute = 0
      w.second = 0
    } else if (!dayMatch) {
      w.day += 1
      w.hour = 0
      w.minute = 0
      w.second = 0
    } else if (!checks.hour) {
      w.hour += 1
      w.minute = 0
      w.second = 0
    } else if (!checks.minute) {
      w.minute += 1
      w.second = 0
    } else if (!checks.second) {
      w.second += 1
    } else {
      advance()
    }
    normalize(w)
  }

  if (!items.length) {
    return { items: [], reason: '未来 366 天内没有匹配的执行时刻（日期可能不存在，或年字段已过期）' }
  }
  return { items }
}
