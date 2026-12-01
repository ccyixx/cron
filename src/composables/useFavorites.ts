import { ref, watch } from 'vue'
import type { Dialect } from '../cron'

const STORAGE_KEY = 'chrono-desk:favorites:v1'
const MAX = 30

export interface FavoriteEntry {
  id: string
  label: string
  text: string
  dialect: Dialect
  timezone: string
  at: number
}

function read(): FavoriteEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as FavoriteEntry[]
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item) => item && typeof item.text === 'string')
      .slice(0, MAX)
  } catch {
    return []
  }
}

/** 收藏夹：独立于「最近使用」，可命名、载入、改名、删除，并持久化到本机。 */
export function useFavorites() {
  const favorites = ref<FavoriteEntry[]>(read())

  watch(favorites, (value) => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(value.slice(0, MAX)))
    } catch {
      // 隐私模式下不可写，忽略
    }
  }, { deep: true })

  function add(text: string, dialect: Dialect, timezone: string, label?: string): boolean {
    const trimmed = text.trim()
    if (!trimmed) return false
    const existing = favorites.value.find((item) => item.text === trimmed && item.dialect === dialect)
    if (existing) {
      if (label?.trim()) existing.label = label.trim()
      existing.at = Date.now()
      favorites.value = [...favorites.value]
      return false
    }
    favorites.value = [
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        label: label?.trim() || trimmed,
        text: trimmed,
        dialect,
        timezone,
        at: Date.now(),
      },
      ...favorites.value,
    ].slice(0, MAX)
    return true
  }

  function remove(id: string) {
    favorites.value = favorites.value.filter((item) => item.id !== id)
  }

  function rename(id: string, label: string) {
    const target = favorites.value.find((item) => item.id === id)
    if (!target) return
    target.label = label.trim() || target.text
    favorites.value = [...favorites.value]
  }

  function has(text: string, dialect: Dialect): boolean {
    return favorites.value.some((item) => item.text === text.trim() && item.dialect === dialect)
  }

  return { favorites, add, remove, rename, has }
}
