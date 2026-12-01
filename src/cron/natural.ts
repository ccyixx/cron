import type { Dialect, FieldKey, Issue } from './types'
import { DIALECTS, WEEKDAY_LABELS, fromWeekday0 } from './dialects'
import { parseExpression } from './parse'
import { valuesToSegment } from './serialize'
import { validate } from './validate'
import { describe } from './describe'
import { formatWall, preview } from './preview'

/* ------------------------------------------------------------------ *
 * 一句话生成 Cron —— 纯规则解析器
 * 管线：normalize → tokenize → fillSlots → applyDefaults
 *      → classifyIntent → generateExpression → selfCheck
 * 零运行时依赖、不联网、不自动覆盖用户当前表达式。
 * ------------------------------------------------------------------ */

export interface GenerationContext {
  dialect: Dialect
  timezone: string
  now: Date
}

export interface TimePoint {
  hour: number
  minute: number
  second?: number
}

export type IntervalUnit = 'second' | 'minute' | 'hour'
export type NaturalStatus = 'ok' | 'ambiguous' | 'unsupported' | 'error'

export type TimeIntent =
  | { kind: 'interval'; unit: IntervalUnit; every: number; from?: number; anchorMinute?: number }
  | { kind: 'daily'; at: TimePoint }
  | { kind: 'weekly'; weekdays: number[]; at: TimePoint }
  | {
      kind: 'monthly'
      days: number[] | 'last' | 'lastWeekday' | 'lastDow' | 'nthWeekday'
      nth?: number
      weekday?: number
      at: TimePoint
    }
  | { kind: 'yearly'; month: number | number[]; day: number; at: TimePoint; year?: number }
  | { kind: 'range'; hours: [number, number]; everyMinutes: number; weekdays?: number[] }
  | { kind: 'unsupported'; reason: string }

/** weekdays 统一用 weekday0（0=周日 … 6=周六）。 */
export interface TimeSlots {
  at?: TimePoint
  weekdays?: number[]
  days?: number[]
  months?: number[]
  year?: number
  every?: number
  unit?: IntervalUnit
  hourRange?: [number, number]
  period?: 'am' | 'pm'
  date?: { month: number; day: number; year?: number }
  /* 以下为内部槽位，用于把 tokenize 的结果无损交给 classifyIntent。 */
  cycle?: 'daily' | 'weekly' | 'monthly' | 'yearly' | 'quarter'
  special?: 'lastDay' | 'lastWeekday' | 'lastDow' | 'nthDow'
  specialWeekday?: number
  nth?: number
  hourlyAt?: number
  anchorMinute?: number
  rangeEveryMinutes?: number
  absoluteYear?: number
  unsupportedInterval?: string
  minuteImplicit?: boolean
  explicitTime?: boolean
}

export interface NaturalCandidate {
  label: string
  intent: TimeIntent
  expression: string
  reason: string
  /** 非当前方言生成的候选，应用前需要先切换方言。 */
  dialect?: Dialect
  warnings?: string[]
}

export interface MatchedFragment {
  start: number
  end: number
  kind: string
}

export interface NaturalParseResult {
  status: NaturalStatus
  intent?: TimeIntent
  slots: Partial<TimeSlots>
  expression?: string
  candidates?: NaturalCandidate[]
  assumptions: string[]
  warnings: string[]
  suggestions: string[]
  matched: MatchedFragment[]
  description?: string
  nextRuns?: string[]
  normalized?: string
  ignored: string[]
  /** 存在校验错误、永不触发或无未来执行时刻时禁止应用。 */
  canApply: boolean
}

export class NaturalUnsupportedError extends Error {
  readonly suggestions: string[]

  constructor(reason: string, suggestions: string[] = []) {
    super(reason)
    this.name = 'NaturalUnsupportedError'
    this.suggestions = suggestions
  }
}

export const NATURAL_EXAMPLES = [
  '每天 9 点',
  '每周一到周五 9:30',
  '每 5 分钟',
  '每小时',
  '工作日 9 点',
  '每周末 10 点',
  '每月 1 号 0 点',
  '9 点到 18 点每 30 分，工作日',
  '下午 3 点',
  '每年 1 月 1 日 0 点',
]

export const WEEKDAY_OPTIONS = [1, 2, 3, 4, 5, 6, 0].map((value) => ({
  value,
  label: WEEKDAY_LABELS[value],
}))

/* ---------------------------- normalize ---------------------------- */

const CN_DIGITS: Record<string, number> = {
  零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4,
  五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
}

function digitOf(text: string): number | null {
  if (/^\d+$/.test(text)) return Number(text)
  if (text.length === 1) return CN_DIGITS[text] ?? null
  let result = 0
  for (const char of text) {
    const digit = CN_DIGITS[char]
    if (digit === undefined) return null
    result = result * 10 + digit
  }
  return result
}

/** 十 / 十一 / 二十三 / 廿三 / 三十 这类口语数字。 */
export function chineseNumber(text: string): number | null {
  const index = text.search(/[十廿卅]/)
  if (index < 0) return digitOf(text)
  const char = text[index]
  const before = text.slice(0, index) ? digitOf(text.slice(0, index)) : 1
  const after = text.slice(index + 1) ? digitOf(text.slice(index + 1)) : 0
  if (before === null || after === null) return null
  if (char === '十') return before * 10 + after
  return (char === '廿' ? 20 : 30) + after
}

function toHalfWidth(text: string): string {
  return text
    .replace(/[\uFF01-\uFF5E]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, ' ')
    .replace(/[，、；]/g, ',')
    .replace(/：/g, ':')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/～/g, '~')
}

