#!/usr/bin/env node
// Deterministic install CLI for AgentTrace. It only talks to the local daemon REST API,
// so an external agent (TRAE / Codex / Claude) and the desktop UI share one install engine.
//
//   node daemon/scripts/agenttrace-install.mjs preflight --type web_service --source D:/tools/demo
//   node daemon/scripts/agenttrace-install.mjs scaffold  --id demo --type web_service --source D:/tools/demo
//   node daemon/scripts/agenttrace-install.mjs deps      --id demo
//   node daemon/scripts/agenttrace-install.mjs finalize  --id demo --shortcut
//   node daemon/scripts/agenttrace-install.mjs run       --payload request.json
//
// Every command prints one JSON object on stdout. Exit code 0 means success, 1 means the
// phase failed (the JSON carries the reason, exit code and log tail), 2 means bad usage.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadConfig } from '../core/paths.mjs'

const DAEMON_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SERVER_PATH = path.join(DAEMON_DIR, 'http-server.mjs')

const USAGE = `用法：agenttrace-install.mjs <command> [options]

命令：
  preflight   环境预检 + 安全初筛 + 端口分配
  scaffold    建标准化笼子并把程序放进 app/
  deps        安装确定性依赖（npm install / pip install -r requirements.txt）
  finalize    真机试跑验收 + 写说明书（失败自动回滚）
  rollback    手动回滚一个半成品笼子
  sessions    查看进行中的安装会话
  run         依次执行 preflight → scaffold → deps → finalize

选项：
  --payload <file|->     JSON 请求体（文件路径，或 - 表示标准输入）
  --json '<json>'        内联 JSON 请求体
  --id <app-id>          应用 id（小写字母、数字、. _ -）
  --type <form>          web_service / static_web / script / portable_exe
  --name <name>          显示名称
  --source <path|url>    来源：本地目录、zip 压缩包或 Git 仓库地址
  --source-kind <kind>   local / zip / git（默认按路径特征推断）
  --port <n>             web_service 的端口（默认自动分配空闲端口）
  --accept-risk          已知悉红色安全风险并继续
  --shortcut             finalize 通过后生成桌面托管快捷方式
  --no-rollback          依赖安装失败时不自动回滚（默认回滚）
  --root <dir>           AgentTrace 根目录（默认 D:\\AgentTrace）
  --daemon-port <n>      守护进程端口（默认 4399）
  --quiet                输出紧凑 JSON`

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
const command = positional[0]

function usageError(message) {
  process.stderr.write(`[agenttrace-install] ${message}\n${USAGE}\n`)
  process.exit(2)
}

if (!command || flags.help === true) usageError('缺少命令')

const env = { ...process.env }
if (typeof flags.root === 'string') env.AGENTTRACE_ROOT = flags.root
if (typeof flags['daemon-port'] === 'string') env.AGENTTRACE_PORT = flags['daemon-port']
const config = loadConfig(env)
const base = `http://127.0.0.1:${config.port}`

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function print(value) {
  process.stdout.write(`${flags.quiet ? JSON.stringify(value) : JSON.stringify(value, null, 2)}\n`)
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
  throw new Error(`守护进程未能在 ${base} 启动`)
}

// Never throws on a business failure: the envelope is returned so the caller can print it.
async function request(method, urlPath, body) {
  let response
  try {
    response = await fetch(base + urlPath, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(900000),
    })
  } catch (error) {
    return { ok: false, status: 0, error: { code: 'DAEMON_UNREACHABLE', message: error.message } }
  }
  const payload = await response.json().catch(() => null)
  if (!payload) return { ok: false, status: response.status, error: { code: 'BAD_RESPONSE', message: '响应不是 JSON' } }
  if (!response.ok || payload.ok === false) {
    return { ok: false, status: response.status, error: payload.error ?? { code: 'HTTP_ERROR', message: `HTTP ${response.status}` } }
  }
  return { ok: true, status: response.status, data: payload.data }
}

