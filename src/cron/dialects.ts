import type { Dialect, DialectSpec, FieldKey, FieldSpec, WeekdayBase } from './types'

const MONTH_NAMES = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
const DOW_NAMES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']
const DOW_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

const FIELD_META: Record<FieldKey, Pick<FieldSpec, 'label' | 'short' | 'min' | 'max' | 'unit' | 'hint' | 'columns'>> = {
  second: { label: '秒', short: 'SEC', min: 0, max: 59, unit: '秒', hint: '0-59', columns: 10 },
  minute: { label: '分钟', short: 'MIN', min: 0, max: 59, unit: '分', hint: '0-59', columns: 10 },
  hour: { label: '小时', short: 'HOUR', min: 0, max: 23, unit: '点', hint: '0-23', columns: 8 },
  dom: { label: '日', short: 'DOM', min: 1, max: 31, unit: '日', hint: '1-31', columns: 10 },
  month: { label: '月', short: 'MON', min: 1, max: 12, unit: '月', hint: '1-12 / JAN-DEC', columns: 6 },
  dow: { label: '星期', short: 'DOW', min: 0, max: 7, unit: '', hint: '0-7 / SUN-SAT', columns: 7 },
  year: { label: '年', short: 'YEAR', min: 1970, max: 2099, unit: '年', hint: '1970-2099', columns: 6 },
}

export const DIALECTS: Record<Dialect, DialectSpec> = {
  linux5: {
    id: 'linux5',
    label: 'Linux crontab',
    short: 'Linux · 5 字段',
    fields: ['minute', 'hour', 'dom', 'month', 'dow'],
    dayRule: 'or',
    weekdayBase: 'sun0',
    extras: [],
    minIntervalSeconds: 60,
    macros: true,
    description: 'Vixie cron 标准 5 字段，日与周同时受限时为「或」关系，不支持 ? L W #。',
  },
  spring6: {
    id: 'spring6',
    label: 'Spring @Scheduled',
    short: 'Spring · 6 字段',
    fields: ['second', 'minute', 'hour', 'dom', 'month', 'dow'],
    dayRule: 'or',
    weekdayBase: 'sun0',
    extras: ['?', 'L', 'W', '#'],
    minIntervalSeconds: 1,
    macros: true,
    description: '6 字段（含秒），支持 ? L W # 与 @hourly 等宏，可用 zone 指定时区。',
  },
  quartz7: {
    id: 'quartz7',
    label: 'Quartz CronTrigger',
    short: 'Quartz · 7 字段',
    fields: ['second', 'minute', 'hour', 'dom', 'month', 'dow', 'year'],
    dayRule: 'exclusive',
    weekdayBase: 'sun1',
    extras: ['?', 'L', 'W', '#'],
    minIntervalSeconds: 1,
    macros: false,
    description: '6/7 字段（含秒与可选年），周日为 1，日与周必须有一个是 ?。',
  },
  aws6: {
    id: 'aws6',
    label: 'AWS EventBridge',
    short: 'AWS · 6 字段',
    fields: ['minute', 'hour', 'dom', 'month', 'dow', 'year'],
    dayRule: 'exclusive',
    weekdayBase: 'sun1',
    extras: ['?', 'L', 'W', '#'],
    fixedTimezone: 'UTC',
    minIntervalSeconds: 60,
    macros: false,
    description: '6 字段（含年，不含秒），固定 UTC，日与周不能同时指定，最小粒度 1 分钟。',
  },
}

export const DIALECT_LIST: Dialect[] = ['linux5', 'spring6', 'quartz7', 'aws6']

/** 方言编号 → 统一 weekday0（0=周日 … 6=周六） */
export function toWeekday0(value: number, base: WeekdayBase): number {
  if (base === 'sun1') return value - 1
  return value === 7 ? 0 : value
}

/** 统一 weekday0 → 方言编号 */
export function fromWeekday0(weekday: number, base: WeekdayBase): number {
  return base === 'sun1' ? weekday + 1 : weekday
}

export function getFieldSpec(dialect: Dialect, key: FieldKey): FieldSpec {
  const meta = FIELD_META[key]
  const spec = DIALECTS[dialect]
  const names: Record<string, number> = {}
  const labels: Record<number, string> = {}

  if (key === 'month') {
    MONTH_NAMES.forEach((name, i) => {
      names[name] = i + 1
      labels[i + 1] = `${i + 1}月`
    })
  } else if (key === 'dow') {
    DOW_NAMES.forEach((name, i) => {
      const value = fromWeekday0(i, spec.weekdayBase)
      names[name] = value
      labels[value] = DOW_LABELS[i]
    })
    if (spec.weekdayBase === 'sun0') labels[7] = '周日'
    return {
      ...meta,
      key,
      min: spec.weekdayBase === 'sun0' ? 0 : 1,
      max: 7,
      hint: spec.weekdayBase === 'sun0' ? '0-7（0/7 周日）' : '1-7（1 周日）',
      names,
      labels,
    }
  } else if (key === 'year') {
    return {
      ...meta,
      key,
      max: dialect === 'aws6' ? 2199 : 2099,
      hint: dialect === 'aws6' ? '1970-2199' : '1970-2099',
      names,
      labels,
    }
  }

  for (let v = meta.min; v <= meta.max; v += 1) labels[v] = String(v)
  return { ...meta, key, names, labels }
}

