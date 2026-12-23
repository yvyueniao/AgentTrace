import fs from 'node:fs'
import path from 'node:path'
import { readJson } from './fsx.mjs'
import { scanDirectory } from './installer.mjs'
import { psQuote, runPowerShell } from './powershell.mjs'
import { redact as redactText } from './redact.mjs'
import {
  COPY_SKIP_DIRS,
  detectPrebuiltStaticDir,
  normalizeSource,
  npmStartArgsFor,
  readTextSmart,
  resolveContentRoot,
  UNSUPPORTED_ARCHIVE_EXTS,
  WRAPPER_ENTRIES,
} from './source.mjs'

const README_NAMES = ['README.md', 'readme.md', 'README.txt', '使用说明.txt', '安装说明.md']
const TEXT_EXTS = new Set(['.py', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.ps1', '.json', '.env', '.example'])
const NPM_FRAMEWORKS = ['express', 'fastify', 'koa', 'vite', 'next', 'react', 'vue', 'electron']
const HEAVY_FORM_FILES = ['Dockerfile', 'docker-compose.yml', 'docker-compose.yaml', 'Cargo.toml', 'CMakeLists.txt']

function relPosix(base, target) {
  const rel = path.relative(base, target).replace(/\\/g, '/')
  return rel || '.'
}

function appRel(base, target) {
  const rel = path.relative(base, target).replace(/\\/g, '/')
  return rel ? `app/${rel}` : 'app'
}

function listTopEntries(dir) {
  let entries = []
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
  return entries
    .filter((entry) => !COPY_SKIP_DIRS.has(entry.name) && !WRAPPER_ENTRIES.has(entry.name))
    .slice(0, 30)
    .map((entry) => ({
      name: entry.name,
      kind: entry.isDirectory() ? 'dir' : 'file',
    }))
}

function countFiles(dir, max = 5000) {
  let total = 0
  const walk = (cur, depth) => {
    if (depth > 6 || total >= max) return
    let entries = []
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (COPY_SKIP_DIRS.has(entry.name) || WRAPPER_ENTRIES.has(entry.name)) continue
      const full = path.join(cur, entry.name)
      if (entry.isDirectory()) walk(full, depth + 1)
      else if (entry.isFile()) total += 1
      if (total >= max) return
    }
  }
  walk(dir, 0)
  return total
}

function extractEnvHints(root, isSingleFile) {
  const hints = new Set()
  const scanText = (text, isExampleEnv) => {
    if (isExampleEnv) {
      for (const line of text.split(/\r?\n/)) {
        const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line)
        if (m) hints.add(m[1])
      }
      return
    }
    for (const re of [
      /process\.env\.([A-Za-z_][A-Za-z0-9_]*)/g,
      /os\.environ(?:\.get)?\s*[[(]\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]/g,
      /os\.getenv\s*\(\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]/g,
    ]) {
      let match
      while ((match = re.exec(text)) !== null) {
        hints.add(match[1])
        if (hints.size >= 30) return
      }
    }
  }

  if (isSingleFile) {
    try {
      const { text } = readTextSmart(root)
      scanText(text.slice(0, 64 * 1024), false)
    } catch {
      /* ignore */
    }
    return [...hints].slice(0, 30)
  }

  const files = []
  const walk = (cur, depth) => {
    if (depth > 3 || files.length >= 20) return
    let entries = []
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (COPY_SKIP_DIRS.has(entry.name) || WRAPPER_ENTRIES.has(entry.name)) continue
      const full = path.join(cur, entry.name)
      if (entry.isDirectory()) {
        walk(full, depth + 1)
      } else if (entry.isFile()) {
        const lower = entry.name.toLowerCase()
        if (lower === '.env.example' || lower === '.env.sample' || TEXT_EXTS.has(path.extname(lower))) {
          files.push({ full, isExampleEnv: lower === '.env.example' || lower === '.env.sample' })
          if (files.length >= 20) return
        }
      }
    }
  }
  walk(root, 0)
  for (const item of files) {
    try {
      const stat = fs.statSync(item.full)
      if (stat.size > 256 * 1024) continue
      const { text } = readTextSmart(item.full)
      scanText(text, item.isExampleEnv)
      if (hints.size >= 30) break
    } catch {
      /* ignore */
    }
  }
  return [...hints].slice(0, 30)
}

function readReadmeExcerpt(root) {
  for (const name of README_NAMES) {
    const full = path.join(root, name)
    if (fs.existsSync(full)) {
      try {
        if (!fs.statSync(full).isFile()) continue
        const { text } = readTextSmart(full)
        return redactText(text.slice(0, 2000))
      } catch {
        return null
      }
    }
  }
  return null
}

