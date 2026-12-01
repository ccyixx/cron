import { describe, expect, it } from 'vitest'
import type { Dialect } from '../types'
import {
  buildFromSlots,
  evaluateSlots,
  generateExpression,
  normalize,
  parseNaturalTime,
  tokenize,
} from '../index'
import type { GenerationContext } from '../index'

const fixedNow = new Date('2026-11-13T01:02:00.000Z') // 北京时间 09:02，周五

function ctx(dialect: Dialect = 'linux5'): GenerationContext {
  return { dialect, timezone: 'Asia/Shanghai', now: fixedNow }
}

function expr(input: string, dialect: Dialect = 'linux5'): string | undefined {
  return parseNaturalTime(input, ctx(dialect)).expression
}

describe('normalize / tokenize', () => {
  it('中文数字、时刻口语与全角字符归一化', () => {
    expect(normalize('上午九点半')).toBe('9点30')
    expect(normalize('两点一刻')).toBe('2点15')
    expect(normalize('二十三点半')).toBe('23点30')
    expect(normalize('２０２６－１１－２０')).toBe('2026-11-20')
    expect(normalize('11月20号 9点')).toBe('11月20日 9点')
    expect(normalize('每隔三小时')).toBe('每隔3小时')
  })

  it('12 小时制时段词折算为 24 小时制，不再拆开区间', () => {
    expect(normalize('每天上午8点到下午18点')).toBe('每天8点到18点')
    expect(normalize('8点到下午6点')).toBe('8点到18点')
    expect(normalize('下午3点')).toBe('15点')
    expect(normalize('上午 9 点')).toBe('9点')
    expect(normalize('晚上9点半')).toBe('21点30')
  })

  it('星期口语不会被中文数字规则误伤', () => {
    expect(normalize('每周一到周五9:00')).toBe('每周一到周五9:00')
    expect(normalize('每周末10点')).toBe('每周末10点')
    expect(normalize('最后一个周五')).toBe('最后一个周五')
  })

  it('tokenize 记录命中区间并给出未识别片段', () => {
    const text = normalize('9点发报表')
    const result = tokenize(text)
    expect(result.tokens.some((token) => token.kind === 'time')).toBe(true)
    expect(result.ignored).toContain('发报表')
  })
})

describe('映射表：时刻与每日', () => {
  it.each([
    ['9点', '0 9 * * *'],
    ['09:00', '0 9 * * *'],
    ['上午9点半', '30 9 * * *'],
    ['九点半', '30 9 * * *'],
    ['下午3点', '0 15 * * *'],
    ['15:00', '0 15 * * *'],
    ['中午12点', '0 12 * * *'],
    ['半夜', '0 0 * * *'],
    ['每天9点', '0 9 * * *'],
    ['九点半（spring6）', '0 30 9 * * *'],
  ])('%s → %s', (input, expected) => {
    const dialect: Dialect = input.includes('spring6') ? 'spring6' : 'linux5'
    expect(expr(input.replace('（spring6）', ''), dialect)).toBe(expected)
  })

  it('缺失信息全部写进 assumptions', () => {
    const result = parseNaturalTime('9点', ctx())
    expect(result.assumptions.join(' ')).toContain('每天')
    expect(result.assumptions.join(' ')).toContain('整点')
  })
})