/** 值矩阵应展示的取值；sun0 的周字段隐藏 7（与 0 同为周日的别名）。 */
export function getValueCells(dialect: Dialect, key: FieldKey): number[] {
  const spec = getFieldSpec(dialect, key)
  if (key === 'dow' && DIALECTS[dialect].weekdayBase === 'sun0') {
    return Array.from({ length: 7 }, (_, i) => i)
  }
  return Array.from({ length: spec.max - spec.min + 1 }, (_, i) => spec.min + i)
}

export function isSpecialAllowed(dialect: Dialect, key: FieldKey, char: string): boolean {
  const spec = DIALECTS[dialect]
  if (char === '?') return spec.extras.includes('?') && (key === 'dom' || key === 'dow')
  if (char === 'L') return spec.extras.includes('L') && (key === 'dom' || key === 'dow')
  if (char === 'W') return spec.extras.includes('W') && key === 'dom'
  if (char === '#') return spec.extras.includes('#') && key === 'dow'
  if (char === '~') return false
  return true
}

const MACROS: Record<string, string> = {
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
  '@monthly': '0 0 1 * *',
  '@weekly': '0 0 * * 0',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@hourly': '0 * * * *',
}

export function expandMacro(text: string, dialect: Dialect): { text: string; macro?: string } {
  const trimmed = text.trim()
  if (!trimmed.startsWith('@')) return { text: trimmed }
  if (!DIALECTS[dialect].macros || trimmed === '@reboot' || !MACROS[trimmed]) {
    return { text: trimmed, macro: trimmed }
  }
  const base = MACROS[trimmed]
  return { text: dialect === 'spring6' ? `0 ${base}` : base, macro: trimmed }
}

export interface TimezoneOption {
  id: string
  label: string
  hint?: string
}

export interface TimezoneGroup {
  label: string
  options: TimezoneOption[]
}

/** Asia/Shanghai 即北京时间（中国标准时间，UTC+08:00），是页面默认时区。 */
export const TIMEZONE_GROUPS: TimezoneGroup[] = [
  {
    label: '中国',
    options: [
      { id: 'Asia/Shanghai', label: '北京时间', hint: '中国标准时间 CST · UTC+8' },
      { id: 'Asia/Urumqi', label: '乌鲁木齐时间', hint: 'UTC+6，新疆民间用法，非官方标准时间' },
    ],
  },
  {
    label: '其他地区',
    options: [
      { id: 'Asia/Tokyo', label: '东京时间' },
      { id: 'UTC', label: '协调世界时' },
      { id: 'Europe/London', label: '伦敦时间' },
      { id: 'Europe/Berlin', label: '柏林时间' },
      { id: 'America/New_York', label: '纽约时间' },
    ],
  },
]

export const TIMEZONES: string[] = TIMEZONE_GROUPS.flatMap((group) => group.options.map((option) => option.id))

const TIMEZONE_LABELS: Record<string, string> = Object.fromEntries(
  TIMEZONE_GROUPS.flatMap((group) => group.options.map((option) => [option.id, option.label])),
)

export function timezoneLabel(id: string): string {
  return TIMEZONE_LABELS[id] ?? id
}

/** 偏移按当前日期动态计算，避免给有夏令时的地区写死 UTC 偏移。 */
export function timezoneOffset(id: string, at: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: id,
      timeZoneName: 'longOffset',
    }).formatToParts(at)
    const value = parts.find((part) => part.type === 'timeZoneName')?.value ?? 'GMT'
    return value === 'GMT' ? 'UTC+00:00' : value.replace('GMT', 'UTC')
  } catch {
    return ''
  }
}

export function timezoneOptionText(id: string): string {
  const offset = timezoneOffset(id)
  return offset ? `${timezoneLabel(id)} · ${offset}` : timezoneLabel(id)
}

export function timezoneDetail(id: string): string {
  const offset = timezoneOffset(id)
  return `${timezoneLabel(id)}（${id}${offset ? ` · ${offset}` : ''}）`
}

export const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
