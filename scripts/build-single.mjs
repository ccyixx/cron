// 把 Vite 构建产物打包成「单个 HTML 文件」：JS / CSS 全部内联，双击即可运行，无需服务器。
// 用法：node scripts/build-single.mjs   （或 npm run build:single）
import { execSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const distDir = resolve(root, 'dist')
const outDir = resolve(root, 'dist-single')

console.log('· 先执行常规构建 …')
execSync('npm run build', { cwd: root, stdio: 'inherit' })

const assets = readdirSync(resolve(distDir, 'assets'))
const jsFile = assets.find((name) => name.endsWith('.js'))
const cssFile = assets.find((name) => name.endsWith('.css'))
if (!jsFile || !cssFile) throw new Error('未找到构建产物（js/css），请检查 dist/assets')

const js = readFileSync(resolve(distDir, 'assets', jsFile), 'utf8')
const css = readFileSync(resolve(distDir, 'assets', cssFile), 'utf8')
let html = readFileSync(resolve(distDir, 'index.html'), 'utf8')

// 内联样式：<link rel="stylesheet" …> → <style>
html = html.replace(
  /<link[^>]+rel="stylesheet"[^>]*>/i,
  `<style>\n${css}\n</style>`,
)

// 内联脚本：<script type="module" … src="…"> → <script type="module">…</script>
// 内联文本里出现 </script 会提前闭合标签，需转义
const safeJs = js.replace(/<\/script/gi, '<\\/script')
html = html.replace(
  /<script[^>]*type="module"[^>]*><\/script>/i,
  `<script type="module">\n${safeJs}\n</script>`,
)

// 兜底：去掉可能残留的 crossorigin 资源引用
html = html.replace(/<link[^>]+rel="modulepreload"[^>]*>/gi, '')

mkdirSync(outDir, { recursive: true })
const outFile = resolve(outDir, 'chrono-desk.html')
writeFileSync(outFile, html, 'utf8')

// 顺手做一次自检：不应再有外部资源引用
const leftover = [...html.matchAll(/(?:src|href)="(\/(?:assets|src)[^"]*)"/g)].map((m) => m[1])
console.log(`\n✓ 已生成：${outFile}`)
console.log(`  体积：${(Buffer.byteLength(html) / 1024).toFixed(1)} KB（css ${(css.length / 1024).toFixed(1)} KB · js ${(js.length / 1024).toFixed(1)} KB）`)
console.log(leftover.length ? `  ⚠ 仍有外部引用：${leftover.join(', ')}` : '  外部资源引用：0（完全自包含）')
