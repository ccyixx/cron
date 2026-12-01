import type { CronDoc, Dialect, FieldKey, FieldMode } from './types'
import { DIALECTS, getFieldSpec } from './dialects'
import { parseExpression, parseField } from './parse'
import { anyTokenFor, convertExpression, generateSegment, serialize, valuesToSegment } from './serialize'

export function replaceField(doc: CronDoc, key: FieldKey, segment: string): CronDoc {
  const fields = { ...doc.fields, [key]: parseField(segment, key, doc.dialect) }
  const next: CronDoc = { ...doc, fields, extraSegments: [], macro: undefined, rawText: '' }
  const fixed = enforceExclusiveDayRule(next, key)
  next.rawText = serialize(fixed)
  return fixed
}

/** 日 / 周互斥的方言里，把一边写成具体值时另一边的 * 自动改成 ?，避免生成非法表达式。 */
function enforceExclusiveDayRule(doc: CronDoc, key: FieldKey): CronDoc {
  if (DIALECTS[doc.dialect].dayRule !== 'exclusive') return doc
  if (key !== 'dom' && key !== 'dow') return doc
  const counterpartKey: FieldKey = key === 'dom' ? 'dow' : 'dom'
  const model = doc.fields[key]
  const counterpart = doc.fields[counterpartKey]
  const restricted = !!model && model.segment !== '*' && model.segment !== '?'
  if (!restricted || counterpart?.segment !== '*') return doc
  return {
    ...doc,
    fields: { ...doc.fields, [counterpartKey]: parseField('?', counterpartKey, doc.dialect) },
  }
}

export function setFieldMode(doc: CronDoc, key: FieldKey, mode: FieldMode): CronDoc {
  const model = doc.fields[key]
  if (!model || model.mode === mode) return doc
  const spec = getFieldSpec(doc.dialect, key)
  switch (mode) {
    case 'every':
      return replaceField(doc, key, anyTokenFor(doc, key))
    case 'specific': {
      const values = model.mode === 'every' ? [spec.min] : (model.values.length ? model.values : [spec.min])
      return replaceField(doc, key, valuesToSegment(values, key, doc.dialect, model.names))
    }
    case 'range': {
      const [from, to] = model.range ?? [spec.min, Math.min(spec.min + 4, spec.max)]
      return replaceField(doc, key, `${from}-${to}`)
    }
    case 'interval': {
      const step = model.step ?? { start: spec.min, every: key === 'minute' ? 5 : 1 }
      return replaceField(doc, key, step.start === spec.min ? `*/${step.every}` : `${step.start}/${step.every}`)
    }
    case 'advanced':
      return doc
  }
}

export function toggleValue(doc: CronDoc, key: FieldKey, value: number, force?: boolean): CronDoc {
  const model = doc.fields[key]
  if (!model) return doc
  const spec = getFieldSpec(doc.dialect, key)
  const current = new Set(model.values.length ? model.values : [spec.min])
  const shouldSelect = force ?? !current.has(value)
  if (shouldSelect) current.add(value)
  else current.delete(value)
  if (current.size === 0) current.add(spec.min)
  return replaceField(doc, key, valuesToSegment([...current], key, doc.dialect, model.names))
}

export function setValues(doc: CronDoc, key: FieldKey, values: number[]): CronDoc {
  const model = doc.fields[key]
  if (!model) return doc
  return replaceField(doc, key, valuesToSegment(values, key, doc.dialect, model.names))
}

export function setRange(doc: CronDoc, key: FieldKey, from: number, to: number): CronDoc {
  const spec = getFieldSpec(doc.dialect, key)
  const low = Math.max(spec.min, Math.min(from, to))
  const high = Math.min(spec.max, Math.max(from, to))
  return replaceField(doc, key, `${low}-${high}`)
}

export function setInterval(
  doc: CronDoc,
  key: FieldKey,
  start: number,
  every: number,
  end?: number,
): CronDoc {
  const spec = getFieldSpec(doc.dialect, key)
  const safeStart = Number.isFinite(start) ? Math.max(spec.min, Math.min(spec.max, start)) : spec.min
  const safeEvery = Number.isFinite(every) ? Math.max(1, Math.min(spec.max, Math.round(every))) : 1
  const segment = end === undefined
    ? (safeStart === spec.min ? `*/${safeEvery}` : `${safeStart}/${safeEvery}`)
    : `${safeStart}-${Math.max(safeStart, Math.min(spec.max, end))}/${safeEvery}`
  return replaceField(doc, key, segment)
}

export function setAdvanced(doc: CronDoc, key: FieldKey, text: string): CronDoc {
  return replaceField(doc, key, text.trim())
}

export function setRawText(doc: CronDoc, text: string): CronDoc {
  return parseExpression(text, doc.dialect, doc.timezone)
}

export function setDialect(doc: CronDoc, target: Dialect): { doc: CronDoc; issues: string[] } {
  const result = convertExpression(doc, target)
  return { doc: result.doc, issues: result.issues }
}

export function setTimezone(doc: CronDoc, timezone: string): CronDoc {
  return { ...doc, timezone }
}

export function fieldSegment(doc: CronDoc, key: FieldKey): string {
  return generateSegment(doc, key)
}
