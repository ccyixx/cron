<script setup lang="ts">
import type { FieldKey, Issue } from '../cron'
import { FIELD_LABELS } from '../cron'

defineProps<{ issues: Issue[] }>()
const emit = defineEmits<{ focus: [field: FieldKey | 'expression'] }>()
</script>

<template>
  <section class="panel issues" aria-label="校验结果" aria-live="polite">
    <header class="panel-head">
      <div>
        <span class="eyebrow">Validation / 校验</span>
        <h2 class="panel-title">检查结果 <small>错误与语义提醒</small></h2>
      </div>
      <span class="counter" :class="{ 'is-error': issues.some((issue) => issue.severity === 'error') }">
        {{ issues.length }}
      </span>
    </header>

    <div v-if="!issues.length" class="issues-empty">
      <span class="status-dot" />
      没有发现问题，表达式在当前方言下合法。
    </div>

    <ul v-else class="issue-list">
      <li
        v-for="(issue, index) in issues"
        :key="`${issue.code}-${index}`"
        class="issue"
        :class="issue.severity === 'error' ? 'is-error' : 'is-warning'"
        @click="emit('focus', issue.field)"
      >
        <span class="issue-mark">{{ issue.severity === 'error' ? '✕' : '!' }}</span>
        <div class="issue-text">
          <strong>{{ issue.message }}</strong>
          <p v-if="issue.hint" class="issue-hint">{{ issue.hint }}</p>
        </div>
        <span class="issue-field">{{ FIELD_LABELS[issue.field] }}</span>
      </li>
    </ul>
  </section>
</template>
