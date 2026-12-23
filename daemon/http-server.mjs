import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { AppError } from './core/errors.mjs'
import { reconcileInterruptedDrafts, registerInstallDraftRoutes, requirePendingDraft } from './core/installDrafts.mjs'
import { registerInstallerRoutes } from './core/installer.mjs'
import { isInside, readJson, writeJsonAtomic } from './core/fsx.mjs'
import { ensureLayout, loadConfig, MANIFEST_FILE, SERVICE_NAME, SERVICE_VERSION } from './core/paths.mjs'
import { fileManager, openBrowser } from './core/launch.mjs'
import { CLI_PATH, serveSite, writeShortcut } from './core/lifecycle.mjs'
import { LogManager, logFiles, tailFile } from './core/logs.mjs'
import * as lifecycle from './core/lifecycle.mjs'
import * as monitor from './core/monitor.mjs'
import { describeParams, envFileFor, previewCommand, removeEnvKey, writeEnvKey } from './core/params.mjs'
import { PolicyGuard } from './core/policyGuard.mjs'
import { redact } from './core/redact.mjs'
import { Registry } from './core/registry.mjs'
import { RuntimeStore } from './core/runtime.mjs'
import { EventHub } from './core/sse.mjs'
import { killTrees } from './core/sysprobe.mjs'
import { SystemLog } from './core/systemLog.mjs'
import { inspectSkillTargets, installSkillToTargets } from './core/skillInstall.mjs'
import { inspectMcpTargets, installMcpToTargets } from './core/mcpInstall.mjs'
import { ensureLauncherIcon } from './core/shortcutIcon.mjs'
import { uninstall } from './core/uninstaller.mjs'

function ensureNodeInPath() {
  const nodeDir = path.dirname(process.execPath)
  const key = Object.keys(process.env).find((item) => item.toUpperCase() === 'PATH') ?? 'PATH'
  const current = process.env[key] ?? ''
  const parts = current.split(path.delimiter).filter(Boolean)
  const norm = process.platform === 'win32' ? nodeDir.toLowerCase() : nodeDir
  const exists = parts.some((item) => (process.platform === 'win32' ? item.toLowerCase() : item) === norm)
  if (!exists) {
    process.env[key] = current ? `${nodeDir}${path.delimiter}${current}` : nodeDir
  }
}
ensureNodeInPath()

const config = loadConfig(process.env)
ensureLayout(config)
const startedAt = new Date().toISOString()

const ctx = {
  config,
  registry: new Registry(config),
  runtime: new RuntimeStore(config.runtimeFile),
  logs: new LogManager(config.logMaxBytes),
  statics: new Map(),
  children: new Map(),
  stopping: new Set(),
  onError: (error) => console.error('[agenttrace]', error?.stack ?? error),
}

// Extension slots. Nothing here fakes a result: an empty slot answers 501 so a caller can
// tell "not wired yet" from "failed".
const EXTENSION_SLOTS = ['installer', 'policyGuard', 'sse', 'systemLog']
const extensions = Object.fromEntries(EXTENSION_SLOTS.map((name) => [name, null]))

export function registerExtension(name, implementation) {
  if (!EXTENSION_SLOTS.includes(name)) throw new Error(`未知扩展槽：${name}`)
  extensions[name] = implementation
}

const DAEMON_DIR = path.dirname(fileURLToPath(import.meta.url))
const MCP_SERVER_PATH = path.join(path.dirname(DAEMON_DIR), 'mcp', 'server.mjs')

const events = new EventHub()
const systemLog = new SystemLog(path.join(config.root, 'audit.jsonl'))
systemLog.onAppend = (record) => events.emit('system_log', record)
const policyGuard = new PolicyGuard({
  file: path.join(config.root, 'policy.json'),
  systemLog,
  events,
  config: () => ctx.config,
})
ctx.events = events
ctx.systemLog = systemLog
ctx.policyGuard = policyGuard

registerExtension('policyGuard', ({ action, payload, actor }) => policyGuard.arbitrate({ action, payload, actor }))
registerExtension('sse', events)
registerExtension('systemLog', systemLog)

async function runPolicyGuard(action, payload, actor = 'user') {
  const guard = extensions.policyGuard
  if (!guard) return null
  const verdict = await guard({ action, payload, actor })
  if (verdict && verdict.allow === false) {
    throw new AppError('POLICY_DENIED', verdict.reason ?? '操作被策略拦截', 403, verdict.details)
  }
  return verdict
}

// Every platform action is written to the system ledger, success or failure.
function logged(action, handler, { appState } = {}) {
  return async (args) => {
    const startedAt = Date.now()
    const appId = args.params?.id ?? args.body?.id ?? args.body?.appId ?? null
    try {
      const data = await handler(args)
      systemLog.append({
        category: 'system',
        action,
        appId,
        status: 'ok',
        actor: args.actor,
        summary: `${action}${appId ? `：${appId}` : ''}`,
        detail: { request: args.body ?? args.query ?? null },
        durationMs: Date.now() - startedAt,
      })
      if (appState) events.emit('app_state', { appId, action: appState, at: new Date().toISOString() })
      return data
    } catch (error) {
      systemLog.append({
        category: 'system',
        action,
        appId,
        status: 'failed',
        actor: args.actor,
        summary: error.message,
        detail: { code: error.code ?? null },
        durationMs: Date.now() - startedAt,
      })
      throw error
    }
  }
}

