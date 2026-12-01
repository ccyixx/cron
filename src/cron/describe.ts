import type { CronDoc, Description, FieldKey, FieldModel, Issue } from './types'
import { DIALECTS, getFieldSpec, timezoneDetail } from './dialects'
import { isEvery } from './parse'
import { hasErrors, validate } from './validate'

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

function hourText(model: FieldModel | undefined, dialect: CronDoc['dialect']): string {
  if (!model || isEvery(model)) return '每小时'
  if (model.mode === 'interval' && model.step) return `每 ${model.step.every} 小时`
  if (model.mode === 'range' && model.range) return `${pad(model.range[0])}:00 至 ${pad(model.range[1])}:00`
  if (model.mode === 'specific' && model.values.length <= 4) {
    return model.values.map((value) => `${pad(value)} 点`).join('、')
  }
  return `${model.segment} 点（${getFieldSpec(dialect, 'hour').hint}）`
}

function minuteText(model: FieldModel | undefined): string {
  if (!model || isEvery(model)) return '每分钟'
  if (model.mode === 'interval' && model.step) return `每 ${model.step.every} 分钟`
  if (model.mode === 'range' && model.range) return `${model.range[0]} 至 ${model.range[1]} 分`
  if (model.mode === 'specific' && model.values.length <= 4) {
    return model.values.map((value) => `${pad(value)} 分`).join('、')
  }
  return `${model.segment} 分`
}

function timePhrase(doc: CronDoc): string {
  const second = doc.fields.second
  const minute = doc.fields.minute
  const hour = doc.fields.hour
  const secondSuffix = second && !isEvery(second) && second.segment !== '0'
    ? `（秒：${second.segment}）`
    : ''

  if (isEvery(minute) && isEvery(hour)) {
    if (second && !isEvery(second)) {
      return second.mode === 'interval' && second.step
        ? `每 ${second.step.every} 秒`
        : `在每秒的 ${second.segment}`
    }
    return second ? '每秒' : '每分钟'
  }
  if (minute?.mode === 'interval' && minute.step && isEvery(hour)) {
    return `每 ${minute.step.every} 分钟${secondSuffix}`
  }
  if (isEvery(minute) && hour?.mode === 'interval' && hour.step) {
    return `每 ${hour.step.every} 小时的每一分钟${secondSuffix}`
  }
  if (
    minute?.mode === 'specific' && hour?.mode === 'specific' &&
    minute.values.length === 1 && hour.values.length === 1
  ) {
    return `在 ${pad(hour.values[0])}:${pad(minute.values[0])}${secondSuffix}`
  }
  if (minute?.mode === 'interval' && minute.step && !isEvery(hour)) {
    return `${hourText(hour, doc.dialect)} 内每 ${minute.step.every} 分钟`
  }
  if (hour?.mode === 'range' && hour.range && minute?.mode === 'specific' && minute.values.length === 1) {
    const minuteValue = minute.values[0]
    const tail = minuteValue === 0 ? '整点' : `第 ${minuteValue} 分`
    const inclusive = minuteValue === 0 ? `（含 ${pad(hour.range[1])}:00）` : ''
    return `${hour.range[0]} 点至 ${hour.range[1]} 点${inclusive}之间每小时${tail}${secondSuffix}`
  }
  if (isEvery(hour) && !isEvery(minute)) return `每小时的 ${minuteText(minute)}${secondSuffix}`
  if (!isEvery(hour) && isEvery(minute)) return `${hourText(hour, doc.dialect)}的每一分钟${secondSuffix}`
  return `在 ${hourText(hour, doc.dialect)} 的 ${minuteText(minute)}${secondSuffix}`
}

function monthText(model: FieldModel, dialect: CronDoc['dialect']): string {
  if (isEvery(model)) return '每月'
  if (model.mode === 'specific' && model.values.length <= 6) {
    return model.values.map((value) => getFieldSpec(dialect, 'month').labels[value] ?? `${value} 月`).join('、')
  }
  if (model.mode === 'range' && model.range) return `${model.range[0]} 至 ${model.range[1]} 月`
  return `月份 ${model.segment}`
}

