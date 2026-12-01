<script setup lang="ts">
import { ref } from 'vue'
import type { Dialect } from '../cron'
import { DIALECTS } from '../cron'
import type { EditorActions } from '../composables/useCronEditor'
import type { FavoriteEntry } from '../composables/useFavorites'

const props = defineProps<{
  favorites: FavoriteEntry[]
  expression: string
  dialect: Dialect
  actions: EditorActions
}>()

const label = ref('')
const editingId = ref('')
const nameDraft = ref('')

function save() {
  props.actions.addFavorite(label.value)
  label.value = ''
}

function startEdit(entry: FavoriteEntry) {
  editingId.value = entry.id
  nameDraft.value = entry.label
}

function commitEdit(id: string) {
  props.actions.renameFavorite(id, nameDraft.value)
  editingId.value = ''
}

function timeAgo(at: number): string {
  const minutes = Math.max(0, Math.floor((Date.now() - at) / 60000))
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  return `${Math.floor(hours / 24)} 天前`
}
</script>

<template>
  <section class="panel favorites" aria-label="收藏的表达式">
    <header class="panel-head">
      <div>
        <span class="eyebrow">Favorites / 收藏</span>
        <h2 class="panel-title">常用表达式 <small>可命名，长期保留</small></h2>
      </div>
      <span class="counter">{{ favorites.length }}</span>
    </header>

    <div class="fav-add">
      <input
        v-model="label"
        class="raw-field-input fav-name-input"
        type="text"
        placeholder="给当前表达式起个名字（可留空）"
        aria-label="收藏名称"
        @keyup.enter="save"
      />
      <button class="btn primary" :disabled="!expression" @click="save">收藏当前</button>
    </div>
    <code class="fav-current">{{ expression }}</code>

    <p v-if="!favorites.length" class="helper-text">
      收藏会单独保存，不会像「最近使用」那样被新记录挤掉。
    </p>

    <div v-else class="fav-list">
      <div v-for="entry in favorites" :key="entry.id" class="fav-row">
        <div class="fav-body">
          <template v-if="editingId === entry.id">
            <input
              v-model="nameDraft"
              class="raw-field-input fav-rename"
              aria-label="收藏名称"
              @keyup.enter="commitEdit(entry.id)"
              @blur="commitEdit(entry.id)"
            />
          </template>
          <template v-else>
            <button class="fav-label" type="button" title="点击改名" @click="startEdit(entry)">
              {{ entry.label }}
            </button>
            <span v-if="entry.dialect !== props.dialect" class="fav-dialect">
              {{ DIALECTS[entry.dialect].short }}
            </span>
          </template>
          <code class="fav-expr" :title="entry.text">{{ entry.text }}</code>
        </div>
        <span class="fav-time">{{ timeAgo(entry.at) }}</span>
        <button class="mini-btn" @click="actions.loadFavorite(entry)">载入</button>
        <button class="mini-btn fav-remove" :aria-label="`删除收藏 ${entry.label}`" @click="actions.removeFavorite(entry.id)">
          ×
        </button>
      </div>
    </div>
  </section>
</template>
