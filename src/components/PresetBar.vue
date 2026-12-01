<script setup lang="ts">
import { computed } from 'vue'
import type { CronDoc } from '../cron'
import { PRESETS, buildPreset } from '../cron'
import type { EditorActions } from '../composables/useCronEditor'

const props = defineProps<{
  doc: CronDoc
  expression: string
  actions: EditorActions
}>()

const views = computed(() => PRESETS.map((preset) => {
  const expr = buildPreset(preset, props.doc.dialect)
  return { ...preset, expr, active: expr === props.expression }
}))
</script>

<template>
  <section class="panel presets" aria-label="常用预设">
    <header class="panel-head">
      <div>
        <span class="eyebrow">Presets / 常用预设</span>
        <h2 class="panel-title">从场景开始 <small>点击后仍可逐字段调整</small></h2>
      </div>
      <span class="counter">{{ views.length }}</span>
    </header>
    <div class="preset-grid">
      <button
        v-for="preset in views"
        :key="preset.id"
        class="preset"
        :class="{ 'is-active': preset.active }"
        @click="actions.applyPreset(preset)"
      >
        <span class="preset-tag">{{ preset.tag }}</span>
        <span class="preset-label">{{ preset.label }}</span>
        <code class="preset-expr">{{ preset.expr }}</code>
      </button>
    </div>
  </section>
</template>
