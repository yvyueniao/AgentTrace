import fs from 'node:fs'
import path from 'node:path'
import { AppError } from './errors.mjs'
import { isInside, pathSize, writeTextAtomic } from './fsx.mjs'
import { descendants, matchCageProcesses, scanSystem, summarizePids } from './sysprobe.mjs'

const MB = 1024 * 1024
const round1 = (value) => Math.round(value * 10) / 10
const diskCache = new Map()
const DISK_TTL_RUNNING_MS = 60 * 1000
const DISK_TTL_IDLE_MS = 5 * 60 * 1000
const pendingDiskRefresh = new Map()
let diskRefreshScheduled = false
const appendCounters = new Map()
// listApps 是高频快照调用，不能每次为每个应用读整个 metrics 文件。
const lastPointCache = new Map()
const POINT_TTL_MS = 5000

export function metricsFile(ctx, app) {
  return path.join(ctx.registry.cageDir(app.id), 'logs', 'metrics.jsonl')
}

function computeDiskUsage(ctx, app) {
  const cage = ctx.registry.cageDir(app.id)
  const dirs = {
    app: path.join(cage, 'app'),
    env: path.join(cage, 'env'),
    data: path.join(cage, 'data'),
    outputs: path.join(cage, 'outputs'),
    logs: path.join(cage, 'logs'),
  }
  const sizes = {
    program: pathSize(dirs.app) + pathSize(dirs.env),
    data: pathSize(dirs.data) + pathSize(dirs.outputs),
    logs: pathSize(dirs.logs),
  }
  const declared = []
  const externalPaths = []
  for (const rel of [...(app.dataPaths ?? []), ...(app.outputPaths ?? [])]) {
    const abs = path.resolve(cage, rel)
    if (!isInside(cage, abs)) {
      externalPaths.push({ path: abs, declared: rel, kind: 'declared-outside', exists: fs.existsSync(abs), bytes: pathSize(abs) })
      continue
    }
    if (declared.some((known) => isInside(known, abs))) continue
    if (Object.values(dirs).includes(abs)) continue
    declared.push(abs)
    const bytes = pathSize(abs)
    const bucket = [dirs.app, dirs.env].some((dir) => isInside(dir, abs))
      ? 'program'
      : [dirs.data, dirs.outputs].some((dir) => isInside(dir, abs))
        ? 'data'
        : isInside(dirs.logs, abs)
          ? 'logs'
          : null
    if (bucket === 'data') continue
    if (bucket) {
      sizes[bucket] = Math.max(0, sizes[bucket] - bytes)
      sizes.data += bytes
    } else {
      sizes.data += bytes
    }
  }
  for (const abs of app.externalPaths ?? []) {
    externalPaths.push({ path: abs, kind: 'external', exists: fs.existsSync(abs), bytes: pathSize(abs) })
  }
  // 笼外自定义数据目录单独分桶，不并进 dataBytes / totalBytes（诚实分桶）。
  let customDataDir = null
  if (app.dataDir) {
    const exists = fs.existsSync(app.dataDir)
    customDataDir = { path: app.dataDir, exists, bytes: exists ? pathSize(app.dataDir) : 0 }
  }
  return {
    programBytes: sizes.program,
    dataBytes: sizes.data,
    logBytes: sizes.logs,
    totalBytes: sizes.program + sizes.data + sizes.logs,
    declaredPaths: declared,
    externalPaths,
    customDataDir,
  }
}

function drainDiskRefreshQueue() {
  diskRefreshScheduled = false
  const next = pendingDiskRefresh.entries().next()
  if (next.done) return
  const [cacheKey, task] = next.value
  pendingDiskRefresh.delete(cacheKey)
  try {
    const value = computeDiskUsage(task.ctx, task.app)
    diskCache.set(cacheKey, { at: Date.now(), value })
  } catch {
    /* 应用可能已被卸载，忽略过期刷新任务 */
  }
  if (pendingDiskRefresh.size > 0) {
    diskRefreshScheduled = true
    setTimeout(drainDiskRefreshQueue, 15).unref()
  }
}

function scheduleDiskRefresh(cacheKey, ctx, app) {
  if (!pendingDiskRefresh.has(cacheKey)) {
    pendingDiskRefresh.set(cacheKey, { ctx, app })
  }
  if (!diskRefreshScheduled) {
    diskRefreshScheduled = true
    setTimeout(drainDiskRefreshQueue, 15).unref()
  }
}

