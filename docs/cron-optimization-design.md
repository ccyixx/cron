# CRON 可视化配置页面 · 优化设计文档

> 目标：在现有「表达式主控台 + 自然语言生成 + 预览 + 到点提醒」能力基础上，补齐**便捷操作**并强化**错误可见性**，让页面做到「好设、易改、错得清」。
> 适用范围：`src/components/*`、`src/composables/useCronEditor.ts`、`src/cron/*`（cron 内核）。
> 设计原则：**不破坏现有内核语义**；所有新功能基于已有 API 实现（见文末「现有能力锚点」）。

---

## 1. 优化目标与分级

| 维度 | 现状 | 目标 |
| --- | --- | --- |
| 错误提示 | 右侧 IssueList 列出错误，点击可聚焦字段 | 错误**直接落在字段卡片上**，给出「为什么不会触发」的解释与一键修复 |
| 便捷配置 | 卡片下拉 + 字段原文 + 符号按钮 | 增加「步进 / 模版 / 一键重置」等图形化快捷构建器，少打字 |
| 预览 | 时间轴列出未来 N 次 | 增加**日历热力图 + 时区对照 + 下一执行倒计时** |
| 配置复用 | 历史记录（最近 10 条） | 增加**收藏夹 + 导出 + 链接分享** |
| 全局易用 | 撤销/重做 + 主题切换 | 补全**键盘快捷键 + 状态栏 + 偏好持久化** |

优先级：
- **P0（必做）**：字段级错误高亮与解释、单字段一键重置、步进快捷生成器、键盘快捷键、状态栏。
- **P1（重要）**：日历热力图、时区对照、收藏夹、示例库、模版库、操作确认。
- **P2（增强）**：链接分享、自然语言候选对比、导出 JSON/Quartz 工程片段、无障碍增强。

---

## 2. 错误处理与「指出错误」规范（重点）

这是用户最关切的点。当前 `validate(doc)` 返回 `Issue[]`，并提供 `issuesForField(issues, key)` 可按字段过滤；`hasErrors(issues)` 判断严重级别。优化如下：

### 2.1 字段卡片内联错误
- 每个 `Issue` 携带 `field`（字段 Key 或 `'expression'`）。`ExpressionBar` 渲染字段卡片时调用 `issuesForField(issues, field.key)`，若有该字段的错误：
  - 卡片加 `.has-error` 红边 + 顶部红色胶囊「⚠ N 处问题」；
  - 卡片底部展开**可关闭的解释条**：用一句话说明错误原因（复用 `Issue.message` 的「人话」版本）。
- 顶部新增**全局错误横幅**：当 `hasErrors(issues)` 为真时，在表达式主控台标题下方显示「当前表达式无法使用（N 处错误）」，点击展开全部 `Issue` 列表（沿用现有 IssueList 的聚焦跳转）。

### 2.2 「为什么不会触发」解释器
对 `validate` 标记为 `never`（永不触发）或「语义冲突」的 `Issue`，除原因外额外提供：
- **定位**：高亮冲突的两个字段卡片（如 Quartz 的 日/周 都非 `?`）。
- **建议修复**：按钮「自动修复」调用现有 `replaceField` / `setDialect` 的纠正逻辑（内核已能自动把另一边置 `?`），或给出人工修改提示。
- 文案模板（建议在内核 `validate.ts` 中结构化返回 `reason` / `fix` / `severity`，前端直接渲染）：
  - `invalid` → 「{字段} 的取值 {值} 超出范围 {min}–{max}」
  - `conflict` → 「{方言} 要求日、周至少其一为 ?，当前两者都指定了值」
  - `never` → 「{字段A} 与 {字段B} 的取值没有交集，表达式永远不会触发」
  - `unsupported` → 「{方言} 不支持 {语法}，可改用 {替代}」

### 2.3 校验时机与反馈
- 实时校验：每次 `doc` 变更后立即 `validate`，错误即时回显（已有机制）。
- 原文输入非法时：输入框红色描边 + 下方红字原因，且不覆盖主表达式（确认前不覆盖，已有行为保留）。

