# 「一句话生成 Cron」功能设计文档

| 项目 | 内容 |
| --- | --- |
| 版本 | v0.1（待评审） |
| 日期 | 2026-11-13 |
| 关联文档 | `docs/cron-editor-design.md`（主设计，第 4.2 节把自然语言输入列为 P2） |
| 工作区 | `e:/CRON` |
| 本轮范围 | 设计文档已确认，**P0 已实现**（实现状态见第 17 节） |
| 一句话目标 | 不懂 cron 的用户输入一句中文或一个时间点，就能拿到合法、可解释、可继续微调的表达式 |

---

## 1. 背景与用户故事

现有页面已经能做到「表达式 → 字段编辑 → 中文释义 → 未来执行时刻」，但入口仍要求用户至少知道 `0 9 * * 1-5` 长什么样。对不熟悉 cron 的用户，最后一道门槛是「我脑子里只有一个时间，不知道怎么写成 5 个字段」。

| 角色 | 输入 | 期望 |
| --- | --- | --- |
| 运营 / 产品 | 「每周一到周五上午九点半」 | 直接得到表达式，能看懂中文释义与下次触发时间 |
| 后端 / 运维 | 「每 5 分钟」「9 点到 18 点每半小时」 | 快速起稿，再进字段编辑器微调 |
| 排障中的开发 | 「11 月 20 日 9 点」 | 明确被告知：cron 是周期性的，这个写法会每年重复 |

**核心用户旅程**：输入一句话或一个时间 → 看到生成的表达式 + 中文释义 + 未来 3 次执行 + 假设与警告 → 点「应用到编辑器」→ 在字段编辑器里继续微调 → 复制。

---

## 2. 现状与必须遵守的约束

### 2.1 可复用的现有能力

| 接口 | 位置 | 复用方式 |
| --- | --- | --- |
| `parseExpression(text, dialect, timezone)` | `src/cron/parse.ts` | 生成后回读，确保表达式合法且无损 |
| `serialize(doc)` / `setRawText(doc, text)` | `serialize.ts` / `edit.ts` | 生成与应用 |
| `validate(doc)` | `validate.ts` | 生成结果自检，返回 `Issue[]` |
| `describe(doc, issues)` | `describe.ts` | 结果卡的中文释义 |
| `preview(doc, count, now)` | `preview.ts` | 结果卡的「未来 3 次执行」 |
| `buildPreset(preset, dialect)` | `presets.ts` | 结构相近，作为 `buildFromSlots` 的参考 |
| `valuesToSegment` / `anyTokenFor` / `fromWeekday0` | `serialize.ts` / `dialects.ts` | 生成各字段片段，处理 `?` 与周编号 |
| `DIALECTS` / `DIALECT_LIST` / `TIMEZONE_GROUPS` | `dialects.ts` | 方言与时区上下文 |
| `actions.setRaw(text)` | `useCronEditor.ts` | **应用表达式的唯一入口**，自动进撤销栈并写历史 |
| `ReminderPanel` / `DescriptionCard` / `ExecutionTimeline` | `src/components/` | 结果卡的视觉与交互范式 |

### 2.2 硬约束

1. **无损与可逆**：解析结果绝不自动覆盖用户当前表达式；必须二次确认。应用时走 `actions.setRaw()`，用户可用 `Ctrl+Z` 回退。
2. **方言是一等公民**：按当前 `doc.dialect` 生成，遵守字段数、周编号（0/7 与 1）、日/周 `?` 互斥规则、秒与年字段。
3. **时区**：按当前 `doc.timezone` 解释「9 点」；`aws6` 固定 UTC，需提示所选时区不生效。
4. **零运行时依赖、纯前端**：自研规则词典，不引入 NLP 库、不接大模型、不上传用户输入。
5. **不编造**：无法可靠解析时明确拒绝并给结构化兜底，绝不猜一个表达式塞给用户。
6. **生成即自检**：任何生成结果都必须经过 `parseExpression → validate → describe → preview` 四步，出现 `error` 就降级为候选或失败。

---

## 3. 领域难点：cron 不是「一个时间」

> 这是本功能最重要的设计依据，也是最容易误导用户的地方。

cron 表达式描述的是**周期性匹配规则**，不是一次性的时间点。用户说「输入一个时间」，实际可能包含四种完全不同的语义：

