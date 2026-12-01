import { describe, expect, it } from 'vitest'
import {
  TIMEZONES,
  TIMEZONE_GROUPS,
  buildPreset,
  collectDueRuns,
  collectMissedRuns,
  convertExpression,
  countdownText,
  describe as describeCron,
  formatWall,
  parseExpression,
  preview,
  serialize,
  setAdvanced,
  setFieldMode,
  setRawText,
  setValues,
  timezoneDetail,
  timezoneLabel,
  timezoneOffset,
  timezoneOptionText,
  toggleValue,
  validate,
} from '../index'

const fixedNow = new Date('2026-11-13T01:02:00.000Z') // Asia/Shanghai 09:02，周五

describe('parse / serialize 无损往返', () => {
  const samples: Array<[string, string]> = [
    ['linux5', '*/5 * * * *'],
    ['linux5', '0 9 * * 1-5'],
    ['linux5', '0-4,8-12/2 9,17 1,15 JAN,MAR MON-FRI'],
    ['linux5', '30 4 1,15 * 5'],
    ['spring6', '0 0/30 8-10 * * MON-FRI'],
    ['spring6', '0 0 0 L * *'],
    ['spring6', '0 0 0 ? * 5#2'],
    ['quartz7', '0 15 10 ? * 6L 2002-2005'],
    ['quartz7', '0 0/5 14,18 * * ? *'],
    ['aws6', '0/15 * * * ? *'],
  ]

  it.each(samples)('%s: %s 往返一致', (dialect, text) => {
    const doc = parseExpression(text, dialect as never)
    expect(serialize(doc)).toBe(text)
  })

  it('多余空白被归一化，但字段原文保持不变', () => {
    const doc = parseExpression('  0   9  *  *  1-5  ', 'linux5')
    expect(serialize(doc)).toBe('0 9 * * 1-5')
  })

  it('宏展开为完整字段', () => {
    expect(serialize(parseExpression('@daily', 'linux5'))).toBe('0 0 * * *')
    expect(serialize(parseExpression('@hourly', 'spring6'))).toBe('0 0 * * * *')
  })

  it('高级混合语法以原文保留', () => {
    const doc = parseExpression('0-4,8-12/2 * * * *', 'linux5')
    expect(doc.fields.minute?.mode).toBe('advanced')
    expect(doc.fields.minute?.segment).toBe('0-4,8-12/2')
  })
})

describe('可视化编辑', () => {
  it('值矩阵切换会生成指定值片段', () => {
    let doc = parseExpression('* * * * *', 'linux5')
    doc = setFieldMode(doc, 'minute', 'specific')
    doc = toggleValue(doc, 'minute', 0, true)
    doc = toggleValue(doc, 'minute', 15, true)
    doc = toggleValue(doc, 'minute', 30, true)
    expect(doc.fields.minute?.segment).toContain('15')
    expect(serialize(doc)).toMatch(/^.* \* \* \* \*$/)
    expect(validate(doc).filter((issue) => issue.severity === 'error')).toHaveLength(0)
  })

  it('切换到每一模式生成 *', () => {
    let doc = parseExpression('0,15,30,45 9 * * *', 'linux5')
    doc = setFieldMode(doc, 'minute', 'every')
    expect(serialize(doc)).toBe('* 9 * * *')
  })

  it('互斥方言下指定日/周具体值时，另一字段自动改为 ?', () => {
    let doc = parseExpression('0 0 12 * * ? *', 'quartz7')
    doc = setValues(doc, 'dow', [2])
    expect(serialize(doc)).toBe('0 0 12 ? * 2 *')

    let doc2 = parseExpression('0 0 12 * * ? *', 'quartz7')
    doc2 = setAdvanced(doc2, 'dom', '1,15')
    expect(serialize(doc2)).toBe('0 0 12 1,15 * ? *')
    expect(validate(doc2).filter((issue) => issue.severity === 'error')).toHaveLength(0)
  })

  it('原文模式整行替换', () => {
    const doc = setRawText(parseExpression('* * * * *', 'linux5'), '30 8 * * 1')
    expect(serialize(doc)).toBe('30 8 * * 1')
  })
})

