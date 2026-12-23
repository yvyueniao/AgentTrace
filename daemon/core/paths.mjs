import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readJson } from './fsx.mjs'

export const SERVICE_NAME = 'agenttrace-daemon'
export const SERVICE_VERSION = '0.2.0'
export const LOOPBACK_HOST = '127.0.0.1'
export const APP_TYPES = Object.freeze(['web_service', 'static_web', 'script', 'portable_exe'])
export const CAGE_DIRS = Object.freeze(['app', 'env', 'data', 'outputs', 'logs'])
export const MANIFEST_FILE = 'agenttrace.app.json'

const WINDOWS_PREFERRED_DRIVE = 'D:\\'
const WINDOWS_PREFERRED_ROOT = 'D:\\AgentTrace'

export function isDriveUsable(driveRoot) {
  try {
    if (!fs.existsSync(driveRoot)) return false
    const stat = fs.statSync(driveRoot)
    if (!stat.isDirectory()) return false
    fs.accessSync(driveRoot, fs.constants.R_OK | fs.constants.W_OK)
    return true
  } catch {
    return false
  }
}

export function resolveDefaultRoot() {
  if (process.platform !== 'win32') return path.join(os.homedir(), '.agenttrace')
  if (fs.existsSync(WINDOWS_PREFERRED_ROOT)) {
    try {
      fs.accessSync(WINDOWS_PREFERRED_ROOT, fs.constants.R_OK | fs.constants.W_OK)
      return WINDOWS_PREFERRED_ROOT
    } catch {
      /* D:\AgentTrace 不可写时继续尝试回退 */
    }
  }
  if (isDriveUsable(WINDOWS_PREFERRED_DRIVE)) return WINDOWS_PREFERRED_ROOT
  return path.join(os.homedir(), 'AgentTrace')
}

const DEFAULTS = Object.freeze({
  appsDir: 'apps',
  backupsDir: 'backups',
  port: 4399,
  metricsIntervalMs: 30000,
  snapshotIntervalMs: 10000,
  metricsRetentionHours: 24,
  logMaxBytes: 20 * 1024 * 1024,
  idleDays: 14,
  sneakRunHours: 6,
  writeRateWarnMBPerMin: 30,
  logBytesWarn: 100 * 1024 * 1024,
  diskBytesWarn: 5 * 1024 * 1024 * 1024,
  desktopDir: null,
  corsOrigins: [],
})

function num(value, fallback, min = 0) {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= min ? parsed : fallback
}

let cachedWindowsDesktop = null

// Windows 真实桌面路径（桌面迁移到其他盘或 OneDrive 重定向时也能拿到）。
// 同一进程只探测一次；任何异常都静默回退到 homedir/Desktop，不抛错也不打印路径。
function windowsDesktopDir() {
  if (cachedWindowsDesktop !== null) return cachedWindowsDesktop
  let detected = null
  if (process.platform === 'win32') {
    try {
      const output = execFileSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; [Environment]::GetFolderPath('Desktop')"],
        { windowsHide: true, timeout: 3000, encoding: 'utf8' },
      )
      const candidate = String(output ?? '').trim()
      if (candidate !== '' && path.isAbsolute(candidate) && fs.existsSync(candidate)) detected = candidate
    } catch {
      /* 探测失败时静默回退到 homedir/Desktop */
    }
  }
  cachedWindowsDesktop = detected ?? path.join(os.homedir(), 'Desktop')
  return cachedWindowsDesktop
}

export function resolveRoot(env = process.env) {
  const raw = env.AGENTTRACE_ROOT?.trim()
  return path.resolve(raw || resolveDefaultRoot())
}

// Root resolution order: AGENTTRACE_ROOT, then the platform default.
// Everything else can be tuned in <root>/config.json, and a few values also accept env overrides for isolated self tests.
export function loadConfig(env = process.env) {
  const root = resolveRoot(env)
  const configFile = path.join(root, 'config.json')
  const fileValues = readJson(configFile) ?? {}
  const get = (key) => (fileValues[key] !== undefined ? fileValues[key] : DEFAULTS[key])
  const appsDirRaw = env.AGENTTRACE_APPS_DIR?.trim() || get('appsDir') || DEFAULTS.appsDir
  const backupsRaw = env.AGENTTRACE_BACKUPS_DIR?.trim() || get('backupsDir') || DEFAULTS.backupsDir
  const desktopRaw = env.AGENTTRACE_DESKTOP_DIR?.trim() || get('desktopDir') || windowsDesktopDir()
  const cors = get('corsOrigins')
  return Object.freeze({
    root,
    configFile,
    appsDir: path.isAbsolute(appsDirRaw) ? path.normalize(appsDirRaw) : path.join(root, appsDirRaw),
    backupsDir: path.isAbsolute(backupsRaw) ? path.normalize(backupsRaw) : path.join(root, backupsRaw),
    runtimeFile: path.join(root, 'runtime.json'),
    host: LOOPBACK_HOST,
    port: num(env.AGENTTRACE_PORT ?? get('port'), DEFAULTS.port, 1),
    metricsIntervalMs: num(env.AGENTTRACE_METRICS_INTERVAL_MS ?? get('metricsIntervalMs'), DEFAULTS.metricsIntervalMs, 1000),
    snapshotIntervalMs: num(env.AGENTTRACE_SNAPSHOT_INTERVAL_MS ?? get('snapshotIntervalMs'), DEFAULTS.snapshotIntervalMs, 1000),
    metricsRetentionHours: num(get('metricsRetentionHours'), DEFAULTS.metricsRetentionHours, 1),
    logMaxBytes: num(get('logMaxBytes'), DEFAULTS.logMaxBytes, 4096),
    idleDays: num(get('idleDays'), DEFAULTS.idleDays, 1),
    sneakRunHours: num(get('sneakRunHours'), DEFAULTS.sneakRunHours, 1),
    writeRateWarnMBPerMin: num(get('writeRateWarnMBPerMin'), DEFAULTS.writeRateWarnMBPerMin, 1),
    logBytesWarn: num(get('logBytesWarn'), DEFAULTS.logBytesWarn, 1024 * 1024),
    diskBytesWarn: num(get('diskBytesWarn'), DEFAULTS.diskBytesWarn, 1024 * 1024),
    desktopDir: path.resolve(desktopRaw),
    corsOrigins: Array.isArray(cors) ? cors.filter((origin) => typeof origin === 'string') : [],
  })
}

export function ensureLayout(config) {
  for (const dir of [config.root, config.appsDir, config.backupsDir]) fs.mkdirSync(dir, { recursive: true })
}
