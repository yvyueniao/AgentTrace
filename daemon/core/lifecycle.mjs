import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { iconFileFor } from './appIcons.mjs'
import { ensureAppShortcutIcon } from './shortcutIcon.mjs'
import { AppError } from './errors.mjs'
import { isInside } from './fsx.mjs'
import { buildParamArgs, envFileFor, readEnvFile, validateParamValues } from './params.mjs'
import { psQuote, runPowerShell } from './powershell.mjs'
import { descendants, killTrees, matchCageProcesses, scanSystem } from './sysprobe.mjs'

const DAEMON_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
export const CLI_PATH = path.join(DAEMON_DIR, 'cli.mjs')
const SILENT_LAUNCH_VBS = path.join(DAEMON_DIR, 'scripts', 'silent-launch.vbs')
const WSCRIPT_PATH = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'wscript.exe')

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.map': 'application/json; charset=utf-8',
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function cageContext(config, cage, manifest) {
  return {
    cage,
    root: config.root,
    app: path.join(cage, 'app'),
    env: path.join(cage, 'env'),
    data: manifest?.dataDir ? manifest.dataDir : path.join(cage, 'data'),
    outputs: path.join(cage, 'outputs'),
    logs: path.join(cage, 'logs'),
    port: manifest?.port ? String(manifest.port) : '',
  }
}

// Tier 1 isolation: the manifest may point the program at data/ and outputs/ through env vars or arguments.
export function expandPlaceholders(value, context) {
  return String(value).replace(/\$\{(CAGE|ROOT|APP|ENV|DATA|OUTPUTS|LOGS|PORT)\}/g, (_, key) => context[key.toLowerCase()])
}

export function resolveLaunch(manifest, context, options = {}) {
  const launch = manifest.launch
  const cwd = path.resolve(context.cage, launch.cwd ?? 'app')
  let program = expandPlaceholders(launch.command, context)
  if (program === 'node' || program === 'node.exe') program = process.execPath
  else if (/[\\/]/.test(program)) program = path.resolve(context.cage, program)
  let args = (launch.args ?? []).map((arg) => expandPlaceholders(arg, context))
  if (process.platform === 'win32') {
    const base = path.basename(program).toLowerCase()
    if (base === 'npm' || base === 'npm.cmd' || base === 'npx' || base === 'npx.cmd' || base.endsWith('.cmd') || base.endsWith('.bat')) {
      const origProgram = program
      program = process.env.ComSpec || 'cmd.exe'
      args = ['/d', '/s', '/c', origProgram, ...args]
    }
  }
  const env = {
    ...process.env,
    PYTHONUNBUFFERED: '1',
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8',
    PIP_CACHE_DIR: path.join(context.env, 'pip-cache'),
    NPM_CONFIG_CACHE: path.join(context.env, 'npm-cache'),
  }
  for (const [key, value] of Object.entries(launch.env ?? {})) env[key] = expandPlaceholders(value, context)
  // 可调参数：普通参数走命令行与环境变量；密钥只从笼内 .env 注入，不灌整个文件。
  const params = manifest.params ?? []
  if (params.length > 0) {
    const values = validateParamValues(params, options.params ?? {})
    const built = buildParamArgs(params, values)
    args.push(...built.args)
    Object.assign(env, built.env)
    const secrets = params.filter((param) => param.type === 'secret')
    if (secrets.length > 0) {
      const stored = readEnvFile(envFileFor(context.cage))
      for (const param of secrets) {
        const value = stored.get(param.envKey)
        if (typeof value === 'string' && value !== '') env[param.envKey] = value
      }
    }
  }
  // 身份变量最后写入，参数与环境变量都不能覆盖。
  env.AGENTTRACE_APP_ID = manifest.id
  env.AGENTTRACE_CAGE = context.cage
  return { program, args, cwd, env }
}

export function logFileFor(ctx, app) {
  return path.join(ctx.registry.cageDir(app.id), 'logs', 'runtime.log')
}

function statSafe(target) {
  try {
    return fs.statSync(target)
  } catch {
    return null
  }
}

function serveStatic(root, index, req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' })
    res.end()
    return
  }
  let pathname
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname)
  } catch {
    res.writeHead(400)
    res.end('Bad Request')
    return
  }
  let target = path.resolve(root, `.${pathname.replace(/\\/g, '/')}`)
  if (!isInside(root, target)) {
    res.writeHead(403)
    res.end('Forbidden')
    return
  }
  let stat = statSafe(target)
  if (stat?.isDirectory()) {
    target = path.join(target, index)
    stat = statSafe(target)
  }
  if (!stat?.isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Not Found')
    return
  }
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(target).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': 'no-store',
  })
  if (req.method === 'HEAD') {
    res.end()
    return
  }
  fs.createReadStream(target).pipe(res)
}