---

## 3. 便捷操作功能清单

### 3.1 字段卡片增强
1. **单字段一键重置**：卡片右上角「↺」按钮 → `replaceField(doc, key, '*')`（日/周按方言选 `*` 或 `?`），并入撤销栈。
2. **字段级人话解释**：卡片底部小字显示 `describe(doc).fields[key]` 的摘要（如「每小时的第 0 分钟」），让用户确认配置意图。
3. **步进快捷生成器**（替代手敲 `*/N`）：在字段原文输入框旁增加「步进」微表单：
   - 输入：起始（默认 `*`）、步长 N、结束（可选）；
   - 生成 `start/N[/end]` 调用 `setInterval(doc, key, start, every, end)`；
   - 已有时 `*/30` 等片段时，表单自动回填当前值。
4. **范围快捷生成器**：复用 `setRange(doc, key, from, to)`，卡片内「从 __ 到 __」两选一生成 `from-to`。

### 3.2 快捷模版库（升级 PresetBar）
- 在现有 `PRESETS` 之外，新增**分场景模版**（用 `buildPreset` 生成）：
  - 每 5/10/15/30 分钟、每小时整点、每天 0 点、每周一 9:00、每月 1 号、每季度首月 1 号、工作日 9–18 每 30 分、每 2 小时。
- 模版以网格按钮呈现，hover 显示生成的表达式预览；点击即 `setRawText` 应用并记入历史。
- 「在当前表达式基础上叠加」模式：把模版仅替换某个字段（如「把分钟改成每 15 分」），降低整体重写成本。

### 3.3 自然语言增强
- **示例库**：展示 `NATURAL_EXAMPLES` 为可点击 chips，「点一下就生成」，降低新用户门槛。
- **歧义显式提示**：当 `NaturalParseResult.status === 'ambiguous'` 时，候选卡显示「你是指 A 还是 B？」并列出 `NaturalCandidate` 让用户点选确认（已有 candidate 机制，强化 UI）。
- **常用语补全**：输入时根据 `tokenize`/`fillSlots` 结果，在下拉里提示可补全日/周/时段短语。

### 3.4 历史 / 收藏 / 分享
- **收藏夹**：在历史面板增加「☆ 收藏」操作，收藏项持久化到 `localStorage`（独立于最近使用），可命名、分组、删除。
- **导出**：按钮导出当前表达式为文本 / JSON（`{ expression, dialect, timezone, description }`），便于粘贴到 Jenkins / Quartz / Spring 配置。
- **链接分享（P2）**：把 `{expression, dialect, timezone}` 编码进 URL hash（`#c=...`），打开即还原；同时作为「复制链接」入口。

### 3.5 预览增强
- **日历热力图**：用 `preview(doc, 60)` 取未来 60 次，按日期聚合，在月历上高亮有触发的日期（复用现有 `preview` 与 `formatWall`）。
- **时区对照**：利用 `TIMEZONES` / `timezoneLabel` 增加时区选择，`doc.timezone` 改动即重算预览；并并排显示「服务器时间 / 你本地时间」的下一执行时刻。
- **下一执行倒计时**：在 `ExecutionTimeline` 顶部显示「距下次执行还有 HH:MM:SS」，基于 `preview(doc,1)` 的 `nextWall` 与 `clock` 实时刷新（reminder 已有 `clock`）。

---

## 4. 全局易用性

### 4.1 键盘快捷键（加到底部状态栏提示）
- `1`–`7`：选中对应字段卡片（秒/分/时/日/月/周/年）。
- `←`/`→`：在字段间移动（已有 `shift`，保持）。
- `Ctrl/Cmd+Z` / `Ctrl+Shift+Z`：撤销/重做（已有）。
- `/`：聚焦「字段原文」输入框；`e`：切换编辑原文模式；`c`：复制表达式。
- `?`：打开快捷键速查浮层。
- 所有快捷键在 `useCronEditor` 的 `onKeydown` 中集中处理，并忽略输入框聚焦时的冲突键。

