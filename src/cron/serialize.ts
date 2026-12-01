import type { CronDoc, Dialect, FieldKey, FieldModel, FieldSpec } from './types'
import { DIALECTS, fromWeekday0, getFieldSpec, toWeekday0 } from './dialects'
import { isEvery, parseField } from './parse'

export function serialize(doc: CronDoc): string {
  return DIALECTS[doc.dialect].fields.map((key) => doc.fields[key]?.segment ?? '*').join(' ')
}

function formatValue(value: number, key: FieldKey, spec: FieldSpec, useNames: boolean): string {
  if (useNames && (key === 'month' || key === 'dow')) {
    const name = Object.keys(spec.names).find((candidate) => spec.names[candidate] === value)
    if (name) return name
  }
  return String(value)
}

/** 连续 3 个以上取值折叠为区间，保持语义无损。 */
export function valuesToSegment(
  values: number[],
  key: FieldKey,
  dialect: Dialect,
  useNames = false,
): string {
  const spec = getFieldSpec(dialect, key)
  const sorted = [...new Set(values)].sort((a, b) => a - b)
  if (key === 'dow' && DIALECTS[dialect].weekdayBase === 'sun0' && sorted.includes(0)) {
    const idx = sorted.indexOf(7)
    if (idx >= 0) sorted.splice(idx, 1)
  }
  const parts: string[] = []
  let i = 0
  while (i < sorted.length) {
    let j = i
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j += 1
    if (j - i + 1 >= 3) {
      parts.push(`${formatValue(sorted[i], key, spec, useNames)}-${formatValue(sorted[j], key, spec, useNames)}`)
    } else {
      for (let k = i; k <= j; k += 1) parts.push(formatValue(sorted[k], key, spec, useNames))
    }
    i = j + 1
  }
  return parts.join(',') || String(spec.min)
}

export function anyTokenFor(doc: CronDoc, key: FieldKey): '*' | '?' {
  const model = doc.fields[key]
  if (model?.token === '?' && isEvery(model) && DIALECTS[doc.dialect].extras.includes('?')) return '?'
  const spec = DIALECTS[doc.dialect]
  if (spec.dayRule !== 'exclusive' || (key !== 'dom' && key !== 'dow')) return '*'
  if (key === 'dow') return '?'
  return isEvery(doc.fields.dom) ? '*' : '?'
}

export function generateSegment(doc: CronDoc, key: FieldKey): string {
  const model = doc.fields[key]
  if (!model) return '*'
  const spec = getFieldSpec(doc.dialect, key)
  switch (model.mode) {
    case 'every':
      return anyTokenFor(doc, key)
    case 'specific':
      return valuesToSegment(model.values, key, doc.dialect, model.names)
    case 'range': {
      const [from, to] = model.range ?? [spec.min, spec.min]
      return `${formatValue(from, key, spec, model.names)}-${formatValue(to, key, spec, model.names)}`
    }
    case 'interval': {
      const step = model.step ?? { start: spec.min, every: 1 }
      const start = formatValue(step.start, key, spec, model.names)
      if (step.end !== undefined) {
        return `${start}-${formatValue(step.end, key, spec, model.names)}/${step.every}`
      }
      if (step.start === spec.min) return `*/${step.every}`
      return `${start}/${step.every}`
    }
    case 'advanced':
      return model.segment
  }
}