// Three honest buckets. Declared tier 2 paths are moved out of the program bucket so they are never counted twice.
export function diskUsage(ctx, app, { cache = true, running = true, staleWhileRevalidate = false } = {}) {
  const cacheKey = `${ctx.config.appsDir}|${app.id}|${app.dataDir ?? ''}`
  const ttl = running ? DISK_TTL_RUNNING_MS : DISK_TTL_IDLE_MS
  const cached = diskCache.get(cacheKey)
  if (cache && cached) {
    if (Date.now() - cached.at < ttl) return cached.value
    if (staleWhileRevalidate) {
      scheduleDiskRefresh(cacheKey, ctx, app)
      return cached.value
    }
  }
  const value = computeDiskUsage(ctx, app)
  diskCache.set(cacheKey, { at: Date.now(), value })
  return value
}

// Path and port fingerprints catch instances the user started outside the console.
export function inspectApp(ctx, scan, app, { persist = true } = {}) {
  const cage = ctx.registry.cageDir(app.id)
  let entry = ctx.runtime.get(app.id) ?? {}
  const handle = ctx.statics.get(app.id)
  const matched = matchCageProcesses(scan, cage)
  const pids = new Set(matched.all)
  let managedAlive = false
  // Only a process this daemon actually spawned counts as managed; a pid left over from an
  // earlier daemon run is reported as externally started because its output is not ours.
  if (entry.pid && ctx.children.has(app.id) && scan.byPid.has(entry.pid)) {
    const proc = scan.byPid.get(entry.pid)
    if (!entry.processName || proc.name.toLowerCase() === String(entry.processName).toLowerCase()) {
      managedAlive = true
      for (const pid of descendants(scan, [entry.pid])) pids.add(pid)
    }
  }
  const pidList = [...pids].sort((a, b) => a - b)
  const running = pidList.length > 0 || Boolean(handle)
  const mode = !running ? null : managedAlive || handle ? 'managed' : 'external'
  // Not running and the last outcome was not a user stop: a spawn failure or a non zero exit.
  const abnormalExit = typeof entry.lastExitCode === 'number' && entry.lastExitCode !== 0
  const failed = !running && (Boolean(entry.lastError) || abnormalExit)
  const errorReason = !failed
    ? null
    : entry.lastError
      ? `启动失败：${entry.lastError}`
      : `上次异常退出，退出码 ${entry.lastExitCode}`
  const summary = summarizePids(scan, pidList)
  const ports = handle ? [...new Set([handle.port, ...summary.ports])].sort((a, b) => a - b) : summary.ports
  const now = Date.now()
  if (persist && mode === 'external') {
    const iso = new Date(now).toISOString()
    entry = ctx.runtime.set(app.id, {
      mode: 'external',
      pid: null,
      staticPort: null,
      firstSeenExternalAt: entry.firstSeenExternalAt ?? iso,
      lastSeenAt: iso,
      lastUsedAt: iso,
    })
  }
  const lastUsedAt = entry.lastUsedAt ?? app.createdAt ?? null
  const reference = lastUsedAt ? new Date(lastUsedAt).getTime() : now
  const daysIdle = Math.max(0, Math.floor((now - reference) / 86400000))
  const runningSince = mode === 'managed' ? entry.startedAt ?? null : mode === 'external' ? entry.firstSeenExternalAt ?? null : null
  const expectedUrl = handle
    ? `http://127.0.0.1:${handle.port}/`
    : app.type === 'web_service' && app.port
      ? `http://127.0.0.1:${app.port}${app.openPath ?? '/'}`
      : null
  const url = handle
    ? `http://127.0.0.1:${handle.port}/`
    : app.type === 'web_service' && app.port && ports.includes(app.port)
      ? `http://127.0.0.1:${app.port}${app.openPath ?? '/'}`
      : null
  return {
    id: app.id,
    name: app.name,
    type: app.type,
    version: app.version ?? null,
    status: running ? 'running' : failed ? 'error' : 'stopped',
    running,
    mode,
    errorReason,
    static: Boolean(handle),
    pids: pidList,
    ports,
    url,
    expectedUrl,
    memMB: pidList.length > 0 ? round1(summary.workingSet / MB) : null,
    readBytes: summary.readTransfer,
    writeBytes: summary.writeTransfer,
    establishedExternal: summary.establishedExternal,
    logCaptured: mode === 'managed' && !handle,
    note: handle
      ? '静态服务由守护进程内置提供，无独立进程'
      : mode === 'external'
        ? '外部启动：未接管终端输出，仅可监控与关闭'
        : null,
    runningSince,
    lastUsedAt,
    daysIdle,
    idle: daysIdle > ctx.config.idleDays,
    lastExitCode: entry.lastExitCode ?? null,
  }
}