const routes = []

function route(method, pattern, handler, options = {}) {
  const keys = []
  let source = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&')
  source = source.replace(/:([A-Za-z]+)/g, (_, key) => {
    keys.push(key)
    return '([^/]+)'
  })
  source = source.replace(/\*/g, '.*')
  routes.push({ method, regex: new RegExp(`^${source}$`), keys, handler, raw: options.raw === true, sensitive: options.sensitive === true })
}

route('GET', '/api/health', () => ({
  service: SERVICE_NAME,
  version: SERVICE_VERSION,
  ok: true,
  root: ctx.config.root,
  appsDir: ctx.config.appsDir,
  host: ctx.config.host,
  port: ctx.config.port,
  pid: process.pid,
  node: process.version,
  startedAt,
  uptimeSec: Math.round(process.uptime()),
  extensions: Object.fromEntries(EXTENSION_SLOTS.map((name) => [name, extensions[name] !== null])),
}))

function configPayload() {
  const current = ctx.config
  return {
    root: current.root,
    appsDir: current.appsDir,
    backupsDir: current.backupsDir,
    desktopDir: current.desktopDir,
    host: current.host,
    port: current.port,
    metricsIntervalMs: current.metricsIntervalMs,
    snapshotIntervalMs: current.snapshotIntervalMs,
    metricsRetentionHours: current.metricsRetentionHours,
    logMaxBytes: current.logMaxBytes,
    idleDays: current.idleDays,
    sneakRunHours: current.sneakRunHours,
    writeRateWarnMBPerMin: current.writeRateWarnMBPerMin,
    logBytesWarn: current.logBytesWarn,
    diskBytesWarn: current.diskBytesWarn,
    corsOrigins: current.corsOrigins,
  }
}

route('GET', '/api/config', () => configPayload())

route('GET', '/api/apps', ({ query }) =>
  monitor.listApps(ctx, { fresh: query.fresh === '1' || query.fresh === 'true' }),
)

route('POST', '/api/apps', logged('app.create', async ({ body, actor }) => {
  await runPolicyGuard('app.create', body, actor)
  const app = ctx.registry.create(body)
  return { app, cage: ctx.registry.cageDir(app.id) }
}, { appState: 'created' }))

route('GET', '/api/apps/:id', ({ params, query }) =>
  monitor.detailApp(ctx, params.id, {
    hours: query.hours ? Number(query.hours) : undefined,
    fresh: query.fresh === '1' || query.fresh === 'true',
  }),
)

route('PUT', '/api/apps/:id', logged('app.update', async ({ params, body, actor }) => {
  await runPolicyGuard('app.update', body, actor)
  return { app: ctx.registry.update(params.id, body) }
}, { appState: 'updated' }))

route('POST', '/api/apps/:id/start', logged('app.start', async ({ params, body, actor }) => {
  await runPolicyGuard('app.start', body, actor)
  return lifecycle.startApp(ctx, params.id, { source: body?.source ?? 'api' })
}, { appState: 'started' }))

route('POST', '/api/apps/:id/stop', logged('app.stop', async ({ params, body, actor }) => {
  await runPolicyGuard('app.stop', body, actor)
  return lifecycle.stopApp(ctx, params.id)
}, { appState: 'stopped' }))

route('POST', '/api/apps/:id/run', logged('app.run', async ({ params, body, actor }) => {
  await runPolicyGuard('app.run', body, actor)
  const overrides = body?.params
  if (overrides !== undefined) {
    if (actor === 'mcp') throw new AppError('PARAMS_USER_ONLY', '带参数运行只能由你本人在面板里操作，AI 不能代跑', 403)
    if (overrides && typeof overrides === 'object' && !Array.isArray(overrides)) {
      const manifest = ctx.registry.get(params.id)
      const secretKeys = new Set((manifest.params ?? []).filter((param) => param.type === 'secret').map((param) => param.key))
      if (Object.keys(overrides).some((key) => secretKeys.has(key))) {
        throw new AppError('SECRET_NOT_OVERRIDABLE', '密钥只能保存在笼子本地，不能通过运行接口临时传入', 400)
      }
    }
  }
  return lifecycle.runOnce(ctx, params.id, { timeoutMs: body?.timeoutMs, params: overrides })
}, { appState: 'ran' }))

// ---- 可调参数与笼内密钥 ----
// 审计只记键名，绝不记值；这三条写路由也不走 logged()（它会把请求体原样写进账本）。
function auditSecret(action, { appId, actor, startedAt, detail, error }) {
  systemLog.append({
    category: 'system',
    action,
    appId,
    status: error ? 'failed' : 'ok',
    actor: actor ?? 'user',
    summary: error ? error.message : `${action}${appId ? `：${appId}` : ''}`,
    detail: error ? { code: error.code ?? null } : detail,
    durationMs: Date.now() - startedAt,
  })
}

