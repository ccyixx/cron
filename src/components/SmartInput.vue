<script setup lang="ts">
import { computed, onUnmounted, reactive, ref, watch } from 'vue'
import type { CronDoc, Dialect } from '../cron'
import { DIALECTS, NATURAL_EXAMPLES, WEEKDAY_OPTIONS, evaluateSlots, parseNaturalTime } from '../cron'
import type {
  GenerationContext, NaturalCandidate, NaturalParseResult, TimeSlots,
} from '../cron'
import type { EditorActions } from '../composables/useCronEditor'

const props = defineProps<{ doc: CronDoc; actions: EditorActions }>()

const text = ref('')
const result = ref<NaturalParseResult | null>(null)
const formResult = ref<NaturalParseResult | null>(null)
const parsing = ref(false)
const preciseOpen = ref(false)
const inlineNote = ref('')
let timer: number | undefined

type RepeatMode = 'daily' | 'weekly' | 'monthly' | 'yearly' | 'interval' | 'range'
const form = reactive({
  hour: 9,
  minute: 0,
  repeat: 'daily' as RepeatMode,
  weekdays: [1, 2, 3, 4, 5] as number[],
  day: 1,
  month: 1,
  every: 5,
  unit: 'minute' as 'second' | 'minute' | 'hour',
  rangeStart: 8,
  rangeEnd: 18,
  rangeEvery: 60,
  rangeWeekdays: [] as number[],
  once: false,
})

const pad = (value: number) => String(value).padStart(2, '0')
const HOUR_OPTIONS = Array.from({ length: 24 }, (_, index) => index)
const RANGE_END_OPTIONS = Array.from({ length: 23 }, (_, index) => index + 1)
const MINUTE_OPTIONS = Array.from({ length: 60 }, (_, index) => index)
const DAY_OPTIONS = Array.from({ length: 31 }, (_, index) => index + 1)
const MONTH_OPTIONS = Array.from({ length: 12 }, (_, index) => index + 1)
const EVERY_OPTIONS = [1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30, 45, 59]
const RANGE_EVERY_OPTIONS = [
  { value: 5, label: '每 5 分钟' },
  { value: 10, label: '每 10 分钟' },
  { value: 15, label: '每 15 分钟' },
  { value: 30, label: '每 30 分钟' },
  { value: 60, label: '每小时整点' },
]

function makeContext(): GenerationContext {
  return { dialect: props.doc.dialect, timezone: props.doc.timezone, now: new Date() }
}

function clearTimer() {
  if (timer !== undefined) window.clearTimeout(timer)
  timer = undefined
}

const activeResult = computed(() => formResult.value ?? result.value)
const statusLabel = computed(() => {
  const current = activeResult.value
  if (!current) return ''
  if (current.expression) return current.canApply ? '可应用' : '已阻断'
  return { ok: '待确认', ambiguous: '需要选择', unsupported: '不支持', error: '解析失败' }[current.status]
})
const failTitle = computed(() => {
  const current = activeResult.value
  if (!current) return ''
  if (current.status === 'ambiguous') return '这句话有多种理解，请选择一个候选方案'
  return current.warnings[0] ?? '没能识别这句话里的时间信息'
})
const matchedChips = computed(() => {
  const current = activeResult.value
  if (!current?.normalized || !current.matched.length) return []
  const labels: Record<string, string> = {
    'absolute-date': '日期', 'month-day': '日期', month: '月份', dom: '日',
    'last-day': '月末', 'last-weekday': '月末', 'last-dow': '月末', 'nth-dow': '第 N 个',
    weekday: '星期', cycle: '周期', interval: '间隔', 'hourly-at': '分钟',
    'hour-range': '时段', time: '时刻', period: '时段', reject: '拒绝',
  }
  return current.matched.map((fragment) => ({
    text: (current.normalized ?? '').slice(fragment.start, fragment.end),
    kind: labels[fragment.kind] ?? fragment.kind,
  }))
})

function afterParse(current: NaturalParseResult) {
  if (current.status === 'error' && !current.candidates?.length) preciseOpen.value = true
}

function parseNow() {
  clearTimer()
  if (!text.value.trim()) {
    result.value = null
    parsing.value = false
    return
  }
  const next = parseNaturalTime(text.value, makeContext())
  result.value = next
  parsing.value = false
  afterParse(next)
}