export function normalize(input: string): string {
  let text = toHalfWidth(input.trim())
  text = text.replace(/([零〇一二两三四五六七八九十廿卅]+)(?=[点时:分秒号日月刻半钟小])/g, (match) => {
    const value = chineseNumber(match)
    return value === null ? match : String(value)
  })
  text = text
    .replace(/(\d)\s*点半/g, '$1点30')
    .replace(/(\d)\s*点1刻/g, '$1点15')
    .replace(/(\d)\s*点3刻/g, '$1点45')
    .replace(/(\d)\s*时/g, '$1点')
    .replace(/号/g, '日')

  // 「上午8点到下午6点」先把 12 小时制折算成 24 小时制，
  // 否则时段词会把区间拆成两个互不相干的时刻，最终只取到最后一个。
  text = text.replace(/(下午|傍晚|晚上|中午|正午)\s*(\d{1,2})\s*点/g, (_match, phase: string, raw: string) => {
    const value = Number(raw)
    const hour = /中午|正午/.test(phase) ? 12 : value < 12 ? value + 12 : value
    return `${hour}点`
  })
  text = text.replace(/(上午|早上|早晨|清晨|凌晨)\s*(\d{1,2})\s*点/g, (_match, _phase: string, raw: string) =>
    `${Number(raw)}点`,
  )

  return text.replace(/\s+/g, ' ').trim()
}

/* ----------------------------- tokenize ---------------------------- */

interface TokenBase {
  start: number
  end: number
  text: string
}

export type NaturalToken =
  | (TokenBase & { kind: 'reject' })
  | (TokenBase & { kind: 'absolute-date'; year: number; month: number; day: number })
  | (TokenBase & { kind: 'month-day'; month: number; day: number })
  | (TokenBase & { kind: 'month'; month: number })
  | (TokenBase & { kind: 'dom'; day: number })
  | (TokenBase & { kind: 'last-day' })
  | (TokenBase & { kind: 'last-weekday' })
  | (TokenBase & { kind: 'last-dow'; weekday: number })
  | (TokenBase & { kind: 'nth-dow'; weekday: number; nth: number })
  | (TokenBase & { kind: 'weekday'; weekdays: number[] })
  | (TokenBase & { kind: 'cycle'; cycle: 'daily' | 'weekly' | 'monthly' | 'yearly' | 'quarter' })
  | (TokenBase & { kind: 'interval'; every: number; unit: IntervalUnit | 'day' | 'week' | 'month' })
  | (TokenBase & { kind: 'hourly-at'; minute: number })
  | (TokenBase & { kind: 'hour-range'; from: number; to: number })
  | (TokenBase & { kind: 'time'; hour: number; minute?: number })
  | (TokenBase & { kind: 'period'; phase: 'am' | 'pm' | 'noon' | 'midnight' | 'dawn' })

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
type TokenPayload = DistributiveOmit<NaturalToken, keyof TokenBase>

interface Rule {
  pattern: RegExp
  parse: (match: RegExpMatchArray) => TokenPayload | null
}

const WEEKDAY_CHARS: Record<string, number> = {
  日: 0, 天: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6,
  '0': 0, '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 0,
}

function weekdayOf(char: string): number {
  return WEEKDAY_CHARS[char] ?? 1
}

function weekdayRange(from: number, to: number): number[] {
  const result: number[] = []
  let cursor = from
  for (let i = 0; i < 7; i += 1) {
    result.push(cursor)
    if (cursor === to) return [...new Set(result)]
    cursor = (cursor + 1) % 7
  }
  return [...new Set([from, to])]
}

function cycleOf(word: string): 'daily' | 'weekly' | 'monthly' | 'yearly' | 'quarter' {
  if (/每天|每日|天天/.test(word)) return 'daily'
  if (/每星期|每礼拜|每周/.test(word)) return 'weekly'
  if (/每月/.test(word)) return 'monthly'
  if (/每年/.test(word)) return 'yearly'
  return 'quarter'
}

function phaseOf(word: string): 'am' | 'pm' | 'noon' | 'midnight' | 'dawn' {
  if (/下午|傍晚|晚上/.test(word)) return 'pm'
  if (/中午|正午/.test(word)) return 'noon'
  if (/半夜|午夜|零点/.test(word)) return 'midnight'
  if (/凌晨/.test(word)) return 'dawn'
  return 'am'
}

function intervalPayload(raw: string, word: string): TokenPayload | null {
  let every: number
  if (raw === '半') every = 30
  else if (raw === '一刻') every = 15
  else every = Number(raw)
  if (!Number.isFinite(every) || every < 1 || every > 59) return null

  let unit: IntervalUnit | 'day' | 'week' | 'month'
  if (/^(秒钟|秒)$/.test(word)) unit = 'second'
  else if (/^(分钟|分)$/.test(word)) unit = 'minute'
  else if (/^(小时|钟头)$/.test(word)) unit = 'hour'
  else if (/^(天|日)$/.test(word)) unit = 'day'
  else if (/^(周|星期)$/.test(word)) unit = 'week'
  else unit = 'month'
  if (raw === '半' || raw === '一刻') unit = 'minute'
  return { kind: 'interval', every, unit }
}

