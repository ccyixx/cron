<script setup lang="ts">
import { computed } from 'vue'
import type { CronDoc } from '../cron'
import { DIALECT_LIST, DIALECTS, getFieldSpec } from '../cron'

const props = defineProps<{ doc: CronDoc }>()
const emit = defineEmits<{ close: [] }>()

const fields = computed(() => DIALECTS[props.doc.dialect].fields.map((key) => getFieldSpec(props.doc.dialect, key)))

const symbols = [
  ['*', '该字段全部取值', '* * * * *'],
  [',', '列表 / 追加值', '1,15'],
  ['-', '闭区间（含两端）', '9-17'],
  ['/', '步长，仅在字段内计算', '*/5、0/15'],
  ['?', '不指定具体值（日 / 周）', '0 0 12 ? * MON'],
  ['L', '最后一天 / 最后一个周几', 'L、L-3、6L'],
  ['W', '最近的工作日', '15W、LW'],
  ['#', '本月第 n 个周几', '6#3'],
]

const pitfalls = [
  '*/35 在分钟字段是每小时 0、35 分，不是每 35 分钟；步长不会跨字段进位。',
  'Linux 的日与周同时受限时是「或」（并集）；Quartz / AWS 必须有一个字段写 ?。',
  '周日编号：Linux / Spring 是 0 或 7，Quartz / AWS 是 1。',
  '2 月 30 日永不触发；2 月 29 日仅闰年触发；第 5 个周几在很多月份不存在。',
  '夏令时：跳过的那一小时不执行，重复的一小时可能执行两次。',
  'AWS EventBridge 固定 UTC、不支持快于 1 分钟；K8s 时区要写 spec.timeZone。',
  '表达式只描述触发时刻，不保证执行；任务应幂等并配置并发 / 漏跑策略。',
]
</script>

<template>
  <section class="cheatsheet" aria-label="Cron 速查">
    <header class="panel-head">
      <div>
        <span class="eyebrow">Cron cheatsheet / 速查</span>
        <h2 class="panel-title">语法、方言与常见坑</h2>
      </div>
      <button class="mini-btn" @click="emit('close')">收起 ↑</button>
    </header>

    <div class="cs-grid">
      <div>
        <h3 class="cs-title">当前方言字段（{{ DIALECTS[doc.dialect].short }}）</h3>
        <table class="cs-table">
          <thead><tr><th>字段</th><th>取值范围</th><th>说明</th></tr></thead>
          <tbody>
            <tr v-for="(field, index) in fields" :key="field.key">
              <td>{{ String(index + 1).padStart(2, '0') }} {{ field.label }}</td>
              <td>{{ field.hint }}</td>
              <td>{{ field.unit || '周期' }}</td>
            </tr>
          </tbody>
        </table>
        <p class="cs-note">{{ DIALECTS[doc.dialect].description }}</p>
      </div>

      <div>
        <h3 class="cs-title">特殊字符</h3>
        <table class="cs-table">
          <thead><tr><th>符号</th><th>含义</th><th>示例</th></tr></thead>
          <tbody>
            <tr v-for="row in symbols" :key="row[0]">
              <td>{{ row[0] }}</td>
              <td>{{ row[1] }}</td>
              <td>{{ row[2] }}</td>
            </tr>
          </tbody>
        </table>
        <p class="cs-note">宏：<code>@yearly @monthly @weekly @daily @hourly</code>（Linux / Spring 支持，Quartz / AWS 不支持）。</p>
      </div>

      <div>
        <h3 class="cs-title">方言差异</h3>
        <table class="cs-table">
          <thead><tr><th>方言</th><th>字段</th><th>要点</th></tr></thead>
          <tbody>
            <tr v-for="dialect in DIALECT_LIST" :key="dialect">
              <td>{{ DIALECTS[dialect].short }}</td>
              <td>{{ DIALECTS[dialect].fields.length }}</td>
              <td>{{ DIALECTS[dialect].description }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div>
        <h3 class="cs-title">容易踩的坑</h3>
        <p class="cs-note">
          <span v-for="(pitfall, index) in pitfalls" :key="index">
            {{ index + 1 }}. {{ pitfall }}<br />
          </span>
        </p>
      </div>
    </div>
  </section>
</template>