function readPayload() {
  if (typeof flags.payload === 'string') {
    const text = flags.payload === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(flags.payload, 'utf8')
    return JSON.parse(text)
  }
  if (typeof flags.json === 'string') return JSON.parse(flags.json)
  return {}
}

function inferSourceKind(value) {
  if (typeof flags['source-kind'] === 'string') return flags['source-kind']
  if (/^(https?:\/\/|git@)/i.test(value)) return 'git'
  if (/\.zip$/i.test(value)) return 'zip'
  return 'local'
}

function applyFlags(payload) {
  if (typeof flags.id === 'string') payload.id = flags.id
  if (typeof flags.type === 'string') payload.type = flags.type
  if (typeof flags.name === 'string') payload.name = flags.name
  if (typeof flags.port === 'string') payload.port = Number(flags.port)
  if (typeof flags.source === 'string') {
    const kind = inferSourceKind(flags.source)
    payload.source = kind === 'git' ? { kind, url: flags.source } : { kind, path: flags.source }
  }
  if (flags['accept-risk'] === true) payload.acceptRisk = true
  if (flags.shortcut === true) payload.shortcut = true
  if (flags['no-rollback'] === true) payload.rollbackOnFailure = false
  return payload
}

async function runAll(payload) {
  const report = { ok: false, base, phases: {} }
  const preflight = await request('POST', '/api/install/preflight', payload)
  report.phases.preflight = preflight
  if (!preflight.ok || preflight.data?.ok === false) {
    report.stoppedAt = 'preflight'
    return report
  }
  if (preflight.data.security?.level === 'red' && payload.acceptRisk !== true) {
    report.stoppedAt = 'security-red'
    report.hint = '静态安全初筛为红色：先把命中文件白话讲给用户，取得明确同意后加 --accept-risk 重跑'
    return report
  }
  const scaffold = await request('POST', '/api/install/scaffold', payload)
  report.phases.scaffold = scaffold
  if (!scaffold.ok) {
    report.stoppedAt = 'scaffold'
    return report
  }
  const deps = await request('POST', '/api/install/deps', { id: payload.id, rollbackOnFailure: payload.rollbackOnFailure })
  report.phases.deps = deps
  if (!deps.ok) {
    report.stoppedAt = 'install_deps'
    return report
  }
  const finalize = await request('POST', '/api/install/finalize', {
    id: payload.id,
    shortcut: payload.shortcut === true,
    manifest: payload.manifest,
    envKeyNames: payload.envKeyNames,
    dataPaths: payload.dataPaths,
    outputPaths: payload.outputPaths,
    externalPaths: payload.externalPaths,
    params: payload.params,
  })
  report.phases.finalize = finalize
  if (!finalize.ok) {
    report.stoppedAt = 'finalize'
    return report
  }
  report.ok = true
  report.handover = finalize.data.handover
  return report
}

const PHASES = {
  preflight: ['POST', '/api/install/preflight'],
  scaffold: ['POST', '/api/install/scaffold'],
  deps: ['POST', '/api/install/deps'],
  finalize: ['POST', '/api/install/finalize'],
  rollback: ['POST', '/api/install/rollback'],
  sessions: ['GET', '/api/install/sessions'],
}

try {
  const daemonStarted = await ensureDaemon()
  if (command === 'run') {
    const report = await runAll(applyFlags(readPayload()))
    report.daemonStarted = daemonStarted
    print(report)
    process.exit(report.ok ? 0 : 1)
  }
  const phase = PHASES[command]
  if (!phase) usageError(`未知命令：${command}`)
  const payload = phase[0] === 'GET' ? undefined : applyFlags(readPayload())
  const result = await request(phase[0], phase[1], payload)
  // preflight may politely refuse a form: that is a failure for the caller, not a crash.
  const refused = result.ok && result.data?.ok === false
  print(refused ? { ...result, ok: false, error: result.data.rejected ?? { code: 'REJECTED', message: '未通过预检' } } : result)
  process.exit(result.ok && !refused ? 0 : 1)
} catch (error) {
  print({ ok: false, error: { code: error.code ?? 'ERROR', message: error.message } })
  process.exit(1)
}
