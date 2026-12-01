import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  base: './',
  plugins: [vue()],
  server: {
    port: 5180,
    host: '127.0.0.1',
    watch: { ignored: ['**/.edge-cdp-profile/**'] },
  },
})