const RULES: Rule[] = [
  {
    pattern: /(明天|后天|大后天|昨天|今日|今天|今晚|明早|明晚|下周[一二三四五六日天1-7]?|下个?周|下个?星期|下个?月|未来|刚才|刚刚|立刻|立即|马上|现在|\d+\s*(?:分钟|小时|天|周|个月|年)\s*(?:之)?后|只(?:跑|执行|触发|运行)?一?次|仅一次|一次性|仅此一次|只跑一次|随机|不定时)/g,
    parse: () => ({ kind: 'reject' }),
  },
  {
    pattern: /(20\d{2})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?/g,
    parse: (m) => ({ kind: 'absolute-date', year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) }),
  },
  {
    pattern: /(\d{1,2})\s*月\s*(\d{1,2})\s*日/g,
    parse: (m) => ({ kind: 'month-day', month: Number(m[1]), day: Number(m[2]) }),
  },
  {
    pattern: /最后\s*(?:一|1)\s*个\s*(?:周|星期|礼拜)\s*([一二三四五六日天1-7])/g,
    parse: (m) => ({ kind: 'last-dow', weekday: weekdayOf(m[1]) }),
  },
  {
    pattern: /第\s*([一二三四五1-5])\s*个\s*(?:周|星期|礼拜)\s*([一二三四五六日天1-7])/g,
    parse: (m) => ({ kind: 'nth-dow', weekday: weekdayOf(m[2]), nth: chineseNumber(m[1]) ?? 3 }),
  },
  {
    pattern: /(?:每月)?最后一天|月底|月末|最后一个工作日/g,
    parse: (m) => (/工作日/.test(m[0]) ? { kind: 'last-weekday' } : { kind: 'last-day' }),
  },
  {
    pattern: /每\s*小时\s*的?\s*第?\s*(\d{1,2})\s*分/g,
    parse: (m) => ({ kind: 'hourly-at', minute: Number(m[1]) }),
  },
  {
    pattern: /(\d{1,2})\s*点?\s*(?:到|至|—|~|-)\s*(上午|下午|早上|傍晚|晚上|中午|正午|凌晨)?\s*(\d{1,2})\s*点?/g,
    parse: (m) => {
      const phase = m[2] ?? ''
      let to = Number(m[3])
      if (/下午|傍晚|晚上/.test(phase) && to < 12) to += 12
      else if (/中午|正午/.test(phase)) to = 12
      return { kind: 'hour-range', from: Number(m[1]), to }
    },
  },
  {
    pattern: /每\s*(?:隔\s*)?(\d+|半|一刻)\s*(秒钟|秒|分钟|分|小时|钟头|天|日|周|星期|个月|月)/g,
    parse: (m) => intervalPayload(m[1], m[2]),
  },
  {
    pattern: /每\s*(?:隔\s*)?(秒钟|秒|分钟|小时|钟头)(?![\d半])/g,
    parse: (m) => {
      const unit: IntervalUnit = /^(秒钟|秒)$/.test(m[1]) ? 'second' : /^(分钟)$/.test(m[1]) ? 'minute' : 'hour'
      return { kind: 'interval', every: 1, unit }
    },
  },
  {
    pattern: /(?:每)?季度(?:首日)?/g,
    parse: () => ({ kind: 'cycle', cycle: 'quarter' }),
  },
  {
    pattern: /(?:周|星期|礼拜)\s*([一二三四五六日天1-7])\s*(?:到|至|~|-)\s*(?:周|星期|礼拜)?\s*([一二三四五六日天1-7])/g,
    parse: (m) => ({ kind: 'weekday', weekdays: weekdayRange(weekdayOf(m[1]), weekdayOf(m[2])) }),
  },
  {
    pattern: /(?:每个?)?(?:周\s*末|双休日|工作日|上班日)/g,
    parse: (m) => ({ kind: 'weekday', weekdays: /末|双休/.test(m[0]) ? [0, 6] : [1, 2, 3, 4, 5] }),
  },
  {
    pattern: /(?:周|星期|礼拜)\s*([一二三四五六日天1-7])/g,
    parse: (m) => ({ kind: 'weekday', weekdays: [weekdayOf(m[1])] }),
  },
  {
    pattern: /(每天|每日|天天|每星期|每礼拜|每周|每月|每个月|每年|每季度)/g,
    parse: (m) => ({ kind: 'cycle', cycle: cycleOf(m[1]) }),
  },
  {
    pattern: /(\d{1,2})\s*月(?!\s*\d)/g,
    parse: (m) => ({ kind: 'month', month: Number(m[1]) }),
  },
  {
    pattern: /(\d{1,2})\s*日/g,
    parse: (m) => ({ kind: 'dom', day: Number(m[1]) }),
  },
  {
    pattern: /(?<!\d)(\d{1,2}):(\d{2})(?!\d)/g,
    parse: (m) => ({ kind: 'time', hour: Number(m[1]), minute: Number(m[2]) }),
  },
  {
    // 「9 点 30 分」：带「分」字才允许空格分隔
    pattern: /(?<!\d)(\d{1,2})\s*点\s*(\d{1,2})\s*分/g,
    parse: (m) => ({ kind: 'time', hour: Number(m[1]), minute: Number(m[2]) }),
  },
  {
    // 「9点30」：分钟紧跟「点」，避免把「9点 15点」吞成 9:15
    pattern: /(?<!\d)(\d{1,2})点(\d{1,2})(?!\s*点)/g,
    parse: (m) => ({ kind: 'time', hour: Number(m[1]), minute: Number(m[2]) }),
  },
  {
    pattern: /(?<!\d)(\d{1,2})\s*点(?!\d)/g,
    parse: (m) => ({ kind: 'time', hour: Number(m[1]) }),
  },
  {
    pattern: /(上午|早上|早晨|清晨|下午|傍晚|晚上|中午|正午|半夜|午夜|凌晨|零点)/g,
    parse: (m) => ({ kind: 'period', phase: phaseOf(m[1]) }),
  },
]

export function tokenize(text: string): { tokens: NaturalToken[]; ignored: string[] } {
  const occupied = new Array<boolean>(text.length).fill(false)
  const tokens: NaturalToken[] = []

  for (const rule of RULES) {
    for (const match of text.matchAll(rule.pattern)) {
      const start = match.index ?? 0
      const end = start + match[0].length
      if (end <= start || occupied.slice(start, end).some(Boolean)) continue
      const payload = rule.parse(match)
      if (!payload) continue
      for (let i = start; i < end; i += 1) occupied[i] = true
      tokens.push({ ...payload, start, end, text: match[0] } as NaturalToken)
    }
  }
  tokens.sort((a, b) => a.start - b.start)

  const segments: string[] = []
  let buffer = ''
  for (let i = 0; i < text.length; i += 1) {
    if (occupied[i]) {
      if (buffer.trim()) segments.push(buffer)
      buffer = ''
    } else {
      buffer += text[i]
    }
  }
  if (buffer.trim()) segments.push(buffer)
  const ignored = segments
    .map((segment) => segment.replace(/[\s,，、。.；;:：!！?？~～—\-()（）]/g, '').trim())
    .filter((segment) => segment.length >= 2)

  return { tokens, ignored }
}

/* ------------------------- slots / defaults ------------------------ */