function secretRoute(actionName, handler) {
  return async ({ params, body, actor }) => {
    const startedAt = Date.now()
    try {
      if (actor === 'mcp') throw new AppError('PARAMS_USER_ONLY', '参数与密钥只能由你本人在面板里修改，AI 不能代改', 403)
      const { detail, result } = await handler({ params, body, actor })
      auditSecret(actionName, { appId: params.id, actor, startedAt, detail })
      return result
    } catch (error) {
      auditSecret(actionName, { appId: params.id, actor, startedAt, error })
      throw error
    }
  }
}

function secretParam(params) {
  const app = ctx.registry.get(params.id)
  const param = (app.params ?? []).find((item) => item.key === params.key)
  if (!param) throw new AppError('PARAM_NOT_FOUND', `未找到参数：${params.key}`, 404)
  if (param.type !== 'secret') throw new AppError('NOT_SECRET_PARAM', `「${param.label}」不是密钥参数`, 400)
  return { app, param }
}

route('GET', '/api/apps/:id/params', ({ params }) => {
  const app = ctx.registry.get(params.id)
  return { id: app.id, ...describeParams(app, ctx.registry.cageDir(app.id)) }
})

route(
  'PUT',
  '/api/apps/:id/params',
  async ({ params, body, actor }) => {
    const startedAt = Date.now()
    let keys = []
    try {
      if (actor === 'mcp') throw new AppError('PARAMS_USER_ONLY', '可调参数只能由你本人在面板里修改，AI 不能代改', 403)
      const input = body?.params
      if (!Array.isArray(input)) throw new AppError('INVALID_PARAMS', '请提交完整的 params 数组', 400)
      keys = input.map((item) => item?.key).filter((key) => typeof key === 'string')
      const app = ctx.registry.update(params.id, { params: input })
      auditSecret('app.params.update', { appId: app.id, actor, startedAt, detail: { keys } })
      return { id: app.id, ...describeParams(app, ctx.registry.cageDir(app.id)) }
    } catch (error) {
      auditSecret('app.params.update', { appId: params.id, actor, startedAt, error })
      throw error
    }
  },
  { sensitive: true },
)

route(
  'PUT',
  '/api/apps/:id/params/:key/secret',
  secretRoute('app.params.secret.set', async ({ params, body }) => {
    const { app, param } = secretParam(params)
    writeEnvKey(envFileFor(ctx.registry.cageDir(app.id)), param.envKey, body?.value)
    return { detail: { key: param.key, envKey: param.envKey }, result: { key: param.key, configured: true } }
  }),
  { sensitive: true },
)

route(
  'DELETE',
  '/api/apps/:id/params/:key/secret',
  secretRoute('app.params.secret.clear', async ({ params }) => {
    const { app, param } = secretParam(params)
    removeEnvKey(envFileFor(ctx.registry.cageDir(app.id)), param.envKey)
    return { detail: { key: param.key, envKey: param.envKey }, result: { key: param.key, configured: false } }
  }),
  { sensitive: true },
)

route('POST', '/api/apps/:id/params/preview', ({ params, body, actor }) => {
  const app = ctx.registry.get(params.id)
  if (!app.launch) throw new AppError('NOT_PREVIEWABLE', '静态网页没有启动命令，无法预览', 400)
  if (actor === 'mcp' && body?.values !== undefined) {
    throw new AppError('PARAMS_USER_ONLY', '带参数预览只能由你本人操作', 403)
  }
  const context = lifecycle.cageContext(ctx.config, ctx.registry.cageDir(app.id), app)
  return previewCommand(app, context, body?.values ?? {})
})

route('GET', '/api/apps/:id/logs', ({ params, query }) => {
  const app = ctx.registry.get(params.id)
  const file = lifecycle.logFileFor(ctx, app)
  const limit = Math.min(2000, Math.max(1, Number(query.tail ?? 200)))
  // Secrets that a program printed to stdout must not leak through the API or an AI tool call.
  const files = logFiles(file).map((item) => ({ file: item, lines: tailFile(item, limit).map(redact) }))
  return {
    id: app.id,
    file,
    rotatedExists: files.length > 1,
    lines: files[0].lines,
    archives: files.slice(1),
  }
})

route('GET', '/api/apps/:id/metrics', ({ params, query }) => {
  const app = ctx.registry.get(params.id)
  const hours = query.hours ? Number(query.hours) : ctx.config.metricsRetentionHours
  return { id: app.id, file: monitor.metricsFile(ctx, app), hours, points: monitor.readMetrics(ctx, app, { hours }) }
})

route('POST', '/api/apps/:id/shortcut', logged('app.shortcut.create', async ({ params, body, actor }) => {
  await runPolicyGuard('app.shortcut', body, actor)
  return lifecycle.createShortcut(ctx, params.id)
}, { appState: 'shortcut_created' }))

route('DELETE', '/api/apps/:id/shortcut', logged('app.shortcut.delete', ({ params }) => {
  const app = ctx.registry.get(params.id)
  return lifecycle.removeShortcut(ctx.config, app)
}, { appState: 'shortcut_removed' }))

