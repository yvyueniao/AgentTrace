import fs from 'node:fs'
import path from 'node:path'
import { validateIconSpec } from './appIcons.mjs'
import { AppError } from './errors.mjs'
import { isInside, readJson, writeJsonAtomic } from './fsx.mjs'
import { normalizeParams } from './params.mjs'
import { APP_TYPES, CAGE_DIRS, MANIFEST_FILE } from './paths.mjs'

const APP_ID = /^[a-z0-9][a-z0-9._-]{1,63}$/
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
const ALLOWED_LAUNCH_INTERPRETERS = new Set([
  'node',
  'node.exe',
  'python',
  'python.exe',
  'py',
  'powershell.exe',
  'npm',
  'npm.cmd',
  'npx',
  'npx.cmd',
  'env/.venv/scripts/python.exe',
])
const FORBIDDEN_LAUNCH_COMMANDS = new Set(['cmd', 'cmd.exe', 'wscript', 'wscript.exe', 'cscript', 'cscript.exe', 'mshta', 'mshta.exe', 'rundll32', 'rundll32.exe'])
const FORBIDDEN_ENV_KEYS = new Set(['PATH', 'PATHEXT', 'COMSPEC'])
const LAUNCH_RED_LINE = /(rmdir\s+\/s|remove-item[^;\n]*-recurse[^;\n]*[a-z]:\\(windows|users|program files)|rm\s+-rf\s+\/|reg\s+(add|delete)\b|invoke-expression|\biex\s*\(|downloadstring|set-executionpolicy\s+bypass|net\s+user\s+\S+\s+\/add|\s-(?:enc|encodedcommand)\b)/i
const SENSITIVE_NAME = /(api[_-]?key|secret|token|password|passwd|credential|private[_-]?key|authorization|cookie)/i
const SENSITIVE_VALUE = [
  /\bsk-[A-Za-z0-9_-]{16,}/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{20,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./,
  /\bBearer\s+[A-Za-z0-9._-]{20,}/i,
  /\b(api[_-]?key|token|secret|password)\s*[:=]\s*["']?[^\s"']{8,}/i,
  /^\s*[A-Z0-9_]*(KEY|TOKEN|SECRET|PASSWORD)[A-Z0-9_]*\s*=\s*\S+/m,
]

function text(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function list(value) {
  return Array.isArray(value) ? value : []
}

function relativeInside(value, field) {
  const raw = text(value)
  if (!raw) throw new AppError('INVALID_MANIFEST', `${field} 必须是非空相对路径`, 400)
  const normalized = path.normalize(raw)
  if (path.isAbsolute(normalized) || normalized.split(path.sep).includes('..')) {
    throw new AppError('INVALID_MANIFEST', `${field} 必须是笼子内的相对路径：${raw}`, 400)
  }
  return normalized
}

// Nothing may reach disk with a credential in it. Secret looking values and
// secret looking field names carrying a value are both rejected outright.
export function scanSensitive(value, where = '$') {
  if (typeof value === 'string') {
    for (const pattern of SENSITIVE_VALUE) {
      if (pattern.test(value)) {
        throw new AppError('SENSITIVE_CONTENT', `说明书 ${where} 疑似包含凭据或密钥明文，已拒绝写入`, 400)
      }
    }
    return
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => scanSensitive(item, `${where}[${index}]`))
    return
  }
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      const here = `${where}.${key}`
      const hasValue = child !== null && child !== undefined && child !== '' && !(Array.isArray(child) && child.length === 0)
      if (SENSITIVE_NAME.test(key) && hasValue) {
        throw new AppError('SENSITIVE_CONTENT', `说明书字段 ${here} 的名称疑似敏感字段且带有值；只允许在 envKeyNames 中登记键名`, 400)
      }
      scanSensitive(child, here)
    }
  }
}

function systemDirs() {
  if (process.platform !== 'win32') return []
  const candidates = [
    process.env.SystemRoot || 'C:\\Windows',
    process.env.ProgramFiles || 'C:\\Program Files',
    process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
    'C:\\Windows',
    'C:\\Program Files',
    'C:\\Program Files (x86)',
  ]
  return [...new Set(candidates.filter(Boolean).map((item) => path.normalize(item)))]
}

// 自定义数据目录（笼外）：必须是绝对路径，不能是磁盘根、不能在任何笼子内、不能在备份目录或系统目录内。
export function normalizeDataDir(value, config) {
  const raw = text(value)
  if (!raw || !path.isAbsolute(raw)) throw new AppError('DATA_DIR_INVALID', '数据目录必须是绝对路径', 400)
  const dir = path.normalize(raw)
  if (path.parse(dir).root === dir) throw new AppError('DATA_DIR_INVALID', '数据目录不能是磁盘根目录', 400)
  if (config?.appsDir && isInside(config.appsDir, dir)) {
    throw new AppError('DATA_DIR_INSIDE_CAGE', '数据目录不能放在托管软件目录（笼子）内', 400)
  }
  if (config?.backupsDir && isInside(config.backupsDir, dir)) {
    throw new AppError('DATA_DIR_INVALID', '数据目录不能放在备份目录内', 400)
  }
  for (const sysDir of systemDirs()) {
    if (isInside(sysDir, dir)) throw new AppError('DATA_DIR_INVALID', `数据目录不能放在系统目录内：${sysDir}`, 400)
  }
  return dir
}

function resolveForOverlap(target) {
  let current = path.resolve(String(target ?? ''))
  const rest = []
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current)
    if (parent === current) break
    rest.unshift(path.basename(current))
    current = parent
  }
  try {
    current = fs.realpathSync.native(current)
  } catch {
    current = path.resolve(current)
  }
  const full = path.join(current, ...rest)
  return process.platform === 'win32' ? full.toLowerCase() : full
}