export function fillSlots(tokens: NaturalToken[]): TimeSlots {
  const slots: TimeSlots = {}
  const weekdays: number[] = []
  const days: number[] = []
  const months: number[] = []
  let timeToken: { hour: number; minute?: number } | undefined
  let phase: 'am' | 'pm' | 'noon' | 'midnight' | 'dawn' | undefined

  for (const token of tokens) {
    switch (token.kind) {
      case 'reject':
        break
      case 'absolute-date':
        slots.date = { month: token.month, day: token.day, year: token.year }
        slots.absoluteYear = token.year
        break
      case 'month-day':
        slots.date = { month: token.month, day: token.day }
        break
      case 'month':
        months.push(token.month)
        break
      case 'dom':
        days.push(token.day)
        break
      case 'last-day':
        slots.special = 'lastDay'
        break
      case 'last-weekday':
        slots.special = 'lastWeekday'
        break
      case 'last-dow':
        slots.special = 'lastDow'
        slots.specialWeekday = token.weekday
        break
      case 'nth-dow':
        slots.special = 'nthDow'
        slots.specialWeekday = token.weekday
        slots.nth = token.nth
        break
      case 'weekday':
        weekdays.push(...token.weekdays)
        break
      case 'cycle':
        slots.cycle = token.cycle
        break
      case 'interval':
        if (token.unit === 'day' || token.unit === 'week' || token.unit === 'month') {
          slots.unsupportedInterval = token.unit
        } else {
          slots.every = token.every
          slots.unit = token.unit
        }
        break
      case 'hourly-at':
        slots.hourlyAt = token.minute
        break
      case 'hour-range':
        slots.hourRange = [token.from, token.to]
        break
      case 'time':
        timeToken = { hour: token.hour, minute: token.minute }
        break
      case 'period':
        phase = token.phase
        break
    }
  }

  if (weekdays.length) slots.weekdays = [...new Set(weekdays)].sort((a, b) => a - b)
  if (days.length) slots.days = [...new Set(days)].sort((a, b) => a - b)
  if (months.length) slots.months = [...new Set(months)].sort((a, b) => a - b)
  slots.explicitTime = timeToken !== undefined

  if (timeToken) {
    let hour = timeToken.hour
    let minute = timeToken.minute ?? 0
    if (phase === 'pm' && hour < 12) hour += 12
    else if (phase === 'am' && hour === 12) hour = 0
    else if (phase === 'noon') { hour = 12; minute = 0 }
    else if (phase === 'midnight') { hour = 0; minute = 0 }
    else if (phase === 'dawn' && hour >= 12) hour -= 12
    slots.at = { hour, minute }
    slots.minuteImplicit = timeToken.minute === undefined
    if (phase === 'am' || phase === 'pm') slots.period = phase
  } else if (phase === 'noon') {
    slots.at = { hour: 12, minute: 0 }
  } else if (phase === 'midnight' || phase === 'dawn') {
    slots.at = { hour: 0, minute: 0 }
  }

  return slots
}

export function applyDefaults(
  slots: TimeSlots,
  context: GenerationContext,
): { slots: TimeSlots; assumptions: string[] } {
  const next: TimeSlots = { ...slots, at: slots.at ? { ...slots.at } : undefined }
  const assumptions: string[] = []
  const spec = DIALECTS[context.dialect]

  if (next.hourRange) {
    // 时段模式由起止小时与间隔决定，不存在「默认 09:00」这个假设。
    next.at = { hour: next.hourRange[0], minute: 0 }
    const hasInterval = next.rangeEveryMinutes !== undefined || (next.every && next.unit === 'minute')
    if (!hasInterval) assumptions.push('未写时段内的执行间隔，按每小时整点触发')
  } else if (!next.at) {
    const isSpecialDay = next.special !== undefined
    next.at = { hour: isSpecialDay ? 0 : 9, minute: 0 }
    assumptions.push(isSpecialDay ? '未写具体时刻，按 00:00（月末 / 特殊日场景）' : '未写具体时刻，默认 09:00')
  } else if (next.minuteImplicit) {
    assumptions.push('未写分钟，按整点 :00')
  }

  if (spec.fields.includes('second')) assumptions.push('秒字段按 0（整分 / 整点触发）')
  if (spec.fields.includes('year')) assumptions.push('年字段不限制')

  const hasRule = !!(next.every || next.hourlyAt !== undefined || next.hourRange || next.date ||
    next.special || next.weekdays?.length || next.days?.length || next.cycle)
  if (!hasRule) assumptions.push('未写重复方式，按每天')

  if (next.cycle === 'monthly' && !next.days?.length && !next.special && !next.date) {
    next.days = [1]
    assumptions.push('未写几号，默认每月 1 日')
  }
  if (next.cycle === 'yearly' && !next.date) {
    next.date = { month: 1, day: 1 }
    assumptions.push('未写月日，默认 1 月 1 日')
  }
  if (next.cycle === 'weekly' && !next.weekdays?.length) {
    next.weekdays = undefined
  }

  return { slots: next, assumptions }
}

/* ----------------------------- generate ---------------------------- */

function dowSegment(weekdays: number[], dialect: Dialect): string {
  const base = DIALECTS[dialect].weekdayBase
  return valuesToSegment(weekdays.map((weekday) => fromWeekday0(weekday, base)), 'dow', dialect)
}

function assemble(parts: Partial<Record<FieldKey, string>>, dialect: Dialect): string {
  const merged: Record<FieldKey, string> = {
    second: parts.second ?? '0',
    minute: parts.minute ?? '*',
    hour: parts.hour ?? '*',
    dom: parts.dom ?? '*',
    month: parts.month ?? '*',
    dow: parts.dow ?? '*',
    year: parts.year ?? '*',
  }
  if (DIALECTS[dialect].dayRule === 'exclusive') {
    const domRestricted = merged.dom !== '*' && merged.dom !== '?'
    const dowRestricted = merged.dow !== '*' && merged.dow !== '?'
    if (dowRestricted) merged.dom = '?'
    else if (domRestricted) merged.dow = '?'
    else { merged.dom = '*'; merged.dow = '?' }
  }
  return DIALECTS[dialect].fields.map((key) => merged[key]).join(' ')
}