function domText(model: FieldModel): string {
  if (isEvery(model)) return '每天'
  if (model.mode === 'specific' && model.values.length <= 6) return `每月 ${model.values.join('、')} 日`
  if (model.mode === 'range' && model.range) return `每月 ${model.range[0]} 至 ${model.range[1]} 日`
  if (model.mode === 'interval' && model.step) return `每月从第 ${model.step.start} 日起每 ${model.step.every} 天`
  return `按 ${model.segment} 日`
}

function dowText(model: FieldModel, dialect: CronDoc['dialect']): string {
  if (isEvery(model)) return '每天'
  const labels = getFieldSpec(dialect, 'dow').labels
  if (model.mode === 'range' && model.range) {
    return `${labels[model.range[0]] ?? model.range[0]}至${labels[model.range[1]] ?? model.range[1]}`
  }
  if (model.mode === 'specific' && model.values.length <= 7) {
    return model.values.map((value) => labels[value] ?? `周${value}`).join('、')
  }
  return `按 ${model.segment}（星期）`
}

function dayPhrase(doc: CronDoc): string {
  const spec = DIALECTS[doc.dialect]
  const parts: string[] = []
  const year = doc.fields.year
  const month = doc.fields.month
  const dom = doc.fields.dom
  const dow = doc.fields.dow

  if (year && !isEvery(year)) parts.push(`${year.segment} 年`)
  if (month && !isEvery(month)) parts.push(monthText(month, doc.dialect))

  const domRestricted = !!dom && !isEvery(dom)
  const dowRestricted = !!dow && !isEvery(dow)
  if (domRestricted && dowRestricted) {
    parts.push(
      spec.dayRule === 'or'
        ? `${domText(dom!)} 或 ${dowText(dow!, doc.dialect)}（并集）`
        : `${domText(dom!)} 且 ${dowText(dow!, doc.dialect)}`,
    )
  } else if (domRestricted) parts.push(domText(dom!))
  else if (dowRestricted) parts.push(dowText(dow!, doc.dialect))
  else parts.push('每天')

  return parts.join(' · ')
}

export function describe(doc: CronDoc, issues: Issue[] = validate(doc)): Description {
  const spec = DIALECTS[doc.dialect]
  const notes: string[] = []
  let text: string

  if (hasErrors(issues)) {
    text = '表达式还有错误，修正后显示释义'
    issues.filter((issue) => issue.severity === 'error').slice(0, 2).forEach((issue) => {
      notes.push(`错误：${issue.message}`)
    })
  } else {
    const time = timePhrase(doc)
    const day = dayPhrase(doc)
    text = time.startsWith('每')
      ? `${time}，${day}执行`
      : `${day}，${time} 执行`
  }

  const effectiveZone = spec.fixedTimezone ?? doc.timezone
  notes.push(`按 ${timezoneDetail(effectiveZone)}的本地时间解析 · ${spec.label}`)
  if (doc.macro) notes.push(`已把宏 ${doc.macro} 展开为完整字段`)
  if (spec.dayRule === 'exclusive') {
    notes.push('日 / 周互斥：其中一个字段必须为 ?，不会像 Linux 那样取并集')
  } else if (doc.fields.dom && doc.fields.dow && !isEvery(doc.fields.dom) && !isEvery(doc.fields.dow)) {
    notes.push('日 / 周为「或」关系：两个条件任一满足即触发')
  }
  if (spec.fixedTimezone) notes.push('该方言固定 UTC，页面时区设置仅影响其他方言的预览')
  issues.filter((issue) => issue.severity === 'warning').slice(0, 2).forEach((issue) => {
    notes.push(`注意：${issue.message}`)
  })

  return { text, notes }
}

export function fieldLabel(key: FieldKey, dialect: CronDoc['dialect']): string {
  return getFieldSpec(dialect, key).label
}
