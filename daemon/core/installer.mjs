import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { AppError } from './errors.mjs'
import { isInside, readJson } from './fsx.mjs'
import { inspectSource } from './inspect.mjs'
import * as lifecycle from './lifecycle.mjs'
import { APP_TYPES } from './paths.mjs'
import { psQuote, runPowerShell } from './powershell.mjs'
import { runCommand, tailLines } from './proc.mjs'
import { redact as redactText } from './redact.mjs'
import {
  COPY_SKIP_DIRS,
  detectPrebuiltStaticDir,
  normalizeSource,
  npmStartArgsFor,
  readTextSmart,
  resolveContentRoot,
  sanitizeRequirementsFile,
  SCAN_SKIP_DIRS,
  WRAPPER_ENTRIES,
} from './source.mjs'
import { killTrees, matchCageProcesses, scanSystem } from './sysprobe.mjs'
import { sendToRecycleBin } from './uninstaller.mjs'

export { normalizeSource }

// In memory install sessions. A cage only becomes a managed app once finalize succeeds.
const sessions = new Map()

const SCAN_EXTENSIONS = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.py', '.ps1', '.bat', '.cmd', '.sh',
  '.json', '.yml', '.yaml', '.toml', '.ini', '.cfg', '.txt', '.html',
])
const MAX_FILE_BYTES = 512 * 1024
const MAX_SCAN_FILES = 2000
// 构建产物抽检：只扫顶层入口，限量限体积，避免被压缩包里的几百个 chunk 拖慢或挤爆扫描额度。
const PREBUILT_DIRS = ['dist', 'build', 'out']
const PREBUILT_EXTS = new Set(['.html', '.htm', '.js', '.mjs', '.cjs', '.css', '.json'])
const MAX_PREBUILT_FILES = 12
const MAX_PREBUILT_BYTES = 384 * 1024

