import { readFileSync, readdirSync } from 'node:fs'
import { posix } from 'node:path'
import ts from 'typescript'

const base = new URL('./src/', import.meta.url)
const dependencies = JSON.parse(readFileSync(new URL('./package.json', import.meta.url))).dependencies
// 重型 3D 依赖只允许出现在 features/office/ 内。
const heavy = new Set(['three'])
const adapters = new Set([
  'components/primitives/ui.tsx',
  'components/primitives/base.tsx',
  'components/overlays/drawer.tsx',
  'theme/appearance.tsx',
])
const shared = /^(components|theme|layouts|lib|services|domain)\/|^app\/(router\/|preference-key|config$)/
const errors = []
const graph = new Map()
for (const entry of readdirSync(base, { recursive: true })) {
  const path = entry.replaceAll('\\', '/')
  if (!/\.(?:[jt]sx?|css)$/.test(path)) continue
  const edges = new Set()
  graph.set(path.replace(/\.tsx?$/, ''), edges)
  if (path.endsWith('.css')) {
    const css = readFileSync(new URL(path, base), 'utf8')
    for (const [, spec] of css.matchAll(/@import\s+(?:url\()?['"](\.[^'"]+)['"]/g)) {
      edges.add(posix.join(posix.dirname(path), spec))
    }
    continue
  }
  const file = ts.createSourceFile(path, readFileSync(new URL(path, base), 'utf8'), ts.ScriptTarget.Latest)
  function report(node, message) {
    errors.push(path + ':' + (file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1) + ' ' + message)
  }
  function check(node, spec, dynamic = false) {
    if (spec.startsWith('.')) {
      const target = posix.join(posix.dirname(path), spec).replace(/\.[jt]sx?$/, '')
      if (target === '..' || target.startsWith('../')) report(node, 'Import outside src: ' + spec)
      // 3D 办公室必须按需加载：办公室内可以静态引，外面只能 import() 动态引。
      if (!dynamic && target.startsWith('features/office/') && !path.startsWith('features/office/')) {
        report(node, 'Office must be loaded with React.lazy: ' + spec)
      }
      edges.add(target)
      return
    }
    const name = spec
      .split('/')
      .slice(0, spec.startsWith('@') ? 2 : 1)
      .join('/')
    if (heavy.has(name) && !path.startsWith('features/office/')) {
      report(node, 'Heavy dependency outside features/office: ' + spec)
    }
    if (!Object.hasOwn(dependencies, name)) report(node, 'Undeclared dependency: ' + name)
    if ((name === 'antd' || name.startsWith('@ant-design/')) && !adapters.has(path))
      report(node, 'Use the shared UI adapter for ' + spec)
  }
  function visit(node) {
    if (
      ts.isPropertyAssignment(node) &&
      /^['"]?border\w*Radius(?:XS|SM|LG|Outer)?['"]?$/.test(node.name.getText(file)) &&
      !/^(?:radii\.(?:sm|md|lg|pill)|0|['"](?:50%|inherit|var\(--radius-(?:sm|md|lg|pill)\))['"])$/.test(
        node.initializer.getText(file),
      )
    )
      report(node, 'Use a design radius token')
    if (ts.isPropertyAssignment(node) && !path.endsWith('.generated.ts') && !adapters.has(path)) {
      const key = node.name.getText(file).replace(/^['"]|['"]$/g, '')
      const value = node.initializer
      if (
        /^(?:font(?:Size|Weight)?|lineHeight|(?:columnGap|rowGap|gap)|(?:margin|padding)\w*)$/.test(key) &&
        ((ts.isNumericLiteral(value) && Number(value.text) !== 0) ||
          (ts.isStringLiteralLike(value) && /(?:\d(?:px|r?em)\b|^\d+$)/.test(value.text)))
      )
        report(node, 'Use the generated measures for ' + key)
    }
    if (
      path.endsWith('.tsx') &&
      !adapters.has(path) &&
      ts.isStringLiteralLike(node) &&
      /^#[\da-f]{3,8}$/i.test(node.text)
    )
      report(node, 'Use a theme variable or the chart palette')
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier)
      check(node, node.moduleSpecifier.text)
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) check(node, node.argument.literal.text)
    if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
    ) {
      const arg = node.arguments[0]
      if (arg && ts.isStringLiteralLike(arg)) check(node, arg.text, true)
      else report(node, 'Expected a literal module path')
    }
    if (
      ts.isJsxAttribute(node) &&
      !adapters.has(path) &&
      ['styles', 'getContainer', 'getPopupContainer', 'theme', 'rootStyle'].includes(node.name.getText(file))
    )
      report(node, 'Configure visual and overlay defaults in ui.tsx or appearance.tsx')
    ts.forEachChild(node, visit)
  }
  visit(file)
}
// Follow local re-exports and helper modules too. Print a reproducible import chain.
const seen = new Set()
function walk(name, chain) {
  if (seen.has(name)) return
  seen.add(name)
  const path = [...chain, name]
  if (/^(features|mocks|app\/bootstrap)\/|^main$/.test(name)) {
    errors.push('Business dependency in shared component: ' + path.join(' -> '))
    return
  }
  for (const child of graph.get(name) ?? graph.get(name + '/index') ?? []) walk(child, path)
}
for (const entry of graph.keys()) {
  if (shared.test(entry)) walk(entry, [])
}
if (errors.length) throw new Error(errors.join('\n'))
console.log('PASS source imports, UI adapters and shared module boundaries')