| 用户输入 | 真实意图 | 合理映射 | 必须告知 |
| --- | --- | --- | --- |
| `9点` / `09:30` | 每天这个时刻 | `0 9 * * *` / `30 9 * * *` | 「未指定重复方式，按每天」 |
| `每 5 分钟` | 周期，无绝对时刻 | `*/5 * * * *` | 步长只在字段内生效 |
| `2026-11-20 09:00` / `11月20号 9点` | **只执行一次** | cron 无法表达「仅一次」；只能映射为每年 `0 9 20 11 *`，或带年字段 `0 0 9 20 11 ? 2026`（Quartz/AWS）使其过期 | **强制二次确认 + 警告**：前者每年重复，后者 2026 年之后永不再触发；一次性任务应使用 `at` / 调度器的一次性触发器，不是 cron |
| `明天 9 点` / `30 分钟后` / `下周一` | 相对时间 | 无法映射 | 明确拒绝，给出替代建议 |

**P0 决策**：

- 只生成**周期性**表达式；绝对日期降级为「每年该月该日」或「指定年份」，并强制展示警告与确认。
- 相对时间、纯一次性时间、`随机`、`只跑一次` 一律拒绝并给建议，不生成表达式。
- 不在结果里出现「已设置定时提醒」这类措辞；本工具只生成表达式，不执行任务。

### 3.1 缺失信息的默认假设（全部要在结果卡显式列出）

| 缺失项 | 默认值 | 提示文案 |
| --- | --- | --- |
| 分钟未写 | `0` | 「未写分钟，按整点 :00」 |
| 时刻未写 | `09:00` | 「未写具体时刻，默认 09:00」 |
| 重复方式未写 | 每天 | 「未写重复方式，按每天」 |
| 「每周」未写周几 | 周一 | 「默认每周一」 |
| 「每月」未写几号 | 1 号 | 「默认每月 1 日」 |
| 6/7 字段方言的秒 | `0` | 「秒字段按 0（整分/整点触发）」 |
| 7 字段方言的年 | `*` | 「年字段不限制」 |

### 3.2 口语词映射

| 词 | 映射 |
| --- | --- |
| 上午 / 早上 / 早晨 | 小时保持 0-11，`9点` → `9` |
| 下午 / 晚上 / 傍晚 | 12 小时制 +12，`下午3点` → `15`；`晚上9点` → `21` |
| 中午 / 正午 | `12:00` |
| 半夜 / 凌晨 / 午夜 | `00:00` |
| 半 / 一刻 / 三刻 | `:30` / `:15` / `:45` |
| 九点半 / 两点一刻 | `9:30` / `14:15`（含中文数字） |
| 工作日 / 上班日 | 周一至周五 |
| 周末 | 周六、周日 |
| 每隔 N 分钟 / 每 N 分钟 | `*/N`（分钟字段） |
| 每天 N 点到 M 点 | 小时区间 `N-M`，含 M 点整点 |
| 月底 / 最后一个周五 / 第 3 个周一 | `L` / `6L` / `2#3`，仅 Spring/Quartz/AWS 支持 |

### 3.3 同一意图在四种方言下的差异（生成器的验收基准）

以「工作日 09:00」为例：

| 方言 | 表达式 | 要点 |
| --- | --- | --- |
| Linux 5 | `0 9 * * 1-5` | 周日为 0/7，日周可同时写（OR） |
| Spring 6 | `0 0 9 * * 1-5` | 秒字段补 `0` |
| Quartz 7 | `0 0 9 ? * 2-6 *` | 周日为 1，日必须为 `?`，年字段 `*` |
| AWS 6 | `0 9 ? * 2-6 *` | 固定 UTC，年字段 `*`，最小粒度 1 分钟 |

以「每月最后一天 00:00」为例：

| 方言 | 表达式 | 要点 |
| --- | --- | --- |
| Linux 5 | 不支持 `L` | 提供两个候选：① 切换方言；② `0 0 28-31 * *` 并警告「28/29/30/31 都会触发，不精确」 |
| Spring 6 | `0 0 0 L * *` | 原生 `L` |
| Quartz 7 | `0 0 0 L * ? *` | 日为 `L` 时周必须 `?` |
| AWS 6 | `0 0 L * ? *` | 同上 |

### 3.4 其它语义雷区

