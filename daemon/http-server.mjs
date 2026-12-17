import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { AppError } from './core/errors.mjs'
import { registerInstallerRoutes } from './core/installer.mjs'
import { isInside, readJson, writeJsonAtomic } from './core/fsx.mjs'
import { ensureLayout, loadConfig, MANIFEST_FILE, SERVICE_NAME, SERVICE_VERSION } from './core/paths.mjs'
import { LogManager, logFiles, tailFile } from './core/logs.mjs'
import * as lifecycle from './core/lifecycle.mjs'
import * as monitor from './core/monitor.mjs'
import { Registry } from './core/registry.mjs'
import { RuntimeStore } from './core/runtime.mjs'
import { killTrees } from './core/sysprobe.mjs'
import { uninstall } from './core/uninstaller.mjs'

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

// Extension slots reserved for the next steps. Nothing here fakes a result:
// an empty slot answers 501 so a caller can tell "not wired yet" from "failed".
const EXTENSION_SLOTS = ['installer', 'policyGuard', 'sse', 'systemLog']
const extensions = Object.fromEntries(EXTENSION_SLOTS.map((name) => [name, null]))

export function registerExtension(name, implementation) {
  if (!EXTENSION_SLOTS.includes(name)) throw new Error(`未知扩展槽：${name}`)
  extensions[name] = implementation
}

async function runPolicyGuard(action, payload) {
  const guard = extensions.policyGuard
  if (!guard) return
  const verdict = await guard({ action, payload })
  if (verdict && verdict.allow === false) {
    throw new AppError('POLICY_DENIED', verdict.reason ?? '操作被策略拦截', 403, verdict.details)
  }
}

function notReady(slot) {
  return () => {
    throw new AppError('EXTENSION_NOT_READY', `扩展槽 ${slot} 尚未接入`, 501)
  }
}

const routes = []

function route(method, pattern, handler) {
  const keys = []
  let source = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&')
  source = source.replace(/:([A-Za-z]+)/g, (_, key) => {
    keys.push(key)
    return '([^/]+)'
  })
  source = source.replace(/\*/g, '.*')
  routes.push({ method, regex: new RegExp(`^${source}$`), keys, handler })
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

route('POST', '/api/apps', async ({ body }) => {
  await runPolicyGuard('app.create', body)
  const app = ctx.registry.create(body)
  return { app, cage: ctx.registry.cageDir(app.id) }
})

route('GET', '/api/apps/:id', ({ params, query }) =>
  monitor.detailApp(ctx, params.id, {
    hours: query.hours ? Number(query.hours) : undefined,
    fresh: query.fresh === '1' || query.fresh === 'true',
  }),
)

route('PUT', '/api/apps/:id', async ({ params, body }) => {
  await runPolicyGuard('app.update', body)
  return { app: ctx.registry.update(params.id, body) }
})

route('POST', '/api/apps/:id/start', async ({ params, body }) => {
  await runPolicyGuard('app.start', body)
  return lifecycle.startApp(ctx, params.id, { source: body?.source ?? 'api' })
})

route('POST', '/api/apps/:id/stop', async ({ params, body }) => {
  await runPolicyGuard('app.stop', body)
  return lifecycle.stopApp(ctx, params.id)
})

route('POST', '/api/apps/:id/run', async ({ params, body }) => {
  await runPolicyGuard('app.run', body)
  return lifecycle.runOnce(ctx, params.id, { timeoutMs: body?.timeoutMs })
})

route('GET', '/api/apps/:id/logs', ({ params, query }) => {
  const app = ctx.registry.get(params.id)
  const file = lifecycle.logFileFor(ctx, app)
  const limit = Math.min(2000, Math.max(1, Number(query.tail ?? 200)))
  const files = logFiles(file).map((item) => ({ file: item, lines: tailFile(item, limit) }))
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
  const hours = query.hours ? Number(query.hours) : config.metricsRetentionHours
  return { id: app.id, file: monitor.metricsFile(ctx, app), hours, points: monitor.readMetrics(ctx, app, { hours }) }
})

route('POST', '/api/apps/:id/shortcut', async ({ params, body }) => {
  await runPolicyGuard('app.shortcut', body)
  return lifecycle.createShortcut(ctx, params.id)
})

route('DELETE', '/api/apps/:id/shortcut', ({ params }) => {
  const app = ctx.registry.get(params.id)
  return lifecycle.removeShortcut(ctx.config, app)
})

route('POST', '/api/apps/:id/uninstall', async ({ params, body }) => {
  await runPolicyGuard('app.uninstall', body)
  return uninstall(ctx, params.id, {
    keepData: Boolean(body?.keepData),
    deleteExternalPaths: body?.deleteExternalPaths ?? [],
  })
})

route('POST', '/api/checkup', ({ body, query }) => monitor.runCheckup(ctx, { id: body?.id ?? query.id }))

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

route('PUT', '/api/config', async ({ body }) => {
  await runPolicyGuard('config.update', body)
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

  const fileValues = readJson(ctx.config.configFile) ?? {}
  writeJsonAtomic(ctx.config.configFile, { ...fileValues, ...updates })

  // Hot reload: every module reads ctx.config and ctx.registry on each call.
  const previous = ctx.config
  ctx.config = loadConfig(process.env)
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
})

// The installer slot is wired: the deterministic install engine owns /api/install/*.
registerExtension('installer', {
  register: (register) => registerInstallerRoutes(ctx, register, runPolicyGuard),
})
extensions.installer.register(route)

// Reserved routes for the next steps.
route('GET', '/api/events', notReady('sse'))
route('ALL', '/api/system/logs*', notReady('systemLog'))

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

const server = http.createServer(async (req, res) => {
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
    const url = new URL(req.url, `http://${req.headers.host}`)
    const match = routes.find((item) => (item.method === req.method || item.method === 'ALL') && item.regex.test(url.pathname))
    if (!match) {
      send(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: '接口不存在' } })
      return
    }
    const matched = match.regex.exec(url.pathname)
    const params = Object.fromEntries(match.keys.map((key, index) => [key, decodeURIComponent(matched[index + 1])]))
    const query = Object.fromEntries(url.searchParams)
    const body = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await readJsonBody(req) : undefined
    const data = await match.handler({ req, url, params, query, body })
    send(res, 200, { ok: true, data })
  } catch (error) {
    const status = error instanceof AppError ? error.status : 500
    const code = error instanceof AppError ? error.code : 'INTERNAL_ERROR'
    const message = error instanceof AppError ? error.message : '守护进程内部错误'
    if (!(error instanceof AppError)) ctx.onError(error)
    send(res, status, { ok: false, error: { code, message, details: error?.details } })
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
  for (const handle of ctx.statics.values()) await handle.close().catch(() => {})
  ctx.statics.clear()
  const pids = [...ctx.children.values()].map((child) => child.pid).filter(Boolean)
  if (pids.length > 0) await killTrees(pids).catch(() => {})
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 3000).unref()
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
