import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import type {
  CronDoc, Description, Dialect, FieldKey, FieldMode, Issue, PreviewResult,
} from '../cron'
import {
  DIALECTS, PRESETS, buildPreset, convertExpression, describe as describeCron,
  hasErrors, parseExpression, preview as runPreview, serialize, setAdvanced,
  setDialect, setFieldMode, setInterval, setRange, setRawText, setTimezone,
  setValues, toggleValue, validate,
} from '../cron'
import type { Preset } from '../cron'
import { useFavorites } from './useFavorites'
import type { FavoriteEntry } from './useFavorites'
import { useReminder } from './useReminder'
import type { ReminderSettings } from './useReminder'

const STORAGE_KEY = 'chrono-desk:v1'
const DEFAULT_PRESET = PRESETS.find((preset) => preset.id === 'workday') as Preset

export interface HistoryEntry {
  text: string
  dialect: Dialect
  at: number
}

export interface EditorActions {
  setRaw(text: string): void
  applyPreset(preset: Preset): void
  changeDialect(dialect: Dialect): void
  changeTimezone(timezone: string): void
  setMode(key: FieldKey, mode: FieldMode): void
  setValues(key: FieldKey, values: number[]): void
  toggleValue(key: FieldKey, value: number, force?: boolean): void
  setRange(key: FieldKey, from: number, to: number): void
  setInterval(key: FieldKey, start: number, every: number, end?: number): void
  setAdvanced(key: FieldKey, text: string): void
  resetField(key: FieldKey): void
  reset(): void
  undo(): void
  redo(): void
  copy(text?: string): void
  copyAs(dialect: Dialect): void
  loadHistory(entry: HistoryEntry): void
  toggleTheme(): void
  addFavorite(label?: string): void
  removeFavorite(id: string): void
  renameFavorite(id: string, label: string): void
  loadFavorite(entry: FavoriteEntry): void
  copyShareLink(): void
  exportJson(): void
  restoreFromHash(): boolean
}

interface PersistedState {
  rawText: string
  dialect: Dialect
  timezone: string
  theme: 'dark' | 'light'
  history: HistoryEntry[]
  reminder: ReminderSettings
}

function defaultState(): PersistedState {
  return {
    rawText: buildPreset(DEFAULT_PRESET, 'linux5'),
    dialect: 'linux5',
    timezone: 'Asia/Shanghai',
    theme: 'dark',
    history: [],
    reminder: { enabled: false, desktop: false, sound: false },
  }
}

function loadState(): PersistedState {
  const fallback = defaultState()
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<PersistedState>
    return {
      rawText: typeof parsed.rawText === 'string' ? parsed.rawText : fallback.rawText,
      dialect: parsed.dialect && DIALECTS[parsed.dialect] ? parsed.dialect : fallback.dialect,
      timezone: typeof parsed.timezone === 'string' ? parsed.timezone : fallback.timezone,
      theme: parsed.theme === 'light' ? 'light' : 'dark',
      history: Array.isArray(parsed.history) ? parsed.history.slice(0, 10) : [],
      reminder: {
        enabled: parsed.reminder?.enabled === true,
        desktop: parsed.reminder?.desktop === true,
        sound: parsed.reminder?.sound === true,
      },
    }
  } catch {
    return fallback
  }
}

function clone(doc: CronDoc): CronDoc {
  return JSON.parse(JSON.stringify(doc)) as CronDoc
}

interface SharePayload {
  e: string
  d: Dialect
  t?: string
}