- **「每隔 35 分钟」**：`*/35` 在分钟字段是每小时 0、35 分，不是每 35 分钟。检测到不能整除 60 的步长时给出警告并建议改用 `0,35` 明示，或换用 `rate`/固定间隔调度。
- **「每 10 秒」**：Linux/AWS 无秒字段，拒绝并建议切到 Spring/Quartz；AWS 另有「不支持快于 1 分钟」限制。
- **日与周同时受限**：Linux 是「或」（并集），Quartz/AWS 必须有一个 `?`。生成器按方言产出，释义卡要显式说明。
- **2 月 30 日 / 2 月 29 日**：复用 `validate` 的 `never` / `leap-year` 警告。
- **DST**：「每天 02:30」在夏令时切换日可能跳过或重复，结果卡复用 `preview` 的 `dst` 标记。

---

## 4. 功能范围

| 优先级 | 功能 | 说明 |
| --- | --- | --- |
| P0 | 一句话输入框 | 中文口语 / `HH:mm` / 纯时间字符串，debounce 250ms 实时解析 |
| P0 | 结果确认卡 | 生成表达式（当前方言）+ 中文释义 + 未来 3 次执行 + 假设清单 + 警告清单 +「应用到编辑器 / 复制 / 取消」 |
| P0 | 两步确认 | 默认绝不覆盖当前表达式；点击应用后走 `actions.setRaw()`，可撤销 |
| P0 | 结构化兜底表单 | 解析失败或用户点「精确输入」时展开：时刻（`time` 输入）+ 重复方式（每天/每周/每月/每年/按间隔）+ 星期多选 / 日期 / 月份 + 时段限制 |
| P0 | 拒绝与建议 | 相对时间、一次性时间、不支持语法给出明确原因和下一步建议 |
| P0 | 示例短语 | 8-10 个可点击 chips，点击即填入并解析 |
| P1 | 多候选消歧 | 歧义输入给 2-3 张候选卡，展示各自表达式与释义，用户点选 |
| P1 | 输入片段高亮 | 在输入框下方标出被识别的时间词、周期词、星期词 |
| P1 | 生成历史 | 最近 5 次输入与结果，复用 `localStorage` |
| P2 | 反向教学 | 展示「这句话对应哪个字段」，点击跳到对应字段编辑器 |
| P2 | 更多口语 | 农历、节假日、「最后一个工作日」、跨天时段 `22:00-02:00` |

**非目标**：不接大模型 / 第三方 NLP；不承诺理解任意自然语言；不生成一次性调度；不修改现有调度器；不上传任何输入内容。

---

## 5. 输入形态与页面布局

新组件 `SmartInput.vue` 放在**左栏最顶部**（字段编辑器之上），符合「先生成、再微调」的动线：

```text
┌── 顶栏：方言 / 时区 / 主题 / 速查 ────────────────────────────────────┐
┌── 表达式主控台（sticky，保持不变） ───────────────────────────────────┐
├───────────────────────────────────┬──────────────────────────────────┤
│ ┌ SmartInput / 一句话生成 ───────┐ │ ┌ 人话释义 ────────────────────┐ │
│ │ [ 每周一到周五上午九点半    ↵] │ │ │ 现有内容不变                  │ │
│ │ 示例：[每5分钟][每天9点]...    │ │ └──────────────────────────────┘ │
│ │ ┌ 解析结果 ─────────────────┐ │ │ ┌ 未来执行时间轴 ──────────────┐ │
│ │ │ 0 30 9 * * 1-5            │ │ │ │ 现有内容不变                  │ │
│ │ │ 周一至周五，在 09:30 执行  │ │ │ └──────────────────────────────┘ │
│ │ │ 下次 2026-11-16 09:30      │ │ │ ┌ 到点提醒 ────────────────────┐ │
│ │ │ 假设：未写秒，按 0          │ │ │ │ 现有内容不变                  │ │
│ │ │ [应用到编辑器][复制][取消]  │ │ │ └──────────────────────────────┘ │
│ │ └───────────────────────────┘ │ │ ┌ 历史表达式 ──────────────────┐ │
│ └───────────────────────────────┘ │ └──────────────────────────────┘ │
│ ┌ 字段编辑器 / 预设 / 校验 ──────┐ │                                  │
└───────────────────────────────────┴──────────────────────────────────┘
```

三种输入形态共用同一套槽位模型：

| 形态 | 触发 | 用途 |
| --- | --- | --- |
| A 一句话（主） | 默认 | 覆盖 80% 常见表达，最快 |
| B 结构化精确表单 | 点「精确输入」或解析失败自动展开 | 保证任何用户都能拿到结果；日期部分明确标注「仅一次无法用 cron 表达」 |
| C 候选卡（P1） | 解析返回 `ambiguous` | 消歧，例如「每周」未写周几给「每周一 / 工作日 / 每天」候选 |