route('POST', '/api/apps/:id/uninstall', logged('app.uninstall', async ({ params, body, actor }) => {
  const payload = {
    appId: params.id,
    keepData: Boolean(body?.keepData),
    deleteExternalPaths: body?.deleteExternalPaths ?? [],
  }
  await runPolicyGuard('app.uninstall', payload, actor)
  return uninstall(ctx, params.id, { keepData: payload.keepData, deleteExternalPaths: payload.deleteExternalPaths })
}, { appState: 'uninstalled' }))

route('POST', '/api/checkup', logged('checkup', ({ body, query }) => monitor.runCheckup(ctx, { id: body?.id ?? query.id })))

route('GET', '/api/extensions', () => ({
  slots: EXTENSION_SLOTS.map((name) => ({ name, ready: extensions[name] !== null })),
}))

const intBetween = (min, max) => (value) => {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : undefined
}
const nonEmptyString = (value) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)
const stringArray = (value) =>
  Array.isArray(value) && value.every((item) => typeof item === 'string') ? value : undefined

// Only these keys can be written. The listen address and port are deliberately absent:
// the daemon must stay on loopback, and a port change needs a restart.
const CONFIG_FIELDS = {
  appsDir: nonEmptyString,
  metricsIntervalMs: intBetween(1000, 3600000),
  snapshotIntervalMs: intBetween(1000, 3600000),
  metricsRetentionHours: intBetween(1, 720),
  logMaxBytes: intBetween(4096, 1024 * 1024 * 1024),
  idleDays: intBetween(1, 3650),
  sneakRunHours: intBetween(1, 720),
  writeRateWarnMBPerMin: intBetween(1, 100000),
  logBytesWarn: intBetween(1024 * 1024, 1024 ** 4),
  diskBytesWarn: intBetween(1024 * 1024, 1024 ** 4),
  desktopDir: nonEmptyString,
  backupsDir: nonEmptyString,
  corsOrigins: stringArray,
}

function moveCages(fromDir, toDir) {
  fs.mkdirSync(toDir, { recursive: true })
  const moved = []
  for (const entry of fs.readdirSync(fromDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const source = path.join(fromDir, entry.name)
    if (!fs.existsSync(path.join(source, MANIFEST_FILE))) continue
    const target = path.join(toDir, entry.name)
    if (fs.existsSync(target)) throw new AppError('APPS_DIR_CONFLICT', `目标目录已存在同名应用：${entry.name}`, 409)
    try {
      fs.renameSync(source, target)
    } catch {
      fs.cpSync(source, target, { recursive: true, force: true })
      fs.rmSync(source, { recursive: true, force: true })
    }
    moved.push(entry.name)
  }
  return moved
}

route('PUT', '/api/config', logged('config.update', async ({ body, actor }) => {
  await runPolicyGuard('config.update', body, actor)
  const patch = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  const unknown = Object.keys(patch).filter((key) => key !== 'migrate' && !(key in CONFIG_FIELDS))
  if (unknown.length > 0) throw new AppError('UNKNOWN_CONFIG_KEY', `不支持的配置项：${unknown.join(', ')}`, 400)
  const updates = {}
  for (const [key, validate] of Object.entries(CONFIG_FIELDS)) {
    if (patch[key] === undefined) continue
    const value = validate(patch[key])
    if (value === undefined) throw new AppError('INVALID_CONFIG_VALUE', `${key} 的取值非法`, 400)
    updates[key] = value
  }
  if (Object.keys(updates).length === 0) throw new AppError('EMPTY_CONFIG_PATCH', '没有可更新的配置项', 400)

  let migrated = []
  if (updates.appsDir !== undefined) {
    const current = ctx.config.appsDir
    const next = path.isAbsolute(updates.appsDir) ? path.normalize(updates.appsDir) : path.join(ctx.config.root, updates.appsDir)
    if (next !== current) {
      if (path.parse(next).root === next) throw new AppError('INVALID_CONFIG_VALUE', 'appsDir 不能是磁盘根目录', 400)
      if (isInside(current, next) || isInside(next, current)) {
        throw new AppError('APPS_DIR_NESTED', '新的托管目录不能与当前目录互相嵌套', 400)
      }
      if (ctx.children.size > 0 || ctx.statics.size > 0) {
        throw new AppError('APPS_DIR_BUSY', '有应用正在运行，请先全部停止再迁移托管目录', 409)
      }
      const existing = ctx.registry.list()
      if (existing.length > 0 && patch.migrate !== true) {
        throw new AppError('APPS_DIR_NOT_EMPTY', `当前托管目录内已有 ${existing.length} 个应用，迁移请传 migrate: true`, 409, {
          apps: existing.map((app) => app.id),
        })
      }
      if (existing.length > 0) migrated = moveCages(current, next)
    }
  }
  if (updates.backupsDir !== undefined) {
    const nextBackups = path.isAbsolute(updates.backupsDir)
      ? path.normalize(updates.backupsDir)
      : path.join(ctx.config.root, updates.backupsDir)
    if (path.parse(nextBackups).root === nextBackups) {
      throw new AppError('INVALID_CONFIG_VALUE', 'backupsDir 不能是磁盘根目录', 400)
    }
  }

  const fileValues = readJson(ctx.config.configFile) ?? {}
  writeJsonAtomic(ctx.config.configFile, { ...fileValues, ...updates })

  // Hot reload: every module reads ctx.config and ctx.registry on each call.
  const previous = ctx.config
  ctx.config = loadConfig(process.env)
  ensureLayout(ctx.config)
  ctx.registry = new Registry(ctx.config)
  ctx.logs.maxBytes = ctx.config.logMaxBytes
  if (
    previous.metricsIntervalMs !== ctx.config.metricsIntervalMs ||
    previous.snapshotIntervalMs !== ctx.config.snapshotIntervalMs
  ) {
    sampler.stop()
    sampler = monitor.startSampler(ctx)
  }
  return { config: configPayload(), migrated, previousAppsDir: previous.appsDir }
}))

// ---- Native folder picker, file manager and desktop shortcuts ----
// Both routes are loopback only (the host check below already rejects anything that is not
// 127.0.0.1/localhost) and accept a key from a fixed whitelist, never a path string.
const PICK_KEYS = new Set(['appsDir', 'desktopDir', 'backupsDir'])
const OPEN_KEYS = new Set(['appsDir', 'desktopDir', 'root', 'backupsDir', 'skill'])
const PICK_TITLES = { appsDir: '选择托管软件目录', desktopDir: '选择快捷方式目录', backupsDir: '选择备份目录' }
const SKILL_DIR = path.join(path.dirname(DAEMON_DIR), 'skill')
const WEB_DIST = path.join(path.dirname(DAEMON_DIR), 'web', 'dist')
const LAUNCHER_FILE = 'AgentTrace.lnk'

function bodyObject(body, message) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AppError('INVALID_DIR_KEY', message, 400)
  return body
}