// 最近 1 小时最后一个采样点带 5 秒缓存，避免列表页反复读盘。
function latestPoint(ctx, app) {
  const key = `${ctx.config.appsDir}|${app.id}`
  const cached = lastPointCache.get(key)
  if (cached && Date.now() - cached.at < POINT_TTL_MS) return cached.point
  const point = readMetrics(ctx, app, { hours: 1 }).at(-1) ?? null
  lastPointCache.set(key, { at: Date.now(), point })
  return point
}

export function describeApp(ctx, scan, app, options = {}) {
  const info = inspectApp(ctx, scan, app)
  const point = latestPoint(ctx, app)
  const writeMBpm = typeof point?.writeMBpm === 'number' ? point.writeMBpm : null
  const disk = diskUsage(ctx, app, {
    cache: options.diskCache ?? true,
    running: info.running,
    staleWhileRevalidate: options.staleWhileRevalidate ?? false,
  })
  return {
    ...info,
    writeMBpm,
    writeAlert: writeMBpm !== null && writeMBpm > ctx.config.writeRateWarnMBPerMin,
    cage: ctx.registry.cageDir(app.id),
    description: app.description ?? '',
    usageHint: app.usageHint ?? '',
    icon: app.icon ?? null,
    dataDir:
      app.dataDir && disk.customDataDir
        ? { custom: true, path: app.dataDir, exists: disk.customDataDir.exists, bytes: disk.customDataDir.bytes }
        : null,
    envKeyNames: app.envKeyNames ?? [],
    dataPaths: app.dataPaths ?? [],
    outputPaths: app.outputPaths ?? [],
    externalPaths: app.externalPaths ?? [],
    createdAt: app.createdAt ?? null,
    updatedAt: app.updatedAt ?? null,
    disk,
  }
}

// Status reads reuse the background refresher's latest snapshot, so page switches stay instant.
// ?fresh=1 forces a full scan with current TCP connections.
const SNAPSHOT_MAX_AGE_MS = 10000

export async function listApps(ctx, { fresh = false } = {}) {
  const scan = await scanSystem(fresh ? { maxAgeMs: 0, full: true } : { maxAgeMs: SNAPSHOT_MAX_AGE_MS, full: false })
  return ctx.registry.list().map((app) => describeApp(ctx, scan, app, { staleWhileRevalidate: true }))
}

export function readMetrics(ctx, app, { hours } = {}) {
  const file = metricsFile(ctx, app)
  const cutoff = Date.now() - (hours ?? ctx.config.metricsRetentionHours) * 3600 * 1000
  let content = ''
  try {
    content = fs.readFileSync(file, 'utf8')
  } catch {
    return []
  }
  const points = []
  for (const line of content.split(/\r?\n/)) {
    if (!line.trim()) continue
    try {
      const point = JSON.parse(line)
      if (new Date(point.t).getTime() >= cutoff) points.push(point)
    } catch {
      /* skip a damaged line */
    }
  }
  return points
}

export async function detailApp(ctx, id, { hours, fresh = false } = {}) {
  const app = ctx.registry.get(id)
  const scan = await scanSystem(fresh ? { maxAgeMs: 0, full: true } : { maxAgeMs: SNAPSHOT_MAX_AGE_MS, full: false })
  const info = describeApp(ctx, scan, app, { diskCache: !fresh })
  const processes = info.pids
    .map((pid) => scan.byPid.get(pid))
    .filter(Boolean)
    .map((proc) => ({
      pid: proc.pid,
      ppid: proc.ppid,
      name: proc.name,
      exe: proc.exe,
      cmd: proc.cmd,
      memMB: round1(proc.workingSet / MB),
    }))
  return {
    ...info,
    processes,
    metrics: readMetrics(ctx, app, { hours }),
    network: {
      realtimeSpeed: false,
      reason: 'Windows 非管理员无法获取单进程实时网速，这里只提供活跃外部连接数',
      establishedExternal: info.establishedExternal,
    },
  }
}

