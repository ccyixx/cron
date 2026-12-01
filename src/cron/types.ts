export type Dialect = 'linux5' | 'spring6' | 'quartz7' | 'aws6'
export type FieldKey = 'second' | 'minute' | 'hour' | 'dom' | 'month' | 'dow' | 'year'
export type FieldMode = 'every' | 'specific' | 'range' | 'interval' | 'advanced'
export type DayRule = 'or' | 'exclusive'
export type WeekdayBase = 'sun0' | 'sun1'

export type FieldItem =
  | { kind: 'any' }
  | { kind: 'value'; value: number }
  | { kind: 'range'; from: number; to: number }
  | { kind: 'step'; from: number; to: number; every: number }
  | { kind: 'last' }
  | { kind: 'lastOffset'; offset: number }
  | { kind: 'weekday'; day: number }
  | { kind: 'lastWeekday' }
  | { kind: 'lastDow'; dow: number }
  | { kind: 'nthDow'; dow: number; n: number }
  | { kind: 'raw'; text: string }

/** 字段模型。segment 是序列化的唯一依据，任何编辑都会重新生成它。 */
export interface FieldModel {
  key: FieldKey
  segment: string
  mode: FieldMode
  token: '*' | '?'
  values: number[]
  range?: [number, number]
  step?: { start: number; every: number; end?: number }
  names: boolean
  items: FieldItem[]
  invalid?: string
}

export interface CronDoc {
  dialect: Dialect
  fields: Partial<Record<FieldKey, FieldModel>>
  timezone: string
  rawText: string
  extraSegments: string[]
  macro?: string
}

export interface Issue {
  field: FieldKey | 'expression'
  severity: 'error' | 'warning'
  code: string
  message: string
  hint?: string
}

export interface FieldSpec {
  key: FieldKey
  label: string
  short: string
  min: number
  max: number
  unit: string
  hint: string
  columns: number
  names: Record<string, number>
  labels: Record<number, string>
}

export interface DialectSpec {
  id: Dialect
  label: string
  short: string
  fields: FieldKey[]
  dayRule: DayRule
  weekdayBase: WeekdayBase
  extras: string[]
  fixedTimezone?: string
  minIntervalSeconds: number
  macros: boolean
  description: string
}

export interface Description {
  text: string
  notes: string[]
}

export interface WallTime {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
  weekday: number
}

export interface PreviewItem {
  epoch: number
  wall: WallTime
  offset: string
  dst: 'skipped' | 'repeated' | null
  relative: string
  weekdayLabel: string
}

export interface PreviewResult {
  items: PreviewItem[]
  reason?: string
}
