<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import type { CronDoc, Dialect, FieldKey, Issue } from '../cron'
import {
  DIALECT_LIST, DIALECTS, getFieldSpec, getValueCells, isSpecialAllowed, serialize,
} from '../cron'
import type { EditorActions } from '../composables/useCronEditor'

const props = defineProps<{
  doc: CronDoc
  issues: Issue[]
  activeField: FieldKey
  notices: string[]
  actions: EditorActions
  canUndo: boolean
  canRedo: boolean
}>()

const emit = defineEmits<{ select: [key: FieldKey] }>()

const rawMode = ref(false)
const draft = ref('')
const menuOpen = ref(false)

/* ---------------- 下拉网格弹层（一行 7 个取值） ---------------- */

interface QuickOption {
  value: string
  label: string
  title: string
}

const openMenu = ref<FieldKey | null>(null)
const menuPos = ref({ top: 0, left: 0 })

function optionsFor(field: {
  allowSkip: boolean
  cells: number[]
  labels: Record<number, string>
  specials: string[]
}): QuickOption[] {
  const options: QuickOption[] = [{ value: '*', label: '*', title: '每一（*）' }]
  if (field.allowSkip) options.push({ value: '?', label: '?', title: '不指定（?）' })
  for (const cell of field.cells) {
    const label = String(field.labels[cell] ?? cell)
    options.push({ value: String(cell), label, title: label })
  }
  for (const char of field.specials) {
    options.push({ value: char, label: char, title: char })
  }
  return options
}

function triggerLabel(field: {
  current: string
  text: string
  labels: Record<number, string>
}): string {
  if (!field.current) return field.text || '·'
  return field.labels[Number(field.current)] ?? field.current
}

function toggleMenu(key: FieldKey, event: MouseEvent) {
  if (openMenu.value === key) {
    openMenu.value = null
    return
  }
  const trigger = event.currentTarget as HTMLElement
  const block = trigger.closest('.field-block') as HTMLElement | null
  const rect = trigger.getBoundingClientRect()
  const blockRect = block?.getBoundingClientRect()
  const width = Math.min(352, window.innerWidth - 24)
  /* 视口内防溢出后，换算为相对卡片 left/top，使弹层始终贴在触发按钮正下方 */
  const absLeft = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12))
  menuPos.value = {
    top: rect.bottom - (blockRect?.top ?? rect.top) + 6,
    left: blockRect ? absLeft - blockRect.left : 0,
  }
  openMenu.value = key
}

const menuStyle = computed(() => ({
  top: `${menuPos.value.top}px`,
  left: `${menuPos.value.left}px`,
}))

function closeMenus() {
  openMenu.value = null
  menuOpen.value = false
}

onMounted(() => document.addEventListener('click', closeMenus))
onUnmounted(() => document.removeEventListener('click', closeMenus))

/* ---------------- 简化版（适合嵌入表单） ---------------- */

const COMPACT_KEY = 'chrono-desk-compact'
const compact = ref(localStorage.getItem(COMPACT_KEY) === '1')

function toggleCompact() {
  compact.value = !compact.value
  localStorage.setItem(COMPACT_KEY, compact.value ? '1' : '0')
}

const exprText = computed(() => serialize(props.doc))

/** 片段能被下拉直接表达时返回对应值，否则返回空串（显示「自定义」选项）。 */
function simpleSegmentValue(segment: string, cells: number[]): string {
  if (segment === '*' || segment === '?') return segment
  if (/^\d+$/.test(segment) && cells.includes(Number(segment))) return segment
  return ''
}

function specialsFor(dialect: Dialect, key: FieldKey): string[] {
  if (key !== 'dom') return []
  return ['L', 'LW'].filter((char) => isSpecialAllowed(dialect, key, char.includes('W') ? 'W' : 'L'))
}