function timeParts(at: TimePoint): Partial<Record<FieldKey, string>> {
  return {
    second: String(at.second ?? 0),
    minute: String(at.minute),
    hour: String(at.hour),
  }
}

function needsSpecial(intent: TimeIntent, char: 'L' | '#'): boolean {
  if (intent.kind !== 'monthly' || typeof intent.days !== 'string') return false
  if (char === 'L') return intent.days === 'last' || intent.days === 'lastWeekday' || intent.days === 'lastDow'
  return intent.days === 'nthWeekday'
}

/**
 * 「到 N 点」包含 N 点整点，小时字段直接取闭区间 [from, N]。
 * 24 点等于次日 0 点，单条 cron 无法在同一天内表达，退到 23 点并提示另建规则。
 */
function rangeBounds(range: [number, number]): { hours: [number, number]; nextDay: boolean } {
  const [from, to] = range
  return { hours: [from, Math.min(to, 23)], nextDay: to > 23 }
}

export function generateExpression(intent: TimeIntent, context: GenerationContext): string {
  if (intent.kind === 'unsupported') throw new NaturalUnsupportedError(intent.reason)
  const spec = DIALECTS[context.dialect]

  if (intent.kind === 'interval' && intent.unit === 'second' && !spec.fields.includes('second')) {
    throw new NaturalUnsupportedError(
      `${spec.short} 没有秒字段，无法表达每 ${intent.every} 秒`,
      [
        '切换到 Spring @Scheduled 或 Quartz CronTrigger（含秒字段）',
        'AWS EventBridge 最小粒度为 1 分钟，不支持秒级表达式',
      ],
    )
  }
  if (needsSpecial(intent, 'L') && !spec.extras.includes('L')) {
    throw new NaturalUnsupportedError(
      `${spec.short} 不支持 L / W 语法，无法精确表达月末或最后一个星期几`,
      ['切换到 Spring @Scheduled、Quartz 或 AWS 方言', '或用 28-31 日近似（不精确）'],
    )
  }
  if (needsSpecial(intent, '#') && !spec.extras.includes('#')) {
    throw new NaturalUnsupportedError(
      `${spec.short} 不支持 # 语法，无法表达「第 N 个星期几」`,
      ['切换到 Spring @Scheduled、Quartz 或 AWS 方言'],
    )
  }

  const parts: Partial<Record<FieldKey, string>> = {}
  switch (intent.kind) {
    case 'interval': {
      if (intent.unit === 'second') parts.second = `*/${intent.every}`
      else if (intent.unit === 'minute') parts.minute = `*/${intent.every}`
      else {
        parts.minute = String(intent.anchorMinute ?? 0)
        parts.hour = intent.every === 1
          ? '*'
          : intent.from !== undefined ? `${intent.from}/${intent.every}` : `*/${intent.every}`
      }
      break
    }
    case 'daily':
      Object.assign(parts, timeParts(intent.at))
      break
    case 'weekly':
      Object.assign(parts, timeParts(intent.at))
      parts.dow = dowSegment(intent.weekdays, context.dialect)
      break
    case 'monthly': {
      Object.assign(parts, timeParts(intent.at))
      if (Array.isArray(intent.days)) {
        parts.dom = valuesToSegment(intent.days, 'dom', context.dialect)
      } else if (intent.days === 'last') {
        parts.dom = 'L'
      } else if (intent.days === 'lastWeekday') {
        parts.dom = 'LW'
      } else if (intent.days === 'lastDow') {
        parts.dow = `${fromWeekday0(intent.weekday ?? 5, spec.weekdayBase)}L`
      } else {
        parts.dow = `${fromWeekday0(intent.weekday ?? 1, spec.weekdayBase)}#${intent.nth ?? 3}`
      }
      break
    }
    case 'yearly': {
      Object.assign(parts, timeParts(intent.at))
      parts.month = Array.isArray(intent.month)
        ? valuesToSegment(intent.month, 'month', context.dialect)
        : String(intent.month)
      parts.dom = String(intent.day)
      break
    }
    case 'range': {
      parts.minute = intent.everyMinutes >= 60 ? '0' : `*/${intent.everyMinutes}`
      parts.hour = intent.hours[0] === intent.hours[1]
        ? String(intent.hours[0])
        : `${intent.hours[0]}-${intent.hours[1]}`
      if (intent.weekdays?.length) parts.dow = dowSegment(intent.weekdays, context.dialect)
      break
    }
  }
  return assemble(parts, context.dialect)
}

/* ----------------------------- classify ---------------------------- */

export type Classification =
  | { kind: 'intent'; intent: TimeIntent; warnings: string[]; suggestions: string[] }
  | { kind: 'ambiguous'; candidates: NaturalCandidate[] }
  | { kind: 'error'; reason: string }
  | { kind: 'unsupported'; reason: string; suggestions: string[] }

function specialIntent(slots: TimeSlots, at: TimePoint): TimeIntent {
  switch (slots.special) {
    case 'lastDay': return { kind: 'monthly', days: 'last', at }
    case 'lastWeekday': return { kind: 'monthly', days: 'lastWeekday', at }
    case 'lastDow': return { kind: 'monthly', days: 'lastDow', weekday: slots.specialWeekday, at }
    default: return { kind: 'monthly', days: 'nthWeekday', weekday: slots.specialWeekday, nth: slots.nth ?? 3, at }
  }
}