**结构化表单的「不重复 / 仅一次」选项**：选中后不生成表达式，展示说明卡片 —— cron 表达周期性规则，一次性执行请用调度器的一次性触发器；同时提供「转为每年此日重复」的快捷按钮。

---

## 6. 解析架构与接口设计

### 6.1 管线（全部为纯函数）

```text
原始输入
  → normalize（全角转半角、去多余空白、中文数字转阿拉伯、统一「点/时/:」）
  → tokenize（时间词 / 周期词 / 星期词 / 日期词 / 时段词 / 步长词，记录位置）
  → fillSlots（槽位填充 + 冲突检测）
  → classifyIntent（interval / daily / weekly / monthly / yearly / range / unsupported）
  → applyDefaults（补齐缺失项，产出 assumptions）
  → generateExpression（按 dialect 生成）
  → selfCheck（parseExpression → validate → describe → preview）
  → NaturalParseResult（ok / ambiguous / unsupported / error）
```

### 6.2 类型形状（放在 `src/cron/natural.ts`）

```ts
export interface GenerationContext {
  dialect: Dialect
  timezone: string
  now: Date
}

export interface TimePoint {
  hour: number
  minute: number
  second?: number
}

export type TimeIntent =
  | { kind: 'interval'; unit: 'second' | 'minute' | 'hour'; every: number; from?: number }
  | { kind: 'daily'; at: TimePoint }
  | { kind: 'weekly'; weekdays: number[]; at: TimePoint }       // weekday0：0=周日
  | { kind: 'monthly'; days: number[] | 'last' | 'lastWeekday' | 'nthWeekday'; nth?: number; weekday?: number; at: TimePoint }
  | { kind: 'yearly'; month: number; day: number; at: TimePoint; year?: number }
  | { kind: 'range'; hours: [number, number]; everyMinutes: number; weekdays?: number[] }
  | { kind: 'unsupported'; reason: string }

export interface TimeSlots {
  at?: TimePoint
  weekdays?: number[]
  days?: number[]
  months?: number[]
  year?: number
  every?: number
  unit?: 'second' | 'minute' | 'hour'
  hourRange?: [number, number]
  period?: 'am' | 'pm'
  date?: { month: number; day: number; year?: number }
}

export interface NaturalCandidate {
  label: string
  intent: TimeIntent
  expression: string
  reason: string
}

export interface NaturalParseResult {
  status: 'ok' | 'ambiguous' | 'unsupported' | 'error'
  intent?: TimeIntent
  slots: Partial<TimeSlots>
  expression?: string                  // 当前方言下的结果
  candidates?: NaturalCandidate[]      // ambiguous 时
  assumptions: string[]                // 采用的默认值
  warnings: string[]                   // 每年重复、不精确、高频、DST 等
  suggestions: string[]                // 失败/不支持时的下一步
  matched: Array<{ start: number; end: number; kind: string }>
  description?: string                 // 复用 describe
  nextRuns?: string[]                  // 复用 preview，最多 3 条
}

export function parseNaturalTime(input: string, context: GenerationContext): NaturalParseResult
export function generateExpression(intent: TimeIntent, context: GenerationContext): string
export function buildFromSlots(slots: TimeSlots, context: GenerationContext): string
```

### 6.3 生成器设计

`buildFromSlots` 不复用 `Preset`（`Preset` 只有 `minute/hour/dom/month/dow` 字符串，表达不了秒、年、步长单位），但复用同一套路：

1. 把槽位翻译成 `Partial<Record<FieldKey, string>>` 的片段表；
2. 按 `DIALECTS[dialect].fields` 顺序取片段，缺失字段用默认值：`second → '0'`、`year → '*'`、其它 `'*'`；
3. 日/周规则：
   - `dayRule === 'exclusive'`（Quartz/AWS）：受限字段保留，另一字段强制 `?`；两者都未受限时 `dow = '?'`；
   - `dayRule === 'or'`（Linux/Spring）：直接写 `*` 或具体值，不需 `?`；
4. 周编号用 `fromWeekday0(weekday0, spec.weekdayBase)` 转换；
5. 多个离散值用 `valuesToSegment` 折叠连续区间；
6. `L / W / #` 只在 `spec.extras` 允许时输出，否则返回 `unsupported` 并给候选。

生成后立刻 `parseExpression(expr, dialect, timezone)` 回读，再依次跑 `validate` / `describe` / `preview`；任一 `error` 都不返回 `ok`。

---

## 7. 规则词典与映射表（P0 基准用例）