function pruneMetrics(ctx, app) {
  const file = metricsFile(ctx, app)
  let content = ''
  try {
    content = fs.readFileSync(file, 'utf8')
  } catch {
    return
  }
  const cutoff = Date.now() - ctx.config.metricsRetentionHours * 3600 * 1000
  const kept = content
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
    .filter((line) => {
      try {
        return new Date(JSON.parse(line).t).getTime() >= cutoff
      } catch {
        return false
      }
    })
  writeTextAtomic(file, kept.length > 0 ? `${kept.join('\n')}\n` : '')
}

function appendMetric(ctx, app, point) {
  const file = metricsFile(ctx, app)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.appendFileSync(file, `${JSON.stringify(point)}\n`)
  const counter = (appendCounters.get(app.id) ?? 0) + 1
  appendCounters.set(app.id, counter)
  if (counter % 20 === 0) pruneMetrics(ctx, app)
}

function buildPoint(info, previous, at) {
  const minutes = previous ? (at - previous.at) / 60000 : null
  const rate = (current, before) =>
    minutes && minutes > 0 ? round1(Math.max(0, current - before) / MB / minutes) : null
  return {
    t: new Date(at).toISOString(),
    mode: info.mode,
    kind: info.static ? 'static' : 'process',
    pids: info.pids,
    memMB: info.memMB,
    readMB: round1(info.readBytes / MB),
    writeMB: round1(info.writeBytes / MB),
    readMBpm: previous ? rate(info.readBytes, previous.read) : null,
    writeMBpm: previous ? rate(info.writeBytes, previous.write) : null,
    listenPorts: info.ports,
    establishedExternal: info.establishedExternal,
    note: info.static ? '静态服务由守护进程内置提供，无独立进程' : undefined,
  }
}

// One background loop with two cadences: a light snapshot every snapshotIntervalMs keeps status
// fresh, and a full scan every metricsIntervalMs writes the history points while an app runs.
export function startSampler(ctx) {
  const previous = new Map()
  let stopped = false
  const tick = async (full = true) => {
    const scan = await scanSystem({ full })
    for (const app of ctx.registry.list()) {
      if (ctx.stopping?.has(app.id)) {
        previous.delete(app.id)
        continue
      }
      const rt = ctx.runtime.get(app.id)
      if (rt?.stoppedAt && scan.at <= Date.parse(rt.stoppedAt)) {
        previous.delete(app.id)
        continue
      }
      const info = inspectApp(ctx, scan, app)
      if (!info.running) {
        previous.delete(app.id)
        continue
      }
      if (!full) continue
      const point = buildPoint(info, previous.get(app.id), scan.at)
      previous.set(app.id, { at: scan.at, read: info.readBytes, write: info.writeBytes })
      appendMetric(ctx, app, point)
    }
  }
  const loop = async () => {
    let lastFullAt = 0
    while (!stopped) {
      const started = Date.now()
      const full = started - lastFullAt >= ctx.config.metricsIntervalMs
      try {
        await tick(full)
        if (full) lastFullAt = started
      } catch (error) {
        ctx.onError?.(error)
      }
      const wait = Math.max(0, ctx.config.snapshotIntervalMs - (Date.now() - started))
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
    }
  }
  loop().catch((error) => ctx.onError?.(error))
  return { tick, stop: () => { stopped = true } }
}

