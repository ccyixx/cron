<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { CronDoc } from '../cron'
import { DIALECTS, formatWall, preview, timezoneOptionText } from '../cron'

const props = defineProps<{ doc: CronDoc }>()

const AHEAD = 60
const WEEK_LABELS = ['一', '二', '三', '四', '五', '六', '日']
const pad = (value: number) => String(value).padStart(2, '0')

const result = computed(() => preview(props.doc, AHEAD))
const zone = computed(() => timezoneOptionText(DIALECTS[props.doc.dialect].fixedTimezone ?? props.doc.timezone))
const withSeconds = computed(() => DIALECTS[props.doc.dialect].fields.includes('second'))

/** 按「年-月-日」聚合未来触发的次数与时刻。 */
const dayMap = computed(() => {
  const map = new Map<string, { count: number; times: string[] }>()
  for (const item of result.value.items) {
    const key = `${item.wall.year}-${pad(item.wall.month)}-${pad(item.wall.day)}`
    const entry = map.get(key) ?? { count: 0, times: [] }
    entry.count += 1
    if (entry.times.length < 5) {
      entry.times.push(`${pad(item.wall.hour)}:${pad(item.wall.minute)}${withSeconds.value ? `:${pad(item.wall.second)}` : ''}`)
    }
    map.set(key, entry)
  }
  return map
})

const firstItem = computed(() => result.value.items[0] ?? null)

const cursor = ref({ year: firstItem.value?.wall.year ?? new Date().getFullYear(), month: firstItem.value?.wall.month ?? new Date().getMonth() + 1 })

watch(firstItem, (item) => {
  if (!item) return
  cursor.value = { year: item.wall.year, month: item.wall.month }
})

const cells = computed(() => {
  const { year, month } = cursor.value
  const startOffset = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const list: Array<{ day: number | null; count: number; times: string[] }> = []
  for (let index = 0; index < startOffset; index += 1) list.push({ day: null, count: 0, times: [] })
  for (let day = 1; day <= daysInMonth; day += 1) {
    const entry = dayMap.value.get(`${year}-${pad(month)}-${pad(day)}`)
    list.push({ day, count: entry?.count ?? 0, times: entry?.times ?? [] })
  }
  return list
})

const monthLabel = computed(() => `${cursor.value.year} 年 ${cursor.value.month} 月`)

const activeDays = computed(() => dayMap.value.size)
const totalRuns = computed(() => result.value.items.length)

function level(count: number): string {
  if (!count) return 'lvl-0'
  if (count === 1) return 'lvl-1'
  if (count <= 3) return 'lvl-2'
  return 'lvl-3'
}

function shiftMonth(delta: number) {
  const { year, month } = cursor.value
  const next = month + delta
  cursor.value = {
    year: year + Math.floor((next - 1) / 12),
    month: ((next - 1 + 12) % 12) + 1,
  }
}

function cellTitle(day: number, count: number, times: string[]): string {
  if (!count) return `${monthLabel.value} ${day} 日 · 无触发`
  const more = count > times.length ? ` …共 ${count} 次` : ''
  return `${monthLabel.value} ${day} 日 · ${count} 次：${times.join('、')}${more}`
}
</script>

<template>
  <section class="panel heatmap" aria-label="未来触发热力图">
    <header class="panel-head">
      <div>
        <span class="eyebrow">Upcoming calendar / 触发日历</span>
        <h2 class="panel-title">
          未来 {{ AHEAD }} 次落在哪些天
          <small>{{ zone }}</small>
        </h2>
      </div>
      <div class="hm-nav">
        <button class="mini-btn" aria-label="上个月" @click="shiftMonth(-1)">‹</button>
        <span class="hm-month">{{ monthLabel }}</span>
        <button class="mini-btn" aria-label="下个月" @click="shiftMonth(1)">›</button>
      </div>
    </header>

    <p v-if="result.reason" class="timeline-empty">{{ result.reason }}</p>

    <template v-else>
      <div class="hm-grid" role="grid" :aria-label="`${monthLabel} 触发热力图`">
        <span v-for="label in WEEK_LABELS" :key="label" class="hm-weekday" role="columnheader">{{ label }}</span>
        <div
          v-for="(cell, index) in cells"
          :key="`${cell.day ?? 'blank'}-${index}`"
          class="hm-day"
          :class="cell.day ? level(cell.count) : 'is-blank'"
          role="gridcell"
          :aria-label="cell.day ? cellTitle(cell.day, cell.count, cell.times) : undefined"
          :title="cell.day ? cellTitle(cell.day, cell.count, cell.times) : undefined"
        >
          <span v-if="cell.day" class="hm-num">{{ cell.day }}</span>
          <span v-if="cell.count" class="hm-dot" aria-hidden="true" />
        </div>
      </div>

      <div class="hm-foot">
        <span class="hm-legend">
          <i class="hm-swatch lvl-1" /><i class="hm-swatch lvl-2" /><i class="hm-swatch lvl-3" />
          触发次数越多颜色越深
        </span>
        <span class="hm-summary">
          未来 {{ totalRuns }} 次命中 {{ activeDays }} 天
          <template v-if="firstItem">
            · 首次 {{ formatWall(firstItem.wall, withSeconds) }}
          </template>
        </span>
      </div>
    </template>
  </section>
</template>