/** 链接分享用的 base64url 编解码（兼容中文与时区字符串）。 */
function encodeShare(payload: SharePayload): string {
  const bytes = new TextEncoder().encode(JSON.stringify(payload))
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function decodeShare(raw: string): SharePayload {
  const base64 = raw.replace(/-/g, '+').replace(/_/g, '/')
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')
  const binary = atob(padded)
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
  return JSON.parse(new TextDecoder().decode(bytes)) as SharePayload
}

export function useCronEditor() {
  const initial = loadState()
  const doc = ref<CronDoc>(
    parseExpression(initial.rawText, initial.dialect, initial.timezone),
  )
  const theme = ref<'dark' | 'light'>(initial.theme)
  const history = ref<HistoryEntry[]>(initial.history)
  const favoritesStore = useFavorites()
  const favorites = favoritesStore.favorites
  const undoStack = ref<CronDoc[]>([])
  const redoStack = ref<CronDoc[]>([])
  const notices = ref<string[]>([])
  const toast = ref('')
  const previewCount = ref(10)
  const now = ref(new Date())
  const previewResult = ref<PreviewResult>({ items: [] })

  const expression = computed(() => serialize(doc.value))
  const spec = computed(() => DIALECTS[doc.value.dialect])
  const fieldKeys = computed(() => spec.value.fields)
  const issues = computed<Issue[]>(() => validate(doc.value))
  const description = computed<Description>(() => describeCron(doc.value, issues.value))
  const errorCount = computed(() => issues.value.filter((issue) => issue.severity === 'error').length)
  const warningCount = computed(() => issues.value.length - errorCount.value)
  const canUndo = computed(() => undoStack.value.length > 0)
  const canRedo = computed(() => redoStack.value.length > 0)

  function commit(next: CronDoc) {
    if (next === doc.value) return
    undoStack.value.push(clone(doc.value))
    if (undoStack.value.length > 50) undoStack.value.shift()
    redoStack.value = []
    doc.value = next
  }

  function addHistory(text: string, dialect: Dialect) {
    const entry: HistoryEntry = { text, dialect, at: Date.now() }
    history.value = [
      entry,
      ...history.value.filter((item) => !(item.text === text && item.dialect === dialect)),
    ].slice(0, 10)
  }

  function flash(message: string) {
    toast.value = message
    window.setTimeout(() => {
      if (toast.value === message) toast.value = ''
    }, 2200)
  }

  function fallbackCopy(text: string) {
    const input = document.createElement('textarea')
    input.value = text
    input.style.position = 'fixed'
    input.style.opacity = '0'
    document.body.appendChild(input)
    input.select()
    try {
      document.execCommand('copy')
    } catch {
      // 降级复制失败时静默忽略，提示仍会正常弹出
    }
    document.body.removeChild(input)
  }

  function writeClipboard(text: string) {
    try {
      const clipboard = navigator.clipboard
      if (clipboard && typeof clipboard.writeText === 'function') {
        // 授权挂起/拒绝都不阻塞提示，失败再降级
        clipboard.writeText(text).catch(() => fallbackCopy(text))
        return
      }
    } catch {
      // 非安全上下文（如局域网 IP / file://）下 navigator.clipboard 不存在，走降级
    }
    fallbackCopy(text)
  }

  function copy(text: string = expression.value) {
    // 提示无条件最先弹出，绝不因剪贴板 API 不可用（非 localhost、file://、授权挂起）而被吞掉
    flash('已复制')
    if (text === expression.value) addHistory(text, doc.value.dialect)
    writeClipboard(text)
  }

  const reminder = useReminder({
    doc,
    previewResult,
    flash,
    refreshPreview: () => {
      now.value = new Date()
    },
    initial: initial.reminder,
  })

  const actions: EditorActions = {
    setRaw(text) {
      commit(setRawText(doc.value, text))
      addHistory(text.trim(), doc.value.dialect)
      notices.value = []
    },
    applyPreset(preset) {
      commit(setRawText(doc.value, buildPreset(preset, doc.value.dialect)))
      notices.value = []
      flash(`已载入预设：${preset.label}`)
    },
    changeDialect(dialect) {
      if (dialect === doc.value.dialect) return
      const result = setDialect(doc.value, dialect)
      commit(result.doc)
      notices.value = result.issues
      flash(`已切换到 ${DIALECTS[dialect].short}`)
    },
    changeTimezone(timezone) {
      commit(setTimezone(doc.value, timezone))
    },
    setMode(key, mode) {
      commit(setFieldMode(doc.value, key, mode))
      notices.value = []
    },
    setValues(key, values) {
      commit(setValues(doc.value, key, values))
      notices.value = []
    },
    toggleValue(key, value, force) {
      commit(toggleValue(doc.value, key, value, force))
      notices.value = []
    },
    setRange(key, from, to) {
      commit(setRange(doc.value, key, from, to))
      notices.value = []
    },
    setInterval(key, start, every, end) {
      commit(setInterval(doc.value, key, start, every, end))
      notices.value = []
    },
    setAdvanced(key, text) {
      commit(setAdvanced(doc.value, key, text))
      notices.value = []
    },
    resetField(key) {
      // 「每一」会按方言自动选 * 或 ?（edit.ts 的 anyTokenFor），并联动修正互斥的日/周字段
      const next = setFieldMode(doc.value, key, 'every')
      if (next === doc.value) return
      commit(next)
      notices.value = []
      flash('已重置该字段')
    },
    reset() {
      commit(setRawText(doc.value, buildPreset(DEFAULT_PRESET, doc.value.dialect)))
      notices.value = []
      flash('已恢复默认表达式')
    },
    undo() {
      const previous = undoStack.value.pop()
      if (!previous) return
      redoStack.value.push(clone(doc.value))
      doc.value = previous
      notices.value = []
    },
    redo() {
      const next = redoStack.value.pop()
      if (!next) return
      undoStack.value.push(clone(doc.value))
      doc.value = next
      notices.value = []
    },
    copy,
    copyAs(dialect) {
      const result = convertExpression(doc.value, dialect)
      notices.value = result.issues
      void copy(result.text)
    },
    loadHistory(entry) {
      const next = parseExpression(entry.text, entry.dialect, doc.value.timezone)
      commit({ ...next })
      notices.value = []
      flash('已载入历史表达式')
    },
    toggleTheme() {
      theme.value = theme.value === 'dark' ? 'light' : 'dark'
    },
    addFavorite(label) {
      const created = favoritesStore.add(expression.value, doc.value.dialect, doc.value.timezone, label)
      flash(created ? '已加入收藏' : '该表达式已在收藏中')
    },
    removeFavorite(id) {
      favoritesStore.remove(id)
      flash('已取消收藏')
    },
    renameFavorite(id, label) {
      favoritesStore.rename(id, label)
    },
    loadFavorite(entry) {
      const next = parseExpression(entry.text, entry.dialect, entry.timezone || doc.value.timezone)
      commit({ ...next })
      notices.value = []
      flash('已载入收藏表达式')
    },
    copyShareLink() {
      const hash = `#c=${encodeShare({ e: expression.value, d: doc.value.dialect, t: doc.value.timezone })}`
      const url = `${location.origin}${location.pathname}${hash}`
      try {
        window.history.replaceState(null, '', hash)
      } catch {
        // 部分沙箱环境禁止改地址栏，忽略即可
      }
      flash('分享链接已复制')
      writeClipboard(url)
    },
    exportJson() {
      const payload = {
        expression: expression.value,
        dialect: doc.value.dialect,
        timezone: doc.value.timezone,
        description: description.value.text,
        nextRuns: previewResult.value.items.slice(0, 5).map((item) => item.wall),
        exportedAt: new Date().toISOString(),
      }
      try {
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
        const url = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = `cron-${expression.value.replace(/[^0-9a-zA-Z*?,\/-]+/g, '_')}.json`
        document.body.appendChild(link)
        link.click()
        link.remove()
        URL.revokeObjectURL(url)
        flash('已导出 JSON')
      } catch {
        flash('导出失败，请改用复制')
      }
    },
    restoreFromHash() {
      const hash = location.hash
      if (!hash.startsWith('#c=')) return false
      try {
        const payload = decodeShare(hash.slice(3))
        if (!payload?.e) return false
        const dialect = DIALECTS[payload.d] ? payload.d : doc.value.dialect
        const timezone = payload.t && payload.t.trim() ? payload.t : doc.value.timezone
        doc.value = parseExpression(payload.e, dialect, timezone)
        notices.value = ['已从分享链接恢复表达式']
        flash('已从链接恢复')
        return true
      } catch {
        return false
      }
    },
  }

  watch(
    [doc, previewCount, now],
    () => {
      previewResult.value = runPreview(doc.value, previewCount.value, now.value)
    },
    { immediate: true },
  )

  watch(theme, (value) => {
    document.documentElement.dataset.theme = value
  }, { immediate: true })

  watch([doc, theme, history, reminder.settings], () => {
    const state: PersistedState = {
      rawText: expression.value,
      dialect: doc.value.dialect,
      timezone: doc.value.timezone,
      theme: theme.value,
      history: history.value,
      reminder: reminder.settings.value,
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
    } catch {
      // 隐私模式下 localStorage 可能不可写，忽略即可
    }
  }, { deep: true })

  let timer: number | undefined
  onMounted(() => {
    timer = window.setInterval(() => {
      now.value = new Date()
    }, 30000)
  })
  onUnmounted(() => {
    if (timer !== undefined) window.clearInterval(timer)
  })

  return {
    doc, expression, spec, fieldKeys, issues, description, errorCount, warningCount,
    hasErrors: computed(() => hasErrors(issues.value)),
    previewResult, previewCount, notices, toast, theme, history, favorites, canUndo, canRedo,
    reminder, actions,
  }
}