const STATIC_ASSET_EXT = /\.(js|mjs|css|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|map|json|wasm)$/i

// A single-page front end serves its index for any path that is not a real file or missing static asset.
export function serveSite(root, index, req, res) {
  let pathname = '/'
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname)
  } catch {
    return serveStatic(root, index, req, res)
  }
  const target = path.resolve(root, `.${pathname.replace(/\\/g, '/')}`)
  if (isInside(root, target) && statSafe(target)?.isFile()) return serveStatic(root, index, req, res)
  if (STATIC_ASSET_EXT.test(pathname)) return serveStatic(root, index, req, res)
  req.url = '/' + index
  return serveStatic(root, index, req, res)
}

async function startStatic(ctx, app, source) {
  if (ctx.statics.has(app.id)) throw new AppError('ALREADY_RUNNING', `应用 ${app.id} 的静态服务已在运行`, 409)
  const cage = ctx.registry.cageDir(app.id)
  const context = cageContext(ctx.config, cage, app)
  const root = path.resolve(context.cage, app.static?.dir ?? 'app')
  if (!isInside(context.cage, root)) throw new AppError('INVALID_MANIFEST', 'static.dir 必须位于笼子内', 400)
  const index = app.static?.index ?? 'index.html'
  const server = http.createServer((req, res) => serveSite(root, index, req, res))
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const port = server.address().port
  ctx.statics.set(app.id, { server, port, close: () => new Promise((resolve) => server.close(() => resolve())) })
  const now = new Date().toISOString()
  const logFile = logFileFor(ctx, app)
  ctx.logs.append(app.id, logFile, `[agenttrace] ${now} static server listening on 127.0.0.1:${port} root=${root}\n`)
  ctx.runtime.set(app.id, {
    pid: null,
    processName: null,
    mode: 'managed',
    source,
    staticPort: port,
    startedAt: now,
    lastUsedAt: now,
    firstSeenExternalAt: null,
    exitedAt: null,
    lastError: null,
    lastExitCode: null,
    lastStopReason: null,
    logFile,
  })
  return { id: app.id, mode: 'managed', static: true, pid: null, ports: [port], url: `http://127.0.0.1:${port}/`, logFile, startedAt: now }
}