function runParse() {
  clearTimer()
  inlineNote.value = ''
  formResult.value = null
  if (!text.value.trim()) {
    result.value = null
    parsing.value = false
    return
  }
  parsing.value = true
  timer = window.setTimeout(parseNow, 250)
}

function fillExample(example: string) {
  text.value = example
  preciseOpen.value = false
  parseNow()
}

function applyExpression(expression: string, dialect?: Dialect) {
  const switched = !!dialect && dialect !== props.doc.dialect
  if (dialect && switched) props.actions.changeDialect(dialect)
  props.actions.setRaw(expression)
  inlineNote.value = switched
    ? `已切换到 ${DIALECTS[dialect as Dialect].short} 并替换表达式，可 Ctrl+Z 撤销`
    : '已生成并替换表达式，可 Ctrl+Z 撤销'
  const note = inlineNote.value
  window.setTimeout(() => {
    if (inlineNote.value === note) inlineNote.value = ''
  }, 3200)
}

function applyResult() {
  const current = activeResult.value
  if (!current?.expression || !current.canApply) return
  applyExpression(current.expression)
}

function applyCandidate(candidate: NaturalCandidate) {
  applyExpression(candidate.expression, candidate.dialect)
}

function copyResult() {
  const expression = activeResult.value?.expression
  if (expression) void props.actions.copy(expression)
}

function cancelResult() {
  if (formResult.value) {
    formResult.value = null
    inlineNote.value = ''
    return
  }
  text.value = ''
  result.value = null
  inlineNote.value = ''
  clearTimer()
  parsing.value = false
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter') {
    event.preventDefault()
    const current = result.value
    if (!formResult.value && !parsing.value && current?.status === 'ok' && current.canApply && current.expression) {
      applyExpression(current.expression)
    } else if (!formResult.value) {
      parseNow()
    }
  } else if (event.key === 'Escape') {
    cancelResult()
  }
}

function buildSlotsFromForm(): TimeSlots {
  const slots: TimeSlots = { at: { hour: form.hour, minute: form.minute } }
  switch (form.repeat) {
    case 'range':
      slots.hourRange = [form.rangeStart, Math.min(23, Math.max(form.rangeStart + 1, form.rangeEnd))]
      slots.rangeEveryMinutes = form.rangeEvery
      if (form.rangeWeekdays.length) {
        slots.weekdays = [...form.rangeWeekdays].sort((a, b) => a - b)
      }
      break
    case 'weekly':
      slots.weekdays = form.weekdays.length ? [...form.weekdays].sort((a, b) => a - b) : [1]
      break
    case 'monthly':
      slots.days = [form.day]
      break
    case 'yearly':
      slots.date = { month: form.month, day: form.day }
      break
    case 'interval':
      slots.every = form.every
      slots.unit = form.unit
      break
    case 'daily':
      break
  }
  return slots
}

/** 自然语言识别不准时，把识别到的槽位回填到下拉设置里供用户修正。 */
function syncFormFromResult(source: NaturalParseResult | null) {
  if (!source) return
  const slots = source.slots
  if (slots.at) {
    form.hour = slots.at.hour
    form.minute = slots.at.minute
  }
  if (slots.hourRange) {
    form.repeat = 'range'
    form.rangeStart = slots.hourRange[0]
    form.rangeEnd = Math.min(23, slots.hourRange[1])
    form.rangeEvery = slots.rangeEveryMinutes ?? slots.every ?? 60
    form.rangeWeekdays = slots.weekdays ? [...slots.weekdays] : []
  } else if (slots.every && slots.unit) {
    form.repeat = 'interval'
    form.every = slots.every
    form.unit = slots.unit
  } else if (slots.date) {
    form.repeat = 'yearly'
    form.month = slots.months?.[0] ?? slots.date.month
    form.day = slots.date.day
  } else if (slots.days?.length) {
    form.repeat = 'monthly'
    form.day = slots.days[0]
  } else if (slots.weekdays?.length) {
    form.repeat = 'weekly'
    form.weekdays = [...slots.weekdays]
  } else if (slots.special) {
    form.repeat = 'monthly'
  } else {
    form.repeat = 'daily'
  }
  form.once = false
}

