// Real machine self test. It boots the daemon against an isolated temporary root,
// exercises every core capability against real processes and files, then cleans up.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { pathSize } from './core/fsx.mjs'
import { killTrees, matchCageProcesses, scanSystem } from './core/sysprobe.mjs'

const DAEMON_DIR = path.dirname(fileURLToPath(import.meta.url))
const SERVER_PATH = path.join(DAEMON_DIR, 'http-server.mjs')
const results = []
const daemonLog = []
let base = ''
let root = ''
let daemon = null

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

async function api(method, urlPath, body, headers) {
  const response = await fetch(base + urlPath, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60000),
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

const SERVER_JS = `import { spawn } from 'node:child_process'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const outDir = process.env.DEMO_OUT ?? path.join(here, '..', 'outputs')
const port = Number(process.env.DEMO_PORT ?? 0)
console.log('demo-worker: boot out=' + outDir + ' port=' + port)
for (let i = 0; i < 400; i += 1) console.log('demo-worker: startup line ' + i + ' ' + 'x'.repeat(120))
const child = spawn(process.execPath, [path.join(here, 'child.js')], { cwd: here, stdio: ['ignore', 'inherit', 'inherit'], env: process.env })
console.log('demo-worker: child pid=' + child.pid)
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
  res.end('demo-worker ok')
})
server.listen(port, '127.0.0.1', () => console.log('demo-worker: listening ' + port))
`

const CHILD_JS = `import fs from 'node:fs'
import path from 'node:path'

const outDir = process.env.DEMO_OUT ?? process.cwd()
const file = path.join(outDir, 'churn.bin')
const chunk = Buffer.alloc(128 * 1024, 7)
console.log('demo-child: writing ' + file)
const timer = setInterval(() => {
  try {
    fs.appendFileSync(file, chunk)
  } catch (error) {
    console.log('demo-child: write failed ' + error.message)
  }
}, 200)
process.on('SIGTERM', () => {
  clearInterval(timer)
  process.exit(0)
})
`

const MAIN_JS = `import fs from 'node:fs'
import path from 'node:path'

const outDir = process.env.DEMO_OUT ?? process.cwd()
console.log('demo-script: start')
console.log('demo-script: outDir=' + outDir)
fs.mkdirSync(outDir, { recursive: true })
fs.writeFileSync(path.join(outDir, 'run-result.txt'), 'ok ' + new Date().toISOString() + '\\n')
console.log('demo-script: wrote run-result.txt')
console.log('demo-script: done')
`

const NOOP_JS = "console.log('noop')\n"
const ARGS_JS = `console.log('args:' + JSON.stringify(process.argv.slice(2)))
console.log('env:' + (process.env.DEMO_PARAM_ENV ?? 'none'))
console.log('secret:' + (process.env.PARAMS_DEMO_KEY ?? 'none'))
`
const PARAM_SPEC = [
  { key: 'outDir', label: '输出文件夹', type: 'path', value: '', arg: '--out', quote: true },
  { key: 'batch', label: '每批数量', type: 'number', value: 200, min: 1, max: 5000, step: 50, unit: '个', arg: '--batch', envKey: 'DEMO_PARAM_ENV' },
  { key: 'dryRun', label: '只预览', type: 'switch', value: false, flag: '--dry-run' },
  {
    key: 'rule',
    label: '命名规则',
    type: 'select',
    value: '学号-姓名',
    options: [
      ['学号-姓名', '学号-姓名'],
      ['姓名', '姓名'],
    ],
    arg: '--rule',
    quote: true,
  },
  { key: 'apiKey', label: '服务密钥', type: 'secret', envKey: 'PARAMS_DEMO_KEY' },
]

const INDEX_HTML = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>demo-static</title></head>
<body><h1>agenttrace demo static</h1></body></html>
`

async function recycleBinNames() {
  const { execFile } = await import('node:child_process')
  const { promisify } = await import('node:util')
  const run = promisify(execFile)
  const script = `$shell = New-Object -ComObject Shell.Application\n$bin = $shell.Namespace(0xA)\n$names = @()\nforeach ($item in $bin.Items()) { $names += $item.Name }\n$names -join '|'`
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], {
    timeout: 60000,
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
  })
  return stdout.trim().split('|')
}

async function waitFor(check, timeoutMs = 15000, stepMs = 400) {
  const deadline = Date.now() + timeoutMs
  let last
  while (Date.now() < deadline) {
    last = await check()
    if (last) return last
    await sleep(stepMs)
  }
  return last
}

async function run() {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'agenttrace-selftest-'))
  const desktop = path.join(root, 'desktop')
  const fakeHome = path.join(root, 'fake-home')
  fs.mkdirSync(path.join(fakeHome, '.trae-cn'), { recursive: true })
  const port = await freePort()
  const workerPort = await freePort()
  const externalPort = await freePort()
  base = `http://127.0.0.1:${port}`
  write(path.join(root, 'config.json'), JSON.stringify({ metricsIntervalMs: 1500, snapshotIntervalMs: 1500, logMaxBytes: 32768, idleDays: 14, sneakRunHours: 6 }, null, 2))
  console.log(`临时根目录：${root}`)
  console.log(`守护进程端口：${port}（默认 4399，自测用独立端口避免冲突）`)

  const fakeAppData = path.join(root, 'fake-appdata')
  fs.mkdirSync(path.join(fakeAppData, 'Trae CN', 'User'), { recursive: true })
  fs.mkdirSync(path.join(fakeHome, '.codex'), { recursive: true })
  write(
    path.join(fakeAppData, 'Trae CN', 'User', 'mcp.json'),
    JSON.stringify({ mcpServers: { existingTool: { command: 'echo', args: ['ok'] } } }, null, 2),
  )
  write(path.join(fakeHome, '.codex', 'config.toml'), 'model = "gpt-5"\n')
  write(path.join(fakeHome, '.cursor', 'mcp.json'), '{ invalid json')

  daemon = spawn(process.execPath, [SERVER_PATH], {
    env: {
      ...process.env,
      AGENTTRACE_ROOT: root,
      AGENTTRACE_PORT: String(port),
      AGENTTRACE_DESKTOP_DIR: desktop,
      AGENTTRACE_SKILL_HOME: fakeHome,
      AGENTTRACE_MCP_HOME: fakeHome,
      AGENTTRACE_MCP_APPDATA: fakeAppData,
    },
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
  record('守护进程启动并只监听回环地址', Boolean(health) && health.host === '127.0.0.1', health ? `root=${health.root} pid=${health.pid} node=${health.node}` : '未启动')
  if (!health) throw new Error('守护进程未启动')

  const cfg = await must('GET', '/api/config')
  record('配置读取（根目录/桌面目录已被隔离）', cfg.root === root && cfg.desktopDir === desktop, `appsDir=${cfg.appsDir} desktop=${cfg.desktopDir}`)

  // ---- A1: desktop path resolution priority ----
  const { loadConfig } = await import('./core/paths.mjs')
  const desktopRoot = path.join(root, 'desktop-priority')
  fs.mkdirSync(desktopRoot, { recursive: true })
  const envDesktop = path.join(root, 'env-desktop')
  const cfgDesktop = path.join(root, 'config-desktop')
  const envOverride = loadConfig({ AGENTTRACE_ROOT: desktopRoot, AGENTTRACE_DESKTOP_DIR: envDesktop })
  record('A1：AGENTTRACE_DESKTOP_DIR 优先于配置文件与系统桌面', envOverride.desktopDir === path.resolve(envDesktop), envOverride.desktopDir)
  write(path.join(desktopRoot, 'config.json'), JSON.stringify({ desktopDir: cfgDesktop }, null, 2))
  const configOverride = loadConfig({ AGENTTRACE_ROOT: desktopRoot })
  record('A1：config.json 的 desktopDir 优先于系统桌面', configOverride.desktopDir === path.resolve(cfgDesktop), configOverride.desktopDir)
  if (process.platform === 'win32') {
    const { execFileSync } = await import('node:child_process')
    let realDesktop = ''
    try {
      realDesktop = execFileSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; [Environment]::GetFolderPath('Desktop')"],
        { windowsHide: true, timeout: 5000, encoding: 'utf8' },
      ).trim()
    } catch {
      realDesktop = ''
    }
    const fallbackRoot = path.join(root, 'desktop-real')
    fs.mkdirSync(fallbackRoot, { recursive: true })
    const realConfig = loadConfig({ AGENTTRACE_ROOT: fallbackRoot })
    record(
      'A1：未显式指定时使用 Windows 真实桌面路径',
      realDesktop !== '' && path.resolve(realDesktop) === realConfig.desktopDir,
      `system=${realDesktop} config=${realConfig.desktopDir}`,
    )
  }

  // ---- manifest safety ----
  const badKey = await api('POST', '/api/apps', {
    id: 'bad-secret',
    type: 'script',
    launch: { command: 'node', args: ['x.js'], env: { OPENAI_API_KEY: 'sk-abcdefghijklmnopqrstuvwx' } },
  })
  record('拒绝写入含密钥字段的说明书', badKey.status === 400 && badKey.error?.code === 'SENSITIVE_CONTENT', `${badKey.status} ${badKey.error?.code}`)
  const badValue = await api('POST', '/api/apps', {
    id: 'bad-token',
    type: 'script',
    description: 'token=abcdef1234567890',
    launch: { command: 'node', args: ['x.js'] },
  })
  record('拒绝写入含凭据形态明文的说明书', badValue.status === 400 && badValue.error?.code === 'SENSITIVE_CONTENT', `${badValue.status} ${badValue.error?.code}`)

  // ---- manifest: icon & dataDir validation ----
  const badIcon = await api('POST', '/api/apps', {
    id: 'bad-icon',
    type: 'script',
    icon: { kind: 'builtin', name: 'unknown-icon', base: 'teal' },
    launch: { command: 'node', args: ['x.js'] },
  })
  record('manifest：icon 不在内置白名单被拒', badIcon.status === 400 && badIcon.error?.code === 'INVALID_ICON', `${badIcon.status} ${badIcon.error?.code}`)
  const badIconBase = await api('POST', '/api/apps', {
    id: 'bad-icon-base',
    type: 'script',
    icon: { kind: 'builtin', name: 'notebook', base: 'pink' },
    launch: { command: 'node', args: ['x.js'] },
  })
  record('manifest：icon 底座不在白名单被拒', badIconBase.status === 400 && badIconBase.error?.code === 'INVALID_ICON', `${badIconBase.status} ${badIconBase.error?.code}`)
  const badIconTraversal = await api('POST', '/api/apps', {
    id: 'bad-icon-path',
    type: 'script',
    icon: { kind: 'custom', file: '../evil.png', bytes: 10, mime: 'image/png' },
    launch: { command: 'node', args: ['x.js'] },
  })
  record('manifest：自定义图标文件名带路径穿越被拒', badIconTraversal.status === 400 && badIconTraversal.error?.code === 'INVALID_ICON', `${badIconTraversal.status} ${badIconTraversal.error?.code}`)
  const badDataRel = await api('POST', '/api/apps', {
    id: 'bad-data-rel',
    type: 'script',
    dataDir: 'relative/data',
    launch: { command: 'node', args: ['x.js'] },
  })
  record('manifest：dataDir 必须是绝对路径', badDataRel.status === 400 && badDataRel.error?.code === 'DATA_DIR_INVALID', `${badDataRel.status} ${badDataRel.error?.code}`)
  const badDataRoot = await api('POST', '/api/apps', {
    id: 'bad-data-root',
    type: 'script',
    dataDir: path.parse(root).root,
    launch: { command: 'node', args: ['x.js'] },
  })
  record('manifest：dataDir 不能是磁盘根目录', badDataRoot.status === 400 && badDataRoot.error?.code === 'DATA_DIR_INVALID', `${badDataRoot.status} ${badDataRoot.error?.code}`)
  const badDataCage = await api('POST', '/api/apps', {
    id: 'bad-data-cage',
    type: 'script',
    dataDir: path.join(root, 'apps', 'bad-data-cage', 'data'),
    launch: { command: 'node', args: ['x.js'] },
  })
  record('manifest：dataDir 不能位于笼子内（含自身）', badDataCage.status === 400 && badDataCage.error?.code === 'DATA_DIR_INSIDE_CAGE', `${badDataCage.status} ${badDataCage.error?.code}`)
  const badDataBackups = await api('POST', '/api/apps', {
    id: 'bad-data-backups',
    type: 'script',
    dataDir: path.join(root, 'backups', 'x'),
    launch: { command: 'node', args: ['x.js'] },
  })
  record('manifest：dataDir 不能位于备份目录内', badDataBackups.status === 400 && badDataBackups.error?.code === 'DATA_DIR_INVALID', `${badDataBackups.status} ${badDataBackups.error?.code}`)
  if (process.platform === 'win32') {
    const badDataSystem = await api('POST', '/api/apps', {
      id: 'bad-data-system',
      type: 'script',
      dataDir: path.join(process.env.SystemRoot ?? 'C:\\Windows', 'agenttrace-data'),
      launch: { command: 'node', args: ['x.js'] },
    })
    record('manifest：dataDir 不能位于系统目录内', badDataSystem.status === 400 && badDataSystem.error?.code === 'DATA_DIR_INVALID', `${badDataSystem.status} ${badDataSystem.error?.code}`)
  }

  // ---- params: manifest contract, cage .env, preview and temporary overrides ----
  const secretValue = 'super-secret-param-value-9f3a'
  await must('POST', '/api/apps', {
    id: 'demo-params',
    name: '演示可调参数',
    type: 'script',
    launch: { command: 'node', args: ['args.js'], cwd: 'app' },
    params: PARAM_SPEC,
  })
  write(path.join(root, 'apps', 'demo-params', 'app', 'args.js'), ARGS_JS)
  const paramView = await must('GET', '/api/apps/demo-params/params')
  const secretParam = paramView.params.find((item) => item.type === 'secret')
  record(
    'params：五类参数原样回读且密钥只有 configured',
    paramView.params.length === 5 && secretParam && !('value' in secretParam) && paramView.secrets.apiKey === false,
    `params=${paramView.params.map((item) => item.key).join(',')}`,
  )

  const badParamCases = [
    ['密钥写进说明书被拒', { params: [{ key: 'apiKey', label: '服务密钥', type: 'secret', value: 'x' }] }, 'SECRET_VALUE_IN_MANIFEST'],
    ['number 的 min 大于 max 被拒', { params: [{ key: 'n1', label: '数量', type: 'number', min: 9, max: 1 }] }, 'INVALID_PARAM_VALUE'],
    ['select 值不在选项内被拒', { params: [{ key: 's1', label: '规则', type: 'select', options: [['a', 'A']], value: 'b' }] }, 'INVALID_PARAM_VALUE'],
    [
      '重复 key 被拒',
      {
        params: [
          { key: 'dup', label: '一', type: 'text' },
          { key: 'dup', label: '二', type: 'text' },
        ],
      },
      'INVALID_PARAM_KEY',
    ],
  ]
  for (const [name, payload, code] of badParamCases) {
    const result = await api('PUT', '/api/apps/demo-params/params', payload)
    record(`params：${name}`, result.status === 400 && result.error?.code === code, `${result.status} ${result.error?.code}`)
  }
  const staticParams = await api('POST', '/api/apps', {
    id: 'demo-static-params',
    type: 'static_web',
    static: { dir: 'app' },
    params: [{ key: 'p1', label: '参数', type: 'text' }],
  })
  record(
    'params：static_web 不允许声明参数',
    staticParams.status === 400 && staticParams.error?.code === 'PARAMS_NOT_SUPPORTED',
    `${staticParams.status} ${staticParams.error?.code}`,
  )

  const envFile = path.join(root, 'apps', 'demo-params', 'app', '.env')
  write(envFile, '# 保留这行注释\nOTHER_KEY=keep\n')
  const setSecret = await must('PUT', '/api/apps/demo-params/params/apiKey/secret', { value: secretValue })
  const afterSet = await must('GET', '/api/apps/demo-params/params')
  const envAfterSet = fs.readFileSync(envFile, 'utf8')
  record(
    '密钥写进笼内 .env 且接口只回传已配置',
    setSecret.configured === true && afterSet.secrets.apiKey === true && envAfterSet.includes('PARAMS_DEMO_KEY=' + secretValue),
    `configured=${setSecret.configured}`,
  )
  const allLogs = await must('GET', '/api/system/logs?limit=1000')
  record(
    '密钥明文不出现在接口响应与系统日志里',
    !JSON.stringify(afterSet).includes(secretValue) && !JSON.stringify(allLogs).includes(secretValue),
    `日志条数=${allLogs.entries.length}`,
  )

  const clearSecret = await must('DELETE', '/api/apps/demo-params/params/apiKey/secret')
  const afterClear = await must('GET', '/api/apps/demo-params/params')
  const envAfterClear = fs.readFileSync(envFile, 'utf8')
  record(
    '清空密钥只删目标键，注释与其他键保留',
    clearSecret.configured === false &&
      afterClear.secrets.apiKey === false &&
      !envAfterClear.includes('PARAMS_DEMO_KEY') &&
      envAfterClear.includes('OTHER_KEY=keep') &&
      envAfterClear.includes('# 保留这行注释'),
    envAfterClear.replace(/\n/g, ' '),
  )

  const preview = await must('POST', '/api/apps/demo-params/params/preview', {
    values: { outDir: 'D:\\论文\\已改名', batch: 300, dryRun: true, rule: '姓名' },
  })
  record(
    'params：预览命令按 arg / flag / quote 展开',
    preview.args.includes('--out') &&
      preview.args.includes('D:\\论文\\已改名') &&
      preview.args.includes('--batch') &&
      preview.args.includes('300') &&
      preview.args.includes('--dry-run') &&
      preview.args.includes('--rule') &&
      preview.args.includes('姓名') &&
      preview.command.includes('"D:\\论文\\已改名"'),
    preview.command,
  )

  const manifestFile = path.join(root, 'apps', 'demo-params', 'agenttrace.app.json')
  const manifestBefore = fs.readFileSync(manifestFile, 'utf8')
  const runWithParams = await must('POST', '/api/apps/demo-params/run', {
    params: { outDir: 'out-test', batch: 321, dryRun: true, rule: '姓名' },
  })
  const manifestAfter = fs.readFileSync(manifestFile, 'utf8')
  record(
    'params：带临时参数运行一次且不落盘',
    runWithParams.output.includes('"321"') &&
      runWithParams.output.includes('"姓名"') &&
      runWithParams.output.includes('"--dry-run"') &&
      runWithParams.output.includes('env:321') &&
      manifestBefore === manifestAfter,
    runWithParams.output.split('\n')[0],
  )

  const page1 = await must('GET', '/api/system/logs?limit=5')
  const page2 = await must('GET', '/api/system/logs?limit=5&offset=5')
  const fullLogs = await must('GET', '/api/system/logs?limit=1000')
  record(
    '系统日志：offset 真分页且 total 不变',
    page2.offset === 5 &&
      page2.total === page1.total &&
      page2.total === fullLogs.total &&
      typeof page2.truncated === 'boolean' &&
      page1.entries[0]?.id === fullLogs.entries[0]?.id &&
      page2.entries[0]?.id === fullLogs.entries[5]?.id &&
      page2.entries.every((entry) => !page1.entries.some((first) => first.id === entry.id)),
    `第 1 页=${page1.entries.length} 第 2 页=${page2.entries.length} total=${page2.total}`,
  )
  const pastLogs = await must('GET', `/api/system/logs?since=${encodeURIComponent(new Date(Date.now() - 3600 * 1000).toISOString())}&limit=50`)
  const futureLogs = await must('GET', `/api/system/logs?since=${encodeURIComponent(new Date(Date.now() + 3600 * 1000).toISOString())}&limit=50`)
  record('系统日志：since 时间范围筛选生效', pastLogs.total > 0 && futureLogs.total === 0, `past=${pastLogs.total} future=${futureLogs.total}`)

  const pickParamNoApp = await api('POST', '/api/fs/pick-dir', { key: 'param' })
  record(
    'pick-dir：给参数选目录时必须说明软件',
    pickParamNoApp.status === 400 && pickParamNoApp.error?.code === 'INVALID_PICK_REQUEST',
    `${pickParamNoApp.status} ${pickParamNoApp.error?.code}`,
  )
  const pickParamMcp = await api(
    'POST',
    '/api/fs/pick-dir',
    { key: 'param', appId: 'demo-params', paramKey: 'outDir' },
    { 'X-AgentTrace-Actor': 'mcp', 'X-AgentTrace-Tool': 'pick_dir' },
  )
  record(
    'pick-dir：拒绝 AI 弹出系统文件夹选择框',
    pickParamMcp.status === 403 && pickParamMcp.error?.code === 'PICK_USER_ONLY',
    `${pickParamMcp.status} ${pickParamMcp.error?.code}`,
  )

  // ---- create fixtures ----
  const externalStatic = path.join(root, 'external-demo-static')
  const externalDemo = path.join(root, 'external-demo-external')
  write(path.join(externalStatic, 'note.txt'), 'external static note\n')
  write(path.join(externalDemo, 'note.txt'), 'external demo note\n')

  await must('POST', '/api/apps', {
    id: 'demo-static',
    name: '演示静态页',
    type: 'static_web',
    static: { dir: 'app', index: 'index.html' },
    externalPaths: [externalStatic],
  })
  await must('POST', '/api/apps', {
    id: 'demo-script',
    name: '演示脚本',
    type: 'script',
    launch: { command: 'node', args: ['main.js'], cwd: 'app', env: { DEMO_OUT: '${OUTPUTS}' } },
  })
  await must('POST', '/api/apps', {
    id: 'demo-worker',
    name: '演示常驻服务',
    type: 'web_service',
    port: workerPort,
    launch: { command: 'node', args: ['server.js'], cwd: 'app', env: { DEMO_OUT: '${OUTPUTS}', DEMO_PORT: String(workerPort) } },
  })
  await must('POST', '/api/apps', {
    id: 'demo-tier2',
    name: '演示二档兼容',
    type: 'script',
    launch: { command: 'node', args: ['noop.js'], cwd: 'app' },
    dataPaths: ['app/data'],
    outputPaths: ['app/out'],
  })
  await must('POST', '/api/apps', {
    id: 'demo-idle',
    name: '演示久未使用',
    type: 'script',
    launch: { command: 'node', args: ['noop.js'], cwd: 'app' },
    createdAt: new Date(Date.now() - 30 * 86400000).toISOString(),
  })
  await must('POST', '/api/apps', {
    id: 'demo-external',
    name: '演示外部路径',
    type: 'script',
    launch: { command: 'node', args: ['noop.js'], cwd: 'app' },
    externalPaths: [externalDemo],
  })

  write(path.join(root, 'apps', 'demo-static', 'app', 'index.html'), INDEX_HTML)
  write(path.join(root, 'apps', 'demo-script', 'app', 'main.js'), MAIN_JS)
  write(path.join(root, 'apps', 'demo-worker', 'app', 'server.js'), SERVER_JS)
  write(path.join(root, 'apps', 'demo-worker', 'app', 'child.js'), CHILD_JS)
  write(path.join(root, 'apps', 'demo-tier2', 'app', 'noop.js'), NOOP_JS)
  write(path.join(root, 'apps', 'demo-idle', 'app', 'noop.js'), NOOP_JS)
  write(path.join(root, 'apps', 'demo-external', 'app', 'noop.js'), NOOP_JS)

  const cageDirs = ['app', 'env', 'data', 'outputs', 'logs']
  const cagesOk = ['demo-static', 'demo-script', 'demo-worker', 'demo-tier2', 'demo-idle', 'demo-external'].every((id) =>
    cageDirs.every((dir) => fs.existsSync(path.join(root, 'apps', id, dir))) && fs.existsSync(path.join(root, 'apps', id, 'agenttrace.app.json')),
  )
  record('每个笼子都有 5 个子目录与说明书', cagesOk)

  // ---- static web ----
  const staticStart = await must('POST', '/api/apps/demo-static/start')
  const page = await fetch(staticStart.url).then((response) => response.text())
  record('static_web 由内置静态服务分配端口并可访问', page.includes('agenttrace demo static'), `url=${staticStart.url}`)
  const staticInfo = await must('GET', '/api/apps/demo-static')
  record('static_web 状态与诚实说明', staticInfo.running && staticInfo.mode === 'managed' && staticInfo.static === true, `note=${staticInfo.note}`)

  // ---- script run once ----
  const run1 = await must('POST', '/api/apps/demo-script/run')
  const outputsFile = path.join(root, 'apps', 'demo-script', 'outputs', 'run-result.txt')
  record('script 一键运行返回退出码与输出', run1.exitCode === 0 && run1.output.includes('demo-script: done'), `exit=${run1.exitCode} 输出 ${run1.output.split('\n').length} 行`)
  record('第一档隔离：脚本通过环境变量写到 outputs/', fs.existsSync(outputsFile), outputsFile)

  // ---- dataDir: ${DATA} expands to the custom directory outside the cage ----
  const customDataDir = path.join(root, 'custom-data-demo')
  await must('POST', '/api/apps', {
    id: 'demo-datadir',
    name: '演示外迁数据目录',
    type: 'script',
    dataDir: customDataDir,
    launch: { command: 'node', args: ['main.js', '--out', '${DATA}'], cwd: 'app', env: { DEMO_OUT: '${DATA}' } },
  })
  write(path.join(root, 'apps', 'demo-datadir', 'app', 'main.js'), MAIN_JS)
  const runDataDir = await must('POST', '/api/apps/demo-datadir/run')
  record(
    'dataDir：${DATA} 展开到笼外自定义数据目录',
    runDataDir.exitCode === 0 &&
      fs.existsSync(path.join(customDataDir, 'run-result.txt')) &&
      !fs.existsSync(path.join(root, 'apps', 'demo-datadir', 'data', 'run-result.txt')),
    `out=${path.join(customDataDir, 'run-result.txt')}`,
  )
  const previewDataDir = await must('POST', '/api/apps/demo-datadir/params/preview', { values: {} })
  record('dataDir：参数预览使用笼外数据目录展开 ${DATA}', previewDataDir.command.includes(customDataDir), previewDataDir.command)

  // ---- icon: builtin manifest + custom file route, traversal and extension whitelist ----
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
  const outsideIcon = path.join(root, 'outside-secret.png')
  fs.writeFileSync(outsideIcon, Buffer.from('OUTSIDE-SECRET-CONTENT'))
  await must('POST', '/api/apps', {
    id: 'demo-icon',
    name: '演示图标',
    type: 'script',
    icon: { kind: 'builtin', name: 'notebook', base: 'teal' },
    launch: { command: 'node', args: ['noop.js'], cwd: 'app' },
  })
  write(path.join(root, 'apps', 'demo-icon', 'app', 'noop.js'), NOOP_JS)
  const builtinDetail = await must('GET', '/api/apps/demo-icon')
  record(
    'icon：内置图标写入说明书并随应用详情返回',
    builtinDetail.icon?.kind === 'builtin' && builtinDetail.icon.name === 'notebook' && builtinDetail.icon.base === 'teal',
    JSON.stringify(builtinDetail.icon),
  )
  const builtinIconRoute = await api('GET', '/api/apps/demo-icon/icon')
  record(
    'GET /api/apps/:id/icon 无自定义图标返回 404 ICON_NOT_FOUND',
    builtinIconRoute.status === 404 && builtinIconRoute.error?.code === 'ICON_NOT_FOUND',
    `${builtinIconRoute.status} ${builtinIconRoute.error?.code}`,
  )
  const customUpdated = await must('PUT', '/api/apps/demo-icon', {
    icon: { kind: 'custom', file: 'icon.png', bytes: pngBytes.length, mime: 'image/png' },
  })
  fs.writeFileSync(path.join(root, 'apps', 'demo-icon', 'icon.png'), pngBytes)
  const iconResponse = await fetch(`${base}/api/apps/demo-icon/icon`)
  const iconBody = Buffer.from(await iconResponse.arrayBuffer())
  record(
    'GET /api/apps/:id/icon 读取笼内自定义图标并带 nosniff / no-store',
    iconResponse.status === 200 &&
      iconResponse.headers.get('content-type') === 'image/png' &&
      iconResponse.headers.get('x-content-type-options') === 'nosniff' &&
      iconResponse.headers.get('cache-control') === 'no-store' &&
      iconBody.equals(pngBytes) &&
      customUpdated.app?.icon?.kind === 'custom',
    `status=${iconResponse.status} type=${iconResponse.headers.get('content-type')} bytes=${iconBody.length}`,
  )
  const iconManifestFile = path.join(root, 'apps', 'demo-icon', 'agenttrace.app.json')
  const iconManifest = JSON.parse(fs.readFileSync(iconManifestFile, 'utf8'))
  iconManifest.icon = { kind: 'custom', file: 'icon.svg', bytes: 20, mime: 'image/svg+xml' }
  fs.writeFileSync(iconManifestFile, JSON.stringify(iconManifest, null, 2))
  fs.writeFileSync(path.join(root, 'apps', 'demo-icon', 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>')
  const svgResponse = await fetch(`${base}/api/apps/demo-icon/icon`)
  record(
    'GET /api/apps/:id/icon SVG 额外带 CSP 头',
    svgResponse.status === 200 &&
      svgResponse.headers.get('content-type') === 'image/svg+xml' &&
      (svgResponse.headers.get('content-security-policy') ?? '').includes("default-src 'none'"),
    `status=${svgResponse.status} csp=${svgResponse.headers.get('content-security-policy')}`,
  )
  iconManifest.icon = { kind: 'custom', file: '../../outside-secret.png', bytes: 10, mime: 'image/png' }
  fs.writeFileSync(iconManifestFile, JSON.stringify(iconManifest, null, 2))
  const traversalResponse = await fetch(`${base}/api/apps/demo-icon/icon`)
  const traversalText = await traversalResponse.text()
  record(
    'GET /api/apps/:id/icon 拒绝路径穿越且不泄露笼外文件',
    traversalResponse.status === 404 && traversalText.includes('ICON_NOT_FOUND') && !traversalText.includes('OUTSIDE-SECRET-CONTENT'),
    `${traversalResponse.status}`,
  )
  iconManifest.icon = { kind: 'custom', file: 'secret.txt', bytes: 10, mime: 'text/plain' }
  fs.writeFileSync(iconManifestFile, JSON.stringify(iconManifest, null, 2))
  const badExtResponse = await fetch(`${base}/api/apps/demo-icon/icon`)
  record(
    'GET /api/apps/:id/icon 扩展名白名单拒绝非图标文件',
    badExtResponse.status === 404 && (await badExtResponse.text()).includes('ICON_NOT_FOUND'),
    `${badExtResponse.status}`,
  )

  // ---- worker: managed start, tree, logs, metrics ----
  const workerStart = await must('POST', '/api/apps/demo-worker/start')
  const workerInfo = await waitFor(async () => {
    const detail = await must('GET', '/api/apps/demo-worker')
    return detail.ports.includes(workerPort) ? detail : null
  }, 15000)
  record('web_service 真实拉起并监听声明端口', Boolean(workerInfo) && workerInfo.running && workerInfo.mode === 'managed', `pid=${workerStart.pid} ports=${workerInfo?.ports.join(',')}`)
  const body = await fetch(`http://127.0.0.1:${workerPort}/`).then((response) => response.text())
  record('声明端口可真实访问', body === 'demo-worker ok', body)
  record('进程树包含子进程（孙进程也在树内）', (workerInfo?.processes.length ?? 0) >= 2, `进程数=${workerInfo?.processes.length} pids=${workerInfo?.pids.join(',')}`)

  const logs = await must('GET', '/api/apps/demo-worker/logs?tail=500')
  const allLines = [...logs.lines, ...logs.archives.flatMap((archive) => archive.lines)]
  const hasBoot = allLines.some((line) => line.includes('demo-worker: boot'))
  const hasChild = allLines.some((line) => line.includes('demo-child: writing'))
  record('stdout/stderr 代收进 logs/runtime.log（含子进程输出）', hasBoot && hasChild, `当前 ${logs.lines.length} 行，归档 ${logs.archives.length} 个文件`)
  record('日志超过阈值自动滚动为 runtime.log.1', logs.rotatedExists === true)

  const metrics = await waitFor(async () => {
    const data = await must('GET', '/api/apps/demo-worker/metrics?hours=1')
    const withRate = data.points.filter((point) => typeof point.writeMBpm === 'number')
    return data.points.length >= 2 && withRate.length >= 1 ? data : null
  }, 60000, 1000)
  const points = metrics?.points ?? []
  const last = points.at(-1)
  record('运行期真实采样写入 logs/metrics.jsonl', points.length >= 2, `采样点=${points.length}`)
  record('真实内存占用（进程树 WorkingSet）', typeof last?.memMB === 'number' && last.memMB > 0, `memMB=${last?.memMB}`)
  record('真实磁盘写入速率（两次计数器求差）', typeof last?.writeMBpm === 'number' && last.writeMBpm > 0, `writeMBpm=${last?.writeMBpm} readMBpm=${last?.readMBpm}`)
  record('网络只给连接数、不造假网速', typeof last?.establishedExternal === 'number' && !('netMBps' in (last ?? {})), `establishedExternal=${last?.establishedExternal}`)

  const stopRequestedAt = Date.now()
  const stopResult = await must('POST', '/api/apps/demo-worker/stop')
  // A tick that started before the stop may still land; its timestamp stays earlier than the stop.
  await sleep(6000)
  const afterStop = await must('GET', '/api/apps/demo-worker/metrics?hours=1')
  const sampledAfterStop = afterStop.points.filter((point) => new Date(point.t).getTime() > stopRequestedAt)
  record('停止后不再采样（只在运行期采样）', sampledAfterStop.length === 0, `采样点=${afterStop.points.length} 停止后新增=${sampledAfterStop.length}`)
  const treeGone = stopResult.remaining.length === 0 && stopResult.stoppedPids.length >= 2
  record('taskkill /T /F 杀掉整棵进程树', treeGone, `roots=${stopResult.killed.map((item) => item.pid).join(',')} stoppedPids=${stopResult.stoppedPids.join(',')} remaining=${stopResult.remaining.join(',') || '无'}`)
  const stoppedDetail = await must('GET', '/api/apps/demo-worker?fresh=1')
  record('用户主动停止后状态回到 stopped（不误报 error）', stoppedDetail.status === 'stopped' && stoppedDetail.errorReason === null, `status=${stoppedDetail.status} errorReason=${stoppedDetail.errorReason}`)

  // ---- external start detection ----
  const cage = path.join(root, 'apps', 'demo-worker')
  const external = spawn(process.execPath, [path.join(cage, 'app', 'server.js')], {
    cwd: path.join(cage, 'app'),
    env: { ...process.env, DEMO_OUT: path.join(cage, 'outputs'), DEMO_PORT: String(externalPort) },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  external.stdout.resume()
  external.stderr.resume()
  const externalInfo = await waitFor(async () => {
    const detail = await must('GET', '/api/apps/demo-worker')
    return detail.running && detail.mode === 'external' ? detail : null
  }, 20000)
  record('外部启动被路径/端口指纹反查出来', Boolean(externalInfo) && externalInfo.pids.includes(external.pid), `mode=${externalInfo?.mode} pids=${externalInfo?.pids.join(',')} ports=${externalInfo?.ports.join(',')}`)
  record('外部启动诚实标注未接管输出', externalInfo?.logCaptured === false && String(externalInfo?.note).includes('外部启动'), `note=${externalInfo?.note}`)
  const externalStop = await must('POST', '/api/apps/demo-worker/stop')
  await sleep(600)
  const scan = await scanSystem()
  const stillAlive = matchCageProcesses(scan, cage).all.length
  record('外部启动的实例同样可一键关闭', externalStop.remaining.length === 0 && stillAlive === 0, `remaining=${externalStop.remaining.join(',') || '无'}`)

  // ---- error status: a launch that cannot even spawn ----
  await must('POST', '/api/apps', {
    id: 'demo-broken',
    name: '演示启动失败',
    type: 'portable_exe',
    launch: { command: 'app/missing.exe', cwd: 'app' },
  })
  await api('POST', '/api/apps/demo-broken/start')
  const brokenDetail = await waitFor(async () => {
    const detail = await must('GET', '/api/apps/demo-broken?fresh=1')
    return detail.status === 'error' ? detail : null
  }, 15000)
  record('启动失败的应用状态为 error 并带原因', Boolean(brokenDetail) && String(brokenDetail.errorReason).includes('启动失败'), `status=${brokenDetail?.status} errorReason=${brokenDetail?.errorReason}`)

  // ---- disk usage buckets ----
  write(path.join(root, 'apps', 'demo-tier2', 'app', 'data', 'user.json'), 'x'.repeat(100 * 1024))
  write(path.join(root, 'apps', 'demo-tier2', 'app', 'out', 'result.bin'), 'y'.repeat(50 * 1024))
  const tier2 = await must('GET', '/api/apps/demo-tier2')
  const appTotal = pathSize(path.join(root, 'apps', 'demo-tier2', 'app'))
  const expectedData = 150 * 1024
  record('磁盘三段统计且二档路径不重复计算', tier2.disk.dataBytes === expectedData && tier2.disk.programBytes === appTotal - expectedData, `program=${tier2.disk.programBytes} data=${tier2.disk.dataBytes} logs=${tier2.disk.logBytes} appTotal=${appTotal}`)

  // ---- checkup ----
  const checkup = await must('POST', '/api/checkup')
  const idleItem = checkup.items.find((item) => item.appId === 'demo-idle' && item.category === 'idle')
  record('一键体检查出久未使用', Boolean(idleItem), idleItem ? `${idleItem.title}：${idleItem.detail}` : `counts=${JSON.stringify(checkup.counts)}`)
  const stormItem = checkup.items.find((item) => item.category === 'runaway')
  record('一键体检查出异常写盘或偷跑', Boolean(stormItem), stormItem ? `${stormItem.appId} ${stormItem.title}：${stormItem.detail}` : '无')
  console.log(`      体检汇总：checked=${checkup.checked} counts=${JSON.stringify(checkup.counts)}`)

  // ---- shortcut ----
  const shortcut = await must('POST', '/api/apps/demo-static/shortcut')
  const shortcutExists = fs.existsSync(shortcut.file)
  const appIcoPath = path.join(root, 'apps', 'demo-static', 'shortcut.ico')
  const appIcoOk =
    process.platform !== 'win32' ||
    (fs.existsSync(appIcoPath) && fs.readFileSync(appIcoPath).subarray(0, 4).equals(Buffer.from([0, 0, 1, 0])))
  let silentShortcutOk = process.platform !== 'win32'
  let silentShortcutDetail = ''
  if (process.platform === 'win32' && shortcutExists) {
    const { execFileSync } = await import('node:child_process')
    const psLnk = shortcut.file.replace(/'/g, "''")
    const lnkInfo = JSON.parse(
      execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $s=(New-Object -ComObject WScript.Shell).CreateShortcut('${psLnk}'); @{TargetPath=$s.TargetPath;Arguments=$s.Arguments;WindowStyle=$s.WindowStyle} | ConvertTo-Json -Compress`,
        ],
        { windowsHide: true, timeout: 8000, encoding: 'utf8' },
      ).trim(),
    )
    const hasWscript = fs.existsSync(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'wscript.exe'))
    silentShortcutOk =
      lnkInfo.WindowStyle === 7 &&
      (!hasWscript ||
        (String(lnkInfo.TargetPath).toLowerCase().endsWith('wscript.exe') &&
          String(lnkInfo.Arguments).includes('silent-launch.vbs')))
    silentShortcutDetail = `target=${path.basename(lnkInfo.TargetPath)} style=${lnkInfo.WindowStyle}`
  }
  record(
    '生成桌面托管快捷方式（写入隔离桌面目录、附带彩色 ICO 且静默无黑框）',
    shortcutExists && shortcut.file.startsWith(desktop) && appIcoOk && silentShortcutOk,
    `${shortcut.file}${silentShortcutDetail ? ` (${silentShortcutDetail})` : ''}`,
  )

  // ---- uninstall: partial backup failure must abort and keep the cage ----
  const workerCage = path.join(root, 'apps', 'demo-worker')
  const lockedFile = path.join(workerCage, 'data', 'locked.txt')
  write(lockedFile, 'locked')
  const lockScript = `$fs = [System.IO.File]::Open('${lockedFile.replace(/'/g, "''")}', 'Open', 'Read', 'None'); Start-Sleep -Seconds 25; $fs.Close()`
  const lockHolder = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(lockScript, 'utf16le').toString('base64')],
    { windowsHide: true, stdio: 'ignore' },
  )
  await sleep(2500)
  const partialBackup = await api('POST', '/api/apps/demo-worker/uninstall', { keepData: true })
  const listedAfterPartial = await must('GET', '/api/apps')
  record(
    '部分备份失败时中止卸载并完整保留原笼子',
    partialBackup.status === 500 &&
      partialBackup.error?.code === 'BACKUP_FAILED' &&
      (partialBackup.error?.details?.failures?.length ?? 0) >= 1 &&
      fs.existsSync(workerCage) &&
      listedAfterPartial.some((app) => app.id === 'demo-worker'),
    `status=${partialBackup.status} code=${partialBackup.error?.code} failures=${partialBackup.error?.details?.failures?.length ?? 0} cage=${fs.existsSync(workerCage)}`,
  )
  lockHolder.kill()
  await sleep(1200)
  try {
    fs.rmSync(lockedFile, { force: true })
  } catch {
    /* 文件锁释放有延迟时忽略，后续 keepData=false 卸载不依赖它 */
  }

  // ---- uninstall: backup + recycle bin ----
  const uninstallWorker = await must('POST', '/api/apps/demo-worker/uninstall', { keepData: true })
  const backup = uninstallWorker.backup
  const backupOk = Boolean(backup) && fs.existsSync(backup.target) && backup.entries.length >= 2 && backup.totalBytes > 0
  record('卸载第二步：data/outputs 备份到 backups/<id>-日期', backupOk, backup ? `target=${backup.target} entries=${backup.entries.length} bytes=${backup.totalBytes}` : '无备份')
  record('卸载第三步：笼子整体移入回收站', uninstallWorker.recycled === true && !fs.existsSync(cage), `cage=${cage}`)
  const binNames = await recycleBinNames()
  record('回收站中确实存在该笼子', binNames.some((name) => name === 'demo-worker'), `回收站条目数=${binNames.length}`)

  const uninstallStatic = await must('POST', '/api/apps/demo-static/uninstall', { keepData: false })
  const externalKept = fs.existsSync(path.join(externalStatic, 'note.txt'))
  record('卸载时移除桌面快捷方式', uninstallStatic.steps.find((step) => step.step === 'shortcut')?.removed === true && !fs.existsSync(shortcut.file))
  record('externalPaths 未勾选时只列出不删除', externalKept && uninstallStatic.externalPaths[0].requested === false, `path=${uninstallStatic.externalPaths[0].path}`)

  const uninstallExternal = await must('POST', '/api/apps/demo-external/uninstall', { keepData: false, deleteExternalPaths: [externalDemo] })
  record('externalPaths 勾选后移入回收站', uninstallExternal.externalPaths[0].removed === true && !fs.existsSync(externalDemo), `path=${externalDemo}`)

  for (const id of ['demo-script', 'demo-tier2', 'demo-idle', 'demo-broken', 'demo-params', 'demo-datadir', 'demo-icon']) {
    await must('POST', `/api/apps/${id}/uninstall`, { keepData: false })
  }
  const remainingApps = await must('GET', '/api/apps')
  record('卸载后台账清空', remainingApps.length === 0, `剩余应用=${remainingApps.length}`)

  // ---- config update ----
  const idleUpdate = await must('PUT', '/api/config', { idleDays: 21 })
  record('PUT /api/config 可改阈值并落盘', idleUpdate.config.idleDays === 21, `idleDays=${idleUpdate.config.idleDays}`)
  const unknownKeyResult = await api('PUT', '/api/config', { nope: 1 })
  record('PUT /api/config 拒绝未知配置项', unknownKeyResult.status === 400 && unknownKeyResult.error?.code === 'UNKNOWN_CONFIG_KEY', `${unknownKeyResult.status} ${unknownKeyResult.error?.code}`)
  const portUpdate = await api('PUT', '/api/config', { port: 5000 })
  record('PUT /api/config 不允许改监听端口', portUpdate.status === 400, `${portUpdate.status} ${portUpdate.error?.code}`)
  const dirUpdate = await must('PUT', '/api/config', { appsDir: 'apps2' })
  const movedList = await must('GET', '/api/apps')
  record('PUT /api/config 可切换托管目录并热更新', dirUpdate.config.appsDir.endsWith('apps2') && movedList.length === 0, `appsDir=${dirUpdate.config.appsDir}`)
  const backupsUpdate = await must('PUT', '/api/config', { backupsDir: 'backups2' })
  const badBackups = await api('PUT', '/api/config', { backupsDir: path.parse(root).root })
  record(
    'PUT /api/config 可更新备份目录并拒绝磁盘根目录',
    backupsUpdate.config.backupsDir.endsWith('backups2') && badBackups.status === 400,
    `backupsDir=${backupsUpdate.config.backupsDir}`,
  )

  const slots = await must('GET', '/api/extensions')
  record('四个扩展槽全部接通', slots.slots.every((slot) => slot.ready === true), JSON.stringify(slots.slots))
  const missing = await api('GET', '/api/does-not-exist')
  record('未知接口返回 404 而不是假数据', missing.status === 404 && missing.error?.code === 'NOT_FOUND', `${missing.status} ${missing.error?.code}`)

  // ---- folder picker, file manager and launcher shortcut: rejection paths only, so no dialog and no window pops up ----
  const openNoKey = await api('POST', '/api/fs/open-dir', {})
  record('POST /api/fs/open-dir 缺少目录 key 返回 400', openNoKey.status === 400 && openNoKey.error?.code === 'INVALID_DIR_KEY', `${openNoKey.status} ${openNoKey.error?.code}`)
  const openPath = await api('POST', '/api/fs/open-dir', { path: path.join(os.homedir(), '..') })
  record('POST /api/fs/open-dir 不再接收任意路径字符串', openPath.status === 400 && openPath.error?.code === 'INVALID_DIR_KEY', `${openPath.status} ${openPath.error?.code}`)
  const openOutside = await api('POST', '/api/fs/open-dir', { key: 'C:\\Windows' })
  record('POST /api/fs/open-dir 拒绝白名单外的目录 key', openOutside.status === 400 && openOutside.error?.code === 'INVALID_DIR_KEY', `${openOutside.status} ${openOutside.error?.code}`)
  const openMissingApp = await api('POST', '/api/fs/open-dir', { key: 'app', appId: 'no-such-app' })
  record('POST /api/fs/open-dir 未知软件返回 404', openMissingApp.status === 404 && openMissingApp.error?.code === 'APP_NOT_FOUND', `${openMissingApp.status} ${openMissingApp.error?.code}`)
  const pickBad = await api('POST', '/api/fs/pick-dir', { key: 'root' })
  record('POST /api/fs/pick-dir 拒绝白名单外的目录 key', pickBad.status === 400 && pickBad.error?.code === 'INVALID_PICK_REQUEST', `${pickBad.status} ${pickBad.error?.code}`)
  const pickPath = await api('POST', '/api/fs/pick-dir', { initialDir: root })
  record('POST /api/fs/pick-dir 不再接收路径参数', pickPath.status === 400 && pickPath.error?.code === 'INVALID_PICK_REQUEST', `${pickPath.status} ${pickPath.error?.code}`)
  const launcherBefore = await must('GET', '/api/desktop/shortcut')
  record('GET /api/desktop/shortcut 如实报告是否已生成', launcherBefore.exists === false && launcherBefore.file.endsWith('AgentTrace.lnk'), launcherBefore.file)
  const launcherCreate = await api('POST', '/api/desktop/shortcut')
  const launcherIcoPath = path.join(root, 'launcher.ico')
  const launcherIcoOk =
    process.platform !== 'win32' ||
    (fs.existsSync(launcherIcoPath) && fs.readFileSync(launcherIcoPath).subarray(0, 4).equals(Buffer.from([0, 0, 1, 0])))
  record('POST /api/desktop/shortcut 非 Windows 上返回明确提示而不是崩溃', process.platform === 'win32' ? launcherCreate.ok && launcherIcoOk : launcherCreate.status === 501 && launcherCreate.error?.code === 'SHORTCUT_WINDOWS_ONLY', `${launcherCreate.status} ${launcherCreate.error?.code ?? ''}`)

  // ---- skill auto-install (isolated fake-home, never touches real user home) ----
  const skillBefore = await must('GET', '/api/skill/status')
  const traeTarget = skillBefore.targets.find((item) => item.id === 'trae-cn')
  record('GET /api/skill/status 探测出隔离目录内的 TRAE 配置目录', Boolean(traeTarget?.detected) && traeTarget?.installed === false, traeTarget?.targetFile ?? '')
  const skillMcpBlocked = await api('POST', '/api/skill/install', {}, { 'X-AgentTrace-Actor': 'mcp' })
  record('POST /api/skill/install 拒绝 AI 越权代装', skillMcpBlocked.status === 403 && skillMcpBlocked.error?.code === 'SKILL_INSTALL_USER_ONLY', `${skillMcpBlocked.status} ${skillMcpBlocked.error?.code}`)
  const skillBadTarget = await api('POST', '/api/skill/install', { targets: ['unknown-tool'] })
  record('POST /api/skill/install 拒绝白名单外目标', skillBadTarget.status === 400 && skillBadTarget.error?.code === 'INVALID_SKILL_TARGET', `${skillBadTarget.status} ${skillBadTarget.error?.code}`)
  const skillInstalled = await must('POST', '/api/skill/install', {})
  const skillAfter = await must('GET', '/api/skill/status')
  const traeAfter = skillAfter.targets.find((item) => item.id === 'trae-cn')
  const traeSkillDir = path.dirname(traeAfter?.targetFile ?? '')
  const expectedRefs = ['scenarios-and-launch.md', 'mcp-and-draft-templates.md', 'troubleshooting.md']
  const refsExist = expectedRefs.every((name) => fs.existsSync(path.join(traeSkillDir, 'references', name)))
  record(
    'POST /api/skill/install 一键写入 SKILL.md 与全部 references/*.md 并更新为最新状态',
    skillInstalled.installed.some((item) => item.id === 'trae-cn') &&
      Boolean(traeAfter?.installed && traeAfter?.upToDate) &&
      refsExist,
    `${traeAfter?.targetFile ?? ''} refs=${refsExist}`,
  )
  fs.rmSync(path.join(traeSkillDir, 'references', 'troubleshooting.md'), { force: true })
  const skillBroken = await must('GET', '/api/skill/status')
  const traeBroken = skillBroken.targets.find((item) => item.id === 'trae-cn')
  await must('POST', '/api/skill/install', { targets: ['trae-cn'] })
  const skillRepaired = await must('GET', '/api/skill/status')
  const traeRepaired = skillRepaired.targets.find((item) => item.id === 'trae-cn')
  record(
    '删除配套参考文档后 skill/status 准确报非最新，重装后自动补齐',
    traeBroken?.installed === true &&
      traeBroken?.upToDate === false &&
      traeRepaired?.upToDate === true &&
      fs.existsSync(path.join(traeSkillDir, 'references', 'troubleshooting.md')),
    `broken=${traeBroken?.upToDate} repaired=${traeRepaired?.upToDate}`,
  )

  // ---- mcp auto-install (isolated fakeHome / fakeAppData, never touches real user configs) ----
  const mcpBefore = await must('GET', '/api/mcp/targets')
  const mcpTraeBefore = mcpBefore.targets.find((item) => item.id === 'trae-cn')
  const mcpCodexBefore = mcpBefore.targets.find((item) => item.id === 'codex')
  record(
    'GET /api/mcp/targets 探测隔离目录中的 TRAE 与 Codex',
    Boolean(mcpTraeBefore?.detected && mcpCodexBefore?.detected) && mcpTraeBefore?.installed === false,
    `${mcpTraeBefore?.configFile ?? ''}`,
  )
  const mcpActorBlocked = await api('POST', '/api/mcp/install', { targets: ['trae-cn'] }, { 'X-AgentTrace-Actor': 'mcp' })
  record(
    'POST /api/mcp/install 拒绝 AI 越权修改配置',
    mcpActorBlocked.status === 403 && mcpActorBlocked.error?.code === 'MCP_INSTALL_USER_ONLY',
    `${mcpActorBlocked.status} ${mcpActorBlocked.error?.code}`,
  )
  const mcpBadTarget = await api('POST', '/api/mcp/install', { targets: ['unknown-ide'] })
  record(
    'POST /api/mcp/install 拒绝白名单外目标',
    mcpBadTarget.status === 400 && mcpBadTarget.error?.code === 'INVALID_MCP_TARGET',
    `${mcpBadTarget.status} ${mcpBadTarget.error?.code}`,
  )
  const mcpInstallRes = await must('POST', '/api/mcp/install', { targets: ['trae-cn', 'codex'] })
  const traeJson = JSON.parse(fs.readFileSync(path.join(fakeAppData, 'Trae CN', 'User', 'mcp.json'), 'utf8'))
  const traeBakExists = fs.existsSync(path.join(fakeAppData, 'Trae CN', 'User', 'mcp.json.agenttrace.bak'))
  record(
    'POST /api/mcp/install 增量合并 JSON 保留已有 MCP 并生成备份',
    mcpInstallRes.installed.length === 2 &&
      traeJson.mcpServers?.existingTool?.command === 'echo' &&
      Boolean(traeJson.mcpServers?.agenttrace?.command) &&
      traeBakExists,
    `existing=${Boolean(traeJson.mcpServers?.existingTool)} bak=${traeBakExists}`,
  )
  await must('POST', '/api/mcp/install', { targets: ['codex'] })
  const codexToml = fs.readFileSync(path.join(fakeHome, '.codex', 'config.toml'), 'utf8')
  const codexHeaderCount = (codexToml.match(/\[mcp_servers\.agenttrace\]/g) ?? []).length
  const mcpAfter = await must('GET', '/api/mcp/targets')
  const mcpTraeAfter = mcpAfter.targets.find((item) => item.id === 'trae-cn')
  const mcpCodexAfter = mcpAfter.targets.find((item) => item.id === 'codex')
  record(
    'Codex TOML 增量写入且二次执行幂等不重复',
    codexHeaderCount === 1 &&
      codexToml.includes('model = "gpt-5"') &&
      Boolean(mcpTraeAfter?.upToDate && mcpCodexAfter?.upToDate),
    `headers=${codexHeaderCount}`,
  )
  const mcpBadJson = await api('POST', '/api/mcp/install', { targets: ['cursor'] })
  record(
    '损坏 JSON 配置中止写入并保留原文件内容',
    mcpBadJson.status === 422 &&
      mcpBadJson.error?.code === 'MCP_CONFIG_PARSE_FAILED' &&
      fs.readFileSync(path.join(fakeHome, '.cursor', 'mcp.json'), 'utf8') === '{ invalid json',
    `${mcpBadJson.status} ${mcpBadJson.error?.code}`,
  )

  // ---- launch helpers: real loopback socket, no browser ----
  const { isLoopbackUrl, waitForUrl } = await import('./core/launch.mjs')
  record('只允许打开本机回环地址', isLoopbackUrl('http://127.0.0.1:4399/#/apps') && !isLoopbackUrl('http://192.168.1.8/') && !isLoopbackUrl('https://example.com/') && !isLoopbackUrl('http://127.0.0.1.evil.com/'), '')
  const latePort = await freePort()
  const late = http.createServer((req, res) => {
    res.writeHead(200)
    res.end('ok')
  })
  let lateAnswered = false
  setTimeout(() => late.listen(latePort, '127.0.0.1'), 700)
  const ready = await waitForUrl(`http://127.0.0.1:${latePort}/`, { intervalMs: 100, timeoutMs: 5000 })
  lateAnswered = ready
  record('端口就绪后轮询才返回成功', lateAnswered === true, `port=${latePort}`)
  late.closeAllConnections?.()
  await new Promise((resolve) => late.close(resolve))
  const never = await waitForUrl(`http://127.0.0.1:${await freePort()}/`, { intervalMs: 100, timeoutMs: 600 })
  record('端口迟迟未就绪时按时超时', never === false, '')
  let refused = false
  try {
    await waitForUrl('http://example.com/', { timeoutMs: 100 })
  } catch {
    refused = true
  }
  record('非回环地址在等待前就被拒绝', refused, '')

  const abortStart = Date.now()
  const aborted = await waitForUrl(`http://127.0.0.1:${await freePort()}/`, {
    intervalMs: 100,
    timeoutMs: 5000,
    shouldAbort: async () => true,
  })
  record('waitForUrl 支持 shouldAbort 提前中止', aborted === false && Date.now() - abortStart < 1000, `elapsed=${Date.now() - abortStart}ms`)

  const lateWebPort = await freePort()
  await must('POST', '/api/apps', {
    id: 'demo-late-web',
    name: '演示延迟就绪网页服务',
    type: 'web_service',
    port: lateWebPort,
    launch: {
      command: 'node',
      args: [
        '-e',
        `const h=require('http');setTimeout(()=>h.createServer((q,s)=>{s.writeHead(200);s.end('late-ok')}).listen(${lateWebPort},'127.0.0.1'),1500);setInterval(()=>{},10000);`,
      ],
      cwd: 'app',
    },
  })
  const { execFileSync } = await import('node:child_process')
  const cliRaw = execFileSync(
    process.execPath,
    [path.join(DAEMON_DIR, 'cli.mjs'), 'start', 'demo-late-web', '--root', root, '--port', String(port), '--no-open'],
    { windowsHide: true, timeout: 15000, encoding: 'utf8' },
  )
  const cliOut = JSON.parse(cliRaw)
  const lateReady = await waitForUrl(`http://127.0.0.1:${lateWebPort}/`, { intervalMs: 150, timeoutMs: 6000 })
  await must('POST', '/api/apps/demo-late-web/uninstall', { keepData: false })
  record(
    'cli.mjs start 对延迟绑定端口的 web_service 立即解析目标 url（不再 no-url）',
    cliOut.url === `http://127.0.0.1:${lateWebPort}/` && cliOut.opened?.reason === 'skipped' && lateReady === true,
    `url=${cliOut.url} reason=${cliOut.opened?.reason} lateReady=${lateReady}`,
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
console.log(`\n自测结果：${results.length - failed.length}/${results.length} 通过`)
if (failed.length > 0) {
  for (const item of failed) console.log(`  未通过：${item.name} —— ${item.detail}`)
  process.exit(1)
}
