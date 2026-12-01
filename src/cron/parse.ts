import type { CronDoc, Dialect, FieldItem, FieldKey, FieldModel, FieldSpec } from './types'
import {
  DIALECTS,
  expandMacro,
  getFieldSpec,
  isSpecialAllowed,
} from './dialects'

interface ParsedItem {
  item: FieldItem
  names: boolean
  error?: string
}

const NAME_ALIAS: Record<string, string> = {
  SUNDAY: 'SUN', MONDAY: 'MON', TUESDAY: 'TUE', WEDNESDAY: 'WED',
  THURSDAY: 'THU', FRIDAY: 'FRI', SATURDAY: 'SAT',
  JANUARY: 'JAN', FEBRUARY: 'FEB', MARCH: 'MAR', APRIL: 'APR',
  JUNE: 'JUN', JULY: 'JUL', AUGUST: 'AUG', SEPTEMBER: 'SEP',
  OCTOBER: 'OCT', NOVEMBER: 'NOV', DECEMBER: 'DEC',
}

export function splitExpression(text: string): string[] {
  const trimmed = text.trim()
  return trimmed ? trimmed.split(/\s+/) : []
}

function resolveToken(token: string, spec: FieldSpec): number | undefined {
  const upper = token.toUpperCase()
  const short = NAME_ALIAS[upper] ?? upper.slice(0, 3)
  if (spec.names[short] !== undefined) return spec.names[short]
  if (spec.names[upper] !== undefined) return spec.names[upper]
  if (/^\d+$/.test(token)) return Number(token)
  return undefined
}

/** 名称里的字母（如 WED 的 W）不能当作特殊字符。 */
function leftoverSpecial(text: string, spec: FieldSpec): string {
  let scan = text.toUpperCase()
  Object.keys(spec.names).forEach((name) => {
    scan = scan.split(name).join('')
  })
  return scan
}

function unsupportedSpecial(text: string, key: FieldKey, dialect: Dialect): string | undefined {
  const scan = leftoverSpecial(text, getFieldSpec(dialect, key))
  for (const char of ['?', 'L', 'W', '#', '~']) {
    if (scan.includes(char) && !isSpecialAllowed(dialect, key, char)) {
      return `此字段不支持特殊字符 ${char}（${DIALECTS[dialect].short}）`
    }
  }
  return undefined
}

