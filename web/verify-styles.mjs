import { readFileSync, readdirSync } from 'node:fs'
import postcss from 'postcss'

const root = new URL('./src/', import.meta.url)
const problems = []
const definedVars = new Set([
  '--accent',
  '--skin',
  '--skin-tone',
  '--strength',
  '--sidebar-weight',
  '--header-weight',
  '--card-weight',
  '--wallpaper-card-opacity',
])
const navTs = readFileSync(new URL('theme/navigation.generated.ts', root), 'utf8')
const navColorsBlock = navTs.match(/"colors":\s*\{([\s\S]*?)\n\s*\}/)
if (navColorsBlock) {
  for (const m of navColorsBlock[1].matchAll(/"([a-zA-Z0-9_.]+)"\s*:/g)) {
    definedVars.add('--' + m[1].replaceAll('.', '-'))
  }
}
for (const file of readdirSync(root, { recursive: true })) {
  const path = file.replaceAll('\\', '/')
  if (path.endsWith('.css')) {
    const sheet = postcss.parse(readFileSync(new URL(path, root), 'utf8'), { from: path })
    sheet.walkDecls((decl) => {
      if (decl.prop.startsWith('--')) definedVars.add(decl.prop)
    })
  } else if (path.endsWith('.ts') || path.endsWith('.tsx')) {
    const txt = readFileSync(new URL(path, root), 'utf8')
    for (const m of txt.matchAll(/['"`](--[a-zA-Z0-9_-]+)['"`]/g)) {
      definedVars.add(m[1])
    }
  }
}
const pages = new Map([
  ['features/apps/apps.css', '/apps'],
  ['features/checkup/checkup.css', '/checkup'],
  ['features/logs/logs.css', '/logs'],
  ['features/settings/settings.css', '/settings'],
  ['features/office/office.css', '/apps'],
  ['features/install/install.css', '/install'],
])
for (const file of readdirSync(root, { recursive: true })) {
  const path = file.replaceAll('\\', '/')
  if (!path.endsWith('.css') || path.endsWith('.generated.css')) continue
  const sheet = postcss.parse(readFileSync(new URL(path, root), 'utf8'), { from: path })
  const report = (node, msg) => problems.push(path + ':' + node.source.start.line + ' ' + msg)
  const page = pages.get(path)
  const scopes = page
    ? [':where([data-astra-page="' + page + '"])']
    : [':where([data-astra-document])', ':where([data-astra-page])', ':where([data-astra-ui])']
  sheet.each((node) => {
    if (node.type === 'comment') return
    if (
      path === 'style.css' &&
      node.type === 'atrule' &&
      node.name === 'layer' &&
      node.params === 'astra-reset, antd' &&
      !node.nodes
    )
      return
    if (node.type === 'atrule' && node.name === 'keyframes' && /^astra[A-Z]/.test(node.params)) return
    if (path === 'style.css' && node.type === 'rule' && /^:where\(\s*\[data-astra-ui\],/.test(node.selector)) return
    if (node.type !== 'rule' || !scopes.includes(node.selector))
      report(node, 'Place rules inside the document, UI or page scope')
  })
  sheet.walkRules((rule) => {
    if (rule.selectors.some((selector) => /^:root\b/.test(selector)))
      report(rule, 'Use &:root inside the document scope. A descendant cannot be the root')
  })
  sheet.walkDecls((decl) => {
    if (
      /^border(?:-[\w-]+)?-radius$/.test(decl.prop) &&
      // radius-control / card / icon are theme-layer aliases of the design radii (see theme/surfaces.css).
      !decl.value
        .split(/\s+/)
        .every((v) => /^(?:0|50%|inherit|var\(--radius-(?:sm|md|lg|pill|control|card|icon)\))$/.test(v))
    )
      report(decl, 'Use a design radius token for ' + decl.prop)
    if (
      /(?:#[a-f\d]{3,8}\b|\b(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch|color)\()/i.test(decl.value) &&
      !(
        path === 'theme/surfaces.css' &&
        /^--(?:tile-(?:blue|purple|teal|orange)|status-(?:success|info|neutral|warning|error)(?:-bg)?|shadow-(?:card|drag|popup|sidebar)-ink|chart-check-dark|spot|glass-(?:ink|fg)|state-idle|ai-tone|danger|highlight)$/.test(
          decl.prop,
        )
      )
    )
      report(decl, 'Use theme variables for ' + decl.prop)
    for (const m of decl.value.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)/g)) {
      if (!definedVars.has(m[1])) report(decl, 'Undefined CSS variable ' + m[1])
    }
    if (!decl.important) return
    const rule = decl.parent
    if (rule.selector?.includes('data-reduce-motion') || rule.parent.params === '(prefers-reduced-motion: reduce)')
      return
    // Narrow viewports override inline geometry from the table and calendar.
    if (path === 'components/patterns/data-table.css' && rule.selector === '.dtScroll table' && decl.prop === 'width')
      return
    if (
      path === 'components/primitives/date-picker.css' &&
      rule.selector === '.ant-picker-dropdown:has(.ant-picker-panel-container)' &&
      ['position', 'inset', 'min-width'].includes(decl.prop)
    )
      return
    report(decl, 'Unexpected !important on ' + decl.prop)
  })
}
if (problems.length) throw new Error(problems.join('\n'))
console.log('PASS Astra stylesheet scopes and color sources')