describe('映射表：间隔与时段', () => {
  it.each([
    ['每5分钟', '*/5 * * * *'],
    ['每半小时', '*/30 * * * *'],
    ['每小时', '0 * * * *'],
    ['每小时的第15分', '15 * * * *'],
    ['每隔2小时', '0 */2 * * *'],
    ['每隔35分钟', '*/35 * * * *'],
  ])('%s → %s', (input, expected) => {
    expect(expr(input)).toBe(expected)
  })

  it('*/35 给出步长陷阱警告', () => {
    const result = parseNaturalTime('每隔35分钟', ctx())
    expect(result.warnings.join(' ')).toContain('步长')
  })

  it('9点到18点每30分，工作日：终点 18 点包含在内', () => {
    const result = parseNaturalTime('9点到18点每30分，工作日', ctx())
    expect(result.expression).toBe('*/30 9-18 * * 1-5')
    expect(result.warnings.join(' ')).toContain('18 点整点包含在内')
    expect(result.warnings.join(' ')).toContain('最后一次为 18:30')
    expect(result.suggestions.join(' ')).toContain('严格停在 18:00')
  })

  it('每天上午8点到下午18点：识别为时段而非 18:00 单次', () => {
    const linux = parseNaturalTime('每天上午8点到下午18点', ctx())
    expect(linux.expression).toBe('0 8-18 * * *')
    expect(linux.matched.map((item) => item.kind)).toContain('hour-range')
    expect(linux.matched.filter((item) => item.kind === 'time')).toHaveLength(0)
    expect(linux.warnings.join(' ')).toContain('18 点整点包含在内')
    expect(linux.warnings.join(' ')).toContain('最后一次为 18:00')
    expect(linux.warnings.join(' ')).toContain('每小时整点')
    expect(linux.assumptions.join(' ')).not.toContain('默认 09:00')
    expect(expr('每天上午8点到下午18点', 'spring6')).toBe('0 0 8-18 * * *')
  })

  it('周日上午10点到晚上20点：整点触发最后一次为 20:00', () => {
    const result = parseNaturalTime('周日上午10点到晚上20点', ctx('spring6'))
    expect(result.expression).toBe('0 0 10-20 * * 0')
    expect(result.canApply).toBe(true)
    expect(result.warnings.join(' ')).toContain('20 点整点包含在内')
    expect(result.warnings.join(' ')).toContain('最后一次为 20:00')
    expect(result.description).toContain('含 20:00')
    expect(expr('周日上午10点到晚上20点')).toBe('0 10-20 * * 0')
    expect(expr('周日上午10点到晚上20点', 'quartz7')).toBe('0 0 10-20 ? * 1 *')
    expect(expr('周日上午10点到晚上20点', 'aws6')).toBe('0 10-20 ? * 1 *')
  })

  it('非整除间隔的最后一次按分钟字段实际命中值计算', () => {
    const result = parseNaturalTime('9点到18点每35分', ctx())
    expect(result.expression).toBe('*/35 9-18 * * *')
    expect(result.warnings.join(' ')).toContain('最后一次为 18:35')
  })

  it('到 24 点退到 23 点并提示次日 0 点需另建规则', () => {
    const result = parseNaturalTime('9点到24点', ctx())
    expect(result.expression).toBe('0 9-23 * * *')
    expect(result.warnings.join(' ')).toContain('次日 0 点请另建一条规则')
  })

  it('每周三下午3点到晚上10点：假设、警告与释义都正确', () => {
    const result = parseNaturalTime('每周三下午3点到晚上10点', ctx('spring6'))
    expect(result.expression).toBe('0 0 15-22 * * 3')
    expect(result.canApply).toBe(true)

    const assumptions = result.assumptions.join(' ')
    expect(assumptions).not.toContain('默认 09:00')
    expect(assumptions).toContain('每小时整点')

    const warnings = result.warnings.join(' ')
    expect(warnings).toContain('最后一次为 22:00')
    expect(warnings).not.toContain('最后一次为 21:59')
    expect(warnings).toContain('22 点整点包含在内')

    expect(result.description).toContain('每小时整点')
    expect(result.description).toContain('含 22:00')
    expect(result.description).not.toContain('的 00 分')
  })

  it('8点到下午6点每30分：终点 12 小时制正确折算', () => {
    expect(expr('8点到下午6点每30分')).toBe('*/30 8-18 * * *')
  })

  it('未写间隔时给出可在下拉里调整间隔的建议', () => {
    const result = parseNaturalTime('9点到18点', ctx())
    expect(result.status).toBe('ok')
    expect(result.suggestions.join(' ')).toContain('下拉')
  })

  it('秒级间隔在无秒字段方言被拒绝并给候选', () => {
    const linux = parseNaturalTime('每10秒', ctx())
    expect(linux.status).toBe('unsupported')
    expect(linux.expression).toBeUndefined()
    expect(linux.suggestions.join(' ')).toContain('秒字段')
    expect(linux.candidates?.length).toBeGreaterThan(0)
    expect(expr('每10秒', 'spring6')).toBe('*/10 * * * * *')
    expect(expr('每10秒', 'quartz7')).toBe('*/10 * * * * ? *')
  })

  it('跨字段固定间隔明确拒绝', () => {
    const result = parseNaturalTime('每隔3天', ctx())
    expect(result.status).toBe('unsupported')
    expect(result.expression).toBeUndefined()
  })
})

