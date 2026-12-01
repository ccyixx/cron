import type { CronDoc, PreviewItem } from './types'
import { formatWall, preview } from './preview'
import { hasErrors, validate } from './validate'

export interface FiredRecord {
  epoch: number
  label: string
  at: number
  dst: PreviewItem['dst']
  missed: boolean
}

/** 找出落在 (from, to] 区间的理论触发时刻，最多保留最近 limit 条。 */
export function collectDueRuns(
  items: PreviewItem[],
  from: number,
  to: number,
  limit = 5,
): PreviewItem[] {
  if (to <= from) return []
  const due = items.filter((item) => item.epoch > from && item.epoch <= to)
  return due.length > limit ? due.slice(due.length - limit) : due
}

/** 页面在后台被节流时，从上一次检查时刻重算并补回错过的触发时刻。 */
export function collectMissedRuns(
  doc: CronDoc,
  from: number,
  to: number,
  limit = 5,
): PreviewItem[] {
  if (to <= from || hasErrors(validate(doc))) return []
  const result = preview(doc, 50, new Date(from - 60000))
  return collectDueRuns(result.items, from, to, limit)
}

export function countdownText(target: number | undefined, now: number): string {
  if (target === undefined) return '—'
  const diff = target - now
  if (diff <= 0) return '即将触发'
  const seconds = Math.floor(diff / 1000)
  if (seconds < 60) return `${seconds} 秒后`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} 分 ${seconds % 60} 秒后`
  const hours = Math.floor(minutes / 60)
  return `${hours} 小时 ${minutes % 60} 分后`
}

export function firedLabel(item: PreviewItem, withSeconds: boolean): string {
  return formatWall(item.wall, withSeconds)
}
