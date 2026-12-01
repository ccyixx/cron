<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import type { Dialect, FieldKey } from './cron'
import { DIALECTS, DIALECT_LIST, TIMEZONES, TIMEZONE_GROUPS, timezoneOptionText } from './cron'
import { useCronEditor } from './composables/useCronEditor'
import ExpressionBar from './components/ExpressionBar.vue'
import PresetBar from './components/PresetBar.vue'
import IssueList from './components/IssueList.vue'
import DescriptionCard from './components/DescriptionCard.vue'
import ExecutionTimeline from './components/ExecutionTimeline.vue'
import CalendarHeatmap from './components/CalendarHeatmap.vue'
import FavoritesBar from './components/FavoritesBar.vue'
import CronCheatsheet from './components/CronCheatsheet.vue'
import ReminderPanel from './components/ReminderPanel.vue'
import SmartInput from './components/SmartInput.vue'

const {
  doc, expression, fieldKeys, issues, description, previewResult, previewCount,
  notices, toast, theme, history, favorites, canUndo, canRedo, hasErrors, reminder, actions,
} = useCronEditor()

const {
  enabled: reminderEnabled,
  desktop: reminderDesktop,
  sound: reminderSound,
  permission: notifyPermission,
  firedLog,
  clock,
  toggle: toggleReminder,
  toggleDesktop: toggleDesktopNotify,
  toggleSound: toggleReminderSound,
  requestPermission: requestNotifyPermission,
  clear: clearFiredLog,
} = reminder

const activeField = ref<FieldKey>('minute')
const cheatsheetOpen = ref(false)
const withSeconds = computed(() => DIALECTS[doc.value.dialect].fields.includes('second'))
const nextRun = computed(() => previewResult.value.items[0] ?? null)

watch(fieldKeys, (keys) => {
  if (!keys.includes(activeField.value)) activeField.value = keys[0]
})

function onDialectChange(event: Event) {
  actions.changeDialect((event.target as HTMLSelectElement).value as Dialect)
}

function onTimezoneChange(event: Event) {
  actions.changeTimezone((event.target as HTMLSelectElement).value)
}

function focusField(field: FieldKey | 'expression') {
  if (field !== 'expression' && fieldKeys.value.includes(field)) activeField.value = field
}

function setPreviewCount(value: number) {
  previewCount.value = value
}

function timeAgo(at: number): string {
  const minutes = Math.max(0, Math.floor((Date.now() - at) / 60000))
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  return `${Math.floor(hours / 24)} 天前`
}

const barRef = ref<InstanceType<typeof ExpressionBar> | null>(null)