/** 日 / 周互斥冲突：错误挂在 expression 上，但需要在日与周两张卡片上同时标红。 */
const conflictKeys = computed(() => {
  const keys = new Set<FieldKey>()
  for (const issue of props.issues) {
    if (issue.code === 'day-conflict' || issue.code === 'question-required') {
      keys.add('dom')
      keys.add('dow')
    }
  }
  return keys
})

const fields = computed(() => DIALECTS[props.doc.dialect].fields.map((key, index) => {
  const fieldSpec = getFieldSpec(props.doc.dialect, key)
  const segment = props.doc.fields[key]?.segment ?? ''
  const cells = getValueCells(props.doc.dialect, key)
  const own = props.issues.filter((issue) => issue.field === key)
  const hasError = own.some((issue) => issue.severity === 'error') || conflictKeys.value.has(key)
  return {
    key,
    index,
    label: fieldSpec.label,
    range: fieldSpec.hint,
    text: segment,
    hasError,
    hasWarning: !hasError && own.some((issue) => issue.severity === 'warning'),
    issueCount: own.length,
    cells,
    labels: fieldSpec.labels,
    allowSkip: isSpecialAllowed(props.doc.dialect, key, '?'),
    specials: specialsFor(props.doc.dialect, key),
    current: simpleSegmentValue(segment, cells),
  }
}))

/** 当前选中字段自身的问题（不含全局 expression 问题）。 */
const activeFieldIssues = computed(() => props.issues.filter((issue) => issue.field === props.activeField))
/** 全局表达式级错误（字段数量不符、日周冲突等）。 */
const expressionErrors = computed(() =>
  props.issues.filter((issue) => issue.field === 'expression' && issue.severity === 'error'),
)

const activeSpec = computed(() => getFieldSpec(props.doc.dialect, props.activeField))

const stepStart = ref(activeSpec.value.min)
const stepEvery = ref(5)
const stepEnd = ref<number | null>(null)

const activeStep = computed(() => props.doc.fields[props.activeField]?.step ?? null)

watch(
  [() => props.activeField, () => props.doc.dialect, activeStep],
  () => {
    const spec = getFieldSpec(props.doc.dialect, props.activeField)
    const step = props.doc.fields[props.activeField]?.step
    stepStart.value = step ? step.start : spec.min
    stepEvery.value = step ? step.every : (props.activeField === 'minute' ? 5 : 1)
    stepEnd.value = step?.end ?? null
  },
  { immediate: true },
)

function applyStepper() {
  const every = Number(stepEvery.value)
  if (!Number.isFinite(every) || every < 1) return
  const start = Number.isFinite(Number(stepStart.value)) ? Number(stepStart.value) : activeSpec.value.min
  const end = stepEnd.value === null || stepEnd.value === undefined || Number.isNaN(Number(stepEnd.value))
    ? undefined
    : Number(stepEnd.value)
  props.actions.setInterval(props.activeField, start, every, end)
}

const activeLabel = computed(() => getFieldSpec(props.doc.dialect, props.activeField).label)

const SYMBOL_BUTTONS = [
  { char: '-', title: '插入区间符号 -（如 9-18）' },
  { char: ',', title: '插入列表符号 ,（如 1,15）' },
  { char: '/', title: '插入步长符号 /（如 */5）' },
] as const

const errors = computed(() => props.issues.filter((issue) => issue.severity === 'error'))
const warnings = computed(() => props.issues.filter((issue) => issue.severity === 'warning'))
const statusText = computed(() => {
  if (errors.value.length) return `${errors.value.length} 处错误 · 点击错误可跳到对应字段`
  if (warnings.value.length) return `语法有效 · ${warnings.value.length} 条语义提醒`
  return `语法有效 · ${DIALECTS[props.doc.dialect].short}`
})
const otherDialects = computed(() => DIALECT_LIST.filter((dialect) => dialect !== props.doc.dialect))

