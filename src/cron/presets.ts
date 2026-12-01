import type { Dialect, FieldKey } from './types'
import { DIALECTS, fromWeekday0 } from './dialects'
import { valuesToSegment } from './serialize'

export interface Preset {
  id: string
  label: string
  tag: string
  minute: string
  hour: string
  dom?: string
  month?: string
  /** weekday0：0=周日 … 6=周六；null 表示不限制 */
  dow?: number[] | null
}

export const PRESETS: Preset[] = [
  { id: 'minute', label: '每分钟', tag: '1 MIN', minute: '*', hour: '*' },
  { id: 'five', label: '每 5 分钟', tag: '5 MIN', minute: '*/5', hour: '*' },
  { id: 'quarter', label: '每 15 分钟', tag: '15 MIN', minute: '*/15', hour: '*' },
  { id: 'hourly', label: '每小时整点', tag: 'HOURLY', minute: '0', hour: '*' },
  { id: 'daily9', label: '每天 09:00', tag: '09:00', minute: '0', hour: '9' },
  { id: 'daily2', label: '每天 02:00', tag: '02:00', minute: '0', hour: '2' },
  { id: 'workday', label: '工作日 09:00', tag: 'MON-FRI', minute: '0', hour: '9', dow: [1, 2, 3, 4, 5] },
  { id: 'workhours', label: '工作时段每 30 分', tag: '9-17', minute: '*/30', hour: '9-17', dow: [1, 2, 3, 4, 5] },
  { id: 'monday', label: '每周一 08:30', tag: 'MON', minute: '30', hour: '8', dow: [1] },
  { id: 'sunday', label: '每周日 03:00', tag: 'SUN', minute: '0', hour: '3', dow: [0] },
  { id: 'monthly', label: '每月 1 日 00:00', tag: '1ST', minute: '0', hour: '0', dom: '1' },
  { id: 'quarterly', label: '每季度首日', tag: 'QUARTER', minute: '0', hour: '0', dom: '1', month: '1,4,7,10' },
  { id: 'halfhour', label: '每 30 分钟', tag: '30 MIN', minute: '*/30', hour: '*' },
  { id: 'every2h', label: '每 2 小时', tag: '2 HOUR', minute: '0', hour: '*/2' },
  { id: 'midnight', label: '每天 00:00', tag: '00:00', minute: '0', hour: '0' },
  { id: 'friday', label: '每周五 18:00', tag: 'FRI', minute: '0', hour: '18', dow: [5] },
  { id: 'month15', label: '每月 15 日 10:00', tag: '15TH', minute: '0', hour: '10', dom: '15' },
]

export function buildPreset(preset: Preset, dialect: Dialect): string {
  const spec = DIALECTS[dialect]
  const dowValues = preset.dow?.map((weekday) => fromWeekday0(weekday, spec.weekdayBase)) ?? null
  const parts: Record<FieldKey, string> = {
    second: '0',
    minute: preset.minute,
    hour: preset.hour,
    dom: preset.dom ?? '*',
    month: preset.month ?? '*',
    dow: dowValues ? valuesToSegment(dowValues, 'dow', dialect) : '*',
    year: '*',
  }

  if (spec.dayRule === 'exclusive') {
    if (parts.dom !== '*' && parts.dow !== '*') parts.dow = '?'
    else if (parts.dow === '*') parts.dow = '?'
    else parts.dom = '?'
  }

  return spec.fields.map((key) => parts[key]).join(' ')
}
