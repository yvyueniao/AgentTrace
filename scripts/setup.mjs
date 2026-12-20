#!/usr/bin/env node
import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { openWhenReady } from '../daemon/core/launch.mjs'
import { loadConfig } from '../daemon/core/paths.mjs'
import { inspectSkillTargets, installSkillToTargets } from '../daemon/core/skillInstall.mjs'

const execFileAsync = promisify(execFile)
const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CLI_PATH = path.join(ROOT_DIR, 'daemon', 'cli.mjs')
const WEB_DIST_INDEX = path.join(ROOT_DIR, 'web', 'dist', 'index.html')

function parseArgs(argv) {
  const flags = {}
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (!token.startsWith('--')) continue
    const key = token.slice(2)
    const next = argv[index + 1]
    if (next === undefined || next.startsWith('--')) {
      flags[key] = true
    } else {
      flags[key] = next
      index += 1
    }
  }
  return flags
}

function runNode(scriptPath, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath, ...args], {
      cwd: ROOT_DIR,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let out = ''
    let err = ''
    child.stdout.on('data', (chunk) => {
      out += chunk
    })
    child.stderr.on('data', (chunk) => {
      err += chunk
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve(out.trim())
      else reject(new Error((err || out || `退出码 ${code}`).trim()))
    })
  })
}

async function copyToClipboard(text) {
  if (process.platform !== 'win32') return false
  const b64 = Buffer.from(text, 'utf8').toString('base64')
  const script =
    '[System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($env:AGENTTRACE_CLIP_B64)) | Set-Clipboard'
  try {
    await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
      timeout: 15000,
      env: { ...process.env, AGENTTRACE_CLIP_B64: b64 },
    })
    return true
  } catch {
    return false
  }
}

async function askConfirm(promptText, defaultYes = true) {
  if (!process.stdin.isTTY) return defaultYes
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  try {
    const answer = (await rl.question(promptText)).trim().toLowerCase()
    if (!answer) return defaultYes
    return answer === 'y' || answer === 'yes'
  } finally {
    rl.close()
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function normalizedPath(value) {
  const resolved = path.resolve(String(value))
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

// 探测端口上的服务身份：free（连不上）/ foreign（被别的程序占用）/ agenttrace（当前或旧版守护进程）。
async function probeDaemon(timeoutMs = 1500) {
  let response
  try {
    response = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(timeoutMs) })
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') return { state: 'foreign', reason: '端口有程序占用但没有响应健康检查' }
    return { state: 'free' }
  }
  const payload = await response.json().catch(() => null)
  if (!payload || typeof payload !== 'object') return { state: 'foreign', reason: '响应不是 JSON' }
  const health = payload.data && typeof payload.data === 'object' ? payload.data : payload
  if (health.service !== 'agenttrace-daemon') return { state: 'foreign', reason: '服务标识不是 AgentTrace' }
  return { state: 'agenttrace', health }
}

async function inspectProcess(pid) {
  if (process.platform !== 'win32') return null
  const script = `[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $p = Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}" | Select-Object Name, CommandLine; if ($p) { $p | ConvertTo-Json -Compress }`
  try {
    const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
      timeout: 15000,
      encoding: 'utf8',
    })
    const raw = String(stdout ?? '').trim()
    if (raw === '') return null
    const parsed = JSON.parse(raw)
    return { name: String(parsed.Name ?? ''), commandLine: String(parsed.CommandLine ?? '') }
  } catch {
    return null
  }
}

// 结束前再核对一次：进程名必须是 node.exe、命令行含 http-server.mjs，且当前 /api/health 的 pid 与刚才完全一致。
async function verifyDaemonProcess(pid) {
  const probe = await probeDaemon(1200)
  if (probe.state !== 'agenttrace' || Number(probe.health.pid) !== Number(pid)) return false
  const proc = await inspectProcess(pid)
  if (!proc) return false
  if (!/^node(\.exe)?$/i.test(proc.name.trim())) return false
  if (!proc.commandLine.toLowerCase().includes('http-server.mjs')) return false
  return true
}