// 判断两个目录是否存在同一路径或父子包含关系（含 Windows 大小写与符号链接）。
export function pathsOverlap(a, b) {
  if (!a || !b) return false
  const ra = resolveForOverlap(a)
  const rb = resolveForOverlap(b)
  return isInside(ra, rb) || isInside(rb, ra)
}

export function validateCustomLaunch(launch, type) {
  if (type === 'static_web') {
    throw new AppError('INVALID_LAUNCH_OVERRIDE', 'static_web 不支持自定义 launch 启动命令，请改用 static 字段', 400)
  }
  if (!launch || typeof launch !== 'object' || Array.isArray(launch)) {
    throw new AppError('INVALID_LAUNCH_OVERRIDE', 'manifest.launch 必须是对象', 400)
  }
  const command = text(launch.command)
  if (!command) {
    throw new AppError('INVALID_LAUNCH_OVERRIDE', 'manifest.launch.command 不能为空', 400)
  }
  const posixCmd = command.replace(/\\/g, '/')
  const lowerCmd = posixCmd.toLowerCase()
  if (FORBIDDEN_LAUNCH_COMMANDS.has(path.posix.basename(lowerCmd))) {
    throw new AppError('INVALID_LAUNCH_OVERRIDE', `禁止将 ${command} 作为托管启动命令`, 400)
  }
  if (path.isAbsolute(command) || /^[a-zA-Z]:/.test(command) || command.startsWith('/') || command.startsWith('\\')) {
    throw new AppError('INVALID_LAUNCH_OVERRIDE', 'manifest.launch.command 不允许使用绝对路径，请使用白名单解释器或笼内相对路径', 400)
  }
  const isAllowedInterpreter = ALLOWED_LAUNCH_INTERPRETERS.has(lowerCmd)
  const isCageRelative =
    !posixCmd.split('/').includes('..') && (lowerCmd.startsWith('app/') || lowerCmd.startsWith('env/'))
  if (!isAllowedInterpreter && !isCageRelative) {
    throw new AppError(
      'INVALID_LAUNCH_OVERRIDE',
      `启动命令不在白名单或笼内目录（app/、env/）内：${command}`,
      400,
    )
  }

  let args = []
  if (launch.args !== undefined) {
    if (!Array.isArray(launch.args)) {
      throw new AppError('INVALID_LAUNCH_OVERRIDE', 'manifest.launch.args 必须是字符串数组', 400)
    }
    args = launch.args.map((item) => {
      if (typeof item !== 'string') throw new AppError('INVALID_LAUNCH_OVERRIDE', 'manifest.launch.args 每项必须是字符串', 400)
      if (item.length > 500) throw new AppError('INVALID_LAUNCH_OVERRIDE', 'manifest.launch.args 单项不能超过 500 字符', 400)
      return item
    })
  }
  const combined = `${command} ${args.join(' ')}`
  if (LAUNCH_RED_LINE.test(combined)) {
    throw new AppError('INVALID_LAUNCH_OVERRIDE', '启动命令命中高危安全红线，已拒绝', 400)
  }

  const out = { command, args }
  if (launch.cwd !== undefined) {
    out.cwd = relativeInside(launch.cwd, 'launch.cwd')
  }
  if (launch.env !== undefined) {
    if (!launch.env || typeof launch.env !== 'object' || Array.isArray(launch.env)) {
      throw new AppError('INVALID_LAUNCH_OVERRIDE', 'manifest.launch.env 必须是键值对象', 400)
    }
    out.env = {}
    for (const [key, value] of Object.entries(launch.env)) {
      if (!ENV_NAME.test(key)) throw new AppError('INVALID_LAUNCH_OVERRIDE', `launch.env 的键名非法：${key}`, 400)
      const upper = key.toUpperCase()
      if (upper.startsWith('AGENTTRACE_') || FORBIDDEN_ENV_KEYS.has(upper)) {
        throw new AppError('INVALID_LAUNCH_OVERRIDE', `禁止覆盖受保护环境变量：${key}`, 400)
      }
      out.env[key] = String(value ?? '')
    }
    scanSensitive(out.env, 'manifest.launch.env')
  }
  return out
}

