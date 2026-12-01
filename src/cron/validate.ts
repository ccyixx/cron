import type { CronDoc, FieldKey, Issue } from './types'
import { DIALECTS, getFieldSpec, isSpecialAllowed, timezoneLabel } from './dialects'
import { isEvery } from './parse'

export const FIELD_LABELS: Record<FieldKey | 'expression', string> = {
  second: '秒',
  minute: '分钟',
  hour: '小时',
  dom: '日',
  month: '月',
  dow: '星期',
  year: '年',
  expression: '表达式',
}

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

export function validate(doc: CronDoc): Issue[] {
  const issues: Issue[] = []
  const spec = DIALECTS[doc.dialect]
  const push = (
    field: FieldKey | 'expression',
    severity: Issue['severity'],
    code: string,
    message: string,
    hint?: string,
  ) => issues.push({ field, severity, code, message, hint })

  const parts = doc.rawText.trim() ? doc.rawText.trim().split(/\s+/) : []
  if (parts.length !== spec.fields.length) {
    push(
      'expression',
      'error',
      'field-count',
      `字段数量不符：${spec.short} 需要 ${spec.fields.length} 个字段，当前 ${parts.length} 个`,
      `正确顺序：${spec.fields.map((key) => FIELD_LABELS[key]).join(' / ')}`,
    )
  }
  if (doc.macro) {
    if (doc.macro === '@reboot') {
      push('expression', 'error', 'macro-reboot', '@reboot 是「开机后执行一次」，无法用字段表达式表示', '请改用具体的周期性表达式')
    } else if (!spec.macros) {
      push('expression', 'error', 'macro-unsupported', `${spec.short} 不支持宏 ${doc.macro}`, '请展开为完整字段')
    }
  }

  spec.fields.forEach((key) => {
    const model = doc.fields[key]
    if (!model) return
    const fieldSpec = getFieldSpec(doc.dialect, key)
    const label = FIELD_LABELS[key]

    if (model.invalid) {
      push(key, 'error', 'parse', `${label}字段：${model.invalid}`, `合法范围 ${fieldSpec.hint}`)
    }
    if (model.token === '?' && !isSpecialAllowed(doc.dialect, key, '?')) {
      push(key, 'error', 'question-mark', `${label}字段不支持 ?`, `${spec.short} 请使用 * 表示不限制`)
    }
    if (key === 'dow' && spec.weekdayBase === 'sun1' && model.values.includes(0)) {
      push(key, 'error', 'dow-zero', '星期字段出现 0', `${spec.short} 的周日是 1，不是 0`)
    }

    model.items.forEach((item) => {
      if (item.kind === 'value' || item.kind === 'range' || item.kind === 'step') {
        const low = item.kind === 'value' ? item.value : item.from
        const high = item.kind === 'value' ? item.value : item.to
        if (low < fieldSpec.min || high > fieldSpec.max) {
          push(key, 'error', 'out-of-range', `${label}字段 ${model.segment} 超出 ${fieldSpec.hint}`, '请检查数字或名称是否写错')
        } else if (item.kind === 'range' && item.from > item.to) {
          push(key, 'error', 'range-order', `${label}字段区间起点大于终点`, '例如 9-17，而不是 17-9')
        } else if (item.kind === 'step' && item.every <= 0) {
          push(key, 'error', 'step-zero', `${label}字段步长必须大于 0`, '例如 */5')
        }
      }
      if (item.kind === 'raw' && !model.invalid) {
        push(key, 'error', 'unparsed', `${label}字段含无法识别的片段 ${item.text}`, `合法范围 ${fieldSpec.hint}`)
      }
      if (item.kind === 'last' || item.kind === 'lastOffset' || item.kind === 'weekday' || item.kind === 'lastWeekday') {
        if (!isSpecialAllowed(doc.dialect, 'dom', 'L')) {
          push(key, 'error', 'special-unsupported', `${label}字段的 L / W 语法不被 ${spec.short} 支持`, 'Linux crontab 请用具体日期')
        }
      }
      if (item.kind === 'lastDow' || item.kind === 'nthDow') {
        if (!isSpecialAllowed(doc.dialect, 'dow', '#')) {
          push(key, 'error', 'special-unsupported', `${label}字段的 L / # 语法不被 ${spec.short} 支持`, '请改用具体星期值')
        }
        if (item.kind === 'nthDow' && (item.n < 1 || item.n > 5)) {
          push(key, 'error', 'nth-range', `${label}字段 #n 的 n 必须在 1-5`, '例如 6#3 表示第 3 个周五')
        }
      }
    })
  })

  const dom = doc.fields.dom
  const dow = doc.fields.dow
  const domRestricted = !!dom && !isEvery(dom)
  const dowRestricted = !!dow && !isEvery(dow)

  if (spec.dayRule === 'exclusive') {
    if (domRestricted && dowRestricted) {
      push('expression', 'error', 'day-conflict', '日与周不能同时指定', `${spec.short} 要求其中一个字段写成 ?，例如 0 0 12 ? * MON-FRI`)
    } else if (dom?.token !== '?' && dow?.token !== '?') {
      push('expression', 'error', 'question-required', '日与周之中必须有一个 ?', '例如把周字段改为 ?，或把日字段改为 ?')
    }
  } else if (domRestricted && dowRestricted) {
    push(
      'expression',
      'warning',
      'day-or',
      '日与周同时受限，标准 cron 语义是「或」：任一条件满足即触发',
      '例如 30 4 1,15 * 5 会在 1 日、15 日以及每个周五的 04:30 都执行',
    )
  }

  const minute = doc.fields.minute
  const hour = doc.fields.hour
  const second = doc.fields.second
  if (spec.fields.includes('second') && isEvery(second) && isEvery(minute) && isEvery(hour)) {
    push('expression', 'warning', 'high-frequency', '每秒触发一次，频率极高', '请确认调度器能承受该频率')
  } else if (!spec.fields.includes('second') && isEvery(minute) && isEvery(hour)) {
    push('expression', 'warning', 'high-frequency', '每分钟触发一次', '高频任务请确认幂等与并发策略')
  }
  if (minute?.mode === 'interval' && minute.step && minute.step.every > 30) {
    push(
      'minute',
      'warning',
      'step-misconception',
      `*/${minute.step.every} 不是「每 ${minute.step.every} 分钟」，而是在每个小时内按步长命中`,
      '步长只在所属字段内计算，不会跨小时进位',
    )
  }
  if (hour?.mode === 'interval' && hour.step && hour.step.every > 12) {
    push('hour', 'warning', 'step-misconception', `*/${hour.step.every} 在小时字段不会跨天均匀间隔`, '例如 */23 实际是每天 0 点与 23 点')
  }

  const month = doc.fields.month
  if (dom && month && !isEvery(dom) && !isEvery(month) && dom.values.length && month.values.length) {
    const possible = month.values.some((m) =>
      dom.values.some((d) => d <= DAYS_IN_MONTH[m - 1] + (m === 2 ? 1 : 0)),
    )
    if (!possible) {
      push('dom', 'warning', 'never', '该日期组合在所选月份中不存在，表达式可能永不触发', '例如 2 月没有 30/31 日')
    }
  }
  if (dom?.segment.includes('29') && month?.values.every((m) => m === 2)) {
    push('dom', 'warning', 'leap-year', '仅在闰年的 2 月 29 日触发', '平年会跳过该次执行')
  }

  if (spec.fixedTimezone && doc.timezone !== spec.fixedTimezone) {
    push('expression', 'warning', 'fixed-timezone', `${spec.short} 固定按 UTC 解析，当前选择的${timezoneLabel(doc.timezone)}（${doc.timezone}）不会影响实际触发时间`, '页面预览按 UTC 展示')
  }
  if (doc.dialect === 'aws6' && dow?.segment.includes('#') && dow.segment.includes(',')) {
    push('dow', 'error', 'aws-nth', 'AWS 的 # 表达式不能与其他星期表达式用逗号并列', '例如 3#2 只能单独出现')
  }

  const year = doc.fields.year
  if (year && !isEvery(year) && year.values.length && year.values.every((v) => v < new Date().getFullYear())) {
    push('year', 'warning', 'past-year', '年字段全部早于当前年份，不再有未来执行', '把年字段改为 * 或未来年份')
  }

  return [...issues.filter((issue) => issue.severity === 'error'), ...issues.filter((issue) => issue.severity === 'warning')]
}

export function hasErrors(issues: Issue[]): boolean {
  return issues.some((issue) => issue.severity === 'error')
}

export function issuesForField(issues: Issue[], key: FieldKey | 'expression'): Issue[] {
  return issues.filter((issue) => issue.field === key || issue.field === 'expression')
}