async function stopDaemonAndWait(pid) {
  try {
    await execFileAsync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 20000 })
  } catch {
    /* 进程可能刚好自己退出，下面用健康检查确认 */
  }
  const deadline = Date.now() + 8000
  while (Date.now() < deadline) {
    const probe = await probeDaemon(800)
    if (probe.state !== 'agenttrace') return true
    await sleep(300)
  }
  return false
}

// 启动前核对端口上的旧进程：是旧版本或来自其他安装目录时，先让用户确认，再按进程身份校验后结束它。
async function checkExistingDaemon() {
  const probe = await probeDaemon(1500)
  if (probe.state === 'free') return
  if (probe.state === 'foreign') {
    console.log(`检测到端口 ${config.port} 已被其他程序占用（不是 AgentTrace），继续安装会启动失败。`)
    console.log(`请先关闭占用 ${config.port} 端口的程序，或换一个端口运行，例如：node scripts/setup.mjs --port ${config.port + 1}`)
    process.exit(1)
  }
  const pid = Number(probe.health.pid)
  let statusResponse = null
  try {
    statusResponse = await fetch(`${base}/api/skill/status`, { signal: AbortSignal.timeout(1500) })
  } catch {
    statusResponse = null
  }
  const statusPayload = statusResponse ? await statusResponse.json().catch(() => null) : null
  const oldVersion = !statusResponse || statusResponse.status === 404 || !statusPayload || statusPayload.ok !== true

  let serverPath = null
  try {
    const response = await fetch(`${base}/api/mcp/config`, { signal: AbortSignal.timeout(1500) })
    const payload = await response.json().catch(() => null)
    if (payload?.ok === true && typeof payload.data?.serverPath === 'string') serverPath = payload.data.serverPath
  } catch {
    serverPath = null
  }
  const expectedServerPath = path.join(ROOT_DIR, 'mcp', 'server.mjs')
  const otherInstall = !serverPath || normalizedPath(serverPath) !== normalizedPath(expectedServerPath)
  if (!oldVersion && !otherInstall) return

  const dir = serverPath ? path.dirname(serverPath) : '未知（旧版本未提供安装路径）'
  console.log(`检测到另一个 AgentTrace 正在运行（运行编号 ${pid}，目录 ${dir}）。继续安装需要先结束它；结束它会同时停止它托管的正在运行的软件。`)
  if (!Number.isInteger(pid) || pid <= 0) {
    console.log('无法确认这个进程就是那个旧版 AgentTrace，请手动关闭后重试。')
    process.exit(1)
  }
  let agreed = autoYes
  if (!agreed) {
    if (!process.stdin.isTTY) {
      console.log('当前不是交互式终端，无法向你确认是否结束它；为避免误杀进程已中止。')
      console.log('请先手动关闭正在运行的 AgentTrace，或加 --yes 参数重新运行（例如：node scripts/setup.mjs --yes）。')
      process.exit(1)
    }
    agreed = await askConfirm('是否结束它并继续安装？[y/N] ', false)
  }
  if (!agreed) {
    console.log('已取消：没有结束正在运行的 AgentTrace，安装中止。')
    process.exit(1)
  }
  if (!(await verifyDaemonProcess(pid))) {
    console.log('无法确认这个进程就是那个旧版 AgentTrace，请手动关闭后重试。')
    process.exit(1)
  }
  console.log(`正在结束旧的 AgentTrace（运行编号 ${pid}）…`)
  if (!(await stopDaemonAndWait(pid))) {
    console.log('旧版 AgentTrace 没能在 8 秒内退出，请手动关闭后重试。')
    process.exit(1)
  }
  console.log('旧版 AgentTrace 已结束，继续安装当前版本。')
}

const flags = parseArgs(process.argv.slice(2))
const autoYes = Boolean(flags.yes || flags.y)
const noOpen = Boolean(flags['no-open'])
const skipSkill = Boolean(flags['skip-skill'])
const skipShortcut = Boolean(flags['skip-shortcut'])
const noClip = Boolean(flags['no-clip'])