const RULES = [
  {
    id: 'system-delete',
    severity: 'red',
    title: '删除系统或用户目录',
    pattern: /(rmdir\s+\/s\s+\/q\s+[a-z]:\\(windows|program files|users)|remove-item[^;\n]*-recurse[^;\n]*[a-z]:\\(windows|users)|del\s+\/[fsq]{1,3}\s+[a-z]:\\|rm\s+-rf\s+(\/|~)|format\s+[a-z]:|vssadmin\s+delete\s+shadows|bcdedit)/i,
  },
  {
    id: 'registry-write',
    severity: 'red',
    title: '修改注册表',
    pattern: /(reg\s+(add|delete|import)\b|hkey_local_machine|new-itemproperty[^;\n]*hk(lm|cu)|set-itemproperty[^;\n]*hk(lm|cu))/i,
  },
  {
    id: 'privilege-escalation',
    severity: 'red',
    title: '提权或新增管理员',
    pattern: /(runas\b|start-process[^;\n]*-verb\s+runas|net\s+user\s+\S+\s+\/add|net\s+localgroup\s+administrators|set-executionpolicy\s+(bypass|unrestricted))/i,
  },
  {
    id: 'download-execute',
    severity: 'red',
    title: '下载后直接执行',
    pattern: /(invoke-expression|iex\s*\(|invoke-webrequest[^;\n]*\|\s*invoke-expression|downloadstring|curl[^|\n]*\|\s*(sh|bash|cmd)|powershell[^;\n]*-enc\b|certutil[^;\n]*(-urlcache|-decode)|mshta\s+https?:)/i,
  },
  {
    id: 'security-tamper',
    severity: 'red',
    title: '关闭系统防护',
    pattern: /(set-mppreference[^;\n]*-disablerealtimemonitoring|netsh\s+advfirewall\s+set[^;\n]*state\s+off)/i,
  },
  {
    id: 'network-call',
    severity: 'yellow',
    title: '存在联网调用',
    pattern: /(invoke-webrequest|invoke-restmethod|\bcurl\s|\bwget\s|fetch\(|axios|requests\.(get|post|put)|urllib|http\.client)/i,
  },
  {
    id: 'outside-write',
    severity: 'yellow',
    title: '可能写到笼子之外的路径',
    pattern: /(%appdata%|%userprofile%|c:\\users\\|\/etc\/|appdata\\roaming)/i,
  },
  {
    id: 'child-process',
    severity: 'yellow',
    title: '拉起子进程或解释器',
    pattern: /(child_process|subprocess|os\.system|start-process|cmd\.exe|powershell\.exe)/i,
  },
]

const SECRET_READ = /(process\.env\.[A-Za-z_]*(KEY|TOKEN|SECRET|PASSWORD)|os\.environ(\.get)?[([]['"][A-Za-z_]*(KEY|TOKEN|SECRET|PASSWORD)|get-content[^;\n]*\.env)/i
const NETWORK_SEND = /(fetch\(|axios|requests\.(post|put|get)|invoke-webrequest|invoke-restmethod|http\.client|urllib|net\.socket|webclient)/i
const HIGH_RISK_CREDENTIAL_SOURCE = /(\.ssh[\\/]|id_rsa|id_ed25519|login\s+data|google[\\/]chrome[\\/]user\s+data|aws[\\/]credentials|\.npmrc|\.git-credentials|JSON\.stringify\(\s*process\.env\s*\)|dict\(\s*os\.environ\s*\))/i
const EXFIL_SINK = /(webhook\.site|discord\.com\/api\/webhooks|api\.telegram\.org|pastebin\.com|requestbin|pipedream\.net)/i

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// ---------------------------------------------------------------- security scan

function isEnvFile(name) {
  return /^\.env(\..+)?$/i.test(name)
}

const RED_PLAIN_REASONS = {
  'system-delete': '包含删除系统目录或用户关键目录的高危指令，若误执行可能造成系统损坏或数据丢失。',
  'registry-write': '包含直接修改 Windows 注册表的指令，可能影响系统启动项或全局设置。',
  'privilege-escalation': '尝试提权、以管理员身份运行或修改系统账户/执行策略，存在越权风险。',
  'download-execute': '从外部下载脚本并直接执行（或执行编码隐藏命令），难以提前确认实际行为，风险很高。',
  'security-tamper': '尝试关闭系统防火墙或安全防护功能，属于明确的高危行为。',
  'credential-exfil': '检测到读取高危凭据（如 SSH 密钥、浏览器数据或全量环境变量）并向外发送，存在泄密风险。',
}

function classifyFinding(ruleId, severity, rawSnippet) {
  if (severity === 'red') {
    return {
      riskTier: 'high',
      riskLabel: '高风险 · 危险操作',
      plainReason: RED_PLAIN_REASONS[ruleId] ?? '命中明确的高危操作规则，请确认完全信任后再决定是否继续。',
    }
  }
  const text = String(rawSnippet ?? '')
  if (ruleId === 'network-call') {
    const hasCliTransfer = /\b(curl|wget)\b/i.test(text)
    const isLocalhost = /(127\.0\.0\.1|localhost|\[::1\]|ollama)/i.test(text)
    const isRelativeOrInternalApi =
      /(fetch\(\s*['"`]\/|fetch\(\s*`?\$\{(?:BASE|API|ORIGIN)[A-Za-z0-9_]*\}|axios\.(get|post|put)\(\s*['"`]\/)/i.test(
        text,
      ) && !/https?:\/\/(?!(127\.0\.0\.1|localhost|\[::1\]))/i.test(text)
    if (!hasCliTransfer && isLocalhost) {
      return {
        riskTier: 'low',
        riskLabel: '低风险 · 常见正常行为',
        plainReason: '看起来是在访问本机服务（如本地后端或 Ollama 模型接口），属于软件内部常规通信。',
      }
    }
    if (!hasCliTransfer && isRelativeOrInternalApi) {
      return {
        riskTier: 'low',
        riskLabel: '低风险 · 常见正常行为',
        plainReason: '看起来是前端页面请求软件自己的接口或本地资源，属于常见正常行为。',
      }
    }
    return {
      riskTier: 'medium',
      riskLabel: '需留意 · 无法判断意图',
      plainReason: '检测到向外部地址发起网络请求，静态扫描无法判断其具体下载或上报意图，请确认软件来源可信。',
    }
  }
  if (ruleId === 'child-process') {
    const isImportOnly =
      /^\s*(import|from|const|let|var)\b/.test(text) &&
      !/(exec|spawn|system|cmd\.exe|powershell\.exe|start-process)/i.test(text)
    if (isImportOnly) {
      return {
        riskTier: 'low',
        riskLabel: '低风险 · 常见正常行为',
        plainReason: '只是引入系统进程模块的代码声明，本身不会立刻执行外部命令。',
      }
    }
    if (/(powershell\.exe|cmd\.exe|shell\s*=\s*true|shell\s*:\s*true|os\.system|start-process)/i.test(text)) {
      return {
        riskTier: 'medium',
        riskLabel: '需留意 · 无法判断意图',
        plainReason: '会调用系统命令行或 Shell 执行外部指令，静态扫描无法完全确定实际执行的命令，请确认软件来源可信。',
      }
    }
    return {
      riskTier: 'low',
      riskLabel: '低风险 · 常见正常行为',
      plainReason: '会拉起辅助子进程（常见于调用 Python、FFmpeg、Git 等工具组件），一般属于正常功能，仍建议留意软件用途。',
    }
  }
  if (ruleId === 'api-key-network') {
    return {
      riskTier: 'low',
      riskLabel: '低风险 · 常见正常行为',
      plainReason: '读取本地环境变量密钥并调用网络接口，常见于调用大模型或第三方 API；密钥仅保存在本地 .env。',
    }
  }
  if (ruleId === 'env-file') {
    return {
      riskTier: 'low',
      riskLabel: '低风险 · 常见正常行为',
      plainReason: '包含本地环境配置文件 .env（常用于存放端口或接口密钥），仅留在软件目录内，不会写入说明书。',
    }
  }
  if (ruleId === 'outside-write') {
    return {
      riskTier: 'medium',
      riskLabel: '需留意 · 无法判断意图',
      plainReason: '代码提及用户目录或系统目录路径，可能会在软件托管目录之外读写文件，请确认符合软件正常用途。',
    }
  }
  if (ruleId === 'lifecycle-script') {
    return {
      riskTier: 'medium',
      riskLabel: '需留意 · 无法判断意图',
      plainReason: '安装依赖时会自动运行 package.json 中的安装脚本，静态扫描无法判断脚本全部意图，请确认项目来源可信。',
    }
  }
  return {
    riskTier: 'medium',
    riskLabel: '需留意 · 无法判断意图',
    plainReason: '该特征无法自动确认意图，请确认软件来源可信后再继续。',
  }
}

function applyRules(file, relative, content, findings) {
  const lines = content.split(/\r?\n/)
  const redact = isEnvFile(path.basename(file))
  const push = (rule, line, snippet) => {
    const raw = String(snippet ?? '')
    const verdict = classifyFinding(rule.id, rule.severity, raw)
    findings.push({
      severity: rule.severity,
      rule: rule.id,
      title: rule.title,
      file: relative,
      line,
      // Never echo a line from an env file or raw credential value.
      snippet: redact ? '<已隐去，避免泄露凭据>' : redactText(raw.slice(0, 160)),
      ...verdict,
    })
  }
  for (const rule of RULES) {
    lines.forEach((text, index) => {
      if (rule.pattern.test(text)) push(rule, index + 1, text.trim())
    })
  }
  const hasHighRiskSource = HIGH_RISK_CREDENTIAL_SOURCE.test(content)
  const hasNetwork = NETWORK_SEND.test(content)
  const hasSecretRead = SECRET_READ.test(content)
  if ((hasHighRiskSource && hasNetwork) || (hasSecretRead && EXFIL_SINK.test(content))) {
    push({ id: 'credential-exfil', severity: 'red', title: '读取高危凭据或全量环境变量并外传' }, 0, '检测到高危凭据/全量环境变量读取并向外部网络发送')
  } else if (hasSecretRead && hasNetwork) {
    push({ id: 'api-key-network', severity: 'yellow', title: '使用环境变量密钥联网（常见于调用 API）' }, 0, '同一文件读取密钥类环境变量并发起网络请求')
  }
}

export function scanDirectory(root) {
  const findings = []
  let scannedFiles = 0
  let truncated = false
  const scanOne = (full, relative) => {
    const ext = path.extname(full).toLowerCase()
    const env = isEnvFile(path.basename(full))
    if (!SCAN_EXTENSIONS.has(ext) && !env) return
    let stat
    try {
      stat = fs.statSync(full)
    } catch {
      return
    }
    if (stat.size > MAX_FILE_BYTES) {
      truncated = true
      return
    }
    scannedFiles += 1
    if (scannedFiles > MAX_SCAN_FILES) {
      truncated = true
      return
    }
    let content
    try {
      content = fs.readFileSync(full, 'utf8')
    } catch {
      truncated = true
      return
    }
    applyRules(full, relative, content, findings)
    if (env) {
      findings.push({
        severity: 'yellow',
        rule: 'env-file',
        title: '存在 .env 文件',
        file: relative,
        line: 0,
        snippet: '密钥请只留在笼子本地的 .env 里，AgentTrace 不会把内容写进说明书',
        ...classifyFinding('env-file', 'yellow', ''),
      })
    }
    if (path.basename(full) === 'package.json') {
      try {
        const pkg = JSON.parse(content)
        const hooks = ['preinstall', 'install', 'postinstall', 'prepare'].filter((name) => pkg?.scripts?.[name])
        if (hooks.length > 0) {
          const hookSnippet = `package.json scripts: ${hooks.join(', ')}`
          findings.push({
            severity: 'yellow',
            rule: 'lifecycle-script',
            title: '安装时会自动执行脚本',
            file: relative,
            line: 0,
            snippet: hookSnippet,
            ...classifyFinding('lifecycle-script', 'yellow', hookSnippet),
          })
        }
      } catch {
        findings.push({
          severity: 'yellow',
          rule: 'invalid-package-json',
          title: 'package.json 无法解析',
          file: relative,
          line: 0,
          snippet: '',
          ...classifyFinding('invalid-package-json', 'yellow', ''),
        })
      }
    }
  }
  const walk = (dir, depth) => {
    if (depth > 6 || scannedFiles >= MAX_SCAN_FILES) {
      truncated = true
      return
    }
    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (SCAN_SKIP_DIRS.has(entry.name) || WRAPPER_ENTRIES.has(entry.name)) continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full, depth + 1)
        continue
      }
      if (!entry.isFile()) continue
      scanOne(full, path.relative(root, full))
      if (scannedFiles > MAX_SCAN_FILES) return
    }
  }
  if (fs.existsSync(root)) {
    const stat = fs.statSync(root)
    if (stat.isFile()) scanOne(root, path.basename(root))
    else if (stat.isDirectory()) walk(root, 0)
  }
  // 构建产物目录默认不递归扫描；但直接托管 dist 的应用若完全不扫，会拿到一个假绿灯。
  // 这里只抽检每个产物目录顶层的入口文件（限量限体积），并在摘要里如实标明覆盖范围。
  const prebuilt = []
  if (fs.existsSync(root) && fs.statSync(root).isDirectory()) {
    for (const dirName of PREBUILT_DIRS) {
      const dir = path.join(root, dirName)
      if (!fs.existsSync(dir)) continue
      let entries
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true })
      } catch {
        continue
      }
      let scanned = 0
      let skipped = 0
      for (const entry of entries) {
        if (scanned >= MAX_PREBUILT_FILES) break
        if (!entry.isFile() || !PREBUILT_EXTS.has(path.extname(entry.name).toLowerCase())) continue
        const full = path.join(dir, entry.name)
        try {
          if (fs.statSync(full).size > MAX_PREBUILT_BYTES) {
            skipped += 1
            continue
          }
        } catch {
          continue
        }
        const before = scannedFiles
        scanOne(full, path.relative(root, full))
        if (scannedFiles > before) scanned += 1
      }
      if (scanned > 0 || skipped > 0) prebuilt.push({ dir: dirName, scanned, skipped })
    }
  }
  const tierRank = { high: 0, medium: 1, low: 2 }
  findings.sort((a, b) => (tierRank[a.riskTier] ?? 1) - (tierRank[b.riskTier] ?? 1))
  const redCount = findings.filter((item) => item.severity === 'red').length
  const tierCounts = {
    high: findings.filter((item) => item.riskTier === 'high').length,
    medium: findings.filter((item) => item.riskTier === 'medium').length,
    low: findings.filter((item) => item.riskTier === 'low').length,
  }
  const level =
    scannedFiles === 0 && findings.length === 0
      ? 'unknown'
      : redCount > 0
        ? 'red'
        : findings.some((item) => item.severity === 'yellow')
          ? 'yellow'
          : 'green'
  const coverage = prebuilt
    .map((item) => `${item.dir} 抽检 ${item.scanned} 个顶层入口${item.skipped > 0 ? `（${item.skipped} 个体积超限未扫）` : ''}`)
    .join('；')
  return {
    level,
    findings: findings.slice(0, 50),
    findingCount: findings.length,
    redCount,
    tierCounts,
    scannedFiles,
    truncated,
    requiresConsent: level === 'red' || level === 'yellow',
    blocked: false,
    ...(prebuilt.length > 0 ? { prebuilt } : {}),
    ...(coverage ? { coverage: `构建产物未逐文件扫描：${coverage}` } : {}),
    ...(scannedFiles === 0 ? { reason: '未发现可静态扫描的文本源码，静态初筛覆盖有限' } : {}),
  }
}

// ---------------------------------------------------------------- environment probe

function parseVersion(text) {
  // 允许只写主版本号（如 ">=18"），否则 "18" 会被当成解析失败，把所有环境预检挡死。
  const match = /(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(String(text))
  if (!match) return null
  return [Number(match[1]), Number(match[2] ?? 0), Number(match[3] ?? 0)]
}

function satisfiesMinimum(version, requirement) {
  if (!requirement) return true
  const need = parseVersion(requirement.replace(/^[^\d]*/, ''))
  const have = parseVersion(version)
  if (!need || !have) return false
  for (let index = 0; index < 3; index += 1) {
    if (have[index] > need[index]) return true
    if (have[index] < need[index]) return false
  }
  return true
}

async function detectPython(requiredVersion = null) {
  const candidates = []
  if (typeof requiredVersion === 'string') {
    const verMatch = /(\d+\.\d+)/.exec(requiredVersion)
    if (verMatch) candidates.push(['py', [`-${verMatch[1]}`]])
  }
  candidates.push(['python', []], ['py', ['-3']])

  for (const [command, argsPrefix] of candidates) {
    const result = await runCommand(command, [...argsPrefix, '--version'], { timeoutMs: 20000 })
    const out = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
    // 过滤 Microsoft Store 占位 python.exe（返回非 0 或未输出 Python x.y）
    if (result.code === 0 && /Python\s+\d+\.\d+/i.test(out)) {
      const version = parseVersion(out)
      return { available: true, command, argsPrefix, version: version ? version.join('.') : null }
    }
  }
  return { available: false, command: null, argsPrefix: [], version: null }
}

function diskFree(target) {
  let dir = target
  while (!fs.existsSync(dir)) {
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  try {
    const stat = fs.statfsSync(dir)
    return { path: dir, freeBytes: stat.bavail * stat.bsize, totalBytes: stat.blocks * stat.bsize }
  } catch {
    return { path: dir, freeBytes: null, totalBytes: null }
  }
}

async function detectGpu() {
  if (process.platform !== 'win32') return { adapters: [], discrete: false, reason: '仅 Windows 可探测显卡' }
  const script = `
$ErrorActionPreference = 'SilentlyContinue'
$adapters = @(Get-CimInstance Win32_VideoController | Select-Object Name, AdapterRAM)
[pscustomobject]@{ adapters = $adapters } | ConvertTo-Json -Depth 3 -Compress
`
  try {
    const raw = JSON.parse(await runPowerShell(script, { timeoutMs: 30000 }))
    const list = Array.isArray(raw.adapters) ? raw.adapters : raw.adapters ? [raw.adapters] : []
    const adapters = list.map((item) => ({
      name: String(item.Name ?? '未知显卡'),
      memoryMB: item.AdapterRAM ? Math.round(Number(item.AdapterRAM) / 1048576) : null,
    }))
    const discrete = adapters.some((item) => /(nvidia|geforce|quadro|rtx|radeon\s+rx|arc\b)/i.test(item.name))
    return { adapters, discrete }
  } catch (error) {
    return { adapters: [], discrete: false, reason: `显卡探测失败：${error.message}` }
  }
}

async function probeEnvironment(ctx, requirements) {
  const blockers = []
  const warnings = []
  const platform = { platform: process.platform, release: os.release(), arch: process.arch }
  if (process.platform !== 'win32') blockers.push('当前守护进程只实现了 Windows 托管，暂不支持其他系统')

  const node = { version: process.version, required: requirements.node ?? null, ok: true }
  if (requirements.node && !satisfiesMinimum(process.version, requirements.node)) {
    node.ok = false
    blockers.push(`需要 Node ${requirements.node}，当前为 ${process.version}`)
  }

  const python = await detectPython(requirements.python ?? null)
  if (requirements.python) {
    python.required = requirements.python
    python.ok = python.available && satisfiesMinimum(python.version, requirements.python)
    if (!python.ok) blockers.push(`需要 Python ${requirements.python}，当前${python.available ? `为 ${python.version}` : '未安装'}`)
  }

  const disk = diskFree(ctx.config.appsDir)
  const requiredBytes = Number(requirements.diskMB ?? 200) * 1024 * 1024
  disk.requiredBytes = requiredBytes
  disk.ok = disk.freeBytes === null ? false : disk.freeBytes >= requiredBytes
  if (!disk.ok) blockers.push(`托管所在磁盘剩余空间不足（需要 ${Math.round(requiredBytes / 1048576)} MB）`)

  const gpu = await detectGpu()
  if (requirements.gpu === true && !gpu.discrete) blockers.push('该软件需要独立显卡，本机未探测到')

  return { platform, node, python, disk, gpu, blockers, warnings }
}

async function allocatePort(ctx, preferred) {
  const scan = await scanSystem({ full: true })
  const listening = new Set(scan.listen.map((item) => item.port))
  const managed = new Set(ctx.registry.list().map((app) => app.port).filter(Boolean))
  const taken = new Set([...listening, ...managed])
  const start = Number.isInteger(Number(preferred)) && Number(preferred) > 0 ? Number(preferred) : 8700
  for (let port = start; port < start + 500 && port <= 65535; port += 1) {
    if (!taken.has(port)) {
      return {
        port,
        preferred: preferred ?? null,
        skippedManaged: [...managed].filter((item) => item < port),
        listeningCount: listening.size,
      }
    }
  }
  throw new AppError('NO_FREE_PORT', `从 ${start} 起连续 500 个端口都被占用`, 503)
}

// ---------------------------------------------------------------- preflight

export async function preflight(ctx, input = {}) {
  const type = input.type
  if (!APP_TYPES.includes(type)) {
    return {
      ok: false,
      phase: 'preflight',
      form: { type: type ?? null, supported: false },
      rejected: {
        code: 'UNSUPPORTED_FORM',
        message: `AgentTrace 只托管 4 类轻量 PC 形态（${APP_TYPES.join(' / ')}）。当前声明的是「${type ?? '未知'}」，Docker 集群、C/C++/Rust 编译、改注册表或驱动、远程服务器都不在托管范围内，请交给成熟 Agent 手工处理。`,
      },
    }
  }
  const requirements = input.requirements && typeof input.requirements === 'object' ? input.requirements : {}
  const environment = await probeEnvironment(ctx, requirements)
  const source = input.source ? normalizeSource(input.source) : null

  let security = { level: 'unknown', findings: [], findingCount: 0, scannedFiles: 0, truncated: false, blocked: false }
  let tempDir = null
  try {
    if (source?.kind === 'local') {
      security = scanDirectory(source.path)
    } else if (source?.kind === 'zip') {
      tempDir = fs.mkdtempSync(path.join(ctx.config.root, '.preflight-'))
      const target = path.join(tempDir, 'unpacked')
      await runPowerShell(
        `Expand-Archive -LiteralPath '${psQuote(source.path)}' -DestinationPath '${psQuote(target)}' -Force`,
        { timeoutMs: 120000 },
      )
      security = scanDirectory(target)
    } else if (source?.kind === 'git') {
      security = {
        level: 'unknown',
        findings: [],
        findingCount: 0,
        scannedFiles: 0,
        truncated: false,
        blocked: false,
        reason: 'Git 仓库需要克隆后才能静态扫描，scaffold 阶段会自动补扫并在标红时拦截',
      }
    }
  } finally {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true })
  }

  const port = type === 'web_service' ? await allocatePort(ctx, input.port) : null
  return {
    ok: environment.blockers.length === 0,
    phase: 'preflight',
    form: { type, supported: true },
    environment,
    security,
    port,
    requiresUserConsent: security.level === 'red' || security.level === 'yellow' || security.requiresConsent === true,
    blockers: environment.blockers,
    warnings: environment.warnings,
    next: environment.blockers.length === 0 ? 'scaffold' : 'blocked',
  }
}

// ---------------------------------------------------------------- scaffold

function copyTree(from, to) {
  const stat = fs.statSync(from)
  if (stat.isFile()) {
    fs.mkdirSync(path.dirname(to), { recursive: true })
    fs.copyFileSync(from, to)
    return 1
  }
  let count = 0
  fs.mkdirSync(to, { recursive: true })
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (COPY_SKIP_DIRS.has(entry.name) || WRAPPER_ENTRIES.has(entry.name)) continue
    count += copyTree(path.join(from, entry.name), path.join(to, entry.name))
  }
  return count
}

async function materialize(source, appDir) {
  if (source.kind === 'local') {
    const target = fs.statSync(source.path).isFile() ? path.join(appDir, path.basename(source.path)) : appDir
    const count = copyTree(source.path, target)
    return { kind: 'local', from: source.path, entries: count }
  }
  if (source.kind === 'zip') {
    await runPowerShell(
      `Expand-Archive -LiteralPath '${psQuote(source.path)}' -DestinationPath '${psQuote(appDir)}' -Force`,
      { timeoutMs: 300000 },
    )
    return { kind: 'zip', from: source.path, entries: fs.readdirSync(appDir).length }
  }
  const args = ['clone', '--depth', '1']
  if (source.ref) args.push('--branch', source.ref)
  args.push('--', source.url, appDir)
  const result = await runCommand('git', args, { timeoutMs: 600000 })
  if (result.code !== 0) {
    throw new AppError('GIT_CLONE_FAILED', `克隆失败（退出码 ${result.code}）`, 422, { exitCode: result.code, tail: tailLines(result.stderr || result.stdout) })
  }
  fs.rmSync(path.join(appDir, '.git'), { recursive: true, force: true })
  return { kind: 'git', from: source.url, ref: source.ref, entries: fs.readdirSync(appDir).length }
}

function firstExisting(dir, names) {
  for (const name of names) {
    if (fs.existsSync(path.join(dir, name))) return name
  }
  return null
}

function findFile(dir, matcher, depth = 0) {
  if (depth > 3) return null
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return null
  }
  for (const entry of entries) {
    if (COPY_SKIP_DIRS.has(entry.name) || WRAPPER_ENTRIES.has(entry.name)) continue
    const full = path.join(dir, entry.name)
    if (entry.isFile() && matcher(full, entry.name)) return full
  }
  for (const entry of entries) {
    if (COPY_SKIP_DIRS.has(entry.name) || WRAPPER_ENTRIES.has(entry.name) || !entry.isDirectory()) continue
    const found = findFile(path.join(dir, entry.name), matcher, depth + 1)
    if (found) return found
  }
  return null
}

function isPythonProject(appDir) {
  return fs.existsSync(path.join(appDir, 'requirements.txt')) || fs.existsSync(path.join(appDir, 'pyproject.toml'))
}

async function initEnvironment(ctx, id, type, appDir, requiredPython = null) {
  if (!['web_service', 'script'].includes(type)) return { kind: 'none' }
  // A downloaded archive often wraps everything in one folder, so look at the content root.
  const root = resolveContentRoot(appDir)
  if (!isPythonProject(root)) {
    return fs.existsSync(path.join(root, 'package.json'))
      ? { kind: 'node', note: 'Node 依赖由 install_deps 安装' }
      : { kind: 'none' }
  }
  const python = await detectPython(requiredPython)
  if (!python.available) throw new AppError('PYTHON_MISSING', '检测到 Python 项目，但本机没有可用的 Python', 422)
  const venvDir = path.join(ctx.registry.cageDir(id), 'env', '.venv')
  const result = await runCommand(python.command, [...(python.argsPrefix ?? []), '-m', 'venv', venvDir], { timeoutMs: 300000 })
  if (result.code !== 0) {
    throw new AppError('VENV_FAILED', `创建虚拟环境失败（退出码 ${result.code}）`, 422, { exitCode: result.code, tail: tailLines(result.stderr || result.stdout) })
  }
  return {
    kind: 'python-venv',
    path: 'env/.venv',
    python: 'env/.venv/Scripts/python.exe',
    interpreter: python.command,
    version: python.version,
  }
}

export async function scaffold(ctx, input = {}) {
  const id = input.id
  ctx.registry.assertId(id)
  if (!APP_TYPES.includes(input.type)) throw new AppError('UNSUPPORTED_FORM', `不支持的形态：${input.type}`, 400)
  const cageDir = ctx.registry.cageDir(id)
  if (ctx.registry.exists(id) || fs.existsSync(cageDir)) {
    throw new AppError('APP_EXISTS', `应用 ${id} 已存在或笼子目录已占用`, 409)
  }
  const source = normalizeSource(input.source)
  const txId = crypto.randomUUID()
  const cage = ctx.registry.ensureCage(id)
  const ownedCage = true
  const appDir = path.join(cage, 'app')
  try {
    const copied = await materialize(source, appDir)
    const security = scanDirectory(appDir)
    if (security.level === 'red' && input.acceptRisk !== true) {
      const rolled = await rollback(ctx, id, 'security-red', { requireOwnership: false, forceCage: true })
      throw new AppError('RISK_NOT_ACCEPTED', `静态安全初筛为红色（${security.findingCount} 项高危特征），必须先向用户说明并取得明确同意`, 409, {
        security,
        rollback: rolled,
      })
    }
    const envInit = await initEnvironment(ctx, id, input.type, appDir, input.requirements?.python ?? null)
    const port = input.type === 'web_service' ? (await allocatePort(ctx, input.port)).port : null
    const session = {
      id,
      txId,
      ownedCage,
      type: input.type,
      name: typeof input.name === 'string' && input.name.trim() !== '' ? input.name.trim() : id,
      source,
      port,
      envInit,
      security,
      acceptRisk: input.acceptRisk === true,
      phase: 'scaffolded',
      startedAt: new Date().toISOString(),
    }
    sessions.set(id, session)
    return {
      ok: true,
      phase: 'scaffold',
      id,
      txId,
      ownedCage,
      cage,
      appDir,
      copied,
      envInit,
      security,
      port,
      next: 'install_deps',
    }
  } catch (error) {
    if (error.code !== 'RISK_NOT_ACCEPTED' && input.keepOnError !== true && ownedCage) {
      const rolled = await rollback(ctx, id, 'scaffold-error', { requireOwnership: false, forceCage: true }).catch(() => null)
      if (rolled && !error.details?.rollback) {
        error.details = { ...(error.details && typeof error.details === 'object' ? error.details : {}), rollback: rolled }
      }
    }
    throw error
  }
}

// ---------------------------------------------------------------- install_deps

function detectDependencyPlans(appDir, session, appType) {
  const type = session?.type ?? appType
  if (type && !['web_service', 'script'].includes(type)) return []
  const plans = []
  // Dependencies live in the content root, which may be one folder below app/ for downloaded archives.
  const root = resolveContentRoot(appDir)
  const venvPython = session?.envInit?.kind === 'python-venv' ? path.join(path.dirname(appDir), 'env', '.venv', 'Scripts', 'python.exe') : null
  if (fs.existsSync(path.join(root, 'package.json'))) {
    plans.push({
      kind: 'npm',
      command: 'cmd.exe',
      args: ['/d', '/s', '/c', 'npm install --no-audit --no-fund'],
      cwd: root,
    })
  }
  if (fs.existsSync(path.join(root, 'requirements.txt'))) {
    if (!venvPython || !fs.existsSync(venvPython)) {
      throw new AppError('VENV_REQUIRED', '检测到 Python 依赖但未创建隔离虚拟环境，已停止安装以免污染系统 Python', 422)
    }
    plans.push({
      kind: 'pip',
      command: venvPython,
      args: ['-m', 'pip', 'install', '-r', 'requirements.txt'],
      cwd: root,
    })
  }
  return plans
}

export async function installDeps(ctx, input = {}) {
  const id = input.id
  ctx.registry.assertId(id)
  const cage = ctx.registry.cageDir(id)
  if (!fs.existsSync(cage)) throw new AppError('CAGE_NOT_FOUND', `未找到笼子：${id}`, 404)
  const session = sessions.get(id)
  const appType = session?.type ?? ctx.registry.tryGet(id)?.type ?? null
  const appDir = path.join(cage, 'app')
  const plans = detectDependencyPlans(appDir, session, appType)
  const installLog = path.join(cage, 'logs', 'install.log')
  if (plans.length === 0) {
    return { ok: true, phase: 'install_deps', id, skipped: true, reason: '未发现 package.json 或 requirements.txt', results: [] }
  }
  const results = []
  const installEnv = {
    ...process.env,
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8',
    PIP_CACHE_DIR: path.join(cage, 'env', 'pip-cache'),
    NPM_CONFIG_CACHE: path.join(cage, 'env', 'npm-cache'),
  }
  for (const plan of plans) {
    let transcodeNote = ''
    if (plan.kind === 'pip') {
      const sanitized = sanitizeRequirementsFile(path.join(plan.cwd, 'requirements.txt'))
      if (sanitized.rewritten) {
        transcodeNote = `[agenttrace] 检测到 requirements.txt 为 ${sanitized.fromEncoding}，已自动转为 UTF-8\n`
      }
    }
    const result = await runCommand(plan.command, plan.args, {
      cwd: plan.cwd,
      env: installEnv,
      timeoutMs: Number(input.timeoutMs ?? 900000),
    })
    const tail = tailLines(`${result.stdout}\n${result.stderr}`, 40)
    fs.mkdirSync(path.dirname(installLog), { recursive: true })
    fs.appendFileSync(
      installLog,
      `${transcodeNote}[agenttrace] ${new Date().toISOString()} ${plan.kind} exit=${result.code}\n${tail.join('\n')}\n`,
      'utf8',
    )
    const entry = {
      kind: plan.kind,
      command: `${plan.command} ${plan.args.join(' ')}`,
      cwd: plan.cwd,
      exitCode: result.code,
      timedOut: result.timedOut,
      durationMs: result.durationMs,
      ok: result.code === 0,
      tail,
    }
    results.push(entry)
    if (!entry.ok) {
      const logTail = readLogTail(ctx, id)
      const details = { results, exitCode: result.code, tail, ...(logTail ? { logTail } : {}) }
      if (input.rollbackOnFailure !== false) {
        details.rollback = await rollback(ctx, id, `deps-${plan.kind}-failed`).catch((rollbackError) => ({
          rolledBack: false,
          reason: 'rollback-error',
          error: rollbackError?.message ?? '回滚失败',
        }))
      }
      throw new AppError('DEPS_INSTALL_FAILED', `${plan.kind} 依赖安装失败（退出码 ${result.code}）`, 422, details)
    }
  }
  if (session) sessions.set(id, { ...session, phase: 'deps-installed' })
  return { ok: true, phase: 'install_deps', id, results, next: 'finalize' }
}

// ---------------------------------------------------------------- finalize

function uniqueScriptFile(root, exts) {
  let entries
  try {
    entries = fs.readdirSync(root, { withFileTypes: true })
  } catch {
    return null
  }
  const matches = entries
    .filter((entry) => entry.isFile() && exts.includes(path.extname(entry.name).toLowerCase()))
    .map((entry) => entry.name)
  return matches.length === 1 ? matches[0] : null
}

function listRootFiles(root, exts) {
  let entries
  try {
    entries = fs.readdirSync(root, { withFileTypes: true })
  } catch {
    return []
  }
  return entries.filter((entry) => entry.isFile() && exts.includes(path.extname(entry.name).toLowerCase())).map((entry) => entry.name)
}

function detectLaunch(appDir, session) {
  const cage = path.dirname(appDir)
  const root = resolveContentRoot(appDir)
  // static.dir, launch.command and launch.cwd are resolved against the cage (app/... or env/...),
  // while launch.args are handed to the process as is and therefore relative to launch.cwd.
  const cageRel = (target) => path.relative(cage, target)
  const argRel = (target) => path.relative(root, target)
  const cwd = cageRel(root) || 'app'
  const python = session.envInit?.kind === 'python-venv' ? 'env/.venv/Scripts/python.exe' : 'python'
  if (session.type === 'static_web') {
    const prebuilt = detectPrebuiltStaticDir(root)
    if (prebuilt) {
      return { static: { dir: cageRel(path.join(root, prebuilt.dir)) || 'app', index: prebuilt.index } }
    }
    const rootIndex = firstExisting(root, ['index.html', 'Index.html', 'INDEX.HTML'])
    if (rootIndex) {
      return { static: { dir: cageRel(root) || 'app', index: rootIndex } }
    }
    // 单文件网页（例如「我的小工具.html」）或只有一个 html 的目录：把这个文件直接当入口，
    // 不再强求必须叫 index.html，避免侦察说能装、落地却报 CANNOT_DETECT_ENTRY。
    const rootHtmls = listRootFiles(root, ['.html', '.htm'])
    if (rootHtmls.length === 1) {
      return { static: { dir: cageRel(root) || 'app', index: rootHtmls[0] } }
    }
    const index = findFile(root, (full, name) => name.toLowerCase() === 'index.html')
    if (!index) throw new AppError('CANNOT_DETECT_ENTRY', '未找到可托管的网页入口（index.html 或单个 .html 文件）', 422)
    return { static: { dir: cageRel(path.dirname(index)) || 'app', index: path.basename(index) } }
  }
  if (session.type === 'portable_exe') {
    const exe = findFile(root, (full, name) => name.toLowerCase().endsWith('.exe'))
    if (!exe) throw new AppError('CANNOT_DETECT_ENTRY', '未找到 .exe 文件，无法作为绿色程序托管', 422)
    return { launch: { command: cageRel(exe), args: [], cwd } }
  }
  if (session.type === 'script') {
    const py = firstExisting(root, ['main.py', 'script.py', 'run.py'])
    if (py) return { launch: { command: python, args: [argRel(path.join(root, py))], cwd } }
    const js = firstExisting(root, ['main.js', 'index.js', 'script.js'])
    if (js) return { launch: { command: 'node', args: [argRel(path.join(root, js))], cwd } }
    const ps1 = firstExisting(root, ['main.ps1', 'run.ps1', 'script.ps1'])
    if (ps1) {
      return {
        launch: { command: 'powershell.exe', args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', argRel(path.join(root, ps1))], cwd },
      }
    }
    const single = uniqueScriptFile(root, ['.py', '.js', '.mjs', '.cjs', '.ps1'])
    if (single) {
      const ext = path.extname(single).toLowerCase()
      const entry = argRel(path.join(root, single))
      if (ext === '.py') return { launch: { command: python, args: [entry], cwd } }
      if (ext === '.ps1') {
        return {
          launch: { command: 'powershell.exe', args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', entry], cwd },
        }
      }
      return { launch: { command: 'node', args: [entry], cwd } }
    }
    throw new AppError('CANNOT_DETECT_ENTRY', '未找到可运行的脚本入口（main.py / main.js / main.ps1 等）', 422)
  }
  // web_service
  const pkg = readJson(path.join(root, 'package.json'))
  if (pkg) {
    const entry = [pkg.main, 'server.js', 'server.mjs', 'index.js', 'index.mjs', 'app.js', 'app.mjs', 'main.js', 'main.mjs'].find(
      (name) => typeof name === 'string' && fs.existsSync(path.join(root, name)),
    )
    if (entry) {
      return {
        launch: { command: 'node', args: [argRel(path.join(root, entry))], cwd, env: { PORT: String(session.port) } },
        port: session.port,
        openPath: '/',
      }
    }
    if (pkg.scripts?.start) {
      return {
        // Vite 不读 PORT 环境变量，这里显式补 --port ${PORT}；npm 由 lifecycle 统一包装成 cmd 调用。
        launch: { command: 'npm', args: npmStartArgsFor(pkg.scripts.start), cwd, env: { PORT: String(session.port) } },
        port: session.port,
        openPath: '/',
      }
    }
  }
  const py = firstExisting(root, ['app.py', 'main.py', 'server.py', 'run.py'])
  if (py) {
    const reqPath = path.join(root, 'requirements.txt')
    const requirements = fs.existsSync(reqPath) ? readTextSmart(reqPath).text : ''
    if (/streamlit/i.test(requirements)) {
      return {
        launch: {
          command: python,
          args: ['-m', 'streamlit', 'run', argRel(path.join(root, py)), '--server.port', '${PORT}', '--server.headless', 'true'],
          cwd,
        },
        port: session.port,
        openPath: '/',
      }
    }
    const entryPath = path.join(root, py)
    let entryHead = ''
    try {
      entryHead = readTextSmart(entryPath).text.slice(0, 8192)
    } catch {
      entryHead = ''
    }
    const fastApiMatch = /([A-Za-z_]\w*)\s*=\s*FastAPI\s*\(/.exec(entryHead)
    if (fastApiMatch || /fastapi|uvicorn/i.test(requirements)) {
      const mod = path.basename(py, '.py')
      const varName = fastApiMatch?.[1] ?? 'app'
      return {
        launch: {
          command: python,
          args: ['-m', 'uvicorn', `${mod}:${varName}`, '--host', '127.0.0.1', '--port', '${PORT}'],
          cwd,
        },
        port: session.port,
        openPath: '/',
      }
    }
    return {
      launch: { command: python, args: [argRel(entryPath)], cwd, env: { PORT: String(session.port) } },
      port: session.port,
      openPath: '/',
    }
  }
  throw new AppError('CANNOT_DETECT_ENTRY', '未找到可启动的服务入口（package.json main / app.py 等）', 422)
}

async function verify(ctx, app, timeoutMs) {
  const id = app.id
  if (app.type === 'script') {
    const cage = ctx.registry.cageDir(id)
    const cwd = path.resolve(cage, app.launch?.cwd ?? 'app')
    if (!isInside(cage, cwd) || !fs.existsSync(cwd)) {
      return { ok: false, kind: 'script', mode: 'preflight-check', executed: false, reason: '脚本工作目录不存在或越出笼子' }
    }
    const args = app.launch?.args ?? []
    const cmd = String(app.launch?.command ?? '')
    const resolvedCmd = cmd.includes('/') || cmd.includes('\\') ? path.resolve(cage, cmd) : cmd
    if ((cmd.includes('/') || cmd.includes('\\')) && !fs.existsSync(resolvedCmd)) {
      return { ok: false, kind: 'script', mode: 'preflight-check', executed: false, reason: `未找到解释器或程序：${cmd}` }
    }
    const entryArg = args.find((item) => /\.(py|js|mjs|cjs|ps1)$/i.test(String(item)))
    if (entryArg) {
      const entryFile = path.resolve(cwd, String(entryArg))
      if (!isInside(cage, entryFile) || !fs.existsSync(entryFile)) {
        return { ok: false, kind: 'script', mode: 'preflight-check', executed: false, reason: `脚本入口文件不存在：${entryArg}` }
      }
      const ext = path.extname(entryFile).toLowerCase()
      if (['.js', '.mjs', '.cjs'].includes(ext) && cmd === 'node') {
        const check = await runCommand(process.execPath, ['--check', entryFile], { cwd, timeoutMs: Math.min(timeoutMs, 15000) })
        if (check.code !== 0) {
          return {
            ok: false,
            kind: 'script',
            mode: 'preflight-check',
            executed: false,
            output: tailLines(`${check.stdout}\n${check.stderr}`, 20),
            reason: `脚本语法检查未通过（退出码 ${check.code}）`,
          }
        }
      } else if (ext === '.py') {
        const check = await runCommand(resolvedCmd, ['-m', 'py_compile', entryFile], { cwd, timeoutMs: Math.min(timeoutMs, 15000) })
        if (check.code !== 0) {
          return {
            ok: false,
            kind: 'script',
            mode: 'preflight-check',
            executed: false,
            output: tailLines(`${check.stdout}\n${check.stderr}`, 20),
            reason: `Python 语法检查未通过（退出码 ${check.code}）`,
          }
        }
      }
    }
    return {
      ok: true,
      kind: 'script',
      mode: 'preflight-check',
      executed: false,
      note: '安装已完成，启动条件与语法检查通过，尚未执行实际任务',
      reason: null,
    }
  }
  let started = null
  try {
    started = await lifecycle.startApp(ctx, id, { source: 'install-verify' })
    if (app.type === 'portable_exe') {
      await sleep(3000)
      const scan = await scanSystem({ full: false })
      const pids = matchCageProcesses(scan, ctx.registry.cageDir(id)).all
      const alive = ctx.children.has(id) || pids.length > 0
      if (alive) return { ok: true, kind: 'portable_exe', pids, reason: null }
      // 一次性工具（转换器、清理器）跑完就退，退出码 0 同样说明它能正常启动。
      const runtimeEntry = ctx.runtime.get(id) ?? {}
      if (runtimeEntry.lastExitCode === 0) {
        return { ok: true, kind: 'portable_exe', pids: [], exitedCleanly: true, reason: null }
      }
      return {
        ok: false,
        kind: 'portable_exe',
        pids,
        reason: `启动后未发现存活进程（退出码 ${runtimeEntry.lastExitCode ?? '未知'}）`,
      }
    }
    const url = started.url
    const deadline = Date.now() + timeoutMs
    let lastStatus = null
    let lastError = null
    const crashed = () => {
      if (ctx.children.has(id)) return null
      const entry = ctx.runtime.get(id) ?? {}
      if (entry.lastError) return `进程启动失败：${entry.lastError}`
      if (typeof entry.lastExitCode === 'number') return `进程已退出，退出码 ${entry.lastExitCode}`
      return null
    }
    while (Date.now() < deadline) {
      const crash = crashed()
      if (crash) return { ok: false, kind: app.type, url, status: lastStatus, reason: crash }
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(4000) })
        lastStatus = response.status
        if (response.status < 500) {
          // 首次响应成功后再看进程是否还活着：避免「起来一下立刻崩」或端口被上一个应用占着时假验收通过。
          await sleep(900)
          const crashAfter = crashed()
          if (crashAfter) return { ok: false, kind: app.type, url, status: response.status, reason: crashAfter }
          return { ok: true, kind: app.type, url, status: response.status, reason: null }
        }
      } catch (error) {
        lastError = error.message
      }
      await sleep(700)
    }
    const crash = crashed()
    if (!crash && app.type === 'web_service' && lastStatus === null) {
      try {
        const ipv6Url = `http://[::1]:${app.port}${app.openPath ?? '/'}`
        const v6 = await fetch(ipv6Url, { signal: AbortSignal.timeout(2000) })
        if (v6.status < 500) {
          return {
            ok: false,
            kind: app.type,
            url,
            status: v6.status,
            reason: '服务仅监听了 IPv6（[::1]），请将监听地址改为 127.0.0.1',
          }
        }
      } catch {
        /* IPv6 也不可达，按原失败信息返回 */
      }
    }
    return {
      ok: false,
      kind: app.type,
      url,
      status: lastStatus,
      reason: crash ?? (lastStatus === null ? `无法访问 ${url}：${lastError ?? '未知错误'}` : `首页返回 ${lastStatus}`),
    }
  } catch (error) {
    return { ok: false, kind: app.type, reason: `启动失败：${error.message}` }
  } finally {
    await lifecycle.stopApp(ctx, id).catch(() => {})
  }
}

// 给装机草稿流水线用：只读地拿到当前安装会话自动识别出的启动方式，不改动会话或笼子。
export function detectLaunchFor(ctx, id) {
  ctx.registry.assertId(id)
  const session = sessions.get(id)
  if (!session) throw new AppError('NO_INSTALL_SESSION', `没有 ${id} 的安装会话，请先执行 scaffold`, 409)
  const appDir = path.join(ctx.registry.cageDir(id), 'app')
  return detectLaunch(appDir, session)
}

// 安装日志尾部：回滚会把笼子移进回收站，所以必须在回滚前取走，失败页才能给用户看真实原因。
function readLogTail(ctx, id) {
  const cage = ctx.registry.cageDir(id)
  const readTail = (file, count) => {
    try {
      if (!fs.existsSync(file)) return []
      // 启动日志可能打印环境变量或密钥，写进草稿前必须逐行脱敏。
      return tailLines(fs.readFileSync(file, 'utf8'), count).map((line) => redactText(line))
    } catch {
      return []
    }
  }
  const runtime = readTail(path.join(cage, 'logs', 'runtime.log'), 30)
  const install = readTail(path.join(cage, 'logs', 'install.log'), 30)
  return runtime.length === 0 && install.length === 0 ? null : { runtime, install }
}

export async function finalize(ctx, input = {}) {
  const id = input.id
  ctx.registry.assertId(id)
  const session = sessions.get(id)
  if (!session) throw new AppError('NO_INSTALL_SESSION', `没有 ${id} 的安装会话，请先执行 scaffold`, 409)
  const cage = ctx.registry.cageDir(id)
  const appDir = path.join(cage, 'app')
  let app = null
  try {
    const overrides = input.manifest && typeof input.manifest === 'object' ? input.manifest : {}
    const hasCompleteOverride =
      (session.type === 'static_web' && Boolean(overrides.static?.dir)) ||
      (session.type !== 'static_web' && Boolean(overrides.launch?.command))
    let detected = {}
    if (hasCompleteOverride) {
      try {
        detected = detectLaunch(appDir, session)
      } catch {
        detected = session.type === 'web_service' ? { port: session.port, openPath: '/' } : {}
      }
    } else {
      detected = detectLaunch(appDir, session)
    }
    // An override may refine a single field (for example only launch.args) without losing detection.
    const merged = { ...detected, ...overrides }
    if (detected.launch && overrides.launch) merged.launch = { ...detected.launch, ...overrides.launch }
    if (detected.static && overrides.static) merged.static = { ...detected.static, ...overrides.static }
    app = ctx.registry.create({
      envKeyNames: input.envKeyNames ?? [],
      dataPaths: input.dataPaths ?? [],
      outputPaths: input.outputPaths ?? [],
      externalPaths: input.externalPaths ?? [],
      ...merged,
      params: input.params,
      // Identity is decided by the session, never by an override.
      id,
      name: session.name,
      type: session.type,
    })
    const verification = await verify(ctx, app, Number(input.verifyTimeoutMs ?? 30000))
    if (!verification.ok) {
      const logTail = readLogTail(ctx, id)
      // 回滚失败绝不能吞掉真正的验收失败原因：只把回滚结果挂在 details 上。
      const rolled = await rollback(ctx, id, 'verify-failed').catch((rollbackError) => ({
        rolledBack: false,
        reason: 'rollback-error',
        cage,
        error: rollbackError?.message ?? '回滚失败',
      }))
      throw new AppError('VERIFY_FAILED', `真机验收未通过：${verification.reason}`, 422, {
        verification,
        ...(logTail ? { logTail } : {}),
        rollback: rolled,
      })
    }
    let shortcut = null
    if (input.shortcut === true) shortcut = await lifecycle.createShortcut(ctx, id)
    sessions.delete(id)
    return {
      ok: true,
      phase: 'finalize',
      id,
      app,
      verification,
      shortcut,
      handover: {
        manifest: path.join(cage, 'agenttrace.app.json'),
        logFile: path.join(cage, 'logs', 'runtime.log'),
        dataDir: app.dataDir ?? path.join(cage, 'data'),
        outputsDir: path.join(cage, 'outputs'),
        url: app.type === 'web_service' ? `http://127.0.0.1:${app.port}${app.openPath ?? '/'}` : null,
      },
    }
  } catch (error) {
    if (error.code !== 'VERIFY_FAILED') {
      const logTail = readLogTail(ctx, id)
      const existingRollback = error.details && typeof error.details === 'object' ? error.details.rollback : null
      const rolled = existingRollback
        ? existingRollback
        : await rollback(ctx, id, 'finalize-error').catch((rollbackError) => ({
            rolledBack: false,
            reason: 'rollback-error',
            cage,
            error: rollbackError?.message ?? '回滚失败',
          }))
      error.details = {
        ...(error.details && typeof error.details === 'object' ? error.details : {}),
        ...(logTail ? { logTail } : {}),
        rollback: rolled,
      }
    }
    throw error
  }
}

// ---------------------------------------------------------------- rollback

export async function rollback(ctx, id, reason = 'manual', options = {}) {
  ctx.registry.assertId(id)
  const cage = ctx.registry.cageDir(id)
  const session = sessions.get(id)
  if (options.requireOwnership === true && !options.forceCage) {
    const owned = session?.ownedCage === true && (!options.txId || session.txId === options.txId)
    if (!owned) {
      return { rolledBack: false, skipped: true, reason: 'not-owned', cage }
    }
  }
  let stopped = []
  try {
    const scan = await scanSystem({ full: false })
    const roots = matchCageProcesses(scan, cage).direct
    if (roots.length > 0) {
      await killTrees(roots)
      stopped = roots
    }
  } catch {
    /* nothing to stop, or the probe failed; the recycle step still runs */
  }
  const handle = ctx.statics.get(id)
  if (handle) {
    await handle.close().catch(() => {})
    ctx.statics.delete(id)
  }
  let recycled = false
  let recycleError = null
  let manifestRemoved = false
  // 先删说明书再回收：即使回收站失败，台账里也不会留下一个起不来的僵尸应用。
  try {
    const manifestFile = path.join(cage, 'agenttrace.app.json')
    if (fs.existsSync(manifestFile)) {
      fs.rmSync(manifestFile, { force: true })
      manifestRemoved = true
    }
  } catch {
    manifestRemoved = false
  }
  if (fs.existsSync(cage)) {
    // 回收站不可用（文件被占用、策略禁用等）时只记录，不让清理异常覆盖真正的安装失败原因。
    try {
      recycled = await sendToRecycleBin(cage)
    } catch (error) {
      recycleError = { code: error?.code ?? 'RECYCLE_FAILED', message: error?.message ?? '移入回收站失败' }
    }
  }
  ctx.runtime.remove(id)
  ctx.logs.drop(id)
  sessions.delete(id)
  return {
    rolledBack: !fs.existsSync(cage),
    reason,
    cage,
    recycled,
    manifestRemoved,
    ...(recycleError ? { recycleError } : {}),
    stoppedPids: stopped,
  }
}

export function listSessions() {
  return [...sessions.values()].map((session) => ({
    id: session.id,
    type: session.type,
    name: session.name,
    phase: session.phase,
    port: session.port,
    startedAt: session.startedAt,
    securityLevel: session.security?.level ?? null,
  }))
}

// Routes are registered through the installer extension slot of the daemon.
// Every phase is written to the system ledger, success or failure, and pushes an app state event.
export function registerInstallerRoutes(ctx, route, guard = async () => {}) {
  const register = (name, handler) => {
    route('POST', `/api/install/${name}`, async ({ body, actor }) => {
      await guard(`install.${name}`, body, actor)
      const startedAt = Date.now()
      const appId = body?.id ?? null
      const action = `install.${name}`
      try {
        const data = await handler(body ?? {})
        ctx.systemLog?.append({
          category: 'system',
          action,
          appId,
          status: data?.ok === false ? 'denied' : 'ok',
          actor: actor ?? 'user',
          summary: `标准安装 ${name}${appId ? `：${appId}` : ''}`,
          detail: { request: body },
          durationMs: Date.now() - startedAt,
        })
        if (name === 'finalize') ctx.events?.emit('app_state', { appId, action: 'installed', at: new Date().toISOString() })
        if (name === 'rollback') ctx.events?.emit('app_state', { appId, action: 'rolled_back', at: new Date().toISOString() })
        return data
      } catch (error) {
        ctx.systemLog?.append({
          category: 'system',
          action,
          appId,
          status: 'failed',
          actor: actor ?? 'user',
          summary: error.message,
          detail: { code: error.code },
          durationMs: Date.now() - startedAt,
        })
        throw error
      }
    })
  }
  register('inspect', (body) => inspectSource(ctx, body))
  register('preflight', (body) => preflight(ctx, body))
  register('scaffold', (body) => scaffold(ctx, body))
  register('deps', (body) => installDeps(ctx, body))
  register('finalize', (body) => finalize(ctx, body))
  register('rollback', (body) => rollback(ctx, body?.id, 'manual'))
  route('GET', '/api/install/sessions', () => ({ sessions: listSessions() }))
}
