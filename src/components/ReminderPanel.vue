<script setup lang="ts">
import { computed } from 'vue'
import type { FiredRecord, PreviewItem } from '../cron'
import { countdownText, formatWall } from '../cron'

const props = defineProps<{
  enabled: boolean
  desktop: boolean
  sound: boolean
  permission: NotificationPermission
  firedLog: FiredRecord[]
  nextRun: PreviewItem | null
  clock: number
  withSeconds: boolean
  hasErrors: boolean
}>()

const emit = defineEmits<{
  toggle: []
  'toggle-desktop': []
  'toggle-sound': []
  'request-permission': []
  clear: []
}>()

const nextLabel = computed(() =>
  props.nextRun ? formatWall(props.nextRun.wall, props.withSeconds) : '暂无',
)
const countdown = computed(() => countdownText(props.nextRun?.epoch, props.clock))
const permissionText = computed(() => {
  if (props.permission === 'granted') return '通知已授权'
  if (props.permission === 'denied') return '通知被浏览器拒绝'
  return '授权系统通知'
})

function timeAgo(at: number): string {
  const minutes = Math.max(0, Math.floor((Date.now() - at) / 60000))
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  return `${Math.floor(minutes / 60)} 小时前`
}
</script>

<template>
  <section class="panel reminder" aria-label="到点提醒">
    <header class="panel-head">
      <div>
        <span class="eyebrow">Reminder / 到点提醒</span>
        <h2 class="panel-title">到点提示 <small>本地预览</small></h2>
      </div>
      <button
        class="mini-btn toggle-btn"
        :class="{ 'is-active': enabled }"
        :aria-pressed="enabled"
        @click="emit('toggle')"
      >
        {{ enabled ? '已开启' : '已关闭' }}
      </button>
    </header>

    <p class="reminder-note">
      仅在<strong>本页面打开时</strong>，按表达式的理论触发时刻提示；<strong>不代表任务真的执行</strong>，也不能替代 crontab / K8s / Quartz 等调度器。页面关闭或浏览器休眠期间不会提醒，回到页面后会补记最近的触发。
    </p>

    <div class="reminder-next" :class="{ 'is-paused': !enabled || hasErrors }">
      <span class="eyebrow">下一次触发</span>
      <strong>{{ hasErrors ? '表达式有误，暂停提醒' : nextLabel }}</strong>
      <span class="reminder-count">{{ enabled && !hasErrors ? countdown : '未开启' }}</span>
    </div>

    <div class="reminder-options">
      <button
        class="mini-btn toggle-btn"
        :class="{ 'is-active': desktop }"
        :aria-pressed="desktop"
        @click="emit('toggle-desktop')"
      >
        系统通知
      </button>
      <button
        class="mini-btn toggle-btn"
        :class="{ 'is-active': sound }"
        :aria-pressed="sound"
        @click="emit('toggle-sound')"
      >
        提示音
      </button>
      <button
        v-if="permission !== 'granted'"
        class="mini-btn"
        :disabled="permission === 'denied'"
        @click="emit('request-permission')"
      >
        {{ permissionText }}
      </button>
      <span v-else class="reminder-permission">{{ permissionText }}</span>
    </div>

    <div v-if="firedLog.length" class="fired-log">
      <div v-for="(record, index) in firedLog" :key="`${record.epoch}-${index}`" class="fired-row">
        <span class="fired-dot" />
        <code class="fired-time">{{ record.label }}</code>
        <span v-if="record.dst === 'skipped'" class="fired-warn">夏令时跳过</span>
        <span v-else-if="record.dst === 'repeated'" class="fired-warn">重复小时</span>
        <span class="fired-tag">{{ record.missed ? '补记' : '到点' }} · {{ timeAgo(record.at) }}</span>
      </div>
      <button class="mini-btn" @click="emit('clear')">清空记录</button>
    </div>
    <p v-else class="helper-text">还没有到点记录。开启后，到达下一次触发时刻会弹提示并在此留痕。</p>
  </section>
</template>