function spawnManaged(ctx, app, source) {
  const cage = ctx.registry.cageDir(app.id)
  const context = cageContext(ctx.config, cage, app)
  const { program, args, cwd, env } = resolveLaunch(app, context)
  const logFile = logFileFor(ctx, app)
  const child = spawn(program, args, {
    cwd,
    env,
    windowsHide: app.type !== 'portable_exe',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const now = new Date().toISOString()
  ctx.logs.append(app.id, logFile, `[agenttrace] ${now} start ${app.id} pid=${child.pid} program=${program} args=${JSON.stringify(args)}\n`)
  child.stdout.on('data', (chunk) => ctx.logs.append(app.id, logFile, chunk))
  child.stderr.on('data', (chunk) => ctx.logs.append(app.id, logFile, chunk))
  child.on('error', (error) => {
    ctx.logs.append(app.id, logFile, `[agenttrace] spawn error: ${error.message}\n`)
    ctx.children.delete(app.id)
    ctx.runtime.set(app.id, {
      pid: null,
      exitedAt: new Date().toISOString(),
      lastError: error.message,
      lastStopReason: 'spawn-error',
    })
  })
  child.on('exit', (code, signal) => {
    ctx.logs.append(app.id, logFile, `[agenttrace] ${new Date().toISOString()} exit code=${code} signal=${signal ?? 'none'}\n`)
    ctx.children.delete(app.id)
    const current = ctx.runtime.get(app.id)
    // A process we killed on purpose is not an abnormal exit, so its code is not recorded.
    if (current && current.pid === child.pid && !ctx.stopping?.has(app.id)) {
      ctx.runtime.set(app.id, {
        pid: null,
        exitedAt: new Date().toISOString(),
        lastExitCode: code,
        lastSignal: signal ?? null,
        lastStopReason: 'exit',
      })
    }
  })
  ctx.children.set(app.id, child)
  const entry = ctx.runtime.set(app.id, {
    pid: child.pid,
    processName: path.basename(program),
    mode: 'managed',
    source,
    staticPort: null,
    startedAt: now,
    lastUsedAt: now,
    firstSeenExternalAt: null,
    exitedAt: null,
    lastError: null,
    lastExitCode: null,
    lastStopReason: null,
    logFile,
  })
  return { child, entry }
}

export async function startApp(ctx, id, { source = 'api' } = {}) {
  const app = ctx.registry.get(id)
  if (app.type === 'static_web') return startStatic(ctx, app, source)
  const scan = await scanSystem({ full: false })
  const entry = ctx.runtime.get(id) ?? {}
  const cage = ctx.registry.cageDir(id)
  const matched = matchCageProcesses(scan, cage)
  if (entry.pid && scan.byPid.has(entry.pid)) {
    const proc = scan.byPid.get(entry.pid)
    if (!entry.processName || proc.name.toLowerCase() === String(entry.processName).toLowerCase()) {
      throw new AppError('ALREADY_RUNNING', `应用 ${id} 已在运行（运行编号 ${entry.pid}）`, 409)
    }
  }
  if (matched.all.length > 0) {
    throw new AppError('ALREADY_RUNNING', `检测到应用 ${id} 已在运行（外部启动，运行编号 ${matched.direct.join(', ')}），请先停止再启动`, 409)
  }
  const { child, entry: runtimeEntry } = spawnManaged(ctx, app, source)
  const ports = app.port ? [app.port] : []
  return {
    id,
    mode: 'managed',
    static: false,
    pid: child.pid,
    ports,
    url: app.port ? `http://127.0.0.1:${app.port}${app.openPath ?? '/'}` : null,
    logFile: runtimeEntry.logFile,
    startedAt: runtimeEntry.startedAt,
  }
}

// Stops every process tree that belongs to the cage, including instances the user started by hand.
export async function stopApp(ctx, id) {
  const app = ctx.registry.get(id)
  const cage = ctx.registry.cageDir(id)
  const scan = await scanSystem({ full: false })
  const entry = ctx.runtime.get(id) ?? {}
  const roots = new Set(matchCageProcesses(scan, cage).direct)
  if (entry.pid && scan.byPid.has(entry.pid)) {
    const proc = scan.byPid.get(entry.pid)
    if (!entry.processName || proc.name.toLowerCase() === String(entry.processName).toLowerCase()) roots.add(entry.pid)
  }
  const pids = descendants(scan, [...roots])
  ctx.stopping?.add(id)
  const killed = roots.size > 0 ? await killTrees([...roots]) : []
  const killedAt = Date.now()
  const handle = ctx.statics.get(id)
  if (handle) {
    await handle.close()
    ctx.statics.delete(id)
  }
  await sleep(400)
  const after = await scanSystem({ full: false, freshAfter: killedAt })
  let remaining = matchCageProcesses(after, cage).all
  if (remaining.length > 0) {
    await killTrees(remaining)
    await sleep(350)
    const retry = await scanSystem({ full: false, freshAfter: Date.now() })
    remaining = matchCageProcesses(retry, cage).all
  }
  const logFile = logFileFor(ctx, app)
  ctx.logs.append(
    id,
    logFile,
    `[agenttrace] ${new Date().toISOString()} stop requested roots=[${[...roots].join(', ')}] remaining=[${remaining.join(', ')}]\n`,
  )
  ctx.runtime.set(id, {
    pid: null,
    staticPort: null,
    firstSeenExternalAt: null,
    stoppedAt: new Date().toISOString(),
    lastError: null,
    lastExitCode: null,
    lastStopReason: 'user',
  })
  // The exit event of a killed child can land a moment later; keep the guard up briefly.
  setTimeout(() => ctx.stopping?.delete(id), 3000).unref()
  return { id, stoppedPids: pids, killed, staticClosed: Boolean(handle), remaining }
}

// One shot run for script type apps: output is captured, logged and returned with the exit code.
// options.params 只对这一次运行生效，不写回说明书。
export async function runOnce(ctx, id, { timeoutMs = 120000, params } = {}) {
  const app = ctx.registry.get(id)
  if (app.type !== 'script') throw new AppError('NOT_RUNNABLE', '只有 script 形态支持「运行一次」', 400)
  const cage = ctx.registry.cageDir(id)
  const context = cageContext(ctx.config, cage, app)
  const { program, args, cwd, env } = resolveLaunch(app, context, params === undefined ? {} : { params })
  const logFile = logFileFor(ctx, app)
  const startedAt = Date.now()
  const child = spawn(program, args, {
    cwd,
    env,
    windowsHide: app.type !== 'portable_exe',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const collected = []
  let collectedBytes = 0
  const capture = (chunk) => {
    ctx.logs.append(id, logFile, chunk)
    if (collectedBytes < 1024 * 1024) {
      collected.push(chunk)
      collectedBytes += chunk.length
    }
  }
  child.stdout.on('data', capture)
  child.stderr.on('data', capture)
  ctx.logs.append(id, logFile, `[agenttrace] ${new Date().toISOString()} run ${id} pid=${child.pid}\n`)
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    killTrees([child.pid]).catch(() => {})
  }, timeoutMs)
  const result = await new Promise((resolve) => {
    child.on('error', (error) => resolve({ code: null, signal: null, error: error.message }))
    child.on('exit', (code, signal) => resolve({ code, signal, error: null }))
  })
  clearTimeout(timer)
  const now = new Date().toISOString()
  ctx.logs.append(id, logFile, `[agenttrace] ${now} run finished code=${result.code} signal=${result.signal ?? 'none'}\n`)
  ctx.runtime.set(id, { lastUsedAt: now, lastExitCode: result.code, lastRunAt: now })
  return {
    id,
    exitCode: result.code,
    signal: result.signal,
    error: result.error,
    timedOut,
    durationMs: Date.now() - startedAt,
    output: Buffer.concat(collected).toString('utf8'),
    logFile,
  }
}

function safeName(value) {
  return String(value).replace(/[\\/:*?"<>|]/g, '_').trim() || 'app'
}

export function shortcutFile(config, app) {
  return path.join(config.desktopDir, `AgentTrace - ${safeName(app.name)}.lnk`)
}

// Windows .lnk writer shared by app shortcuts and the AgentTrace launcher.
// Every value travels through a single-quoted PowerShell literal, never through the command line.
export async function writeShortcut(file, { args, icon, description, silent = true }) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const useSilentVbs =
    process.platform === 'win32' && silent && fs.existsSync(WSCRIPT_PATH) && fs.existsSync(SILENT_LAUNCH_VBS)
  const targetPath = useSilentVbs ? WSCRIPT_PATH : process.execPath
  const shortcutArgs = useSilentVbs ? `//B //Nologo "${SILENT_LAUNCH_VBS}" "${process.execPath}" ${args}` : args
  const script = [
    '$ws = New-Object -ComObject WScript.Shell',
    `$s = $ws.CreateShortcut('${psQuote(file)}')`,
    `$s.TargetPath = '${psQuote(targetPath)}'`,
    `$s.Arguments = '${psQuote(shortcutArgs)}'`,
    `$s.WorkingDirectory = '${psQuote(DAEMON_DIR)}'`,
    `$s.IconLocation = '${psQuote(icon)}'`,
    `$s.Description = '${psQuote(description)}'`,
    '$s.WindowStyle = 7',
    '$s.Save()',
  ].join('\n')
  try {
    await runPowerShell(script, { timeoutMs: 20000 })
  } catch (error) {
    throw new AppError('SHORTCUT_WINDOWS_ONLY', `生成桌面快捷方式需要 Windows：${error.message}`, 501)
  }
  if (!fs.existsSync(file)) throw new AppError('SHORTCUT_FAILED', '桌面快捷方式生成失败', 500)
}

// The shortcut launches the CLI, which makes sure the daemon is up and then asks it to start the app,
// so logs and status are still owned by the daemon.
export async function createShortcut(ctx, id) {
  const app = ctx.registry.get(id)
  const file = shortcutFile(ctx.config, app)
  const cage = ctx.registry.cageDir(id)
  let icon = await ensureAppShortcutIcon({ cage, app })
  if (!icon) icon = app.type === 'portable_exe' ? path.resolve(cage, app.launch.command) : process.execPath
  const args = `"${CLI_PATH}" start "${app.id}" --root "${ctx.config.root}" --port ${ctx.config.port}`
  await writeShortcut(file, { args, icon, description: `由 AgentTrace 托管启动：${app.name}` })
  return { id, file, target: process.execPath, args }
}

export function removeShortcut(config, app) {
  const file = shortcutFile(config, app)
  const existed = fs.existsSync(file)
  if (existed) fs.rmSync(file, { force: true })
  return { id: app.id, file, removed: existed }
}
