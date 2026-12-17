#!/usr/bin/env node
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadConfig } from './core/paths.mjs'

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

const env = { ...process.env }
if (typeof flags.root === 'string') env.AGENTTRACE_ROOT = flags.root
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
  const child = spawn(process.execPath, [SERVER_PATH], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: { ...env, AGENTTRACE_PORT: String(config.port) },
  })
  child.unref()
  for (let attempt = 0; attempt < 40; attempt += 1) {
    await sleep(250)
    if (await isHealthy()) return true
  }
  throw new Error(`守护进程未能在 http://127.0.0.1:${config.port} 启动`)
}

function print(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`)
}

try {
  if (command === 'health') {
    print(await call('GET', '/api/health'))
  } else if (command === 'ensure') {
    const started = await ensureDaemon()
    print({ started, base })
  } else if (command === 'start') {
    if (!target) throw new Error('用法：cli.mjs start <app-id>')
    const started = await ensureDaemon()
    print({ daemonStarted: started, ...(await call('POST', `/api/apps/${target}/start`, { source: flags.source ?? 'cli' })) })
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
    throw new Error(`未知命令：${command}（可用：health / ensure / start / stop / status / shortcut / checkup / uninstall）`)
  }
} catch (error) {
  process.stderr.write(`[agenttrace-cli] ${error.code ?? 'ERROR'}：${error.message}\n`)
  process.exit(1)
}