export function classifyIntent(slots: TimeSlots, context: GenerationContext): Classification {
  const at = slots.at ?? { hour: 9, minute: 0 }
  const warnings: string[] = []
  const suggestions: string[] = []
  const pad = (value: number) => String(value).padStart(2, '0')

  if (slots.unsupportedInterval) {
    return {
      kind: 'unsupported',
      reason: `cron 的步长只在单个字段内生效，没有跨天 / 跨月均匀「每 ${slots.every ?? 1} ${slots.unsupportedInterval}」的原生表达`,
      suggestions: ['改用「每隔 N 分钟 / 每隔 N 小时」这类字段内步长', '或由调度器维护固定间隔（rate）任务'],
    }
  }

  if (slots.special) {
    return { kind: 'intent', intent: specialIntent(slots, at), warnings, suggestions }
  }

  if (slots.hourlyAt !== undefined) {
    return {
      kind: 'intent',
      intent: { kind: 'interval', unit: 'hour', every: 1, anchorMinute: slots.hourlyAt },
      warnings: [`按每小时的第 ${slots.hourlyAt} 分触发，不是「每小时零 ${slots.hourlyAt} 分」`],
      suggestions,
    }
  }

  if (slots.hourRange) {
    const [from, rawTo] = slots.hourRange
    if (rawTo <= from) {
      return { kind: 'error', reason: '跨天时段（如 22 点到 2 点）暂不支持，请拆成两个规则' }
    }
    if (from < 0 || from > 23 || rawTo < 1 || rawTo > 24) {
      return { kind: 'error', reason: '开始时刻需在 0-23 点、结束时刻需在 1-24 点之间' }
    }
    const { hours, nextDay } = rangeBounds(slots.hourRange)
    const everyMinutes = slots.rangeEveryMinutes
      ?? (slots.every && slots.unit === 'minute' ? slots.every : 60)
    const lastMinute = everyMinutes < 60 ? Math.floor(59 / everyMinutes) * everyMinutes : 0
    const lastRun = `${pad(hours[1])}:${pad(lastMinute)}`
    if (nextDay) {
      warnings.push('24 点即次日 0 点，单条 cron 无法在同一天内表达：小时字段到 23 点为止，次日 0 点请另建一条规则')
    } else if (everyMinutes < 60) {
      warnings.push(
        `${rawTo} 点整点包含在内：小时字段为 ${pad(hours[0])}-${pad(hours[1])}，每 ${everyMinutes} 分钟一次；` +
        `${rawTo} 点这一小时内也按间隔触发，最后一次为 ${lastRun}`,
      )
      suggestions.push(`如需严格停在 ${pad(rawTo)}:00，请拆成两条规则或改用「每小时整点」`)
    } else {
      warnings.push(
        `${rawTo} 点整点包含在内：小时字段为 ${pad(hours[0])}-${pad(hours[1])}，每小时整点触发，最后一次为 ${lastRun}`,
      )
    }
    if (slots.explicitTime) warnings.push('时段模式已忽略单独写出的时刻，起止以区间为准')
    suggestions.push('可在「下拉设置」里调整起止时刻、执行间隔与限定星期')
    return {
      kind: 'intent',
      intent: { kind: 'range', hours, everyMinutes, weekdays: slots.weekdays },
      warnings,
      suggestions,
    }
  }

  if (slots.every && slots.unit) {
    const every = slots.every
    const unit = slots.unit
    if (every > 59 || every < 1) {
      return { kind: 'error', reason: '间隔步长需在 1-59 之间' }
    }
    if (unit === 'hour' && every > 1) {
      const hours = Array.from({ length: Math.ceil(24 / every) }, (_, i) => i * every).join('、')
      warnings.push(`小时字段步长不跨天：实际为每天 ${hours} 点`)
    }
    if (slots.explicitTime) warnings.push('已忽略输入中的具体时刻，按固定间隔生成')
    return {
      kind: 'intent',
      intent: {
        kind: 'interval',
        unit,
        every,
        anchorMinute: unit === 'hour' ? at.minute : undefined,
      },
      warnings,
      suggestions,
    }
  }

  if (slots.date) {
    const month = slots.months?.length ? slots.months : slots.date.month
    const monthText = Array.isArray(month) ? `${month.join('、')} 月` : `${month} 月`
    warnings.push(
      `cron 只表达周期性规则：已按每年 ${monthText} ${slots.date.day} 日 ${pad(at.hour)}:${pad(at.minute)} 重复生成，不会只执行一次`,
    )
    if (slots.absoluteYear) {
      warnings.push(`输入中的年份 ${slots.absoluteYear} 未写入表达式；如需限定年份，可在 Quartz / AWS 的年字段手动填写`)
    }
    suggestions.push('一次性任务请使用 at 命令或调度器的一次性触发器，不要用 cron')
    return {
      kind: 'intent',
      intent: { kind: 'yearly', month, day: slots.date.day, at, year: slots.absoluteYear },
      warnings,
      suggestions,
    }
  }

  if (slots.cycle === 'quarter') {
    suggestions.push('季度按 1、4、7、10 月的 1 日展开，可继续在字段编辑器里微调')
    return { kind: 'intent', intent: { kind: 'yearly', month: [1, 4, 7, 10], day: 1, at }, warnings, suggestions }
  }

  if (slots.days?.length) {
    return { kind: 'intent', intent: { kind: 'monthly', days: slots.days, at }, warnings, suggestions }
  }

  if (slots.weekdays?.length) {
    return { kind: 'intent', intent: { kind: 'weekly', weekdays: slots.weekdays, at }, warnings, suggestions }
  }

  if (slots.cycle === 'weekly') {
    const candidates: NaturalCandidate[] = []
    const options: Array<{ label: string; intent: TimeIntent; reason: string }> = [
      { label: '每周一 09:00', intent: { kind: 'weekly', weekdays: [1], at }, reason: '「每周」默认取每周一，最保守的周期规则' },
      { label: '工作日 09:00', intent: { kind: 'weekly', weekdays: [1, 2, 3, 4, 5], at }, reason: '如果实际是上班日执行，用周一至周五' },
      { label: '每天 09:00', intent: { kind: 'daily', at }, reason: '如果只关心每天的时刻，不需要限制星期' },
    ]
    for (const option of options) {
      try {
        candidates.push({ ...option, expression: generateExpression(option.intent, context) })
      } catch {
        // 当前方言无法表达的候选直接跳过
      }
    }
    return { kind: 'ambiguous', candidates }
  }

  if (slots.cycle === 'yearly') {
    return { kind: 'intent', intent: { kind: 'yearly', month: 1, day: 1, at }, warnings, suggestions }
  }
  if (slots.cycle === 'monthly') {
    return { kind: 'intent', intent: { kind: 'monthly', days: [1], at }, warnings, suggestions }
  }
  return { kind: 'intent', intent: { kind: 'daily', at }, warnings, suggestions }
}