describe('校验', () => {
  it('Linux 拒绝 ? 与字段数错误', () => {
    const issues = validate(parseExpression('0 0 12 ? * *', 'linux5'))
    expect(issues.some((issue) => issue.code === 'question-mark')).toBe(true)
    expect(issues.some((issue) => issue.code === 'field-count')).toBe(true)
  })

  it('Quartz 要求日与周之一为 ?', () => {
    const issues = validate(parseExpression('0 0 12 * * MON-FRI *', 'quartz7'))
    expect(issues.some((issue) => issue.code === 'question-required' || issue.code === 'day-conflict')).toBe(true)
  })

  it('越界与非法步长能定位到字段', () => {
    const issues = validate(parseExpression('0 25 * * 9', 'linux5'))
    expect(issues.some((issue) => issue.field === 'hour' && issue.code === 'out-of-range')).toBe(true)
    expect(issues.some((issue) => issue.field === 'dow' && issue.code === 'out-of-range')).toBe(true)
  })

  it('提示 */35 的步长误解与永不到来的日期', () => {
    expect(validate(parseExpression('*/35 * * * *', 'linux5')).some((i) => i.code === 'step-misconception')).toBe(true)
    expect(validate(parseExpression('0 0 30 2 *', 'linux5')).some((i) => i.code === 'never')).toBe(true)
  })

  it('标准 cron 的日/周并集给出警告', () => {
    expect(validate(parseExpression('30 4 1,15 * 5', 'linux5')).some((i) => i.code === 'day-or')).toBe(true)
  })
})

describe('中文释义', () => {
  it('工作日 9 点', () => {
    const result = describeCron(parseExpression('0 9 * * 1-5', 'linux5'))
    expect(result.text).toContain('09:00')
    expect(result.text).toContain('周一至周五')
  })

  it('每 5 分钟', () => {
    expect(describeCron(parseExpression('*/5 * * * *', 'linux5')).text).toContain('每 5 分钟')
  })

  it('小时区间 + 整点分钟的释义可读', () => {
    const result = describeCron(parseExpression('0 0 15-22 * * 3', 'spring6'))
    expect(result.text).toContain('每小时整点')
    expect(result.text).toContain('含 22:00')
    expect(result.text).not.toContain('的 00 分')
  })
})

describe('未来执行时刻', () => {
  it('每 5 分钟的下一次是 09:05（Asia/Shanghai）', () => {
    const doc = parseExpression('*/5 * * * *', 'linux5', 'Asia/Shanghai')
    const result = preview(doc, 3, fixedNow)
    expect(result.items).toHaveLength(3)
    expect(formatWall(result.items[0].wall)).toBe('2026-11-13 09:05')
    expect(result.items[0].offset).toBe('UTC+08:00')
    expect(formatWall(result.items[1].wall)).toBe('2026-11-13 09:10')
  })

  it('每天 9 点的下一次是次日 09:00', () => {
    const doc = parseExpression('0 9 * * *', 'linux5', 'Asia/Shanghai')
    const result = preview(doc, 1, fixedNow)
    expect(formatWall(result.items[0].wall)).toBe('2026-11-14 09:00')
  })

  it('6 字段含秒时按秒推进', () => {
    const doc = parseExpression('*/10 * * * * *', 'spring6', 'Asia/Shanghai')
    const result = preview(doc, 2, fixedNow)
    expect(formatWall(result.items[0].wall, true)).toBe('2026-11-13 09:02:10')
  })

  it('Quartz 的 6L 命中当月最后一个周五', () => {
    const doc = parseExpression('0 15 10 ? * 6L *', 'quartz7', 'Asia/Shanghai')
    const result = preview(doc, 1, fixedNow)
    expect(result.items).toHaveLength(1)
    expect(result.items[0].wall.weekday).toBe(5)
    expect(result.items[0].wall.day + 7).toBeGreaterThan(30)
  })

  it('夏令时跳过的本地时刻被标记', () => {
    const doc = parseExpression('0 2 * * *', 'linux5', 'America/New_York')
    const result = preview(doc, 5, new Date('2026-03-07T12:00:00.000Z'))
    expect(result.items.some((item) => item.dst === 'skipped')).toBe(true)
  })

  it('表达式有错误时不给出预览', () => {
    const result = preview(parseExpression('0 99 * * *', 'linux5'), 5, fixedNow)
    expect(result.items).toHaveLength(0)
    expect(result.reason).toContain('错误')
  })
})