describe('映射表：星期、月份与年度', () => {
  it.each([
    ['工作日9点', '0 9 * * 1-5'],
    ['周一到周五9:00', '0 9 * * 1-5'],
    ['每周一8:30', '30 8 * * 1'],
    ['每周末10点', '0 10 * * 0,6'],
    ['每月1号0点', '0 0 1 * *'],
    ['每月15号', '0 9 15 * *'],
    ['每季度首日9点', '0 9 1 1,4,7,10 *'],
    ['每年1月1日0点', '0 0 1 1 *'],
  ])('%s → %s', (input, expected) => {
    expect(expr(input)).toBe(expected)
  })

  it('绝对日期按每年重复生成并强制警告', () => {
    const result = parseNaturalTime('2026-11-20 09:00', ctx())
    expect(result.expression).toBe('0 9 20 11 *')
    expect(result.warnings.join(' ')).toContain('每年')
    expect(result.suggestions.join(' ')).toContain('一次性')
  })

  it('2月30日生成但被阻断应用', () => {
    const result = parseNaturalTime('2月30日9点', ctx())
    expect(result.expression).toBe('0 9 30 2 *')
    expect(result.warnings.join(' ')).toContain('永不')
    expect(result.canApply).toBe(false)
  })
})

describe('四种方言的差异', () => {
  it('工作日 09:30 在四种方言下输出正确', () => {
    expect(expr('每周一到周五上午九点半')).toBe('30 9 * * 1-5')
    expect(expr('每周一到周五上午九点半', 'spring6')).toBe('0 30 9 * * 1-5')
    expect(expr('每周一到周五上午九点半', 'quartz7')).toBe('0 30 9 ? * 2-6 *')
    expect(expr('每周一到周五上午九点半', 'aws6')).toBe('30 9 ? * 2-6 *')
  })

  it('AWS 结果卡带 UTC 固定时区警告', () => {
    const result = parseNaturalTime('每周一到周五上午九点半', ctx('aws6'))
    expect(result.warnings.join(' ')).toContain('UTC')
  })

  it('每月最后一天：Quartz 用 L，Linux 给不精确候选', () => {
    expect(expr('每月最后一天', 'quartz7')).toBe('0 0 0 L * ? *')
    expect(expr('每月最后一天', 'spring6')).toBe('0 0 0 L * *')
    expect(expr('每月最后一天', 'aws6')).toBe('0 0 L * ? *')
    const linux = parseNaturalTime('每月最后一天', ctx())
    expect(linux.status).toBe('unsupported')
    expect(linux.expression).toBeUndefined()
    expect(linux.candidates?.length).toBeGreaterThanOrEqual(2)
    expect(linux.candidates?.some((item) => item.expression.includes('28-31'))).toBe(true)
    expect(linux.candidates?.some((item) => item.dialect === 'spring6')).toBe(true)
  })
})