| 输入 | 意图 | Linux 5 结果 | 备注 |
| --- | --- | --- | --- |
| `9点` / `09:00` | daily 09:00 | `0 9 * * *` | 假设：每天、整点 |
| `上午9点半` / `九点半` | daily 09:30 | `30 9 * * *` | 中文数字 + 「半」 |
| `下午3点` / `15:00` | daily 15:00 | `0 15 * * *` | 12 小时制 +12 |
| `中午12点` | daily 12:00 | `0 12 * * *` | |
| `半夜` | daily 00:00 | `0 0 * * *` | |
| `每5分钟` | interval 5m | `*/5 * * * *` | |
| `每半小时` | interval 30m | `*/30 * * * *` | |
| `每小时` | hourly | `0 * * * *` | |
| `每小时的第15分` | hourly@15 | `15 * * * *` | |
| `每隔2小时` | interval 2h | `0 */2 * * *` | 提示「每天 0、2、4… 点」 |
| `每天9点` | daily | `0 9 * * *` | |
| `工作日9点` / `周一到周五9:00` | weekly | `0 9 * * 1-5` | |
| `每周末10点` | weekly | `0 10 * * 0,6` | |
| `每周一8:30` | weekly | `30 8 * * 1` | |
| `每月1号0点` | monthly | `0 0 1 * *` | |
| `每月15号` | monthly | `0 9 15 * *` | 假设：09:00 |
| `每季度首日9点` | yearly-ish | `0 9 1 1,4,7,10 *` | |
| `每年1月1日0点` | yearly | `0 0 1 1 *` | |
| `9点到18点每30分，工作日` | range | `*/30 9-18 * * 1-5` | 含 18 点整点，提示「最后一次为 18:30」 |
| `每10秒` | 秒级 | 不支持 | 建议切 Spring/Quartz → `*/10 * * * * *` |
| `每月最后一天` | `L` | 不支持 | 候选：切方言或 `0 0 28-31 * *`（不精确警告） |
| `2026-11-20 09:00` | 一次性 | `0 9 20 11 *` | **警告：每年 11/20 重复**；或候选 `0 0 9 20 11 ? 2026`（Quartz，过期后不再触发） |
| `明天9点` / `30分钟后` | 相对时间 | 拒绝 | 建议用一次性调度 |
| `只跑一次` / `随机时间` | 非 cron | 拒绝 | 说明 cron 只表达周期 |

---

## 8. 歧义、置信度与兜底

| 情况 | 处理 |
| --- | --- |
| 高置信（明确周期词 + 明确时刻） | 直接给 `ok` 结果卡 |
| 中置信（缺 1-2 项） | 仍给 `ok`，但把每个默认值写进 `assumptions`，用户可点「精确输入」修改 |
| 低置信 / 多解 | 返回 `ambiguous`，给 2-3 张候选卡；例：「每周」→ 每周一 / 工作日 / 每天 |
| 冲突（同时出现「每天」和「每周一」） | 返回 `error`，指出冲突片段，建议删掉一个 |
| 含无法识别片段（如「发邮件」） | 忽略非时间词但提示「已忽略：发邮件」，避免用户误以为整句都被理解 |
| 解析失败 | 自动展开结构化表单，并保留原输入；保证用户始终有出路 |
| 不支持的周期语义 | 返回 `unsupported`，列出原因 + 可切换方言 + 可替代写法 |

**兜底硬规则**：任何情况下都不把「猜出来的」表达式直接写进 `doc`；`actions.setRaw()` 只在用户点击「应用到编辑器」后调用一次。

---

## 9. 交互与视觉

- **视觉**：延续「时序编辑台」——墨蓝底、细网格、琥珀强调、`IBM Plex Mono` 展示表达式；输入框用大号等宽字（20-24px），下方示例 chips 为小圆角胶囊。不使用通用 SaaS 卡片模板、不引入新色系。
- **实时反馈**：输入 debounce 250ms；解析中显示轻量骨架，结果卡高度过渡淡入；命中的时间词在输入框下方以琥珀下划线标注（P1）。
- **结果卡**：表达式为主视觉；下方依次是中文释义、未来 3 次执行（复用 `preview` 格式）、`assumptions`（灰）、`warnings`（琥珀/红）、操作按钮。警告使用 `aria-live="polite"`。
- **主按钮**：「应用到编辑器」使用现有 `.btn.primary`；旁边「仅复制」「取消」为次要按钮。点击应用后 toast 提示「已生成并替换表达式，可 Ctrl+Z 撤销」。
- **键盘**：输入框 `Enter` 触发解析 / 若已是 `ok` 则应用；`Esc` 清空结果；候选卡可 Tab 选择。
- **响应式**：`<768px` 单列，示例 chips 换行，结果卡按钮组不溢出（复用现有 375px 适配经验）。
- **无障碍**：`label` 关联输入框、`aria-describedby` 指向假设与警告、错误不只用颜色、焦点环可见。