describe('预设与方言互转', () => {
  it('工作日预设在三种方言下都合法', () => {
    const preset = buildPreset({ id: 'w', label: '工作日', tag: 'W', minute: '0', hour: '9', dow: [1, 2, 3, 4, 5] }, 'linux5')
    const quartz = buildPreset({ id: 'w', label: '工作日', tag: 'W', minute: '0', hour: '9', dow: [1, 2, 3, 4, 5] }, 'quartz7')
    expect(preset).toBe('0 9 * * 1-5')
    expect(quartz).toBe('0 0 9 ? * 2-6 *')
    expect(validate(parseExpression(quartz, 'quartz7')).filter((i) => i.severity === 'error')).toHaveLength(0)
  })

  it('Linux → Quartz 会重排星期编号并补 ?', () => {
    const result = convertExpression(parseExpression('0 9 * * 1-5', 'linux5'), 'quartz7')
    expect(result.text).toBe('0 0 9 ? * 2-6 *')
  })

  it('Spring → Linux 丢弃秒字段并给出说明', () => {
    const result = convertExpression(parseExpression('0 0 9 * * *', 'spring6'), 'linux5')
    expect(result.text).toBe('0 9 * * *')
    expect(result.issues.some((issue) => issue.includes('秒字段'))).toBe(true)
  })
})

describe('时区中文标识', () => {
  it('Asia/Shanghai 就是北京时间，且列在中国分组首位', () => {
    expect(timezoneLabel('Asia/Shanghai')).toBe('北京时间')
    expect(TIMEZONES).toContain('Asia/Shanghai')
    expect(TIMEZONE_GROUPS[0].label).toBe('中国')
    expect(TIMEZONE_GROUPS[0].options[0].id).toBe('Asia/Shanghai')
  })

  it('偏移动态计算，北京时间恒为 UTC+08:00', () => {
    expect(timezoneOffset('Asia/Shanghai')).toBe('UTC+08:00')
    expect(timezoneOptionText('Asia/Shanghai')).toBe('北京时间 · UTC+08:00')
    expect(timezoneDetail('Asia/Shanghai')).toContain('Asia/Shanghai')
  })

  it('夏令时地区的偏移随日期变化，不写死', () => {
    expect(timezoneOffset('America/New_York', new Date('2026-01-15T12:00:00.000Z'))).toBe('UTC-05:00')
    expect(timezoneOffset('America/New_York', new Date('2026-07-15T12:00:00.000Z'))).toBe('UTC-04:00')
  })

  it('中文释义里显示北京时间', () => {
    const result = describeCron(parseExpression('0 9 * * *', 'linux5', 'Asia/Shanghai'))
    expect(result.notes.join(' ')).toContain('北京时间')
  })
})

describe('到点提醒的判定逻辑', () => {
  const doc = parseExpression('*/5 * * * *', 'linux5', 'Asia/Shanghai')
  const runs = preview(doc, 10, fixedNow)

  it('只收集落在 (from, to] 区间的触发时刻', () => {
    const from = runs.items[0].epoch - 1000
    const to = runs.items[2].epoch + 1000
    const due = collectDueRuns(runs.items, from, to)
    expect(due.map((item) => item.epoch)).toEqual(runs.items.slice(0, 3).map((item) => item.epoch))
  })

  it('区间为空或倒置时不产生提示', () => {
    expect(collectDueRuns(runs.items, 1000, 1000)).toHaveLength(0)
    expect(collectDueRuns(runs.items, 2000, 1000)).toHaveLength(0)
  })

  it('后台恢复时能补回错过的触发时刻', () => {
    const from = runs.items[0].epoch - 1000
    const to = runs.items[2].epoch + 1000
    const missed = collectMissedRuns(doc, from, to)
    expect(missed.length).toBeGreaterThan(0)
    expect(missed.every((item) => item.epoch > from && item.epoch <= to)).toBe(true)
  })

  it('表达式有错误时不补报', () => {
    expect(collectMissedRuns(parseExpression('0 99 * * *', 'linux5'), Date.now() - 60000, Date.now())).toHaveLength(0)
  })

  it('倒计时文案可读', () => {
    expect(countdownText(undefined, 0)).toBe('—')
    expect(countdownText(0, 0)).toBe('即将触发')
    expect(countdownText(5000, 0)).toBe('5 秒后')
    expect(countdownText(125000, 0)).toBe('2 分 5 秒后')
  })
})