/* ----------------------------- self check -------------------------- */

interface SelfCheck {
  description: string
  nextRuns: string[]
  warnings: string[]
  canApply: boolean
}

function selfCheck(expression: string, context: GenerationContext): SelfCheck {
  const doc = parseExpression(expression, context.dialect, context.timezone)
  const issues: Issue[] = validate(doc)
  const errors = issues.filter((issue) => issue.severity === 'error')
  const warnings = issues.filter((issue) => issue.severity === 'warning').map((issue) => issue.message)
  const description = describe(doc, issues).text
  const result = preview(doc, 3, context.now)
  const withSeconds = DIALECTS[context.dialect].fields.includes('second')
  const nextRuns = result.items.map((item) => `${formatWall(item.wall, withSeconds)} ${item.weekdayLabel}`)

  if (!result.items.length) warnings.push(result.reason ?? '未来 366 天内没有匹配的执行时刻')
  if (result.items.some((item) => item.dst)) {
    warnings.push('夏令时切换日可能出现本地时刻跳过或重复，请以调度器实际行为为准')
  }
  errors.forEach((issue) => warnings.push(`校验错误：${issue.message}`))

  const blocked = errors.length > 0 || issues.some((issue) => issue.code === 'never') || !result.items.length
  return { description, nextRuns, warnings, canApply: !blocked }
}

interface ResultOptions {
  status: NaturalStatus
  intent?: TimeIntent
  slots?: Partial<TimeSlots>
  expression?: string
  candidates?: NaturalCandidate[]
  assumptions?: string[]
  warnings?: string[]
  suggestions?: string[]
  matched?: MatchedFragment[]
  normalized?: string
  ignored?: string[]
}

function makeResult(context: GenerationContext, options: ResultOptions): NaturalParseResult {
  const warnings = [...(options.warnings ?? [])]
  let description: string | undefined
  let nextRuns: string[] = []
  let canApply = false
  if (options.expression) {
    const check = selfCheck(options.expression, context)
    warnings.push(...check.warnings)
    description = check.description
    nextRuns = check.nextRuns
    canApply = check.canApply
  }
  return {
    status: options.status,
    intent: options.intent,
    slots: options.slots ?? {},
    expression: options.expression,
    candidates: options.candidates,
    assumptions: options.assumptions ?? [],
    warnings,
    suggestions: options.suggestions ?? [],
    matched: options.matched ?? [],
    description,
    nextRuns,
    normalized: options.normalized,
    ignored: options.ignored ?? [],
    canApply,
  }
}

function buildCandidates(intent: TimeIntent, context: GenerationContext): NaturalCandidate[] {
  const candidates: NaturalCandidate[] = []
  const add = (label: string, dialect: Dialect, expression: string, reason: string, warnings: string[] = []) => {
    const doc = parseExpression(expression, dialect, context.timezone)
    if (validate(doc).some((issue) => issue.severity === 'error')) return
    candidates.push({ label, intent, expression, reason, dialect, warnings })
  }

  if (intent.kind === 'interval' && intent.unit === 'second') {
    for (const dialect of ['spring6', 'quartz7'] as Dialect[]) {
      if (dialect === context.dialect) continue
      try {
        const expression = generateExpression(intent, { ...context, dialect })
        add(`切换到 ${DIALECTS[dialect].short}`, dialect, expression, '含秒字段，可按秒级间隔触发')
      } catch {
        // 忽略不可用的方言
      }
    }
    return candidates
  }

  if (intent.kind === 'monthly' && typeof intent.days === 'string') {
    for (const dialect of ['spring6', 'quartz7', 'aws6'] as Dialect[]) {
      if (dialect === context.dialect || !DIALECTS[dialect].extras.includes('L')) continue
      try {
        const expression = generateExpression(intent, { ...context, dialect })
        add(
          `切换到 ${DIALECTS[dialect].short}（原生支持 L / #）`,
          dialect,
          expression,
          '该方言支持 L / W / #，可精确表达月末或第 N 个星期几',
        )
        break
      } catch {
        // 尝试下一个方言
      }
    }
    if (intent.days === 'last' || intent.days === 'lastWeekday') {
      const approx: TimeIntent = { kind: 'monthly', days: [28, 29, 30, 31], at: intent.at }
      try {
        add(
          '当前方言近似：28-31 日（不精确）',
          context.dialect,
          generateExpression(approx, context),
          '每月 28、29、30、31 日都会触发，无法精确命中最后一天',
          ['该方案在短月份会多触发几次，请确认业务能否接受'],
        )
      } catch {
        // 无可用近似方案
      }
    }
  }
  return candidates
}

export interface IntentExtras extends Omit<ResultOptions, 'status' | 'intent' | 'expression'> {
  status?: NaturalStatus
}

export function evaluateIntent(
  intent: TimeIntent,
  context: GenerationContext,
  extras: IntentExtras = {},
): NaturalParseResult {
  if (intent.kind === 'unsupported') {
    return makeResult(context, {
      ...extras,
      status: 'unsupported',
      intent,
      warnings: [intent.reason, ...(extras.warnings ?? [])],
      suggestions: [...(extras.suggestions ?? []), '改用「精确输入」表单逐项指定'],
    })
  }
  try {
    return makeResult(context, {
      ...extras,
      status: extras.status ?? 'ok',
      intent,
      expression: generateExpression(intent, context),
    })
  } catch (error) {
    if (!(error instanceof NaturalUnsupportedError)) throw error
    return makeResult(context, {
      ...extras,
      status: 'unsupported',
      intent,
      candidates: buildCandidates(intent, context),
      warnings: [error.message, ...(extras.warnings ?? [])],
      suggestions: [...error.suggestions, ...(extras.suggestions ?? [])],
    })
  }
}

/* --------------------------- public entry -------------------------- */