export async function runCheckup(ctx, { id } = {}) {
  const scan = await scanSystem()
  const apps = id ? [ctx.registry.get(id)] : ctx.registry.list()
  const items = []
  const portOwners = new Map()
  const now = Date.now()
  const hours = (value) => Math.round(((now - new Date(value).getTime()) / 3600000) * 10) / 10
  for (const app of apps) {
    const info = inspectApp(ctx, scan, app)
    const disk = diskUsage(ctx, app, { cache: false })
    const entry = ctx.runtime.get(app.id) ?? {}
    if (entry.pid && !info.pids.includes(entry.pid) && info.pids.length > 0) {
      items.push({
        appId: app.id,
        name: app.name,
        category: 'runaway',
        severity: 'high',
        title: '孤儿进程',
        detail: `原托管进程（运行编号 ${entry.pid}）已不存在，但仍有 ${info.pids.length} 个关联进程存活（运行编号 ${info.pids.join(', ')}）`,
        actions: ['stop'],
      })
    }
    if (info.running && info.runningSince && now - new Date(info.runningSince).getTime() > ctx.config.sneakRunHours * 3600000) {
      items.push({
        appId: app.id,
        name: app.name,
        category: 'runaway',
        severity: 'medium',
        title: '疑似偷跑',
        detail: `已连续运行 ${hours(info.runningSince)} 小时（阈值 ${ctx.config.sneakRunHours} 小时），启动来源：${info.mode === 'external' ? '外部启动' : entry.source ?? 'api'}`,
        actions: ['stop'],
      })
    }
    const recent = readMetrics(ctx, app, { hours: 1 })
    const latest = recent.at(-1)
    if (latest && typeof latest.writeMBpm === 'number' && latest.writeMBpm > ctx.config.writeRateWarnMBPerMin) {
      items.push({
        appId: app.id,
        name: app.name,
        category: 'runaway',
        severity: 'high',
        title: '磁盘写入异常',
        detail: `最近一次采样写入速率 ${latest.writeMBpm} MB/min（阈值 ${ctx.config.writeRateWarnMBPerMin} MB/min）`,
        actions: ['stop', 'logs'],
      })
    }
    if (app.port) {
      const owner = scan.listen.find((c) => c.port === app.port)
      if (owner && !info.pids.includes(owner.pid)) {
        const proc = scan.byPid.get(owner.pid)
        items.push({
          appId: app.id,
          name: app.name,
          category: 'port',
          severity: 'high',
          title: '端口冲突',
          detail: `声明端口 ${app.port} 已被本机其他进程占用（运行编号 ${owner.pid} ${proc?.name ?? '未知'}）`,
          // Stopping this app cannot free a port owned by an unrelated program.
          actions: [],
          hint: '占用者与本应用无关，停止本应用无效：请到该程序释放端口，或把说明书里的端口改成空闲端口后重启',
        })
      }
    }
    for (const port of info.ports) {
      if (!portOwners.has(port)) portOwners.set(port, [])
      portOwners.get(port).push({ appId: app.id, name: app.name })
    }
    if (disk.logBytes > ctx.config.logBytesWarn) {
      items.push({
        appId: app.id,
        name: app.name,
        category: 'disk',
        severity: 'medium',
        title: '日志体积异常',
        detail: `运行日志已占 ${round1(disk.logBytes / MB)} MB（阈值 ${round1(ctx.config.logBytesWarn / MB)} MB）`,
        actions: ['logs'],
      })
    }
    if (disk.totalBytes > ctx.config.diskBytesWarn) {
      items.push({
        appId: app.id,
        name: app.name,
        category: 'disk',
        severity: 'medium',
        title: '磁盘占用过大',
        detail: `笼子总占用 ${round1(disk.totalBytes / MB)} MB（阈值 ${round1(ctx.config.diskBytesWarn / MB)} MB）`,
        actions: ['uninstall'],
      })
    }
    if (info.idle) {
      items.push({
        appId: app.id,
        name: app.name,
        category: 'idle',
        severity: 'low',
        title: '久未使用',
        detail: `距上次使用 ${info.daysIdle} 天（阈值 ${ctx.config.idleDays} 天）`,
        actions: ['uninstall'],
      })
    }
  }
  for (const [port, owners] of portOwners) {
    if (owners.length < 2) continue
    for (const owner of owners) {
      items.push({
        appId: owner.appId,
        name: owner.name,
        category: 'port',
        severity: 'medium',
        title: '端口冲突',
        detail: `端口 ${port} 同时被 ${owners.map((o) => o.appId).join('、')} 监听`,
        actions: ['stop'],
      })
    }
  }
  const counts = { runaway: 0, port: 0, disk: 0, idle: 0 }
  for (const item of items) counts[item.category] += 1
  return { generatedAt: new Date(now).toISOString(), checked: apps.length, counts, items }
}