function directoryFor(body) {
  const payload = bodyObject(body, '请说明要打开哪个目录')
  if (payload.key === 'app') {
    const id = nonEmptyString(payload.appId)
    if (!id) throw new AppError('INVALID_DIR_KEY', '缺少软件编号', 400)
    const app = ctx.registry.get(id)
    return path.normalize(ctx.registry.cageDir(app.id))
  }
  if (payload.key === 'appOutputs') {
    const id = nonEmptyString(payload.appId)
    if (!id) throw new AppError('INVALID_DIR_KEY', '缺少软件编号', 400)
    const app = ctx.registry.get(id)
    const outDir = path.join(ctx.registry.cageDir(app.id), 'outputs')
    fs.mkdirSync(outDir, { recursive: true })
    return path.normalize(outDir)
  }
  if (typeof payload.key !== 'string' || !OPEN_KEYS.has(payload.key)) {
    throw new AppError('INVALID_DIR_KEY', '只能打开设置里选过的目录', 400)
  }
  return path.normalize(payload.key === 'skill' ? SKILL_DIR : ctx.config[payload.key])
}

const PICK_SCRIPT = [
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
  'Add-Type -AssemblyName System.Windows.Forms',
  'Add-Type -AssemblyName System.Drawing',
  '$owner = New-Object System.Windows.Forms.Form',
  '$owner.ShowInTaskbar = $false',
  '$owner.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None',
  '$owner.Size = New-Object System.Drawing.Size(1, 1)',
  '$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen',
  '$owner.Opacity = 0',
  '$owner.TopMost = $true',
  '$dialog = New-Object System.Windows.Forms.FolderBrowserDialog',
  '$dialog.Description = $env:AGENTTRACE_PICK_TITLE',
  '$dialog.ShowNewFolderButton = $true',
  '$start = $env:AGENTTRACE_PICK_INITIAL',
  'if ($start -and (Test-Path -LiteralPath $start -PathType Container)) { $dialog.SelectedPath = $start }',
  'try {',
  '  $owner.Show()',
  '  $owner.Activate()',
  '  if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dialog.SelectedPath) }',
  '} finally {',
  '  $dialog.Dispose()',
  '  $owner.Close()',
  '  $owner.Dispose()',
  '}',
].join('\n')

let activePicker = null

function abortActivePicker(reason = 'cancelled') {
  const current = activePicker
  if (!current) return
  activePicker = null
  current.abort(reason)
}