function detectConflict(tokens: NaturalToken[]): string | null {
  const times = tokens.filter((token) => token.kind === 'time')
  if (times.length > 1) {
    return `识别到多个独立时刻（${times.map((token) => token.text).join('、')}），请只写一个时刻，或用「8点到18点」表达时段`
  }
  const daily = tokens.some((token) => token.kind === 'cycle' && token.cycle === 'daily')
  const weekly = tokens.some((token) =>
    (token.kind === 'cycle' && token.cycle === 'weekly') || token.kind === 'weekday')
  const monthly = tokens.some((token) => token.kind === 'cycle' && token.cycle === 'monthly')
  if (daily && (weekly || monthly)) return '同时出现「每天」与「每周 / 每月」，重复方式冲突，请只保留一个'
  if (weekly && monthly) return '同时出现「每周」与「每月」，重复方式冲突，请只保留一个'
  return null
}

export function parseNaturalTime(input: string, context: GenerationContext): NaturalParseResult {
  const normalized = normalize(input)
  if (!normalized) {
    return makeResult(context, {
      status: 'error',
      normalized,
      warnings: ['请输入要转换的时间描述'],
      suggestions: ['输入一句中文时间描述，例如「每周一到周五上午九点半」', '或展开下方「精确输入」表单'],
    })
  }

  const { tokens, ignored } = tokenize(normalized)
  const common = {
    matched: tokens.map((token) => ({ start: token.start, end: token.end, kind: token.kind })),
    normalized,
    ignored,
  }

  const reject = tokens.find((token) => token.kind === 'reject')
  if (reject) {
    return makeResult(context, {
      ...common,
      status: 'unsupported',
      warnings: [`识别到「${reject.text}」：这是相对时间或一次性语义，cron 只表达周期性规则`],
      suggestions: [
        '绝对日期会被转换为「每年该月该日重复」，不是只执行一次',
        '一次性任务请使用 at 命令或调度器的一次性触发器',
        '可改为「每天 9 点」「每周一 9 点」这类周期性描述',
      ],
    })
  }

  const conflict = detectConflict(tokens)
  if (conflict) {
    return makeResult(context, {
      ...common,
      status: 'error',
      warnings: [conflict],
      suggestions: ['删掉其中一个重复方式后再试', '或改用「精确输入」表单逐项指定'],
    })
  }

  if (!tokens.length) {
    return makeResult(context, {
      ...common,
      status: 'error',
      warnings: ['没有识别到可用的时间信息，未生成任何表达式'],
      suggestions: [
        '试试「每天 9 点」「每 5 分钟」「每周一到周五 9:30」',
        '或展开下方「精确输入」表单，逐项选择时刻与重复方式',
      ],
    })
  }

  const rawSlots = fillSlots(tokens)
  const { slots, assumptions } = applyDefaults(rawSlots, context)
  const classification = classifyIntent(slots, context)
  const ignoredWarnings = ignored.map((segment) => `已忽略无法识别的片段：${segment}`)

  if (classification.kind === 'intent') {
    return evaluateIntent(classification.intent, context, {
      ...common,
      slots,
      assumptions,
      warnings: [...classification.warnings, ...ignoredWarnings],
      suggestions: classification.suggestions,
    })
  }
  if (classification.kind === 'ambiguous') {
    return makeResult(context, {
      ...common,
      status: 'ambiguous',
      slots,
      candidates: classification.candidates,
      assumptions: [...assumptions, '「每周」未写明星期几，请从下方候选中选择'],
      warnings: [...ignoredWarnings, '「每周」缺少具体星期，已给出多个候选，未自动选择'],
      suggestions: ['例如「每周一 9 点」「工作日 9 点」「每周末 10 点」'],
    })
  }
  if (classification.kind === 'error') {
    return makeResult(context, {
      ...common,
      status: 'error',
      slots,
      assumptions,
      warnings: [classification.reason, ...ignoredWarnings],
      suggestions: ['修正输入后重试', '或展开下方「精确输入」表单'],
    })
  }
  return makeResult(context, {
    ...common,
    status: 'unsupported',
    slots,
    assumptions,
    warnings: [classification.reason, ...ignoredWarnings],
    suggestions: [...classification.suggestions, '或展开下方「精确输入」表单'],
  })
}

/* ---------------------- 结构化表单使用的入口 ----------------------- */

export function slotsToIntent(slots: TimeSlots): TimeIntent {
  const at = slots.at ?? { hour: 9, minute: 0 }
  if (slots.every && slots.unit) {
    return {
      kind: 'interval',
      unit: slots.unit,
      every: slots.every,
      anchorMinute: slots.unit === 'hour' ? at.minute : undefined,
    }
  }
  if (slots.hourRange) {
    const { hours } = rangeBounds(slots.hourRange)
    return {
      kind: 'range',
      hours,
      everyMinutes: slots.rangeEveryMinutes ?? slots.every ?? 60,
      weekdays: slots.weekdays,
    }
  }
  if (slots.date) {
    return {
      kind: 'yearly',
      month: slots.months?.length ? slots.months : slots.date.month,
      day: slots.date.day,
      at,
    }
  }
  if (slots.special) return specialIntent(slots, at)
  if (slots.days?.length) return { kind: 'monthly', days: slots.days, at }
  if (slots.weekdays?.length) return { kind: 'weekly', weekdays: slots.weekdays, at }
  return { kind: 'daily', at }
}

export function evaluateSlots(slots: TimeSlots, context: GenerationContext): NaturalParseResult {
  const filled = applyDefaults(slots, context)
  return evaluateIntent(slotsToIntent(filled.slots), context, {
    slots: filled.slots,
    assumptions: filled.assumptions,
    normalized: '',
  })
}

export function buildFromSlots(slots: TimeSlots, context: GenerationContext): string {
  const filled = applyDefaults(slots, context)
  const classification = classifyIntent(filled.slots, context)
  if (classification.kind !== 'intent') {
    const reason = classification.kind === 'ambiguous'
      ? '槽位信息不足，存在多个可能结果'
      : 'reason' in classification ? classification.reason : '语义不受支持'
    throw new NaturalUnsupportedError(reason, ['请补全重复方式或时刻'])
  }
  return generateExpression(classification.intent, context)
}