---

## 10. 与现有模块的集成点（最小侵入）

| 文件 | 改动 |
| --- | --- |
| `src/cron/natural.ts` | **新增**：类型、词典、normalize / tokenize / fillSlots / classify / buildFromSlots / parseNaturalTime，全是纯函数 |
| `src/cron/index.ts` | 新增一行 `export * from './natural'` |
| `src/components/SmartInput.vue` | **新增**：输入框、示例 chips、结果卡、候选卡、结构化兜底表单 |
| `src/styles/app.css` | 新增 `.smart-input*` 系列样式（约 120 行） |
| `src/App.vue` | 左栏顶部插入 `<SmartInput :doc="doc" :actions="actions" />` |
| `src/cron/__tests__/natural.test.ts` | **新增**：映射表、方言差异、歧义、拒绝、自检用例 |
| `docs/cron-editor-design.md` | 把自然语言输入从 P2 调整为已设计，链接到本文档 |

**不需要改动**：`ExpressionBar.vue`、`FieldEditor.vue`、`PresetBar.vue`、`ReminderPanel.vue`、`useCronEditor.ts` 的内部逻辑。应用表达式直接复用 `actions.setRaw(text)`（内部已含 `setRawText` + `addHistory` + 撤销栈），因此 `EditorActions` 接口保持不变。若后续要区分「手动输入 / 智能生成」的历史来源，再单独加可选字段。

---

## 11. 生成结果的校验与警告

生成器自检后，把 `validate(doc)` 的结果按来源分为两类，全部展示在结果卡：

| 来源 | 示例 |
| --- | --- |
| 生成器自身 | 一次性日期 → 每年重复警告；`*/35` 步长陷阱；「9 点到 18 点」的终点包含与最后一次触发说明；默认假设清单 |
| 复用 `validate` | `never`（2 月 30 日）、`high-frequency`（每分钟/每秒）、`day-or`（日周并集）、`fixed-timezone`（AWS UTC）、`past-year`（年字段过期）、`step-misconception` |
| 复用 `preview` | `dst === 'skipped' / 'repeated'` 的夏令时标记；366 天内无匹配的「永不到来」提示 |

出现任何 `severity === 'error'` 时，「应用到编辑器」按钮禁用，并给出修正建议。

---

## 12. 测试用例清单

| # | 输入 | 方言 | 期望 |
| --- | --- | --- | --- |
| 1 | `每周一到周五上午九点半` | linux5 | `30 9 * * 1-5`，释义含 09:30 与周一至周五 |
| 2 | 同上 | quartz7 | `0 30 9 ? * 2-6 *` |
| 3 | 同上 | aws6 | `30 9 ? * 2-6 *`，且含 UTC 警告 |
| 4 | `9点` | linux5 | `0 9 * * *`，assumptions 含「每天」「整点」 |
| 5 | `下午3点` | linux5 | `0 15 * * *` |
| 6 | `九点半` | spring6 | `0 30 9 * * *` |
| 7 | `每5分钟` | linux5 | `*/5 * * * *` |
| 8 | `每隔35分钟` | linux5 | `*/35 * * * *` + 步长陷阱警告 |
| 9 | `每10秒` | linux5 | `unsupported` + 建议切方言 |
| 10 | `每10秒` | spring6 | `*/10 * * * * *` |
| 11 | `每月最后一天` | linux5 | 候选卡：切方言 / `28-31` 不精确方案 |
| 12 | `每月最后一天` | quartz7 | `0 0 0 L * ? *` |
| 13 | `2026-11-20 09:00` | linux5 | `0 9 20 11 *` + 每年重复警告 |
| 14 | `明天9点` | linux5 | `unsupported`，建议一次性调度 |
| 15 | `每周` | linux5 | `ambiguous`，≥2 个候选 |
| 16 | `每天9点 每周一` | linux5 | `error`，指出冲突片段 |
| 17 | `9点发报表` | linux5 | `0 9 * * *`，提示已忽略「发报表」 |
| 18 | `2月30日9点` | linux5 | 生成但 `never` 警告，应用按钮禁用 |
| 19 | `9点到18点每30分，工作日` | linux5 | `*/30 9-18 * * 1-5` + 终点包含与最后一次触发说明 |
| 20 | `随便写点什么` | linux5 | 解析失败，自动展开结构化表单 |
| 21 | 任意 `ok` 结果 | 任意 | `parseExpression → validate` 无 error；`preview` 至少 1 条 |
| 22 | 点击「应用到编辑器」 | 任意 | `doc` 变化、`Ctrl+Z` 可回退、历史记录新增一条 |