function hasSpecialChar(segment: string, key: FieldKey, dialect: Dialect): boolean {
  const spec = getFieldSpec(dialect, key)
  let scan = segment.toUpperCase()
  Object.keys(spec.names).forEach((name) => {
    scan = scan.split(name).join('')
  })
  return /[?LW#~]/.test(scan)
}

function convertField(
  model: FieldModel,
  key: FieldKey,
  from: Dialect,
  to: Dialect,
  issues: string[],
): FieldModel {
  const fromBase = DIALECTS[from].weekdayBase
  const toBase = DIALECTS[to].weekdayBase
  let segment = model.segment

  if (key === 'dow' && fromBase !== toBase) {
    if (model.mode === 'advanced' || hasSpecialChar(segment, key, to)) {
      issues.push('周字段含高级语法，编号按原文保留，请核对（周日可能是 0/7 或 1）')
    } else {
      const remap = (value: number) => fromWeekday0(toWeekday0(value, fromBase), toBase)
      const values = model.values.map(remap)
      if (model.mode === 'every') segment = model.token
      else if (model.mode === 'range') segment = `${values[0]}-${values[values.length - 1]}`
      else if (model.mode === 'interval' && model.step) {
        const start = remap(model.step.start)
        const end = model.step.end === undefined ? undefined : remap(model.step.end)
        segment = end === undefined ? `${start}/${model.step.every}` : `${start}-${end}/${model.step.every}`
      } else segment = valuesToSegment(values, key, to, model.names)
    }
  }

  if (DIALECTS[to].extras.length === 0 && hasSpecialChar(segment, key, to)) {
    issues.push(`${key === 'dom' ? '日' : '周'}字段的 ? / L / W / # 不被目标方言支持，已重置为 *`)
    segment = '*'
  }
  if (DIALECTS[to].dayRule === 'or' && (key === 'dom' || key === 'dow') && segment.includes('?')) {
    issues.push('目标方言不使用 ?，已改为 *')
    segment = segment.replace(/\?/g, '*')
  }
  return parseField(segment, key, to)
}

/** 方言互转：返回目标表达式与降级说明。 */
export function convertExpression(doc: CronDoc, target: Dialect): { text: string; issues: string[]; doc: CronDoc } {
  const issues: string[] = []
  const from = DIALECTS[doc.dialect]
  const to = DIALECTS[target]
  const fields: CronDoc['fields'] = {}

  to.fields.forEach((key) => {
    const source = doc.fields[key]
    fields[key] = source
      ? convertField(source, key, doc.dialect, target, issues)
      : parseField(key === 'second' ? '0' : '*', key, target)
  })

  if (from.fields.includes('second') && !to.fields.includes('second')) {
    issues.push('秒字段已丢弃（目标方言最小粒度为 1 分钟）')
  }
  if (from.fields.includes('year') && !to.fields.includes('year')) {
    issues.push('年字段已丢弃')
  }
  if (to.fields.includes('year') && fields.year) {
    const year = fields.year
    const max = getFieldSpec(target, 'year').max
    if (year.values.some((value) => value > max)) {
      issues.push(`年字段超出 ${max} 上限，请检查`)
    }
  }

  if (to.dayRule === 'exclusive') {
    const dom = fields.dom as FieldModel
    const dow = fields.dow as FieldModel
    const domRestricted = !isEvery(dom)
    const dowRestricted = !isEvery(dow)
    if (domRestricted && dowRestricted) {
      fields.dow = parseField('?', 'dow', target)
      issues.push('日与周不能同时受限，已把周字段改为 ?（原周条件被丢弃）')
    } else if (dowRestricted) {
      fields.dom = parseField('?', 'dom', target)
    } else if (domRestricted) {
      fields.dow = parseField('?', 'dow', target)
    } else if (dom.token !== '?' && dow.token !== '?') {
      fields.dow = parseField('?', 'dow', target)
    }
  } else {
    ;(['dom', 'dow'] as FieldKey[]).forEach((key) => {
      const model = fields[key] as FieldModel
      if (model.token === '?') {
        fields[key] = parseField('*', key, target)
        issues.push('该方言不使用 ?，已改为 *')
      }
    })
  }

  if (to.fixedTimezone) {
    issues.push(`${to.short} 固定按 UTC 解析，页面选择的时区不会生效`)
  }
  if (to.minIntervalSeconds > from.minIntervalSeconds) {
    issues.push(`目标方言最小粒度为 ${to.minIntervalSeconds} 秒`)
  }

  const next: CronDoc = {
    ...doc,
    dialect: target,
    fields,
    extraSegments: [],
    macro: undefined,
    rawText: '',
  }
  next.rawText = serialize(next)
  return { text: next.rawText, issues, doc: next }
}