### 4.2 状态栏与偏好持久化
- 底部新增状态栏：显示当前方言、字段数、是否有效、快捷键提示。
- 偏好持久化：主题（已有 `toggleTheme`）、上次方言、时区、最近字段选择写入 `localStorage`，下次打开自动恢复。

### 4.3 操作确认与防呆
- 切换方言（`setDialect`）若会改变语义（如 5→6 字段丢秒），弹出确认并展示将产生的 `issues` 差异。
- 「重置全部」增加二次确认。

### 4.4 无障碍
- 字段卡片 `role=button` + `aria-pressed`（已有），补充 `aria-describedby` 指向字段解释；错误条 `role=alert`。

---

## 5. 实施阶段建议

| 阶段 | 范围 | 关键改动 | 验收 |
| --- | --- | --- | --- |
| **P0** | 错误内联 + 一键重置 + 步进生成器 + 快捷键 + 状态栏 | `ExpressionBar.vue`、`useCronEditor.ts`、`validate.ts`（结构化 Issue） | 字段错误可见可点；重置/步进可用；快捷键生效 |
| **P1** | 日历热力图 + 时区对照 + 收藏夹 + 示例库 + 模版库 | 新组件 `CalendarHeatmap.vue`、`FavoritesBar.vue`、`TemplateGrid.vue`、`useFavorites.ts` | 预览直观；收藏/模版可复用 |
| **P2** | 链接分享 + 候选对比 + 导出 + 无障碍 | `router`/hash 编解码、`describe` 增强 | 链接可还原；导出可用 |

---

## 6. 验收标准（可自动化）
- 错误场景：构造非法/永不触发表达式，验证对应字段卡片出现红边 + 解释条 + 全局横幅，`issuesForField` 命中正确。
- 便捷场景：点击「每 15 分」模版、步进生成器生成 `*/15`、单字段重置生成 `*`，且均可 `Ctrl+Z` 撤销。
- 预览场景：日历热力图高亮日期数与 `preview(doc,60)` 命中日期一致。
- 易用场景：键盘 `3` 选中「小时」卡片、`c` 复制并弹出顶部居中「已复制」。
- 回归：`npm run test` 不降、`npm run build` 通过、控制台 0 错误。

---

## 实施记录

### P0 已落地（2026-11-16）

| 能力 | 实现位置 | 说明 |
| --- | --- | --- |
| 字段级错误内联 | `ExpressionBar.vue` / `app.css` | 卡片红边红底 + 字段名红色圆点 + 取值转红；选中字段下方出现 `.eb-field-issues` 解释条（错误/提醒 + 原因 + 建议） |
| 日/周冲突联动高亮 | `ExpressionBar.vue` | `day-conflict` / `question-required` 这类挂在 `expression` 上的错误，同时标红日、周两张卡片 |
| 全局错误横幅 | `ExpressionBar.vue` | 字段数量不符、宏不支持等表达式级错误显示 `.eb-alert`，含首条原因与剩余条数 |
| 单字段一键重置 | `useCronEditor.ts` → `actions.resetField` | 走 `setFieldMode(key,'every')`，自动按方言选 `*` / `?` 并修正互斥字段，可撤销 |
| 步进快捷生成器 | `ExpressionBar.vue` | 起点 / 步长 / 结束值三输入 + 「生成」，调用 `actions.setInterval`；当前片段实时回显 |
| 键盘快捷键 | `App.vue` | `1`–`7` 选字段、`/` 聚焦原文、`c` 复制、`e` 原文模式、`?` 速查、`Esc` 关闭/失焦、`Ctrl+Z` / `Ctrl+Shift+Z` |
| 底部状态栏 | `App.vue` / `app.css` | 方言 · 字段数 · 有效性（错误/提醒数）+ 快捷键提示；移动端隐藏快捷键区 |