function inspectPythonDeps(root, issues) {
  const reqPath = path.join(root, 'requirements.txt')
  const pyprojPath = path.join(root, 'pyproject.toml')
  const hasPyproj = fs.existsSync(pyprojPath)
  if (!fs.existsSync(reqPath)) {
    return { present: hasPyproj, encoding: null, issues: [], rawText: '' }
  }
  const { text, encoding } = readTextSmart(reqPath)
  const pipIssues = []
  if (encoding !== 'utf8') {
    pipIssues.push('utf16-encoding')
    issues.push({
      severity: 'warn',
      code: 'REQUIREMENTS_ENCODING',
      message: `检测到 requirements.txt 为 ${encoding} 编码（常见于 PowerShell pip freeze），安装依赖时将自动转为 UTF-8`,
    })
  }
  if (/@\s*file:\/\//i.test(text)) {
    pipIssues.push('conda-local-file-ref')
    issues.push({
      severity: 'warn',
      code: 'CONDA_FILE_REF',
      message: 'requirements.txt 中包含 conda 本地 @ file:// 路径引用，直接 pip install 可能失败',
    })
  }
  if (/^\s*-e\s+/m.test(text)) {
    pipIssues.push('editable-install')
    issues.push({
      severity: 'info',
      code: 'EDITABLE_INSTALL',
      message: 'requirements.txt 中包含可编辑安装 (-e)，请确认目标目录结构完整',
    })
  }
  if (/\b(torch|tensorflow|transformers|diffusers)\b/i.test(text)) {
    pipIssues.push('large-ml-deps')
    issues.push({
      severity: 'warn',
      code: 'LARGE_ML_DEPS',
      message: '检测到大型 AI/深度学习依赖（torch/tensorflow 等），建议在 requirements.diskMB 预留 3000MB 以上磁盘空间',
    })
  }
  return { present: true, encoding, issues: pipIssues, rawText: text }
}

function inspectNpmDeps(root) {
  const pkgPath = path.join(root, 'package.json')
  if (!fs.existsSync(pkgPath)) {
    return { present: false, hasLockfile: false, scripts: {}, frameworkHints: [] }
  }
  const pkg = readJson(pkgPath) ?? {}
  const allDeps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) }
  const frameworkHints = NPM_FRAMEWORKS.filter((name) => Object.hasOwn(allDeps, name))
  const hasLockfile =
    fs.existsSync(path.join(root, 'package-lock.json')) ||
    fs.existsSync(path.join(root, 'pnpm-lock.yaml')) ||
    fs.existsSync(path.join(root, 'yarn.lock'))
  return {
    present: true,
    hasLockfile,
    scripts: pkg.scripts && typeof pkg.scripts === 'object' ? pkg.scripts : {},
    frameworkHints,
    main: typeof pkg.main === 'string' ? pkg.main : null,
  }
}

