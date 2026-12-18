import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { runPowerShell } from './powershell.mjs'

const execFileAsync = promisify(execFile)

// One WMI + TCP snapshot per tick. ReadTransferCount / WriteTransferCount are cumulative
// counters, so disk rates are derived from two snapshots, never guessed.
const SNAPSHOT_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
$procs = @(Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name, ExecutablePath, CommandLine, WorkingSetSize, ReadTransferCount, WriteTransferCount)
$conns = @(Get-NetTCPConnection -State Listen, Established | Select-Object State, LocalPort, RemoteAddress, RemotePort, OwningProcess)
$listen = @($conns | Where-Object { $_.State -eq 'Listen' })
$est = @($conns | Where-Object { $_.State -eq 'Established' })
[pscustomobject]@{ processes = $procs; listen = $listen; established = $est } | ConvertTo-Json -Depth 4 -Compress
`

function asArray(value) {
  if (value === null || value === undefined) return []
  return Array.isArray(value) ? value : [value]
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function buildScan(processes, listen, established) {
  const byPid = new Map()
  const children = new Map()
  for (const proc of processes) {
    byPid.set(proc.pid, proc)
    if (!children.has(proc.ppid)) children.set(proc.ppid, [])
    children.get(proc.ppid).push(proc.pid)
  }
  return { at: Date.now(), processes, byPid, children, listen, established }
}

export function emptyScan() {
  return buildScan([], [], [])
}

// A light scan only enumerates processes (about one second) and reuses the last TCP view.
// It keeps status fresh without paying the slow Get-NetTCPConnection cost on every tick.
const PROCESS_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
$procs = @(Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name, ExecutablePath, CommandLine, WorkingSetSize, ReadTransferCount, WriteTransferCount)
[pscustomobject]@{ processes = $procs } | ConvertTo-Json -Depth 4 -Compress
`

let inflightFull = null
let inflightFullAt = 0
let inflightLight = null
let inflightLightAt = 0
let lastScan = null

// Concurrent callers share one scan, so a busy UI or sampler can never pile up PowerShell processes.
export async function scanSystem({ maxAgeMs = 0, full = true, freshAfter = 0 } = {}) {
  if (maxAgeMs > 0 && lastScan && Date.now() - lastScan.at <= maxAgeMs && lastScan.at >= freshAfter) {
    return lastScan
  }
  if (full) {
    if (inflightFull && inflightFullAt >= freshAfter) return inflightFull
    if (freshAfter > 0 && inflightFull) return doScan(true)
    inflightFullAt = Date.now()
    inflightFull = doScan(true).finally(() => {
      inflightFull = null
      inflightFullAt = 0
    })
    return inflightFull
  }
  if (inflightFull && inflightFullAt >= freshAfter) return inflightFull
  if (inflightLight && inflightLightAt >= freshAfter) return inflightLight
  if (freshAfter > 0 && inflightLight) return doScan(false)
  inflightLightAt = Date.now()
  inflightLight = doScan(false).finally(() => {
    inflightLight = null
    inflightLightAt = 0
  })
  return inflightLight
}

function parseProcesses(raw) {
  return asArray(raw.processes)
    .map((p) => ({
      pid: Number(p.ProcessId),
      ppid: Number(p.ParentProcessId),
      name: String(p.Name ?? ''),
      exe: p.ExecutablePath ?? null,
      cmd: p.CommandLine ?? null,
      workingSet: Number(p.WorkingSetSize ?? 0),
      readTransfer: Number(p.ReadTransferCount ?? 0),
      writeTransfer: Number(p.WriteTransferCount ?? 0),
    }))
    .filter((p) => Number.isFinite(p.pid) && p.pid > 0)
}

