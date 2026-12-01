<script setup lang="ts">
import { computed } from 'vue'
import type { CronDoc, Description } from '../cron'
import { DIALECTS, timezoneOptionText } from '../cron'

const props = defineProps<{ doc: CronDoc; description: Description }>()
const zone = computed(() => timezoneOptionText(DIALECTS[props.doc.dialect].fixedTimezone ?? props.doc.timezone))
</script>

<template>
  <section class="panel description" aria-label="中文释义" aria-live="polite">
    <span class="eyebrow">In plain Chinese / 语法释义</span>
    <p class="desc-main">{{ description.text }}</p>
    <ul class="desc-notes">
      <li v-for="(note, index) in description.notes" :key="index">{{ note }}</li>
    </ul>
    <div class="desc-meta">
      <span class="meta-chip">{{ DIALECTS[doc.dialect].short }}</span>
      <span class="meta-chip" :title="DIALECTS[doc.dialect].fixedTimezone ?? doc.timezone">{{ zone }}</span>
      <span class="meta-chip">{{ DIALECTS[doc.dialect].fields.length }} 字段</span>
    </div>
  </section>
</template>