function detectPythonEntryAndIssues(root, pipText, cwdRel, issues) {
  const pyEntries = ['app.py', 'main.py', 'server.py', 'run.py', 'script.py'].filter((name) =>
    fs.existsSync(path.join(root, name)),
  )
  if (pyEntries.length === 0) {
    try {
      const files = fs
        .readdirSync(root, { withFileTypes: true })
        .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.py'))
        .map((e) => e.name)
      if (files.length === 1) pyEntries.push(files[0])
    } catch {
      /* ignore */
    }
  }
  let fastApiMatch = null
  let hasInputCall = false
  for (const name of pyEntries) {
    try {
      const { text } = readTextSmart(path.join(root, name))
      const head = text.slice(0, 8192)
      if (/\binput\s*\(/.test(head)) hasInputCall = true
      const m = /([A-Za-z_]\w*)\s*=\s*FastAPI\s*\(/.exec(head)
      if (m && !fastApiMatch) {
        fastApiMatch = { file: name, varName: m[1], mod: path.basename(name, '.py') }
      }
    } catch {
      /* ignore */
    }
  }
  if (hasInputCall) {
    issues.push({
      severity: 'warn',
      code: 'INTERACTIVE_STDIN_DETECTED',
      message: '检测到 Python 脚本可能调用了 input() 交互输入，托管后台启动时无交互终端，建议改用命令行参数或环境变量',
    })
  }
  if (/streamlit/i.test(pipText) && pyEntries.length > 0) {
    return {
      type: 'web_service',
      entry: pyEntries[0],
      launch: {
        command: 'env/.venv/Scripts/python.exe',
        args: ['-m', 'streamlit', 'run', pyEntries[0], '--server.port', '${PORT}', '--server.headless', 'true'],
        cwd: cwdRel,
      },
    }
  }
  if (fastApiMatch || /uvicorn/i.test(pipText)) {
    const mod = fastApiMatch?.mod ?? (pyEntries[0] ? path.basename(pyEntries[0], '.py') : 'main')
    const varName = fastApiMatch?.varName ?? 'app'
    return {
      type: 'web_service',
      entry: fastApiMatch?.file ?? pyEntries[0] ?? 'main.py',
      launch: {
        command: 'env/.venv/Scripts/python.exe',
        args: ['-m', 'uvicorn', `${mod}:${varName}`, '--host', '127.0.0.1', '--port', '${PORT}'],
        cwd: cwdRel,
      },
    }
  }
  return { type: null, entry: pyEntries[0] ?? null, launch: null }
}

function analyzeDirectory(baseRoot, root, issues) {
  const cwdRel = appRel(baseRoot, root)
  const prebuiltStatic = detectPrebuiltStaticDir(root)
  const npm = inspectNpmDeps(root)
  const pip = inspectPythonDeps(root, issues)
  const pyHint = detectPythonEntryAndIssues(root, pip.rawText, cwdRel, issues)

  const candidates = []
  let suggestedType = null
  let suggestedLaunch = null
  let suggestedStatic = null

  const startScript = typeof npm.scripts?.start === 'string' ? npm.scripts.start : ''
  const hasBackendFramework = npm.frameworkHints.some((f) => ['express', 'fastify', 'koa'].includes(f))
  const hasNodeBackendFile =
    npm.present &&
    [npm.main, 'server.js', 'server.mjs', 'index.js', 'app.js'].some(
      (f) => typeof f === 'string' && fs.existsSync(path.join(root, f)),
    )
  const hasNodeBackendHint = hasBackendFramework || hasNodeBackendFile
  // Vite / CRA / Next 等开发服务器不是后端服务：即使 package.json 有 start，也不能抢走静态产物托管。
  const usesDevServer = /(vite|react-scripts|next\s+(dev|start)|nuxt|astro|svelte-kit|webpack-dev-server|parcel)/i.test(startScript)
  const startScriptIsService = startScript !== '' && !usesDevServer

  if (prebuiltStatic && !hasNodeBackendHint && !pyHint.type) {
    const staticDirRel = appRel(baseRoot, path.join(root, prebuiltStatic.dir))
    suggestedType = 'static_web'
    suggestedStatic = { dir: staticDirRel, index: prebuiltStatic.index }
    candidates.push({ type: 'static_web', static: suggestedStatic, reason: '存在已构建静态目录' })
    issues.push({
      severity: 'info',
      code: 'PREBUILT_STATIC_FOUND',
      message: `已存在构建好的静态产物（${prebuiltStatic.dir}/index.html），可直接作为 static_web 托管，无需重新构建`,
    })
  } else if (pyHint.type === 'web_service') {
    suggestedType = 'web_service'
    suggestedLaunch = pyHint.launch
    candidates.push({ type: 'web_service', launch: suggestedLaunch, reason: '检测到 FastAPI/uvicorn 或 Streamlit Web 服务' })
  } else if (npm.present && (hasNodeBackendHint || startScriptIsService)) {
    const entry = [npm.main, 'server.js', 'server.mjs', 'index.js', 'index.mjs', 'app.js', 'main.js'].find(
      (name) => typeof name === 'string' && fs.existsSync(path.join(root, name)),
    )
    suggestedType = 'web_service'
    suggestedLaunch = entry
      ? { command: 'node', args: [entry], cwd: cwdRel, env: { PORT: '${PORT}' } }
      : { command: 'npm', args: npmStartArgsFor(startScript), cwd: cwdRel, env: { PORT: '${PORT}' } }
    candidates.push({ type: 'web_service', launch: suggestedLaunch, reason: '检测到 Node.js 服务入口' })
  } else if (npm.present && usesDevServer) {
    suggestedType = 'web_service'
    suggestedLaunch = { command: 'npm', args: npmStartArgsFor(startScript), cwd: cwdRel, env: { PORT: '${PORT}' } }
    candidates.push({ type: 'web_service', launch: suggestedLaunch, reason: '检测到前端开发服务器（vite 等）' })
    issues.push({
      severity: 'info',
      code: 'FRONTEND_DEV_SERVER',
      message: '检测到前端开发服务器（vite / react-scripts 等），将以 npm start 方式托管；若已有 dist 构建产物，改用 static_web 更省内存',
    })
  } else if (fs.existsSync(path.join(root, 'index.html'))) {
    suggestedType = 'static_web'
    suggestedStatic = { dir: cwdRel, index: 'index.html' }
    candidates.push({ type: 'static_web', static: suggestedStatic, reason: '存在 index.html' })
  } else {
    let entries = []
    try {
      entries = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isFile())
    } catch {
      entries = []
    }
    const exes = entries.filter((e) => e.name.toLowerCase().endsWith('.exe'))
    const htmls = entries.filter((e) => /\.html?$/i.test(e.name))
    const scripts = entries.filter((e) => ['.py', '.js', '.mjs', '.cjs', '.ps1'].includes(path.extname(e.name).toLowerCase()))
    if (htmls.length === 1) {
      suggestedType = 'static_web'
      suggestedStatic = { dir: cwdRel, index: htmls[0].name }
      candidates.push({ type: 'static_web', static: suggestedStatic, reason: `发现单个网页文件 ${htmls[0].name}` })
    } else if (exes.length >= 1) {
      suggestedType = 'portable_exe'
      suggestedLaunch = { command: appRel(baseRoot, path.join(root, exes[0].name)), args: [], cwd: cwdRel }
      candidates.push({ type: 'portable_exe', launch: suggestedLaunch, reason: `发现可执行文件 ${exes[0].name}` })
    } else if (scripts.length >= 1) {
      const targetScript =
        ['main.py', 'script.py', 'run.py', 'main.js', 'index.js', 'script.js', 'main.ps1'].find((n) =>
          scripts.some((s) => s.name === n),
        ) ?? scripts[0].name
      const ext = path.extname(targetScript).toLowerCase()
      suggestedType = 'script'
      if (ext === '.py') {
        suggestedLaunch = { command: pip.present ? 'env/.venv/Scripts/python.exe' : 'python', args: [targetScript], cwd: cwdRel }
      } else if (ext === '.ps1') {
        suggestedLaunch = {
          command: 'powershell.exe',
          args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', targetScript],
          cwd: cwdRel,
        }
      } else {
        suggestedLaunch = { command: 'node', args: [targetScript], cwd: cwdRel }
      }
      candidates.push({ type: 'script', launch: suggestedLaunch, reason: `发现脚本入口 ${targetScript}` })
    } else if (HEAVY_FORM_FILES.some((f) => fs.existsSync(path.join(root, f)))) {
      suggestedType = 'unsupported'
      issues.push({
        severity: 'blocker',
        code: 'UNSUPPORTED_FORM_HINT',
        message: '检测到 Docker / Rust / CMake 等重型构建工程且未发现轻量直接入口，超出 AgentTrace 4 类轻量托管范围',
      })
    }
  }

  return {
    prebuiltStatic,
    dependencies: {
      npm: { present: npm.present, hasLockfile: npm.hasLockfile, scripts: npm.scripts, frameworkHints: npm.frameworkHints },
      pip: { present: pip.present, encoding: pip.encoding, issues: pip.issues },
    },
    candidates,
    suggestedType,
    suggestedLaunch,
    suggestedStatic,
  }
}

function analyzeSingleFile(filePath, issues) {
  const name = path.basename(filePath)
  const ext = path.extname(name).toLowerCase()
  if (UNSUPPORTED_ARCHIVE_EXTS.has(ext)) {
    issues.push({
      severity: 'blocker',
      code: 'UNSUPPORTED_ARCHIVE',
      message: `暂只支持 .zip 压缩包；检测到 ${ext}，请先在本地解压为文件夹后再交给 AgentTrace`,
    })
    return { suggestedType: 'unsupported', suggestedLaunch: null, suggestedStatic: null, candidates: [] }
  }
  if (ext === '.py') {
    try {
      const { text } = readTextSmart(filePath)
      if (/\binput\s*\(/.test(text.slice(0, 8192))) {
        issues.push({
          severity: 'warn',
          code: 'INTERACTIVE_STDIN_DETECTED',
          message: '检测到脚本调用了 input() 交互输入，后台托管运行无交互终端，建议改为命令行参数或环境变量',
        })
      }
    } catch {
      /* ignore */
    }
    const launch = { command: 'python', args: [name], cwd: 'app' }
    return { suggestedType: 'script', suggestedLaunch: launch, suggestedStatic: null, candidates: [{ type: 'script', launch }] }
  }
  if (['.js', '.mjs', '.cjs'].includes(ext)) {
    const launch = { command: 'node', args: [name], cwd: 'app' }
    return { suggestedType: 'script', suggestedLaunch: launch, suggestedStatic: null, candidates: [{ type: 'script', launch }] }
  }
  if (ext === '.ps1') {
    const launch = { command: 'powershell.exe', args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', name], cwd: 'app' }
    return { suggestedType: 'script', suggestedLaunch: launch, suggestedStatic: null, candidates: [{ type: 'script', launch }] }
  }
  if (ext === '.exe') {
    const launch = { command: `app/${name}`, args: [], cwd: 'app' }
    return { suggestedType: 'portable_exe', suggestedLaunch: launch, suggestedStatic: null, candidates: [{ type: 'portable_exe', launch }] }
  }
  if (ext === '.html' || ext === '.htm') {
    const st = { dir: 'app', index: name }
    return { suggestedType: 'static_web', suggestedLaunch: null, suggestedStatic: st, candidates: [{ type: 'static_web', static: st }] }
  }
  return { suggestedType: null, suggestedLaunch: null, suggestedStatic: null, candidates: [] }
}

export async function inspectSource(ctx, input = {}) {
  const source = normalizeSource(input.source)
  if (source.kind === 'git') {
    return {
      ok: true,
      phase: 'inspect',
      sourceKind: 'git',
      needsClone: true,
      contentRootRel: '.',
      fileCount: 0,
      topEntries: [],
      readmeExcerpt: null,
      prebuiltStatic: null,
      dependencies: { npm: { present: false, hasLockfile: false, scripts: {}, frameworkHints: [] }, pip: { present: false, encoding: null, issues: [] } },
      candidates: [],
      suggestedType: null,
      suggestedLaunch: null,
      suggestedStatic: null,
      envHints: [],
      issues: [
        {
          severity: 'info',
          code: 'GIT_NEEDS_CLONE',
          message: 'Git 仓库将在草稿确认阶段克隆并完成完整静态扫描',
        },
      ],
      securityPreview: { level: 'unknown', findingCount: 0, redCount: 0, scannedFiles: 0, truncated: false },
    }
  }

  let tempDir = null
  let inspectTarget = source.path
  let sourceKind = source.kind
  try {
    if (source.kind === 'zip') {
      tempDir = fs.mkdtempSync(path.join(ctx.config.root, '.inspect-'))
      inspectTarget = path.join(tempDir, 'unpacked')
      await runPowerShell(
        `Expand-Archive -LiteralPath '${psQuote(source.path)}' -DestinationPath '${psQuote(inspectTarget)}' -Force`,
        { timeoutMs: 120000 },
      )
    }

    const stat = fs.statSync(inspectTarget)
    const issues = []
    const sec = scanDirectory(inspectTarget)
    const securityPreview = {
      level: sec.level,
      findingCount: sec.findingCount,
      redCount: sec.redCount ?? 0,
      scannedFiles: sec.scannedFiles,
      truncated: sec.truncated,
      ...(sec.coverage ? { coverage: sec.coverage } : {}),
      ...(sec.reason ? { reason: sec.reason } : {}),
    }

    if (stat.isFile()) {
      sourceKind = 'file'
      const single = analyzeSingleFile(inspectTarget, issues)
      return {
        ok: true,
        phase: 'inspect',
        sourceKind,
        needsClone: false,
        contentRootRel: '.',
        fileCount: 1,
        topEntries: [{ name: path.basename(inspectTarget), kind: 'file' }],
        readmeExcerpt: null,
        prebuiltStatic: null,
        dependencies: { npm: { present: false, hasLockfile: false, scripts: {}, frameworkHints: [] }, pip: { present: false, encoding: null, issues: [] } },
        ...single,
        envHints: extractEnvHints(inspectTarget, true),
        issues,
        securityPreview,
      }
    }

    if (sourceKind === 'local') sourceKind = 'directory'
    const root = resolveContentRoot(inspectTarget)
    const analysis = analyzeDirectory(inspectTarget, root, issues)
    return {
      ok: true,
      phase: 'inspect',
      sourceKind,
      needsClone: false,
      contentRootRel: relPosix(inspectTarget, root),
      fileCount: countFiles(root),
      topEntries: listTopEntries(root),
      readmeExcerpt: readReadmeExcerpt(root),
      ...analysis,
      envHints: extractEnvHints(root, false),
      issues,
      securityPreview,
    }
  } finally {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true })
  }
}
