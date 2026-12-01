import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { Ref } from 'vue'
import type { CronDoc, FiredRecord, PreviewItem, PreviewResult } from '../cron'
import { DIALECTS, collectDueRuns, collectMissedRuns, formatWall, serialize } from '../cron'

export interface ReminderSettings {
  enabled: boolean
  desktop: boolean
  sound: boolean
}

export interface ReminderOptions {
  doc: Ref<CronDoc>
  previewResult: Ref<PreviewResult>
  flash: (message: string) => void
  refreshPreview: () => void
  initial: ReminderSettings
}

/** 纯本地到点提醒：仅在页面打开时按理论触发时刻提示，不代表任务真的执行。 */
export function useReminder(options: ReminderOptions) {
  const enabled = ref(options.initial.enabled)
  const desktop = ref(options.initial.desktop)
  const sound = ref(options.initial.sound)
  const permission = ref<NotificationPermission>(
    typeof Notification === 'undefined' ? 'denied' : Notification.permission,
  )
  const firedLog = ref<FiredRecord[]>([])
  const clock = ref(Date.now())
  const settings = computed<ReminderSettings>(() => ({
    enabled: enabled.value,
    desktop: desktop.value,
    sound: sound.value,
  }))

  let lastCheckAt = Date.now()
  let lastFiredEpoch: number | null = null
  let tickTimer: number | undefined
  let onVisible: (() => void) | undefined

  function beep() {
    try {
      const context = new AudioContext()
      const oscillator = context.createOscillator()
      const gain = context.createGain()
      oscillator.type = 'sine'
      oscillator.frequency.value = 880
      oscillator.connect(gain)
      gain.connect(context.destination)
      gain.gain.setValueAtTime(0.0001, context.currentTime)
      gain.gain.exponentialRampToValueAtTime(0.12, context.currentTime + 0.01)
      gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.32)
      oscillator.start()
      oscillator.stop(context.currentTime + 0.33)
      oscillator.onended = () => void context.close()
    } catch {
      // 浏览器禁止音频时忽略，页面内提示仍然有效
    }
  }

  function announce(items: PreviewItem[], missed: boolean) {
    if (!items.length) return
    const withSeconds = DIALECTS[options.doc.value.dialect].fields.includes('second')
    const latest = formatWall(items[items.length - 1].wall, withSeconds)
    options.flash(
      missed
        ? `补记 ${items.length} 次触发时刻（最近 ${latest}）`
        : `到点了：${latest} · 理论触发时刻`,
    )
    if (sound.value) beep()
    if (desktop.value && permission.value === 'granted') {
      try {
        new Notification('Chrono Desk · 到点提醒', {
          body: `${latest}\n${serialize(options.doc.value)}\n仅本地预览提醒，不代表任务已执行`,
        })
      } catch {
        // 某些环境不允许构造通知，忽略
      }
    }
  }

  function record(items: PreviewItem[], missed: boolean) {
    const withSeconds = DIALECTS[options.doc.value.dialect].fields.includes('second')
    const at = Date.now()
    const records: FiredRecord[] = items.map((item) => ({
      epoch: item.epoch,
      label: formatWall(item.wall, withSeconds),
      at,
      dst: item.dst,
      missed,
    }))
    firedLog.value = [...records.slice().reverse(), ...firedLog.value].slice(0, 10)
    lastFiredEpoch = items[items.length - 1].epoch
    announce(items, missed)
  }

  function checkDue() {
    const at = Date.now()
    clock.value = at
    if (!enabled.value) {
      lastCheckAt = at
      return
    }
    const missed = at - lastCheckAt > 90000
    const due = missed
      ? collectMissedRuns(options.doc.value, lastCheckAt, at, 5)
      : collectDueRuns(options.previewResult.value.items, lastCheckAt, at, 5)
    const fresh = due.filter((item) => item.epoch !== lastFiredEpoch)
    if (fresh.length) {
      record(fresh, missed)
      options.refreshPreview()
    }
    lastCheckAt = at
  }

  function toggle() {
    enabled.value = !enabled.value
    lastCheckAt = Date.now()
    lastFiredEpoch = null
    if (enabled.value) options.refreshPreview()
    options.flash(enabled.value ? '到点提醒已开启（仅本页面有效）' : '到点提醒已关闭')
  }

  async function requestPermission() {
    if (typeof Notification === 'undefined') {
      options.flash('当前浏览器不支持系统通知')
      return
    }
    try {
      const result = await Notification.requestPermission()
      permission.value = result
      if (result === 'granted') {
        desktop.value = true
        options.flash('系统通知已开启')
      } else {
        options.flash('未获得通知权限，仍可使用页面内提示')
      }
    } catch {
      options.flash('通知权限请求失败，仍可使用页面内提示')
    }
  }

  function toggleDesktop() {
    if (!desktop.value && permission.value !== 'granted') {
      void requestPermission()
      return
    }
    desktop.value = !desktop.value
  }

  function toggleSound() {
    sound.value = !sound.value
  }

  function clear() {
    firedLog.value = []
    lastFiredEpoch = null
  }

  onMounted(() => {
    tickTimer = window.setInterval(checkDue, 1000)
    onVisible = () => {
      if (!document.hidden) checkDue()
    }
    document.addEventListener('visibilitychange', onVisible)
  })

  onUnmounted(() => {
    if (tickTimer !== undefined) window.clearInterval(tickTimer)
    if (onVisible) document.removeEventListener('visibilitychange', onVisible)
  })

  return {
    enabled, desktop, sound, permission, firedLog, clock, settings,
    toggle, toggleDesktop, toggleSound, requestPermission, clear,
  }
}