function pickDirectory({ initialDir, title, req }) {
  if (process.platform !== 'win32') throw new AppError('PICK_WINDOWS_ONLY', '文件夹选择框只在 Windows 上可用', 501)
  if (activePicker) abortActivePicker('replaced')
  return new Promise((resolve, reject) => {
    // The title and the start folder travel through the environment, never through the command line.
    const child = spawn('powershell.exe', ['-NoProfile', '-STA', '-Command', PICK_SCRIPT], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: { ...process.env, AGENTTRACE_PICK_TITLE: title, AGENTTRACE_PICK_INITIAL: initialDir },
    })
    let out = ''
    let err = ''
    let settled = false
    const entry = {
      abort: (reason) => {
        try {
          child.kill()
        } catch {
          /* ignore */
        }
        finish(resolve, { ok: false, message: reason === 'replaced' ? '已打开新的文件夹选择框' : '已取消选择' })
      },
    }
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (activePicker === entry) activePicker = null
      req?.off?.('close', onReqClose)
      fn(value)
    }
    const onReqClose = () => {
      if (!settled) abortActivePicker('client_closed')
    }
    req?.on?.('close', onReqClose)
    activePicker = entry
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        /* ignore */
      }
      finish(reject, new AppError('PICK_TIMEOUT', '文件夹选择框太久没有回应，已自动关闭', 408))
    }, 5 * 60 * 1000)
    timer.unref?.()
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      out += chunk
    })
    child.stderr.on('data', (chunk) => {
      err += chunk
    })
    child.on('error', () =>
      finish(reject, new AppError('PICK_FAILED', '这台电脑打不开文件夹选择框，可以重启后再试', 500)),
    )
    child.on('close', (code) => {
      const picked = out.trim()
      if (code !== 0) {
        finish(
          reject,
          new AppError('PICK_FAILED', '文件夹选择框没有正常打开，可以重启后再试', 500, {
            exitCode: code,
            stderr: err.trim().slice(0, 200),
          }),
        )
        return
      }
      if (picked === '') {
        finish(resolve, { ok: false, message: '已取消选择' })
        return
      }
      let real = path.normalize(picked)
      try {
        real = fs.realpathSync.native(real)
      } catch {
        /* 目录刚被改名时退回规范化路径 */
      }
      finish(resolve, { ok: true, path: real })
    })
  })
}

route('POST', '/api/fs/pick-dir', logged('fs.pick', async ({ req, body, actor }) => {
  const payload = bodyObject(body, '请说明要选择哪个目录')
  // 文件夹选择框只能由人触发：AI 不能弹出系统窗口。
  if (actor === 'mcp') throw new AppError('PICK_USER_ONLY', '选择文件夹只能由你本人在电脑上操作，AI 不能代选', 403)
  if (payload.key === 'param') {
    const id = nonEmptyString(payload.appId)
    if (!id) throw new AppError('INVALID_PICK_REQUEST', '选择参数目录时必须说明是哪个软件', 400)
    const paramKey = nonEmptyString(payload.paramKey)
    if (!paramKey) throw new AppError('INVALID_PICK_REQUEST', '选择参数目录时必须说明是哪个参数', 400)
    const app = ctx.registry.get(id)
    const param = (app.params ?? []).find((item) => item.key === paramKey)
    if (!param) throw new AppError('PARAM_NOT_FOUND', `未找到参数：${paramKey}`, 404)
    if (param.type !== 'path') throw new AppError('INVALID_PICK_REQUEST', `「${param.label}」不是路径参数`, 400)
    let initialDir = path.normalize(ctx.registry.cageDir(app.id))
    if (typeof param.value === 'string' && param.value !== '' && path.isAbsolute(param.value)) {
      try {
        if (fs.statSync(param.value).isDirectory()) initialDir = path.normalize(param.value)
      } catch {
        /* 目录不在时退回笼子目录 */
      }
    }
    return pickDirectory({ initialDir, title: `选择「${param.label}」的文件夹`, req })
  }
  if (payload.key === 'draftDataDir') {
    const draftId = nonEmptyString(payload.draftId)
    const draft = requirePendingDraft(ctx, draftId)
    let initialDir = path.normalize(ctx.config.root)
    const candidate = draft.dataDir?.path
    if (typeof candidate === 'string' && candidate !== '' && path.isAbsolute(candidate)) {
      try {
        if (fs.statSync(candidate).isDirectory()) initialDir = path.normalize(candidate)
      } catch {
        /* 目录不存在时退回数据根目录 */
      }
    }
    return pickDirectory({ initialDir, title: '选择数据目录', req })
  }
  if (typeof payload.key !== 'string' || !PICK_KEYS.has(payload.key)) {
    throw new AppError('INVALID_PICK_REQUEST', '只能更换托管软件目录、快捷方式目录或备份目录', 400)
  }
  const current = path.normalize(ctx.config[payload.key])
  return pickDirectory({ initialDir: current, title: PICK_TITLES[payload.key], req })
}))

route('POST', '/api/fs/open-dir', logged('fs.open', async ({ body }) => {
  const target = directoryFor(body)
  if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
    throw new AppError('DIR_NOT_FOUND', '这个文件夹现在不存在，可能被移动或改名了', 404)
  }
  const result = await fileManager(target)
  if (!result.ok) throw new AppError('OPEN_FAILED', result.message, 500)
  return { opened: true, path: target }
}))

route('GET', '/api/desktop/shortcut', () => ({
  file: path.join(ctx.config.desktopDir, LAUNCHER_FILE),
  exists: fs.existsSync(path.join(ctx.config.desktopDir, LAUNCHER_FILE)),
}))

// The launcher shortcut opens the management console: it starts the background service and then the home page.
route('POST', '/api/desktop/shortcut', logged('desktop.shortcut.create', async () => {
  const args = `"${CLI_PATH}" launch --root "${ctx.config.root}" --port ${ctx.config.port}`
  const icon = (await ensureLauncherIcon(ctx.config.root)) ?? process.execPath
  await writeShortcut(path.join(ctx.config.desktopDir, LAUNCHER_FILE), {
    args,
    icon,
    description: '打开 AgentTrace 管理界面',
  })
  return { file: path.join(ctx.config.desktopDir, LAUNCHER_FILE), args }
}))

