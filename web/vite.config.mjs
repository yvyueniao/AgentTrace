import { readFileSync } from 'node:fs'
import { preferencePrefix, readConfig } from './src/app/config.ts'
import { pages } from './src/app/page-map.ts'
import { createAccess } from './src/domain/access.ts'
import { navigationTheme } from './src/theme/navigation.generated.ts'

function readRealSkillMd() {
  try {
    return readFileSync(new URL('../skill/agenttrace-install/SKILL.md', import.meta.url), 'utf8')
  } catch {
    return ''
  }
}

// Hash routes are invisible to the HTTP server. Give the first page's assets
// a head start while the shell downloads, without fetching the other pages.
function firstPage() {
  let prefix, allowed, base
  return {
    name: 'astra-first-page',
    configResolved(config) {
      function env(key) {
        const value = config.define?.['import.meta.env.' + key]
        return value === undefined ? config.env[key] : JSON.parse(value)
      }
      base = config.base
      const app = readConfig({ name: env('VITE_APP_NAME'), role: env('VITE_DEMO_ROLE') })
      const can = createAccess(app.role)
      prefix = preferencePrefix(app.name)
      allowed = Object.values(pages).filter(
        (page) =>
          (!page.capability || can(page.capability)) &&
          (page !== pages.gallery || env('VITE_SHOW_GALLERY') !== 'false'),
      )
    },
    transformIndexHtml: {
      order: 'post',
      handler(html, { bundle }) {
        const chunks = Object.values(bundle ?? {}).filter((file) => file.type === 'chunk')
        function assets(module) {
          const start = chunks.find((chunk) =>
            chunk.moduleIds.some((id) => id.replaceAll('\\', '/').endsWith('/src/' + module + '.tsx')),
          )
          const files = new Set()
          function visit(chunk) {
            if (!chunk || chunk.isEntry || files.has(chunk.fileName)) return
            files.add(chunk.fileName)
            for (const css of chunk.viteMetadata?.importedCss ?? []) files.add(css)
            for (const id of chunk.imports) visit(bundle[id])
          }
          if (bundle && !start) throw Error('Missing route entry: ' + module)
          visit(start)
          return [...files].map((file) => base + file)
        }
        const paths = Object.fromEntries(allowed.map((page) => [page.path, assets(page.entry)]))
        const start = allowed
          .filter((page) => page !== pages.gallery && page !== pages.settings)
          .map((page) => page.path)
        const canvas = navigationTheme.colors['color.canvas']
        const manifest = JSON.stringify({ paths, start, prefix, canvas }).replaceAll('<', '\\u003c')
        return html.replace(
          '</title>',
          () => `</title>
    <script>(() => {
  const {paths, start, prefix, canvas} = ${manifest}
  let startup, mode
  try {
    const prefs = JSON.parse(localStorage.getItem(prefix + 'workspace.preferences.v1'))
    mode = prefs?.mode
    startup = prefs?.startup === 'last' ? localStorage.getItem(prefix + 'workspace.last-page.v1') : prefs?.startup
  } catch {}
  const dark = mode === '深色' || (mode === '跟随系统' && matchMedia('(prefers-color-scheme: dark)').matches)
  const root = document.documentElement
  root.dataset.dark = String(dark)
  root.style.colorScheme = dark ? 'dark' : 'light'
  root.style.backgroundColor = canvas[dark ? 1 : 0]
  const route = location.hash.slice(1).split('?')[0].replace(/\\/+$/, '')
  const path = route || (start.includes(startup) ? startup : start[0])
  for (const file of paths[Object.hasOwn(paths, path) ? path : start[0]]) {
    const link = document.createElement('link')
    const css = file.endsWith('.css')
    link.rel = css ? 'preload' : 'modulepreload'
    link.as = css ? 'style' : 'script'
    link.crossOrigin = ''
    link.href = file
    document.head.appendChild(link)
  }
})()</script>`,
        )
      },
    },
  }
}

// three 的 @license 头会被压缩器剥掉，构建末尾补回同协议声明。
function threeLicense() {
  return {
    name: 'astra-three-license',
    generateBundle(_options, bundle) {
      for (const file of Object.values(bundle)) {
        if (file.type === 'chunk' && file.fileName.includes('three-vendor')) {
          file.code = '/*! three.js r187 | MIT License | https://threejs.org */\n' + file.code
        }
      }
    },
  }
}

export default {
  // Relative asset URLs so the static build can be served from any sub path.
  base: './',
  define: {
    __AGENTTRACE_SKILL_MD__: JSON.stringify(readRealSkillMd()),
  },
  server: {
    // Local Mode: the dev server forwards API calls to the machine daemon.
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4399',
        changeOrigin: false,
      },
    },
  },
  build: {
    // Preserve native nesting instead of repeating the portal scope on every selector.
    cssTarget: ['chrome120', 'safari17.2', 'firefox121'],
    // three-vendor 是 3D 办公室按需加载的独立块（约 575 kB，gzip 后约 142 kB），不进首屏；单独放宽这一档的体积提示。
    chunkSizeWarningLimit: 700,
    rolldownOptions: {
      output: {
        // 保留 three 的 MIT 许可头，压缩后也不丢。
        comments: { legal: true },
        codeSplitting: {
          groups: [
            {
              name: 'react-vendor',
              priority: 10,
              test: /[/\\]node_modules[/\\](react|react-dom|react-router|scheduler)[/\\]/,
            },
            {
              name: 'controls-vendor',
              test: /[/\\]node_modules[/\\]antd[/\\]es[/\\](button|drawer|tooltip|modal|select|switch)[/\\]/,
            },
            {
              // three 只被 3D 办公室动态引入，单独成块，不能进首屏预载。
              name: 'three-vendor',
              test: /[/\\]node_modules[/\\]three[/\\]/,
            },
          ],
        },
      },
      onLog(level, log, handler) {
        // Client-only SPA. Ignore only dependency directives for React Server Components.
        if (
          log.code === 'MODULE_LEVEL_DIRECTIVE' &&
          log.message.includes('use client') &&
          log.message.includes('node_modules/')
        )
          return
        handler(level, log)
      },
    },
  },
  plugins: [firstPage(), threeLicense()],
}