function togglePrecise() {
  preciseOpen.value = !preciseOpen.value
  if (preciseOpen.value) syncFormFromResult(result.value)
  formResult.value = null
}

function fillFormFromResult() {
  preciseOpen.value = true
  syncFormFromResult(result.value)
  formResult.value = null
  inlineNote.value = '已把识别结果填入下方下拉设置，改好后点「生成表达式」'
}

function generateFromForm() {
  if (form.once) {
    formResult.value = null
    return
  }
  formResult.value = evaluateSlots(buildSlotsFromForm(), makeContext())
  inlineNote.value = '已按表单生成结果，仍需点「应用到编辑器」才会替换当前表达式'
}

function convertToYearly() {
  form.once = false
  form.repeat = 'yearly'
  formResult.value = evaluateSlots(buildSlotsFromForm(), makeContext())
  inlineNote.value = '已转为每年此日重复，结果见上方结果卡'
}

function toggleWeekday(value: number, target: 'main' | 'range' = 'main') {
  const list = target === 'range' ? form.rangeWeekdays : form.weekdays
  const index = list.indexOf(value)
  if (index >= 0) list.splice(index, 1)
  else list.push(value)
}

watch(text, runParse)
watch(form, () => {
  if (form.once) {
    formResult.value = null
    return
  }
  if (formResult.value) formResult.value = evaluateSlots(buildSlotsFromForm(), makeContext())
}, { deep: true })
watch([() => props.doc.dialect, () => props.doc.timezone], () => {
  if (text.value.trim()) parseNow()
  if (formResult.value) formResult.value = evaluateSlots(buildSlotsFromForm(), makeContext())
})
onUnmounted(clearTimer)
</script>