const env = { ...process.env }
if (typeof flags.root === 'string') env.AGENTTRACE_ROOT = flags.root
if (typeof flags.port === 'string') env.AGENTTRACE_PORT = flags.port
const config = loadConfig(env)
const base = `http://127.0.0.1:${config.port}`

async function call(method, urlPath, body) {
  const response = await fetch(base + urlPath, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000),
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok || payload.ok === false) {
    throw new Error(payload?.error?.message ?? `HTTP ${response.status}`)
  }
  return payload.data
}

async function main() {
  console.log('\n=== AgentTrace 一键安装与启动 ===\n')

  const major = Number(process.versions.node.split('.')[0])
  if (!Number.isFinite(major) || major < 20) {
    throw new Error(`需要 Node.js 20 及以上版本，当前为 v${process.versions.node}`)
  }
  console.log(`[1/6] 运行环境检查通过：Node.js v${process.versions.node}`)

  if (!fs.existsSync(WEB_DIST_INDEX)) {
    console.log('[2/6] 未找到构建好的界面（web/dist），正在为你构建一次…')
    const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm'
    await execFileAsync(npmCmd, ['--prefix', path.join(ROOT_DIR, 'web'), 'run', 'build'], {
      cwd: ROOT_DIR,
      windowsHide: true,
    })
  } else {
    console.log('[2/6] 管理界面已就绪（免编译模式）')
  }

  await checkExistingDaemon()
  console.log(`[3/6] 正在启动本机后台服务（http://127.0.0.1:${config.port}）…`)
  await runNode(CLI_PATH, ['ensure'], env)

  if (skipShortcut) {
    console.log('[4/6] 已跳过桌面启动快捷方式（--skip-shortcut）')
  } else {
    console.log('[4/6] 正在生成桌面启动快捷方式…')
    try {
      const shortcut = await call('POST', '/api/desktop/shortcut', {})
      console.log(`      已生成：${shortcut.file}`)
    } catch (error) {
      console.log(`      跳过桌面快捷方式：${error.message}`)
    }
  }

  if (skipSkill) {
    console.log('[5/6] 已跳过装机技能安装（--skip-skill）')
  } else {
    const snapshot = inspectSkillTargets()
    const detected = snapshot.targets.filter((item) => item.detected)
    const names = detected.length > 0 ? detected.map((item) => item.label).join('、') : '通用技能目录（.agents）'
    const agree = autoYes ? true : await askConfirm(`[5/6] 检测到 ${names}，是否一键安装装机技能？[Y/n] `)
    if (agree) {
      const result = installSkillToTargets()
      console.log(`      已安装到：${result.installed.map((item) => item.label).join('、')}`)
    } else {
      console.log('      已跳过，之后可随时在「设置 → 连接 AI 助手」里一键安装')
    }
  }

  console.log('[6/6] 正在准备 TRAE / AI 助手接入配置…')
  const mcp = await call('GET', '/api/mcp/config')
  const jsonText = JSON.stringify(mcp.config, null, 2)
  const copied = noClip ? false : await copyToClipboard(jsonText)

  console.log('\n----------------------------------------')
  console.log('AgentTrace 已准备就绪！')
  console.log(`管理界面：${base}/#/apps`)
  console.log(`数据目录：${config.root}`)
  if (copied) {
    console.log('\n下一步只需两下鼠标把 AI 助手接进来：')
    console.log('  1. 打开 TRAE → 设置 → MCP（MCP 配置已自动复制到你的剪贴板）')
    console.log('  2. 粘贴并保存即可；也可以随时在 AgentTrace「设置 → 连接 AI 助手」重新复制')
  } else {
    console.log('\n请把下面这段 JSON 粘进 TRAE → 设置 → MCP：')
    console.log(jsonText)
  }
  console.log('----------------------------------------\n')

  if (!noOpen) {
    console.log('正在用默认浏览器打开 AgentTrace 管理界面…')
    await openWhenReady(`${base}/#/apps`)
  }
}

main().catch((error) => {
  console.error(`\n[安装失败] ${error.message}`)
  process.exit(1)
})