// The installer slot is wired: the deterministic install engine owns /api/install/*.
registerExtension('installer', {
  register: (register) => registerInstallerRoutes(ctx, register, runPolicyGuard),
})
extensions.installer.register(route)

// 装机草稿（向导确认）与图标读写路由；启动时对账遗留 installing 状态。
registerInstallDraftRoutes(ctx, route)
reconcileInterruptedDrafts(ctx)

// ---- AI collaboration: policy, approvals, custom actions, system ledger, MCP config, SSE ----
route('GET', '/api/policy', () => policyGuard.describe())
route('PUT', '/api/policy', logged('policy.update', async ({ body, actor }) => {
  await runPolicyGuard('policy.update', body, actor)
  return policyGuard.update(body ?? {})
}))
route('GET', '/api/approvals', () => ({ approvals: policyGuard.listApprovals() }))
route('POST', '/api/approvals/:id/decision', ({ params, body, actor }) =>
  policyGuard.decide(params.id, { decision: body?.decision, note: body?.note, by: actor }),
)
route('POST', '/api/custom-actions', ({ body, actor }) => policyGuard.requestCustomAction({ ...(body ?? {}), actor }))
route('GET', '/api/system/logs', ({ query }) =>
  systemLog.query({
    category: query.category,
    appId: query.appId,
    status: query.status,
    since: query.since,
    limit: query.limit ? Number(query.limit) : 100,
    offset: query.offset ? Number(query.offset) : 0,
  }),
)
route('GET', '/api/mcp/config', () => ({
  config: {
    mcpServers: {
      agenttrace: {
        command: process.execPath,
        args: [MCP_SERVER_PATH],
        env: { AGENTTRACE_PORT: String(ctx.config.port) },
      },
    },
  },
  nodePath: process.execPath,
  serverPath: MCP_SERVER_PATH,
  daemon: `http://${ctx.config.host}:${ctx.config.port}`,
  note: '把 config 里的 JSON 粘进 TRAE 的 MCP 配置即可；主服务未启动时工具会返回中文提示。',
}))
route('GET', '/api/mcp/targets', () =>
  inspectMcpTargets({ nodePath: process.execPath, serverPath: MCP_SERVER_PATH, port: ctx.config.port }),
)
route('POST', '/api/mcp/install', logged('mcp.install', ({ body, actor }) => {
  if (actor === 'mcp') {
    throw new AppError('MCP_INSTALL_USER_ONLY', '写入 AI 助手 MCP 配置只能由你本人在界面里操作，AI 不能代改', 403)
  }
  if (body !== undefined && body !== null && (typeof body !== 'object' || Array.isArray(body))) {
    throw new AppError('INVALID_MCP_TARGET', '请求格式不正确', 400)
  }
  if (body?.targets !== undefined && !Array.isArray(body.targets)) {
    throw new AppError('INVALID_MCP_TARGET', 'targets 必须是字符串数组', 400)
  }
  return installMcpToTargets({
    targetIds: body?.targets,
    nodePath: process.execPath,
    serverPath: MCP_SERVER_PATH,
    port: ctx.config.port,
  })
}))
route('GET', '/api/skill/status', () => inspectSkillTargets())
route('POST', '/api/skill/install', logged('skill.install', ({ body, actor }) => {
  if (actor === 'mcp') {
    throw new AppError('SKILL_INSTALL_USER_ONLY', '安装装机技能只能由你本人在界面里操作，AI 不能代装', 403)
  }
  if (body !== undefined && body !== null && (typeof body !== 'object' || Array.isArray(body))) {
    throw new AppError('INVALID_SKILL_TARGET', '请求格式不正确', 400)
  }
  if (body?.targets !== undefined && !Array.isArray(body.targets)) {
    throw new AppError('INVALID_SKILL_TARGET', 'targets 必须是字符串数组', 400)
  }
  return installSkillToTargets({ targetIds: body?.targets })
}))
route('GET', '/api/events', ({ req, res }) => events.attach(req, res), { raw: true })

// The built management console is served from the loopback daemon when web/dist exists.
// It is registered last so that it never shadows an API route.
if (fs.existsSync(path.join(WEB_DIST, 'index.html'))) {
  route('ALL', '*', ({ req, res, url }) => {
    if (url.pathname.startsWith('/api/')) {
      send(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: '接口不存在' } })
      return
    }
    return serveSite(WEB_DIST, 'index.html', req, res)
  }, { raw: true })
}

function isLoopbackHost(host) {
  if (!host) return false
  return /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host)
}

function allowedOrigin(origin) {
  if (!origin) return false
  if (config.corsOrigins.includes(origin)) return true
  return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)
}