function applyQuick(key: FieldKey, value: string) {
  if (!value) return
  if (value === '*') {
    props.actions.setMode(key, 'every')
    return
  }
  if (value === '?') {
    props.actions.setAdvanced(key, '?')
    return
  }
  if (/^\d+$/.test(value)) {
    props.actions.setValues(key, [Number(value)])
    return
  }
  props.actions.setAdvanced(key, value)
}

const fieldDraft = ref('')
watch(
  [() => props.activeField, () => props.doc.dialect, () => props.doc.fields[props.activeField]?.segment],
  () => {
    fieldDraft.value = props.doc.fields[props.activeField]?.segment ?? ''
  },
  { immediate: true },
)

function commitField() {
  const segment = props.doc.fields[props.activeField]?.segment ?? ''
  const next = fieldDraft.value.trim()
  if (!next || next === segment) {
    fieldDraft.value = segment
    return
  }
  props.actions.setAdvanced(props.activeField, next)
}

const fieldInput = ref<HTMLInputElement | null>(null)

/** 在光标处插入符号（区间 - / 列表 , / 步长 /），保持输入框焦点。 */
function insertSymbol(char: string) {
  const input = fieldInput.value
  if (!input) return
  const start = input.selectionStart ?? fieldDraft.value.length
  const end = input.selectionEnd ?? start
  fieldDraft.value = fieldDraft.value.slice(0, start) + char + fieldDraft.value.slice(end)
  void nextTick(() => {
    input.focus()
    const pos = start + char.length
    input.setSelectionRange(pos, pos)
  })
}

function toggleRaw() {
  if (!rawMode.value) draft.value = serialize(props.doc)
  rawMode.value = !rawMode.value
}

function commitRaw() {
  props.actions.setRaw(draft.value)
  rawMode.value = false
}

function shift(delta: number) {
  const keys = DIALECTS[props.doc.dialect].fields
  const index = keys.indexOf(props.activeField)
  const next = keys[(index + delta + keys.length) % keys.length]
  emit('select', next)
}

/** 供全局快捷键调用：聚焦并选中当前字段原文。 */
function focusFieldInput() {
  const input = fieldInput.value
  if (!input) return
  input.focus()
  input.select()
}

defineExpose({ focusFieldInput, toggleRawMode: toggleRaw })
</script>