---

## 13. 风险与边界

| 风险 | 应对 |
| --- | --- |
| **绝对日期被误解为「只跑一次」**（最高风险） | 强制二次确认 + 醒目警告；结构化表单的「仅一次」选项不生成表达式 |
| 自然语言覆盖有限被当成 bug | 文档与 UI 明确列出「支持的表达」；示例 chips 引导用户用支持的说法；失败必给结构化兜底 |
| 口语歧义（中文数字、12 小时制、跨天时段） | 默认值全部显式列出；低置信走候选卡，不静默选择 |
| 悄悄覆盖用户已编辑的表达式 | 两步确认 + 复用 `actions.setRaw()` 进撤销栈 |
| 方言差异导致生成非法表达式 | 生成后强制 `parseExpression + validate` 自检；error 时禁用应用按钮 |
| 性能 | 纯同步规则匹配，目标 < 5ms；debounce 250ms；不引入异步/网络 |
| 隐私 | 输入不上传、不写日志；仅结果应用后按现有逻辑存 `localStorage` |

---

## 14. 验收标准

1. 第 7 节映射表的 P0 用例 100% 通过，且四种方言输出与第 3.3 节基准一致。
2. 所有 `ok` 结果经 `parseExpression + validate` 无 `error`，且 `preview` 至少返回 1 条未来执行时刻。
3. 一次性/绝对日期输入必定出现「每年重复」警告，且需要二次确认。
4. 相对时间、不支持语法返回 `unsupported/error` 并给出可操作建议，不生成表达式。
5. 未点击「应用到编辑器」前，`doc` 与主控台表达式完全不变。
6. 应用后 `Ctrl+Z` 可回退，历史记录新增，字段编辑器自动同步为新表达式。
7. 解析失败时结构化表单可用，用户仍能生成合法表达式。
8. 375px / 768px / 1440px 三档无横向溢出；键盘可完成「输入 → 解析 → 应用」全流程。
9. 无新增运行时依赖；`npm run test` / `typecheck` / `build` 全绿。

---

## 15. 实施计划（确认文档后执行）

| 阶段 | 交付 |
| --- | --- |
| 1 | `src/cron/natural.ts` 类型 + normalize/tokenize + 槽位模型，配套单测 |
| 2 | 意图分类 + `buildFromSlots` 生成器 + 自检管线，跑完第 12 节 1-14 用例 |
| 3 | `SmartInput.vue` 与样式：输入框、示例 chips、结果卡、假设/警告、应用与复制 |
| 4 | 结构化兜底表单、候选消歧（P1）、无障碍与响应式、浏览器端到端验证、文档回链 |

首版范围 = P0，已按本表四阶段全部落地；P1/P2 视反馈追加。实现状态与差异见第 17 节。

---

## 16. 参考资料