<template>
  <section class="panel smart-input" aria-label="一句话生成 Cron">
    <header class="panel-head">
      <div>
        <span class="eyebrow">Natural language / 一句话生成</span>
        <h2 class="panel-title">不懂 cron 也能写 <small>输入一个时间，确认后再应用</small></h2>
      </div>
      <span class="counter">{{ DIALECTS[doc.dialect].short }}</span>
    </header>

    <label class="smart-label" for="smart-input">想什么时候执行？</label>
    <div class="smart-field">
      <input
        id="smart-input"
        v-model="text"
        class="smart-text-input"
        type="text"
        autocomplete="off"
        spellcheck="false"
        placeholder="例如：每周一到周五上午九点半"
        aria-describedby="smart-help"
        @keydown="onKeydown"
      />
      <button class="btn" :disabled="!text.trim()" @click="parseNow">解析</button>
    </div>
    <p id="smart-help" class="smart-help">
      按当前方言与时区生成；结果不会自动覆盖编辑器。Enter 解析 / 应用，Esc 清空。
    </p>

    <div class="smart-examples">
      <span class="quick-label">试试</span>
      <button
        v-for="example in NATURAL_EXAMPLES"
        :key="example"
        class="quick-chip"
        :class="{ 'is-active': text === example }"
        @click="fillExample(example)"
      >
        {{ example }}
      </button>
    </div>

    <div class="smart-toolbar">
      <button class="mini-btn" @click="togglePrecise">
        {{ preciseOpen ? '收起下拉设置' : '下拉设置 / 识别不准时用这个' }}
      </button>
      <button v-if="result" class="mini-btn" @click="fillFormFromResult">把识别结果填入下拉</button>
      <span v-if="inlineNote" class="smart-inline-note" role="status">{{ inlineNote }}</span>
    </div>

    <div v-if="parsing" class="smart-loading" aria-live="polite">正在解析输入…</div>

    <section
      v-if="activeResult && !parsing"
      class="smart-result"
      :class="{ 'is-fail': !activeResult.expression }"
      aria-live="polite"
    >
      <div class="smart-result-head">
        <span class="eyebrow">Generated / 生成结果</span>
        <span
          class="smart-status"
          :class="{ 'is-warning': !activeResult.expression || !activeResult.canApply }"
        >{{ statusLabel }}</span>
      </div>

      <template v-if="activeResult.expression">
        <code class="smart-expr">{{ activeResult.expression }}</code>
        <p class="smart-desc">{{ activeResult.description }}</p>

        <div v-if="activeResult.nextRuns?.length" class="smart-runs">
          <span class="quick-label">未来 3 次</span>
          <span v-for="run in activeResult.nextRuns" :key="run" class="hit-chip">{{ run }}</span>
        </div>

        <div v-if="matchedChips.length" class="smart-tokens">
          <span class="quick-label">已识别</span>
          <span v-for="(chip, index) in matchedChips" :key="`${chip.text}-${index}`" class="smart-token">
            {{ chip.text }}<em>{{ chip.kind }}</em>
          </span>
        </div>

        <div v-if="activeResult.assumptions.length" class="smart-notes">
          <span class="quick-label">默认假设</span>
          <ul>
            <li v-for="(item, index) in activeResult.assumptions" :key="index">{{ item }}</li>
          </ul>
        </div>

        <div v-if="activeResult.warnings.length" class="smart-warnings">
          <div v-for="(item, index) in activeResult.warnings" :key="index" class="smart-warning">
            <span aria-hidden="true">!</span>{{ item }}
          </div>
        </div>

        <div class="smart-actions">
          <button class="btn primary" :disabled="!activeResult.canApply" @click="applyResult">应用到编辑器</button>
          <button class="btn" @click="copyResult">仅复制</button>
          <button class="btn" @click="cancelResult">取消</button>
        </div>
        <p v-if="!activeResult.canApply" class="smart-blocked">
          存在校验错误、永不触发的日期或没有未来执行时刻，已禁用「应用到编辑器」。
        </p>
      </template>
      <template v-else>
        <p class="smart-fail">{{ failTitle }}</p>
        <div v-if="activeResult.warnings.length > 1" class="smart-warnings">
          <div v-for="(item, index) in activeResult.warnings.slice(1)" :key="index" class="smart-warning">
            <span aria-hidden="true">!</span>{{ item }}
          </div>
        </div>
      </template>

      <div v-if="activeResult.candidates?.length" class="smart-candidates">
        <span class="quick-label">候选方案（点击即应用）</span>
        <button
          v-for="(candidate, index) in activeResult.candidates"
          :key="`${candidate.expression}-${index}`"
          class="smart-candidate"
          @click="applyCandidate(candidate)"
        >
          <span class="smart-candidate-top">
            <strong>{{ candidate.label }}</strong>
            <em v-if="candidate.dialect && candidate.dialect !== doc.dialect">
              需切换到 {{ DIALECTS[candidate.dialect].short }}
            </em>
          </span>
          <code>{{ candidate.expression }}</code>
          <span class="smart-candidate-reason">{{ candidate.reason }}</span>
          <span class="smart-candidate-apply">应用 →</span>
        </button>
      </div>

      <div v-if="activeResult.suggestions.length" class="smart-suggestions">
        <span class="quick-label">建议</span>
        <ul>
          <li v-for="(item, index) in activeResult.suggestions" :key="index">{{ item }}</li>
        </ul>
      </div>
    </section>

    <section v-if="preciseOpen" class="smart-form" aria-label="下拉设置表单">
      <p class="smart-form-hint">所有设置都用下拉选择；改好后点「生成表达式」，再确认应用。</p>
      <div class="smart-form-grid">
        <label class="control-field">
          <span class="control-label">重复方式</span>
          <select v-model="form.repeat" class="select-input">
            <option value="daily">每天（指定时刻）</option>
            <option value="range">时段范围（如 8 点到 18 点）</option>
            <option value="weekly">每周（选星期）</option>
            <option value="monthly">每月（选日期）</option>
            <option value="yearly">每年（选月日）</option>
            <option value="interval">按固定间隔</option>
          </select>
        </label>

        <div v-if="form.repeat !== 'range'" class="control-field">
          <span class="control-label">执行时刻（24 小时制）</span>
          <div class="smart-selects">
            <select v-model.number="form.hour" class="select-input" aria-label="小时">
              <option v-for="hour in HOUR_OPTIONS" :key="hour" :value="hour">{{ pad(hour) }}</option>
            </select>
            <span class="smart-colon">:</span>
            <select v-model.number="form.minute" class="select-input" aria-label="分钟">
              <option v-for="minute in MINUTE_OPTIONS" :key="minute" :value="minute">{{ pad(minute) }}</option>
            </select>
          </div>
        </div>

        <template v-if="form.repeat === 'range'">
          <label class="control-field">
            <span class="control-label">从（含）</span>
            <select v-model.number="form.rangeStart" class="select-input">
              <option v-for="hour in HOUR_OPTIONS" :key="hour" :value="hour">{{ pad(hour) }}:00</option>
            </select>
          </label>
          <label class="control-field">
            <span class="control-label">到（含该整点）</span>
            <select v-model.number="form.rangeEnd" class="select-input">
              <option v-for="hour in RANGE_END_OPTIONS" :key="hour" :value="hour">{{ pad(hour) }}:00</option>
            </select>
          </label>
          <label class="control-field">
            <span class="control-label">时段内间隔</span>
            <select v-model.number="form.rangeEvery" class="select-input">
              <option v-for="option in RANGE_EVERY_OPTIONS" :key="option.value" :value="option.value">
                {{ option.label }}
              </option>
            </select>
          </label>
          <div class="control-field smart-wide">
            <span class="control-label">限定星期（不选 = 每天）</span>
            <div class="smart-weekdays">
              <button
                v-for="option in WEEKDAY_OPTIONS"
                :key="option.value"
                class="quick-chip"
                :class="{ 'is-active': form.rangeWeekdays.includes(option.value) }"
                :aria-pressed="form.rangeWeekdays.includes(option.value)"
                @click="toggleWeekday(option.value, 'range')"
              >
                {{ option.label }}
              </button>
            </div>
          </div>
          <p class="smart-form-hint smart-wide smart-range-hint">
            结束小时包含该整点：8 点到 18 点按每小时整点触发时，最后一次为 18:00。
          </p>
        </template>

        <div v-if="form.repeat === 'weekly'" class="control-field smart-wide">
          <span class="control-label">星期（可多选，不选默认周一）</span>
          <div class="smart-weekdays">
            <button
              v-for="option in WEEKDAY_OPTIONS"
              :key="option.value"
              class="quick-chip"
              :class="{ 'is-active': form.weekdays.includes(option.value) }"
              :aria-pressed="form.weekdays.includes(option.value)"
              @click="toggleWeekday(option.value)"
            >
              {{ option.label }}
            </button>
          </div>
        </div>

        <label v-if="form.repeat === 'monthly' || form.repeat === 'yearly'" class="control-field">
          <span class="control-label">日</span>
          <select v-model.number="form.day" class="select-input">
            <option v-for="day in DAY_OPTIONS" :key="day" :value="day">{{ day }} 日</option>
          </select>
        </label>
        <label v-if="form.repeat === 'yearly'" class="control-field">
          <span class="control-label">月</span>
          <select v-model.number="form.month" class="select-input">
            <option v-for="month in MONTH_OPTIONS" :key="month" :value="month">{{ month }} 月</option>
          </select>
        </label>
        <template v-if="form.repeat === 'interval'">
          <label class="control-field">
            <span class="control-label">每</span>
            <select v-model.number="form.every" class="select-input">
              <option v-for="value in EVERY_OPTIONS" :key="value" :value="value">{{ value }}</option>
            </select>
          </label>
          <label class="control-field">
            <span class="control-label">单位</span>
            <select v-model="form.unit" class="select-input">
              <option value="minute">分钟</option>
              <option value="hour">小时</option>
              <option value="second">秒（需含秒字段的方言）</option>
            </select>
          </label>
        </template>
      </div>

      <label class="smart-once">
        <input v-model="form.once" type="checkbox" />
        只执行一次 / 不重复
      </label>

      <div v-if="form.once" class="smart-once-note">
        <p>
          cron 表达的是<strong>周期性匹配规则</strong>，无法描述「只跑一次」。
          一次性任务请用 <code>at</code> 命令或调度器的一次性触发器；本工具只生成表达式，不执行任务。
        </p>
        <button class="mini-btn" @click="convertToYearly">转为每年此日重复</button>
      </div>
      <div v-else class="smart-form-actions">
        <button class="btn primary" @click="generateFromForm">生成表达式</button>
        <span class="helper-text">生成后仍需点「应用到编辑器」才会替换当前表达式。</span>
      </div>
    </section>
  </section>
</template>