function parseItem(text: string, key: FieldKey, dialect: Dialect): ParsedItem {
  const spec = getFieldSpec(dialect, key)
  const token = text.trim()
  const names = /[A-Za-z]{3}/.test(token) && Object.keys(spec.names).length > 0
  const bad: ParsedItem = { item: { kind: 'raw', text }, names: false }

  if (!token) return { ...bad, error: '存在空片段（逗号多余）' }
  const specialError = unsupportedSpecial(token, key, dialect)
  if (specialError) return { ...bad, error: specialError }

  if (key === 'dom' || key === 'dow') {
    if (/^L$/i.test(token) && key === 'dom') return { item: { kind: 'last' }, names: false }
    const lastOffset = token.match(/^L-(\d+)$/i)
    if (lastOffset && key === 'dom') {
      return { item: { kind: 'lastOffset', offset: Number(lastOffset[1]) }, names: false }
    }
    if (/^LW$/i.test(token) && key === 'dom') return { item: { kind: 'lastWeekday' }, names: false }
    const weekday = token.match(/^(\d+)W$/i)
    if (weekday && key === 'dom') {
      return { item: { kind: 'weekday', day: Number(weekday[1]) }, names: false }
    }
    const lastDow = token.match(/^(\d+|[A-Za-z]{3,})L$/i)
    if (lastDow && key === 'dow') {
      const value = resolveToken(lastDow[1], spec)
      if (value === undefined) return { ...bad, error: `无法识别 ${token}` }
      return { item: { kind: 'lastDow', dow: value }, names }
    }
    const nthDow = token.match(/^(\d+|[A-Za-z]{3,})#(\d+)$/i)
    if (nthDow && key === 'dow') {
      const value = resolveToken(nthDow[1], spec)
      if (value === undefined) return { ...bad, error: `无法识别 ${token}` }
      return { item: { kind: 'nthDow', dow: value, n: Number(nthDow[2]) }, names }
    }
    if (/[LW#?]/.test(leftoverSpecial(token, spec))) {
      return { ...bad, error: `高级语法 ${token} 无法解析` }
    }
  }

  const slash = token.indexOf('/')
  if (slash >= 0) {
    const left = token.slice(0, slash)
    const right = token.slice(slash + 1)
    const every = /^\d+$/.test(right) ? Number(right) : 0
    if (every <= 0) return { ...bad, error: `步长 /${right} 必须是正整数` }
    let from = spec.min
    let to = spec.max
    if (left !== '*') {
      const rangeMatch = left.match(/^([^-/]+)-([^-/]+)$/)
      const a = rangeMatch ? resolveToken(rangeMatch[1], spec) : resolveToken(left, spec)
      const b = rangeMatch ? resolveToken(rangeMatch[2], spec) : undefined
      if (a === undefined || (rangeMatch && b === undefined)) return { ...bad, error: `无法识别 ${left}` }
      from = a
      to = rangeMatch ? (b as number) : spec.max
    }
    if (from > to) return { ...bad, error: `区间起点 ${from} 大于终点 ${to}` }
    return { item: { kind: 'step', from, to, every }, names }
  }

  const rangeMatch = token.match(/^([^-]+)-([^-]+)$/)
  if (rangeMatch) {
    const a = resolveToken(rangeMatch[1], spec)
    const b = resolveToken(rangeMatch[2], spec)
    if (a === undefined || b === undefined) return { ...bad, error: `无法识别 ${token}` }
    if (a > b) return { ...bad, error: `区间起点 ${a} 大于终点 ${b}` }
    return { item: { kind: 'range', from: a, to: b }, names }
  }

  const value = resolveToken(token, spec)
  if (value === undefined) return { ...bad, error: `无法识别 ${token}` }
  return { item: { kind: 'value', value }, names }
}

function inferValues(items: FieldItem[]): number[] {
  const result = new Set<number>()
  for (const item of items) {
    if (item.kind === 'value') result.add(item.value)
    else if (item.kind === 'range') {
      for (let v = item.from; v <= item.to; v += 1) result.add(v)
    } else if (item.kind === 'step') {
      for (let v = item.from; v <= item.to; v += item.every) result.add(v)
    }
    if (result.size > 500) break
  }
  return [...result].sort((a, b) => a - b)
}

export function parseField(segment: string, key: FieldKey, dialect: Dialect): FieldModel {
  const spec = getFieldSpec(dialect, key)
  const model: FieldModel = {
    key,
    segment,
    mode: 'advanced',
    token: '*',
    values: [],
    names: false,
    items: [],
  }

  if (!segment) {
    model.items = [{ kind: 'raw', text: '' }]
    model.invalid = '字段为空'
    return model
  }
  if (segment === '?' || segment === '*') {
    model.mode = 'every'
    model.token = segment === '?' ? '?' : '*'
    model.items = [{ kind: 'any' }]
    model.values = inferValues([{ kind: 'range', from: spec.min, to: spec.max }])
    if (segment === '?' && !isSpecialAllowed(dialect, key, '?')) {
      model.invalid = `此字段不支持 ?（${DIALECTS[dialect].short}）`
    }
    return model
  }

  const parsed = segment.split(',').map((part) => parseItem(part, key, dialect))
  model.items = parsed.map((entry) => entry.item)
  model.names = parsed.some((entry) => entry.names)
  const failed = parsed.find((entry) => entry.error)
  if (failed) model.invalid = failed.error
  model.values = inferValues(model.items)

  const only = model.items.length === 1 ? model.items[0] : undefined
  if (only?.kind === 'any') model.mode = 'every'
  else if (only?.kind === 'range') {
    model.mode = 'range'
    model.range = [only.from, only.to]
  } else if (only?.kind === 'step') {
    model.mode = 'interval'
    model.step = {
      start: only.from,
      every: only.every,
      end: only.to === spec.max ? undefined : only.to,
    }
  } else if (model.items.every((item) => item.kind === 'value' || item.kind === 'range')) {
    model.mode = 'specific'
  }

  return model
}

export function parseExpression(text: string, dialect: Dialect, timezone = 'Asia/Shanghai'): CronDoc {
  const expanded = expandMacro(text, dialect)
  const parts = splitExpression(expanded.text)
  const spec = DIALECTS[dialect]
  const fields: CronDoc['fields'] = {}
  spec.fields.forEach((key, index) => {
    fields[key] = parseField(parts[index] ?? '', key, dialect)
  })
  return {
    dialect,
    fields,
    timezone,
    rawText: expanded.text,
    extraSegments: parts.slice(spec.fields.length),
    macro: expanded.macro,
  }
}

export function isEvery(model: FieldModel | undefined): boolean {
  return !!model && model.items.length === 1 && model.items[0].kind === 'any'
}