export function validateManifestOverride(override, type) {
  if (!override || typeof override !== 'object' || Array.isArray(override)) {
    throw new AppError('INVALID_MANIFEST', 'plan.manifest 必须是对象', 400)
  }
  const out = {}
  if (override.launch !== undefined) {
    out.launch = validateCustomLaunch(override.launch, type)
  }
  if (override.static !== undefined) {
    if (type !== 'static_web') {
      throw new AppError('INVALID_MANIFEST', '只有 static_web 形态允许覆盖 manifest.static', 400)
    }
    if (!override.static || typeof override.static !== 'object' || Array.isArray(override.static)) {
      throw new AppError('INVALID_MANIFEST', 'manifest.static 必须是对象', 400)
    }
    const dir = relativeInside(override.static.dir ?? 'app', 'static.dir')
    const index = text(override.static.index) ?? 'index.html'
    if (index.includes('/') || index.includes('\\') || index.includes('..')) {
      throw new AppError('INVALID_MANIFEST', 'static.index 必须是单个文件名', 400)
    }
    out.static = { dir, index }
  }
  if (override.openPath !== undefined) {
    if (type !== 'web_service') {
      throw new AppError('INVALID_MANIFEST', '只有 web_service 形态允许设置 openPath', 400)
    }
    const openPath = text(override.openPath)
    if (!openPath || !openPath.startsWith('/') || openPath.length > 200) {
      throw new AppError('INVALID_MANIFEST', 'openPath 必须以 / 开头且不超过 200 字符', 400)
    }
    out.openPath = openPath
  }
  return out
}

function normalizeManifest(input, config) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new AppError('INVALID_MANIFEST', '说明书必须是 JSON 对象', 400)
  }
  const id = text(input.id)
  if (!id || !APP_ID.test(id)) {
    throw new AppError('INVALID_APP_ID', 'app-id 只能使用小写字母、数字、点、下划线与连字符，长度 2-64', 400)
  }
  const type = input.type
  if (!APP_TYPES.includes(type)) {
    throw new AppError('INVALID_TYPE', `type 只能是 ${APP_TYPES.join(' / ')}`, 400)
  }
  const manifest = {
    schemaVersion: 1,
    id,
    name: text(input.name) ?? id,
    type,
    version: text(input.version) ?? '0.0.0',
    description: text(input.description) ?? '',
    usageHint: (text(input.usageHint) ?? '').slice(0, 240),
    icon: validateIconSpec(input.icon),
    envKeyNames: list(input.envKeyNames).map((key) => {
      const name = text(key)
      if (!name || !ENV_NAME.test(name)) throw new AppError('INVALID_MANIFEST', `envKeyNames 只能登记环境变量键名：${key}`, 400)
      return name
    }),
    dataPaths: list(input.dataPaths).map((item) => relativeInside(item, 'dataPaths')),
    outputPaths: list(input.outputPaths).map((item) => relativeInside(item, 'outputPaths')),
    externalPaths: list(input.externalPaths).map((item) => {
      const value = text(item)
      if (!value || !path.isAbsolute(value)) throw new AppError('INVALID_MANIFEST', 'externalPaths 必须登记绝对路径', 400)
      return path.normalize(value)
    }),
    createdAt: text(input.createdAt) ?? new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
  if (input.dataDir !== undefined && input.dataDir !== null && input.dataDir !== '') {
    if (typeof input.dataDir !== 'string') throw new AppError('DATA_DIR_INVALID', '数据目录必须是绝对路径', 400)
    manifest.dataDir = normalizeDataDir(input.dataDir, config)
    for (const extPath of manifest.externalPaths) {
      if (pathsOverlap(manifest.dataDir, extPath)) {
        throw new AppError('EXTERNAL_PATH_CONFLICTS_DATA_DIR', `外部清理路径与受保护的数据目录重叠，已拒绝：${extPath}`, 400)
      }
    }
  }
  if (input.params !== undefined) manifest.params = normalizeParams(input.params, type)
  if (type === 'static_web') {
    manifest.static = {
      dir: relativeInside(input.static?.dir ?? 'app', 'static.dir'),
      index: text(input.static?.index) ?? 'index.html',
    }
  } else {
    const launch = input.launch
    const command = text(launch?.command)
    if (!command) throw new AppError('INVALID_MANIFEST', `${type} 必须在 launch.command 中声明启动命令`, 400)
    manifest.launch = {
      command,
      args: list(launch.args).map((arg) => String(arg)),
      cwd: relativeInside(launch.cwd ?? 'app', 'launch.cwd'),
    }
    if (launch.env && typeof launch.env === 'object' && !Array.isArray(launch.env)) {
      manifest.launch.env = {}
      for (const [key, value] of Object.entries(launch.env)) {
        if (!ENV_NAME.test(key)) throw new AppError('INVALID_MANIFEST', `launch.env 的键名非法：${key}`, 400)
        manifest.launch.env[key] = String(value)
      }
    }
    if (type === 'web_service' && input.port !== undefined) {
      const port = Number(input.port)
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new AppError('INVALID_MANIFEST', 'port 必须是 1-65535 的整数', 400)
      manifest.port = port
      manifest.openPath = text(input.openPath) ?? '/'
    }
  }
  scanSensitive(manifest)
  return manifest
}