回归：单测 108 / 108；`npm run build` 通过；真实 Edge / CDP 13 / 13（状态栏、快捷键 1–7//?/c/Esc、步进生成 `*/15`、单字段重置为 `*`、字段超范围标红与解释条、字段数量不符的全局横幅、控制台 0 错误）。

### P1 / P2 已落地（2026-11-16）

| 能力 | 实现位置 | 说明 |
| --- | --- | --- |
| 触发日历热力图 | 新组件 `CalendarHeatmap.vue` | 未来 60 次按日聚合，月历三档热力（1 / 2–3 / ≥4 次），月份切换 + 悬停显示当日触发时刻，错误时显示原因 |
| 下一执行倒计时 | `ExecutionTimeline.vue` | 顶部条实时显示 `HH:MM:SS`（每秒刷新，>1 天显示「N 天」） |
| 本地时区对照 | `ExecutionTimeline.vue` | 浏览器时区 ≠ 目标时区时，并排显示「你本地时间」的下一次触发 |
| 收藏夹 | 新组件 `FavoritesBar.vue` + `composables/useFavorites.ts` | 可命名（点击名称就地改）、载入、删除、去重、上限 30 条，独立 localStorage 键 `chrono-desk:favorites:v1`；入口在「▾ 更多」菜单 |
| 模版库扩充 | `cron/presets.ts` | 新增 每 30 分钟 / 每 2 小时 / 每天 00:00 / 每周五 18:00 / 每月 15 日 10:00 |
| 模版叠加模式 | `PresetBar.vue` + `actions.overlayPreset` | 开关叠加后，点模版只覆盖其声明的字段（如「每 2 小时」只改分/时，保留当前星期），日/周互斥仍由内核自动修正 |
| 链接分享 | `actions.copyShareLink` / `restoreFromHash` | `#c=base64url{表达式,方言,时区}`，地址栏同步；刷新自动恢复，含中文与时区安全编解码 |
| 导出 JSON | `actions.exportJson` | 下载 `{expression, dialect, timezone, description, nextRuns, exportedAt}` |
| 自然语言示例库 | 已有（`SmartInput.vue` chips） | 复核确认无需改动 |
| 候选对比 | 已有（`smart-candidates` 列表） | 复核确认无需改动 |
| 无障碍 | 新组件均带 `aria-label` / `role` / `title` | 热力图格子有 `aria-label` 描述触发情况，收藏删除按钮有独立名称 |

回归：单测 108 / 108；`npm run build` 通过（47 模块，187 kB）；lint 0 告警；真实 Edge / CDP 16 / 16（热力图渲染与高亮、月份标签、倒计时格式与每秒递减、时区对照、收藏增改载删、叠加保留星期字段、hash 写入与刷新恢复、导出提示、控制台 0 错误）；整页截图复核右列五面板布局无重叠。

---

## 附录：现有能力锚点（实现时直接复用，避免重复造轮子）
- **编辑内核**：`replaceField` `setFieldMode` `toggleValue` `setValues` `setRange` `setInterval` `setAdvanced` `setRawText` `setDialect` `setTimezone` `fieldSegment`（`cron/edit.ts`）。
- **校验**：`validate(doc)` → `Issue[]`、`hasErrors`、`issuesForField(issues, key)`（`cron/validate.ts`）——字段级错误高亮的核心。
- **方言/取值**：`DIALECT_LIST` `getFieldSpec` `getValueCells` `isSpecialAllowed` `expandMacro` `TIMEZONES` `timezoneLabel`（`cron/dialects.ts`）。
- **描述/预览**：`describe(doc, issues)`、`preview(doc, count, now)`、`formatWall`（`cron/describe.ts` `cron/preview.ts`）。
- **自然语言**：`NATURAL_EXAMPLES` `tokenize` `fillSlots` `NaturalParseResult`/`NaturalCandidate`（`cron/natural.ts`）。
- **状态**：`useCronEditor.ts` 已暴露 `doc/expression/issues/description/previewResult/history/actions` 等，新功能优先挂到该 composable 的 `actions` 上以保持一致。