async function doScan(full) {
  if (process.platform !== 'win32') return emptyScan()
  // The sample time is when enumeration started, so an in flight scan is never back dated after it finished.
  const scanStartedAt = Date.now()
  const withConnections = full || !lastScan
  let stdout = ''
  try {
    stdout = await runPowerShell(withConnections ? SNAPSHOT_SCRIPT : PROCESS_SCRIPT, { timeoutMs: 90000 })
  } catch (error) {
    // PowerShell sometimes exits non zero while still printing a usable payload.
    stdout = String(error.stdout ?? '')
    if (stdout.trim() === '') throw new Error(`系统快照失败：${String(error.stderr ?? error.message).slice(0, 400)}`)
  }
  let raw
  try {
    raw = JSON.parse(stdout)
  } catch {
    throw new Error('无法解析系统快照输出')
  }
  const processes = parseProcesses(raw)
  let listen = lastScan?.listen ?? []
  let established = lastScan?.established ?? []
  let connectionsAt = lastScan?.connectionsAt ?? scanStartedAt
  if (withConnections) {
    listen = asArray(raw.listen).map((c) => ({ port: Number(c.LocalPort), pid: Number(c.OwningProcess) }))
    established = asArray(raw.established).map((c) => ({
      port: Number(c.LocalPort),
      remoteAddress: String(c.RemoteAddress ?? ''),
      remotePort: Number(c.RemotePort),
      pid: Number(c.OwningProcess),
    }))
    connectionsAt = scanStartedAt
  }
  const scan = buildScan(processes, listen, established)
  scan.at = scanStartedAt
  scan.full = withConnections
  scan.connectionsAt = connectionsAt
  if (!lastScan || scan.at >= lastScan.at) {
    lastScan = scan
  }
  return scan
}

export function descendants(scan, roots) {
  const seen = new Set()
  const queue = [...roots]
  while (queue.length > 0) {
    const pid = queue.shift()
    if (seen.has(pid)) continue
    seen.add(pid)
    for (const child of scan.children.get(pid) ?? []) if (!seen.has(child)) queue.push(child)
  }
  return [...seen]
}

function normalizePath(value) {
  return String(value).replace(/\//g, '\\').toLowerCase()
}

// A path fingerprint must end on a separator, quote or whitespace, otherwise
// apps/demo would also match apps/demo2.
function buildNeedle(cageDir) {
  return new RegExp(escapeRegExp(normalizePath(cageDir)) + '(?=$|[\\\\/"\'\\s])', 'i')
}

export function matchCageProcesses(scan, cageDir) {
  const needle = buildNeedle(cageDir)
  const direct = []
  for (const proc of scan.processes) {
    const exe = proc.exe ? normalizePath(proc.exe) : ''
    const cmd = proc.cmd ? normalizePath(proc.cmd) : ''
    if ((exe && needle.test(exe)) || (cmd && needle.test(cmd))) direct.push(proc.pid)
  }
  return { direct, all: descendants(scan, direct) }
}

export function isLoopback(address) {
  return /^(127\.|::1$|0\.0\.0\.0$|::$)/.test(String(address))
}

export function summarizePids(scan, pids) {
  const set = new Set(pids)
  const ports = [...new Set(scan.listen.filter((c) => set.has(c.pid)).map((c) => c.port))].sort((a, b) => a - b)
  const establishedExternal = scan.established.filter((c) => set.has(c.pid) && !isLoopback(c.remoteAddress)).length
  let workingSet = 0
  let readTransfer = 0
  let writeTransfer = 0
  for (const pid of pids) {
    const proc = scan.byPid.get(pid)
    if (!proc) continue
    workingSet += proc.workingSet
    readTransfer += proc.readTransfer
    writeTransfer += proc.writeTransfer
  }
  return { ports, establishedExternal, workingSet, readTransfer, writeTransfer }
}

export async function killTrees(pids) {
  const results = []
  for (const pid of pids) {
    try {
      const { stdout } = await execFileAsync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 20000 })
      results.push({ pid, ok: true, output: stdout.trim() })
    } catch (error) {
      const text = `${error.stdout ?? ''}${error.stderr ?? ''}`.trim()
      const notFound = /not found|找不到|no running/i.test(text)
      results.push({ pid, ok: notFound, notFound, output: text || error.message })
    }
  }
  return results
}
