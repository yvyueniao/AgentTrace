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
