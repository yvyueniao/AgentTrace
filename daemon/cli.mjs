#!/usr/bin/env node
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadConfig } from './core/paths.mjs'
import { openBrowser, openWhenReady } from './core/launch.mjs'

const DAEMON_DIR = path.dirname(fileURLToPath(import.meta.url))
const SERVER_PATH = path.join(DAEMON_DIR, 'http-server.mjs')

function parseArgs(argv) {
  const flags = {}
  const positional = []
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (!token.startsWith('--')) {
      positional.push(token)
      continue
    }
    const key = token.slice(2)
    const next = argv[index + 1]
    if (next === undefined || next.startsWith('--')) {
      flags[key] = true
    } else {
      flags[key] = next
      index += 1
    }
  }
  return { flags, positional }
}

const { flags, positional } = parseArgs(process.argv.slice(2))
const command = positional[0] ?? 'status'
const target = positional[1]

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

const env = { ...process.env }
if (typeof flags.root === 'string') env.AGENTTRACE_ROOT = flags.root
if (typeof flags.port === 'string') env.AGENTTRACE_PORT = flags.port
const config = loadConfig(env)
const base = `http://127.0.0.1:${config.port}`

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function call(method, urlPath, body) {
  const response = await fetch(base + urlPath, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000),
  })
  const payload = await response.json().catch(() => ({ ok: false, error: { code: 'BAD_RESPONSE', message: '响应不是 JSON' } }))
  if (!response.ok || payload.ok === false) {
    const error = new Error(payload?.error?.message ?? `HTTP ${response.status}`)
    error.code = payload?.error?.code ?? 'HTTP_ERROR'
    throw error
  }
  return payload.data
}

async function isHealthy() {
  try {
    const response = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1500) })
    return response.ok
  } catch {
    return false
  }
}

async function ensureDaemon() {
  if (await isHealthy()) return false
  const bootLog = path.join(os.tmpdir(), `agenttrace-daemon-boot-${config.port}.log`)
  let errFd = null
  try {
    errFd = fs.openSync(bootLog, 'w')
  } catch {
    errFd = null
  }
  let exited = null
  const child = spawn(process.execPath, [SERVER_PATH], {
    detached: true,
    stdio: ['ignore', 'ignore', errFd ?? 'ignore'],
    windowsHide: true,
    env: { ...env, AGENTTRACE_PORT: String(config.port) },
  })
  if (errFd !== null) {
    try {
      fs.closeSync(errFd)
    } catch {
      /* ignore */
    }
  }
  child.on('exit', (code, signal) => {
    exited = { code, signal }
  })
  child.unref()
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (exited) break
    await sleep(250)
    if (await isHealthy()) {
      try {
        fs.rmSync(bootLog, { force: true })
      } catch {
        /* ignore */
      }
      return true
    }
  }
  let detail = ''
  try {
    const lines = fs
      .readFileSync(bootLog, 'utf8')
      .split(/\r?\n/)
      .filter((line) => line.trim() !== '')
      .slice(-12)
    if (lines.length > 0) detail = `\n${lines.join('\n')}`
  } catch {
    /* ignore */
  }
  const reason = exited ? `进程已提前退出（退出码 ${exited.code ?? exited.signal}）` : '等待超时'
  throw new Error(`后台服务没能在 http://127.0.0.1:${config.port} 启动（${reason}）${detail}`)
}

function print(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`)
}

// Double-clicking a hosted shortcut for a web tool or a static site waits until the page
// answers, then opens it in the default browser. Already running means it opens right away.
async function openHome(result, name, { timeoutMs = 25000, shouldAbort, fallbackUrl } = {}) {
  if (!result?.url) return { opened: false, reason: 'no-url' }
  if (flags['no-open']) return { opened: false, reason: 'skipped', url: result.url }
  const outcome = await openWhenReady(result.url, { timeoutMs, shouldAbort })
  if (!outcome.opened) {
    process.stderr.write(
      `[agenttrace-cli] 「${name}」已经发起启动，但未能在预期时间内打开首页。请到 AgentTrace 的「我的软件」里打开它的运行日志查看原因。\n`,
    )
    if (fallbackUrl) {
      const fb = await openBrowser(fallbackUrl)
      return { ...outcome, fallbackOpened: fb.ok }
    }
  }
  return outcome
}

try {
  if (command === 'health') {
    print(await call('GET', '/api/health'))
  } else if (command === 'ensure') {
    const started = await ensureDaemon()
    print({ started, base })
  } else if (command === 'launch') {
    // The AgentTrace launcher shortcut: make sure the background service is up, then open the console home page.
    const daemonStarted = await ensureDaemon()
    const home = `${base}/#/apps`
    const page = await fetch(base + '/', { signal: AbortSignal.timeout(5000) }).catch(() => null)
    if (!page?.ok) throw new Error('管理界面还没有构建，请先在 web 目录执行 npm run build')
    const outcome = await openWhenReady(home, { timeoutMs: 20000 })
    print({ daemonStarted, home, ...outcome })
  } else if (command === 'start') {
    if (!target) throw new Error('用法：cli.mjs start <app-id>')
    const started = await ensureDaemon()
    let startedApp = null
    try {
      startedApp = await call('POST', `/api/apps/${target}/start`, { source: flags.source ?? 'cli' })
    } catch (error) {
      // Already running: no second process is started, the page that already answers is simply opened.
      if (error.code !== 'ALREADY_RUNNING') throw error
    }
    const app = await call('GET', `/api/apps/${target}`)
    const launchUrl = startedApp?.url ?? app.url ?? app.expectedUrl ?? null
    let probeCount = 0
    const shouldAbort =
      launchUrl && app.type === 'web_service'
        ? async () => {
            probeCount += 1
            if (probeCount % 3 !== 0) return false
            try {
              const latest = await call('GET', `/api/apps/${target}`)
              return latest.status === 'error' || (!latest.running && latest.lastExitCode !== null)
            } catch {
              return false
            }
          }
        : undefined
    const opened = await openHome({ url: launchUrl }, app.name, {
      timeoutMs: 25000,
      shouldAbort,
      fallbackUrl: `${base}/#/apps`,
    })
    print({ daemonStarted: started, alreadyRunning: startedApp === null, ...(startedApp ?? {}), url: launchUrl, opened })
  } else if (command === 'stop') {
    if (!target) throw new Error('用法：cli.mjs stop <app-id>')
    print(await call('POST', `/api/apps/${target}/stop`))
  } else if (command === 'status') {
    print(target ? await call('GET', `/api/apps/${target}`) : await call('GET', '/api/apps'))
  } else if (command === 'shortcut') {
    if (!target) throw new Error('用法：cli.mjs shortcut <app-id>')
    print(await call('POST', `/api/apps/${target}/shortcut`))
  } else if (command === 'checkup') {
    print(await call('POST', '/api/checkup', target ? { id: target } : {}))
  } else if (command === 'uninstall') {
    if (!target) throw new Error('用法：cli.mjs uninstall <app-id> [--keep-data]')
    print(await call('POST', `/api/apps/${target}/uninstall`, { keepData: Boolean(flags['keep-data']) }))
  } else {
    throw new Error(`未知命令：${command}（可用：health / ensure / launch / start / stop / status / shortcut / checkup / uninstall）`)
  }
} catch (error) {
  process.stderr.write(`[agenttrace-cli] ${error.code ?? 'ERROR'}：${error.message}\n`)
  process.exit(1)
}