function onKeydown(event: KeyboardEvent) {
  const target = event.target as HTMLElement | null
  const tag = target?.tagName ?? ''
  const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
  const mod = event.ctrlKey || event.metaKey

  if (mod && event.key.toLowerCase() === 'z') {
    if (typing) return // 输入框内保留原生撤销
    event.preventDefault()
    if (event.shiftKey) actions.redo()
    else actions.undo()
    return
  }
  if (event.key === 'Escape') {
    cheatsheetOpen.value = false
    if (typing) target?.blur()
    return
  }
  if (typing || mod || event.altKey) return

  if (event.key === '?') {
    event.preventDefault()
    cheatsheetOpen.value = !cheatsheetOpen.value
    return
  }
  if (event.key === '/') {
    event.preventDefault()
    barRef.value?.focusFieldInput()
    return
  }
  if (event.key.toLowerCase() === 'c') {
    event.preventDefault()
    actions.copy()
    return
  }
  if (event.key.toLowerCase() === 'e') {
    event.preventDefault()
    barRef.value?.toggleRawMode()
    return
  }
  const digit = Number(event.key)
  if (Number.isInteger(digit) && digit >= 1 && digit <= fieldKeys.value.length) {
    event.preventDefault()
    activeField.value = fieldKeys.value[digit - 1]
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  actions.restoreFromHash()
})
onUnmounted(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div class="app-shell">
    <header class="topbar">
      <div class="brand">
        <span class="brand-mark" aria-hidden="true">◷</span>
        <div>
          <h1 class="brand-title">Chrono Desk</h1>
          <span class="brand-sub">时序编辑台 / cron expression studio</span>
        </div>
      </div>
      <div class="topbar-controls">
        <label class="ctrl">
          <span class="ctrl-label">方言 Dialect</span>
          <select :value="doc.dialect" aria-label="选择 cron 方言" @change="onDialectChange">
            <option v-for="dialect in DIALECT_LIST" :key="dialect" :value="dialect">
              {{ DIALECTS[dialect].short }}
            </option>
          </select>
        </label>
        <label class="ctrl">
          <span class="ctrl-label">时区 Timezone</span>
          <select :value="doc.timezone" aria-label="选择时区" @change="onTimezoneChange">
            <option v-if="!TIMEZONES.includes(doc.timezone)" :value="doc.timezone">{{ doc.timezone }}</option>
            <optgroup v-for="group in TIMEZONE_GROUPS" :key="group.label" :label="group.label">
              <option
                v-for="option in group.options"
                :key="option.id"
                :value="option.id"
                :title="option.hint ?? option.id"
              >
                {{ timezoneOptionText(option.id) }}
              </option>
            </optgroup>
          </select>
        </label>
        <button class="icon-btn" @click="actions.toggleTheme()">{{ theme === 'dark' ? '浅色' : '深色' }}</button>
        <button class="icon-btn" @click="cheatsheetOpen = !cheatsheetOpen">
          {{ cheatsheetOpen ? '收起速查' : 'Cron 速查' }}
        </button>
      </div>
    </header>

    <ExpressionBar
      ref="barRef"
      :doc="doc"
      :issues="issues"
      :active-field="activeField"
      :notices="notices"
      :actions="actions"
      :can-undo="canUndo"
      :can-redo="canRedo"
      @select="focusField"
    />

    <main class="workspace">
      <section class="left-col" aria-label="编辑区">
        <SmartInput :doc="doc" :actions="actions" />
        <PresetBar :doc="doc" :expression="expression" :actions="actions" />
        <IssueList :issues="issues" @focus="focusField" />
      </section>

      <aside class="right-col" aria-label="结果区">
        <DescriptionCard :doc="doc" :description="description" />
        <ExecutionTimeline
          :doc="doc"
          :result="previewResult"
          :count="previewCount"
          @count="setPreviewCount"
        />
        <CalendarHeatmap :doc="doc" />
      </aside>
    </main>

    <section class="lower-band" aria-label="收藏、历史与提醒">
      <FavoritesBar
        :favorites="favorites"
        :expression="expression"
        :dialect="doc.dialect"
        :actions="actions"
      />

      <section class="panel history-panel">
        <header class="panel-head">
          <div>
            <span class="eyebrow">Recent / 最近使用</span>
            <h2 class="panel-title">历史表达式</h2>
          </div>
          <span class="counter">{{ history.length }}</span>
        </header>
        <p v-if="!history.length" class="helper-text">复制或粘贴表达式后会自动记录在这里（仅保存在本机浏览器）。</p>
        <div v-else class="history-list">
          <div v-for="(entry, index) in history" :key="`${entry.text}-${index}`" class="history-row">
            <code class="history-expr" :title="entry.text">{{ entry.text }}</code>
            <span class="history-time">{{ timeAgo(entry.at) }}</span>
            <button class="history-load" @click="actions.loadHistory(entry)">载入</button>
          </div>
        </div>
      </section>

      <ReminderPanel
        :enabled="reminderEnabled"
        :desktop="reminderDesktop"
        :sound="reminderSound"
        :permission="notifyPermission"
        :fired-log="firedLog"
        :next-run="nextRun"
        :clock="clock"
        :with-seconds="withSeconds"
        :has-errors="hasErrors"
        @toggle="toggleReminder()"
        @toggle-desktop="toggleDesktopNotify()"
        @toggle-sound="toggleReminderSound()"
        @request-permission="requestNotifyPermission()"
        @clear="clearFiredLog()"
      />
    </section>

    <CronCheatsheet v-if="cheatsheetOpen" :doc="doc" @close="cheatsheetOpen = false" />

    <footer class="app-footer">
      <span class="footer-status">
        <span
          class="footer-dot"
          :class="{ 'is-error': hasErrors, 'is-warning': !hasErrors && issues.length }"
          aria-hidden="true"
        />
        {{ DIALECTS[doc.dialect].short }} ·
        {{ hasErrors ? '存在错误' : '表达式有效' }}
        <span v-if="!hasErrors && issues.length">· {{ issues.length }} 条提醒</span>
      </span>
      <span class="footer-keys">
        <kbd>1</kbd><span class="footer-sep">–</span><kbd>7</kbd> 选字段
        <span class="footer-sep">·</span>
        <kbd>/</kbd> 原文
        <span class="footer-sep">·</span>
        <kbd>c</kbd> 复制
        <span class="footer-sep">·</span>
        <kbd>e</kbd> 原文模式
        <span class="footer-sep">·</span>
        <kbd>?</kbd> 速查
        <span class="footer-sep">·</span>
        <kbd>Ctrl</kbd>+<kbd>Z</kbd> 撤销
      </span>
      <span class="footer-note">纯前端运行 · 表达式不会离开浏览器</span>
    </footer>

    <div v-if="toast" class="toast" role="status">{{ toast }}</div>
  </div>
</template>
