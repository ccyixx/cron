<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { CronDoc, PreviewResult } from '../cron'
import { DIALECTS, formatWall, timezoneOptionText } from '../cron'

const props = defineProps<{
  doc: CronDoc
  result: PreviewResult
  count: number
}>()

const emit = defineEmits<{ count: [value: number] }>()

const withSeconds = computed(() => DIALECTS[props.doc.dialect].fields.includes('second'))
const zone = computed(() => timezoneOptionText(DIALECTS[props.doc.dialect].fixedTimezone ?? props.doc.timezone))

function onChange(event: Event) {
  emit('count', Number((event.target as HTMLSelectElement).value))
}

/* ---------- 下一执行倒计时 + 本地时区对照 ---------- */
const pad2 = (value: number) => String(value).padStart(2, '0')
const now = ref(Date.now())
let ticker: number | undefined

onMounted(() => {
  ticker = window.setInterval(() => { now.value = Date.now() }, 1000)
})
onUnmounted(() => {
  if (ticker !== undefined) window.clearInterval(ticker)
})

const nextItem = computed(() => props.result.items[0] ?? null)

const countdown = computed(() => {
  const item = nextItem.value
  if (!item) return ''
  const diff = item.epoch - now.value
  if (diff <= 0) return '即将触发'
  const total = Math.floor(diff / 1000)
  const days = Math.floor(total / 86400)
  const hours = Math.floor((total % 86400) / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  return `${days ? `${days} 天 ` : ''}${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`
})

const localZone = (() => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone
  } catch {
    return ''
  }
})()

const targetZone = computed(() => DIALECTS[props.doc.dialect].fixedTimezone ?? props.doc.timezone)
const showLocal = computed(() => !!nextItem.value && localZone !== targetZone.value)

const nextLocal = computed(() => {
  const item = nextItem.value
  if (!item) return ''
  try {
    return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(item.epoch))
  } catch {
    return ''
  }
})
</script>

<template>
  <section class="panel timeline" aria-label="未来执行时间">
    <header class="panel-head">
      <div>
        <span class="eyebrow">Next runs / 未来执行</span>
        <h2 class="panel-title">触发时间轴 <small>{{ zone }}</small></h2>
      </div>
      <div class="tl-controls">
        <select aria-label="预览条数" :value="count" @change="onChange">
          <option :value="5">5 次</option>
          <option :value="10">10 次</option>
          <option :value="20">20 次</option>
        </select>
      </div>
    </header>

    <div v-if="nextItem" class="tl-next">
      <div class="tl-next-main">
        <span class="tl-next-label">距下次执行</span>
        <strong class="tl-next-count">{{ countdown }}</strong>
      </div>
      <div v-if="showLocal" class="tl-next-zone">
        你本地时间 <code>{{ nextLocal }}</code>
      </div>
    </div>

    <div v-if="result.reason" class="timeline-empty">{{ result.reason }}</div>

    <ol v-else class="timeline-list">
      <li
        v-for="(item, index) in result.items"
        :key="`${item.epoch}-${index}`"
        class="tl-item"
        :class="{ 'is-first': index === 0, 'is-dst': item.dst !== null }"
        :style="{ animationDelay: `${index * 45}ms` }"
      >
        <span class="tl-dot" />
        <div class="tl-body">
          <div class="tl-date">
            {{ formatWall(item.wall, withSeconds) }}
            <span class="tl-tz">{{ item.offset }}</span>
          </div>
          <div class="tl-sub">{{ item.weekdayLabel }} · {{ item.relative }}</div>
          <span v-if="item.dst === 'skipped'" class="tl-warning">夏令时跳过的本地时刻，实际不会触发</span>
          <span v-else-if="item.dst === 'repeated'" class="tl-warning">该本地时刻出现两次，可能重复触发</span>
        </div>
        <span v-if="index === 0" class="tl-badge">下一次</span>
      </li>
    </ol>
  </section>
</template>