function applyCors(req, res) {
  const origin = req.headers.origin
  if (!allowedOrigin(origin)) return
  res.setHeader('Access-Control-Allow-Origin', origin)
  res.setHeader('Vary', 'Origin')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  if (req.headers['access-control-request-private-network'] === 'true') {
    res.setHeader('Access-Control-Allow-Private-Network', 'true')
  }
}

function send(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) })
  res.end(body)
}

async function readJsonBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 1024 * 1024) throw new AppError('BODY_TOO_LARGE', '请求体超过 1MB', 413)
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (raw === '') return {}
  try {
    return JSON.parse(raw)
  } catch {
    throw new AppError('INVALID_JSON', '请求体不是合法 JSON', 400)
  }
}

// Every call an AI makes through the MCP bridge is recorded, with the tool name, the target app,
// a redacted argument summary, the outcome and how long it took.
function logMcpCall({ tool, method, pathname, params, query, body, status, ok, code, durationMs }) {
  systemLog.append({
    category: 'mcp',
    action: tool ?? `${method} ${pathname}`,
    appId: params?.id ?? body?.id ?? body?.appId ?? null,
    status: ok ? 'ok' : code === 'POLICY_DENIED' ? 'denied' : 'failed',
    actor: 'mcp',
    summary: `${tool ?? pathname} ${ok ? '成功' : `失败（${code ?? status}）`}`,
    detail: { tool, method, path: pathname, args: { query, body }, status, code: code ?? null },
    durationMs,
  })
}

const server = http.createServer(async (req, res) => {
  let actor = 'user'
  let tool = null
  let url = null
  let params = {}
  let query = {}
  let body
  // 敏感路由（参数 / 密钥）不把请求体写进 MCP 审计。
  let sensitive = false
  let startedAt = Date.now()
  try {
    if (!isLoopbackHost(req.headers.host)) {
      send(res, 403, { ok: false, error: { code: 'FORBIDDEN_HOST', message: '仅允许本机回环访问' } })
      return
    }
    applyCors(req, res)
    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      res.end()
      return
    }
    url = new URL(req.url, `http://${req.headers.host}`)
    const match = routes.find((item) => (item.method === req.method || item.method === 'ALL') && item.regex.test(url.pathname))
    if (!match) {
      send(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: '接口不存在' } })
      return
    }
    const matched = match.regex.exec(url.pathname)
    sensitive = match.sensitive === true
    params = Object.fromEntries(match.keys.map((key, index) => [key, decodeURIComponent(matched[index + 1])]))
    query = Object.fromEntries(url.searchParams)
    body = !match.raw && ['POST', 'PUT', 'PATCH'].includes(req.method) ? await readJsonBody(req) : undefined
    actor = req.headers['x-agenttrace-actor'] === 'mcp' ? 'mcp' : 'user'
    tool = typeof req.headers['x-agenttrace-tool'] === 'string' ? req.headers['x-agenttrace-tool'] : null
    if (match.raw) {
      await match.handler({ req, res, url, params, query, body, actor })
      return
    }
    startedAt = Date.now()
    const data = await match.handler({ req, url, params, query, body, actor })
    send(res, 200, { ok: true, data })
    if (actor === 'mcp') {
      logMcpCall({ tool, method: req.method, pathname: url.pathname, params, query, body: sensitive ? undefined : body, status: 200, ok: true, durationMs: Date.now() - startedAt })
    }
  } catch (error) {
    const status = error instanceof AppError ? error.status : 500
    const code = error instanceof AppError ? error.code : 'INTERNAL_ERROR'
    const message = error instanceof AppError ? error.message : '守护进程内部错误'
    if (!(error instanceof AppError)) ctx.onError(error)
    if (!res.headersSent) send(res, status, { ok: false, error: { code, message, details: error?.details } })
    if (actor === 'mcp' && url) {
      logMcpCall({
        tool,
        method: req.method,
        pathname: url.pathname,
        params,
        query,
        body: sensitive ? undefined : body,
        status,
        ok: false,
        code,
        durationMs: Date.now() - startedAt,
      })
    }
  }
})

let sampler = monitor.startSampler(ctx)

server.listen(config.port, config.host, () => {
  console.log(`[agenttrace] ${SERVICE_NAME} ${SERVICE_VERSION} listening on http://${config.host}:${config.port}`)
  console.log(`[agenttrace] root=${config.root} apps=${config.appsDir} backups=${config.backupsDir}`)
  console.log(`[agenttrace] desktop=${config.desktopDir} metrics=${config.metricsIntervalMs}ms retention=${config.metricsRetentionHours}h`)
})

server.on('error', (error) => {
  console.error(`[agenttrace] 无法监听 ${config.host}:${config.port}：${error.message}`)
  process.exit(1)
})

let shuttingDown = false
async function shutdown(signal) {
  if (shuttingDown) return
  shuttingDown = true
  console.log(`[agenttrace] 收到 ${signal}，正在停止静态服务与托管进程…`)
  sampler.stop()
  events.close()
  for (const handle of ctx.statics.values()) await handle.close().catch(() => {})
  ctx.statics.clear()
  const pids = [...ctx.children.values()].map((child) => child.pid).filter(Boolean)
  if (pids.length > 0) await killTrees(pids).catch(() => {})
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 3000).unref()
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