describe('歧义、拒绝与忽略', () => {
  it('「每周」给出多个候选，不自动选择', () => {
    const result = parseNaturalTime('每周', ctx())
    expect(result.status).toBe('ambiguous')
    expect(result.expression).toBeUndefined()
    expect(result.candidates?.length).toBeGreaterThanOrEqual(2)
  })

  it('相对时间被拒绝并给替代建议', () => {
    for (const input of ['明天9点', '30分钟后', '只跑一次', '随机时间']) {
      const result = parseNaturalTime(input, ctx())
      expect(result.status).toBe('unsupported')
      expect(result.expression).toBeUndefined()
      expect(result.suggestions.length).toBeGreaterThan(0)
    }
  })

  it('「每天9点 每周一」因重复方式冲突返回 error', () => {
    const result = parseNaturalTime('每天9点 每周一', ctx())
    expect(result.status).toBe('error')
    expect(result.expression).toBeUndefined()
    expect(result.warnings.join(' ')).toContain('冲突')
  })

  it('「9点发报表」忽略非时间词但给出提示', () => {
    const result = parseNaturalTime('9点发报表', ctx())
    expect(result.status).toBe('ok')
    expect(result.expression).toBe('0 9 * * *')
    expect(result.warnings.join(' ')).toContain('已忽略')
    expect(result.ignored).toContain('发报表')
  })

  it('识别到多个独立时刻时明确报错，不静默取最后一个', () => {
    const result = parseNaturalTime('9点 15点', ctx())
    expect(result.status).toBe('error')
    expect(result.expression).toBeUndefined()
    expect(result.warnings.join(' ')).toContain('多个独立时刻')
  })

  it('完全无法识别时解析失败，不猜表达式', () => {
    const result = parseNaturalTime('随便写点什么', ctx())
    expect(result.status).toBe('error')
    expect(result.expression).toBeUndefined()
    expect(result.suggestions.join(' ')).toContain('精确输入')
  })
})

describe('生成即自检', () => {
  const inputs = [
    '每天9点', '每5分钟', '每小时', '工作日9点', '每周末10点',
    '每月1号0点', '9点到18点每30分，工作日', '下午3点', '每年1月1日0点',
  ]

  it.each(inputs)('%s 生成合法表达式且有未来执行时刻', (input) => {
    for (const dialect of ['linux5', 'spring6', 'quartz7', 'aws6'] as Dialect[]) {
      const result = parseNaturalTime(input, ctx(dialect))
      expect(result.status, `${input} / ${dialect}`).toBe('ok')
      expect(result.expression, `${input} / ${dialect}`).toBeTruthy()
      expect(result.canApply, `${input} / ${dialect}`).toBe(true)
      expect(result.nextRuns?.length, `${input} / ${dialect}`).toBeGreaterThan(0)
      expect(result.description, `${input} / ${dialect}`).toBeTruthy()
    }
  })

  it('所有 ok 结果经 parseExpression + validate 无 error', () => {
    const result = parseNaturalTime('每周一到周五上午九点半', ctx('quartz7'))
    expect(result.canApply).toBe(true)
    expect(result.warnings.some((warning) => warning.startsWith('校验错误'))).toBe(false)
  })
})

describe('结构化表单入口', () => {
  it('buildFromSlots 按方言生成', () => {
    expect(buildFromSlots({ at: { hour: 9, minute: 30 }, weekdays: [1, 2, 3, 4, 5] }, ctx())).toBe('30 9 * * 1-5')
    expect(buildFromSlots({ at: { hour: 9, minute: 30 }, weekdays: [1, 2, 3, 4, 5] }, ctx('quartz7'))).toBe('0 30 9 ? * 2-6 *')
  })

  it('evaluateSlots 走同一套自检管线', () => {
    const result = evaluateSlots({ at: { hour: 8, minute: 0 }, every: 5, unit: 'minute' }, ctx())
    expect(result.expression).toBe('*/5 * * * *')
    expect(result.canApply).toBe(true)
    expect(result.nextRuns?.length).toBe(3)
  })

  it('下拉表单的时段范围生成区间表达式', () => {
    const result = evaluateSlots(
      { at: { hour: 9, minute: 0 }, hourRange: [8, 18], rangeEveryMinutes: 30 },
      ctx(),
    )
    expect(result.expression).toBe('*/30 8-18 * * *')
    expect(result.canApply).toBe(true)
  })

  it('generateExpression 直接按意图生成', () => {
    expect(generateExpression({ kind: 'daily', at: { hour: 9, minute: 0 } }, ctx())).toBe('0 9 * * *')
    expect(generateExpression({ kind: 'daily', at: { hour: 9, minute: 0 } }, ctx('spring6'))).toBe('0 0 9 * * *')
  })
})