- 本项目主设计文档：`docs/cron-editor-design.md`
- [crontab(5) — Linux manual page](https://man7.org/linux/man-pages/man5/crontab.5.html)：字段范围、步长不跨字段、日/周 OR 语义、DST
- [Quartz CronTrigger Tutorial](https://www.quartz-scheduler.org/documentation/quartz-2.3.0/tutorials/crontrigger.html)：`? L W #`、日周互斥、年字段
- [Spring Framework — Task Execution and Scheduling](https://docs.spring.io/spring-framework/reference/integration/scheduling.html)：6 字段与宏
- [Amazon EventBridge — Schedule patterns](https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-scheduled-rule-pattern.html)：6 字段、固定 UTC、分钟级下限
- [Kubernetes — CronJob](https://kubernetes.io/docs/concepts/workloads/controllers/cron-jobs/)：时区字段与漏跑/并发语义

---

## 17. 实现状态（v0.1，2026-11-13）

| 阶段 | 交付 | 状态 |
| --- | --- | --- |
| 1 | `src/cron/natural.ts` 类型 + normalize / tokenize + 槽位模型，配套单测 | 已完成 |
| 2 | 意图分类 + `buildFromSlots` 生成器 + 自检管线，跑完第 12 节 1-14 用例 | 已完成 |
| 3 | `SmartInput.vue` 与样式：输入框、示例 chips、结果卡、假设/警告、应用与复制 | 已完成 |
| 4 | 结构化兜底表单、候选消歧、无障碍与响应式、文档回链 | 已完成 |

实际落地文件：

| 文件 | 改动 |
| --- | --- |
| `src/cron/natural.ts` | 新增：类型、规则词典、管线、四种方言生成器、自检、候选降级 |
| `src/cron/index.ts` | 新增 `export * from './natural'` |
| `src/components/SmartInput.vue` | 新增：输入框、示例、结果确认卡、候选卡、结构化表单 |
| `src/styles/app.css` | 新增 `.smart-*` 样式与 768px 适配 |
| `src/App.vue` | 左栏顶部插入 `<SmartInput :doc="doc" :actions="actions" />` |
| `src/cron/__tests__/natural.test.ts` | 新增 65 项单测 |
| `docs/cron-editor-design.md` | 14.2 / 14.3 更新，新增 14.5 实现说明 |

验收对照：

1. 第 7 节映射表与第 3.3 节方言基准全部通过；`npm run test` 107 / 107、`npm run typecheck` 无错误、`npm run build` 通过。
1a. 真实 Edge 浏览器端到端：首轮 18 / 18、识别与下拉修复后 12 / 12、时段文案修正后 9 / 9。覆盖生成 → 确认前不覆盖 → 应用到编辑器 → 撤销回退 → 候选卡 → 拒绝 → 失败自动展开表单 → 切换 Quartz 按方言生成 → 时段识别 → 下拉回填与改值 → 时段结果卡文案 → 控制台 0 错误；1440px 与 375px 截图正常，375px 无横向溢出。
2. 所有 `ok` 结果经 `parseExpression + validate` 无 `error`，且 `preview` 至少 1 条（`canApply=true` 的前提）。
3. 绝对日期必定带「每年重复」警告；相对时间、一次性、随机、跨字段固定间隔均拒绝且不生成表达式。
4. 未点击「应用到编辑器」前 `doc` 不变；应用走 `actions.setRaw()`，可 `Ctrl+Z` 回退并写入历史。
5. 解析失败自动展开结构化表单；「只执行一次」不生成表达式，给出一次性调度建议与「转为每年此日重复」。
6. 无新增运行时依赖；输入不上传、不写日志。

与设计文档的接口差异已列在 `docs/cron-editor-design.md` 14.5 节；时段识别修复与「全下拉设置 / 识别结果回填下拉」见 14.6 节；时段终点规则调整见 14.8 节。P1（多候选消歧已部分实现：候选卡；输入片段高亮以「已识别」chips 实现；生成历史未实现）与 P2 仍为待办。

补充约定（第 7 节映射表之外）：

| 输入 | 语义 | Linux 5 | Spring 6 |
| --- | --- | --- | --- |
| `周日上午10点到晚上20点` | 时段，未写间隔按每小时整点，含 20:00 | `0 10-20 * * 0` | `0 0 10-20 * * 0` |
| `每天上午8点到下午18点` | 时段，未写间隔按每小时整点 | `0 8-18 * * *` | `0 0 8-18 * * *` |
| `8点到下午6点每30分` | 终点 12 小时制折算 | `*/30 8-18 * * *` | `0 */30 8-18 * * *` |
| `每周三下午3点到晚上10点` | 时段 + 限定星期 | `0 15-22 * * 3` | `0 0 15-22 * * 3` |
| `9点 15点` | 多个独立时刻 | `error`，不生成 | `error`，不生成 |

**终点小时包含该整点**（`到 18 点` = 小时字段 `9-18`，`到 20 点` = `10-20`）：整点触发最后一次就是该整点，例如「周日上午10点到晚上20点」最后一次为 `20:00`。带分钟间隔时，终点小时这一小时内也按间隔触发：`9点到18点每30分` 最后一次为 `18:30`，结果卡会提示「如需严格停在 18:00，请拆成两条规则或改用每小时整点」。`到 24 点` 等于次日 0 点，单条 cron 无法在同一天内表达，小时字段退到 `23` 并提示另建规则。结果卡会显式列出默认假设与最后一次触发时刻；不确定时改用「下拉设置」逐项指定（结束小时下拉标注「含该整点」）。文案修正详见 `docs/cron-editor-design.md` 14.7 节，规则调整详见 14.8 节。