<template>
  <section class="expression-bar" :class="{ 'is-compact': compact }" aria-label="表达式主控台">
    <div class="eb-head">
      <div class="eb-title">
        <span class="eyebrow">Expression / 表达式</span>
        <span class="dialect-badge">{{ DIALECTS[doc.dialect].short }}</span>
      </div>
      <div class="eb-actions">
        <button class="btn" :disabled="!canUndo" title="Ctrl+Z" @click="actions.undo()">撤销</button>
        <button class="btn" :disabled="!canRedo" title="Ctrl+Shift+Z" @click="actions.redo()">重做</button>
        <button
          class="btn"
          :class="{ 'is-on': compact }"
          :title="compact ? '切回完整版：显示字段原文、步进器等全部编辑工具' : '切换到简化版：单行紧凑布局，适合嵌入表单'"
          @click="toggleCompact"
        >
          {{ compact ? '完整版' : '简化版' }}
        </button>
        <button class="btn" @click="toggleRaw">编辑原文</button>
        <button class="btn" @click="actions.reset()">重置</button>
        <div class="copy-menu">
          <button class="btn primary" @click="actions.copy()">复制表达式</button>
          <button class="btn" aria-label="更多操作：复制为其他方言、收藏、分享、导出" @click.stop="menuOpen = !menuOpen">▾</button>
          <div v-if="menuOpen" class="copy-menu-panel">
            <button class="copy-menu-item" @click="actions.addFavorite(); menuOpen = false">
              <span>收藏当前表达式</span>
              <span>☆</span>
            </button>
            <button class="copy-menu-item" @click="actions.copyShareLink(); menuOpen = false">
              <span>复制分享链接</span>
              <span>🔗</span>
            </button>
            <button class="copy-menu-item" @click="actions.exportJson(); menuOpen = false">
              <span>导出 JSON</span>
              <span>↓</span>
            </button>
            <div class="copy-menu-divider" role="separator" />
            <button
              v-for="dialect in otherDialects"
              :key="dialect"
              class="copy-menu-item"
              @click="actions.copyAs(dialect); menuOpen = false"
            >
              <span>复制为 {{ DIALECTS[dialect].short }}</span>
              <span>↗</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    <div v-if="compact && !rawMode" class="eb-compact-bar">
      <code class="eb-compact-expr" :title="exprText">{{ exprText }}</code>
      <button class="btn primary" @click="actions.copy()">复制</button>
    </div>

    <div v-if="rawMode" class="raw-editor">
      <input
        v-model="draft"
        class="raw-input"
        aria-label="cron 表达式原文"
        spellcheck="false"
        placeholder="例如 0 9 * * 1-5"
        @keyup.enter="commitRaw"
      />
      <button class="btn primary" @click="commitRaw">解析</button>
    </div>

    <template v-else>
      <div class="field-row" role="group" aria-label="表达式字段">
        <div
          v-for="field in fields"
          :key="field.key"
          class="field-block"
          :class="{
            'is-active': activeField === field.key,
            'has-error': field.hasError,
            'has-warning': field.hasWarning,
            'menu-open': openMenu === field.key,
          }"
          :style="{ animationDelay: `${field.index * 55}ms` }"
          role="button"
          tabindex="0"
          :aria-pressed="activeField === field.key"
          @click="emit('select', field.key)"
          @keydown.enter.prevent="emit('select', field.key)"
          @keydown.space.prevent="emit('select', field.key)"
          @keydown.left.prevent="shift(-1)"
          @keydown.right.prevent="shift(1)"
        >
          <span class="fb-label">
            <span class="fb-name">
              <i v-if="field.hasError" class="fb-dot" aria-hidden="true" />
              {{ field.label }}
            </span>
            <em>{{ field.range }}</em>
          </span>
          <span class="fb-value">{{ field.text || '·' }}</span>
          <button
            type="button"
            class="fb-select-trigger"
            :aria-label="`选择${field.label}的取值`"
            :aria-expanded="openMenu === field.key"
            :aria-haspopup="true"
            :title="`选择${field.label}取值`"
            @click.stop="toggleMenu(field.key, $event)"
            @keydown.stop
          >
            <span class="fb-select-text">{{ triggerLabel(field) }}</span>
            <i class="fb-caret" aria-hidden="true" />
          </button>
          <div
            v-if="openMenu === field.key"
            class="fb-menu"
            :style="menuStyle"
            role="listbox"
            :aria-label="`${field.label}取值网格`"
            @click.stop
            @keydown.stop
          >
            <div class="fb-menu-head">
              <span>{{ field.label }}</span>
              <code>{{ field.text }}</code>
            </div>
            <div class="fb-menu-grid">
              <button
                v-for="option in optionsFor(field)"
                :key="option.value"
                type="button"
                class="fb-menu-cell"
                :class="{ 'is-active': field.current === option.value }"
                :title="option.title"
                @click="applyQuick(field.key, option.value); openMenu = null"
              >
                {{ option.label }}
              </button>
            </div>
          </div>
          <span class="fb-index">{{ String(field.index + 1).padStart(2, '0') }}</span>
        </div>
      </div>

      <div v-if="!compact && activeFieldIssues.length" class="eb-field-issues" role="alert">
        <span
          v-for="issue in activeFieldIssues"
          :key="`${issue.code}-${issue.message}`"
          class="eb-field-issue"
          :class="{ 'is-warning': issue.severity === 'warning' }"
        >
          <b>{{ issue.severity === 'error' ? '错误' : '提醒' }}</b>
          <span>{{ issue.message }}</span>
          <em v-if="issue.hint">{{ issue.hint }}</em>
        </span>
      </div>

      <div v-if="!compact" class="eb-field-edit">
        <span class="eb-edit-label">{{ activeLabel }} 原文</span>
        <input
          ref="fieldInput"
          v-model="fieldDraft"
          class="raw-field-input eb-field-input"
          :aria-label="`${activeLabel} 字段原文`"
          spellcheck="false"
          placeholder="如 9-18 / 1,15 / */5"
          @keyup.enter="commitField"
          @blur="commitField"
        />
        <div class="eb-symbol-row" role="group" aria-label="插入区间、列表、步长符号">
          <button
            v-for="symbol in SYMBOL_BUTTONS"
            :key="symbol.char"
            class="char-btn"
            type="button"
            :title="symbol.title"
            @mousedown.prevent
            @click="insertSymbol(symbol.char)"
          >
            {{ symbol.char }}
          </button>
        </div>
        <button
          class="char-btn eb-reset-field"
          type="button"
          :title="`把「${activeLabel}」重置为每一（*）`"
          @click="actions.resetField(activeField)"
        >
          ↺
        </button>
        <span class="helper-text eb-edit-hint">回车或失焦生效，可 Ctrl+Z 撤销。</span>
      </div>

      <div v-if="!compact" class="eb-stepper" role="group" aria-label="步进快捷生成器">
        <span class="eb-stepper-label">步进</span>
        <input
          v-model.number="stepStart"
          class="num-input eb-step-input"
          type="number"
          :min="activeSpec.min"
          :max="activeSpec.max"
          :title="`起点（${activeSpec.min} 表示 *）`"
          aria-label="步进起点"
        />
        <span class="eb-stepper-sep">/</span>
        <input
          v-model.number="stepEvery"
          class="num-input eb-step-input"
          type="number"
          min="1"
          :max="activeSpec.max"
          title="步长"
          aria-label="步长"
        />
        <span class="eb-stepper-sep">至</span>
        <input
          v-model.number="stepEnd"
          class="num-input eb-step-input"
          type="number"
          :min="activeSpec.min"
          :max="activeSpec.max"
          placeholder="不限"
          title="结束值，留空表示到该字段上限"
          aria-label="结束值（可选）"
        />
        <button class="char-btn" type="button" @click="applyStepper">生成</button>
        <span class="eb-stepper-hint">当前 <code>{{ doc.fields[activeField]?.segment || '·' }}</code></span>
      </div>
    </template>

    <div v-if="expressionErrors.length" class="eb-alert" role="alert">
      <span class="eb-alert-icon" aria-hidden="true">!</span>
      <div class="eb-alert-body">
        <strong>表达式存在问题（{{ expressionErrors.length }} 处错误）</strong>
        <span>{{ expressionErrors[0].message }}</span>
        <em v-if="expressionErrors[0].hint">{{ expressionErrors[0].hint }}</em>
      </div>
      <span v-if="expressionErrors.length > 1" class="eb-alert-more">+{{ expressionErrors.length - 1 }}</span>
    </div>

    <div class="eb-status" aria-live="polite">
      <span class="status-dot" :class="{ 'is-error': errors.length, 'is-warning': !errors.length && warnings.length }" />
      <span>{{ statusText }}</span>
      <span class="status-chips">
        <span v-for="(notice, index) in notices.slice(0, 2)" :key="index" class="status-chip is-warning" :title="notice">
          {{ notice.length > 24 ? `${notice.slice(0, 24)}…` : notice }}
        </span>
        <span v-if="notices.length > 2" class="status-chip" :title="notices.join('\n')">+{{ notices.length - 2 }} 条转换说明</span>
        <span v-for="warning in warnings.slice(0, 1)" :key="warning.code" class="status-chip is-warning" :title="warning.message">
          提醒：{{ warning.message.length > 20 ? `${warning.message.slice(0, 20)}…` : warning.message }}
        </span>
      </span>
    </div>
  </section>
</template>