export class Registry {
  constructor(config) {
    this.config = config
  }

  assertId(id) {
    if (typeof id !== 'string' || !APP_ID.test(id)) throw new AppError('INVALID_APP_ID', `非法 app-id：${id}`, 400)
  }

  cageDir(id) {
    this.assertId(id)
    return path.join(this.config.appsDir, id)
  }

  manifestFile(id) {
    return path.join(this.cageDir(id), MANIFEST_FILE)
  }

  exists(id) {
    try {
      return fs.existsSync(this.manifestFile(id))
    } catch {
      return false
    }
  }

  tryGet(id) {
    this.assertId(id)
    return readJson(this.manifestFile(id))
  }

  get(id) {
    const manifest = this.tryGet(id)
    if (!manifest) throw new AppError('APP_NOT_FOUND', `未找到已托管应用：${id}`, 404)
    return manifest
  }

  list() {
    let entries = []
    try {
      entries = fs.readdirSync(this.config.appsDir, { withFileTypes: true })
    } catch {
      return []
    }
    const apps = []
    for (const entry of entries) {
      if (!entry.isDirectory() || !APP_ID.test(entry.name)) continue
      const manifest = readJson(path.join(this.config.appsDir, entry.name, MANIFEST_FILE))
      if (manifest) apps.push(manifest)
    }
    return apps.sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh-CN'))
  }

  ensureCage(id) {
    const cage = this.cageDir(id)
    for (const dir of CAGE_DIRS) fs.mkdirSync(path.join(cage, dir), { recursive: true })
    return cage
  }

  // Paths declared in the manifest must stay inside their own cage.
  assertInsideCage(manifest) {
    const cage = this.cageDir(manifest.id)
    const targets = []
    if (manifest.static) targets.push(['static.dir', manifest.static.dir])
    if (manifest.launch) {
      targets.push(['launch.cwd', manifest.launch.cwd])
      if (/[\\/]/.test(manifest.launch.command)) targets.push(['launch.command', manifest.launch.command])
    }
    for (const [field, rel] of targets) {
      const abs = path.resolve(cage, rel)
      if (!isInside(cage, abs)) throw new AppError('INVALID_MANIFEST', `${field} 越出了应用笼子：${rel}`, 400)
      if (manifest.type === 'portable_exe' && field === 'launch.command' && !isInside(path.join(cage, 'app'), abs)) {
        throw new AppError('INVALID_MANIFEST', 'portable_exe 的可执行文件必须位于 app/ 目录内', 400)
      }
    }
  }

  create(input) {
    const manifest = normalizeManifest(input, this.config)
    if (this.exists(manifest.id)) throw new AppError('APP_EXISTS', `应用 ${manifest.id} 已存在，请改用更新接口`, 409)
    this.assertInsideCage(manifest)
    this.ensureCage(manifest.id)
    writeJsonAtomic(this.manifestFile(manifest.id), manifest)
    return manifest
  }

  update(id, patch) {
    const current = this.get(id)
    const merged = normalizeManifest({ ...current, ...patch, id, createdAt: current.createdAt }, this.config)
    this.assertInsideCage(merged)
    this.ensureCage(id)
    writeJsonAtomic(this.manifestFile(id), merged)
    return merged
  }
}
