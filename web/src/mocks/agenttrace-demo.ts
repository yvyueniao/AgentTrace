import { ApiError } from '../services/agenttrace-api'
import {
  buildDemoApps,
  buildDemoLedger,
  DEMO_APPS_DIR,
  DEMO_BACKUPS_DIR,
  DEMO_DESKTOP_DIR,
  DEMO_ESCALATIONS,
  DEMO_ROOT,
  type DemoApp,
} from './agenttrace-demo-data'
import type {
  AgentTraceEvent,
  AgentTraceRepository,
  Approval,
  ApprovalDecision,
  ApprovalResolved,
  AppDetail,
  AppLogs,
  AppSummary,
  CheckupItem,
  CheckupResult,
  ConfigPatch,
  ConfigUpdateResult,
  DaemonConfig,
  DiskUsage,
  Health,
  McpConfig,
  Policy,
  PolicyMode,
  RunResult,
  ShortcutResult,
  StartResult,
  StopResult,
  SystemLogEntry,
  SystemLogPage,
  SystemLogQuery,
  UninstallReceipt,
  UninstallStep,
} from '../domain/agenttrace'

const MB = 1024 * 1024
const IDLE_DAYS = 14
const SNEAK_HOURS = 12
const WRITE_WARN = 20
const LOG_WARN = 8 * MB
const DISK_WARN = 512 * MB
const APPROVAL_TIMEOUT_MS = 120000
const HARD_RED_LINES = [
  { id: 'privilege', title: '禁止提权或新增管理员' },
  { id: 'system-path', title: '禁止删改笼子外的系统路径' },
  { id: 'registry', title: '禁止修改注册表' },
  { id: 'download-execute', title: '禁止下载后直接执行' },
  { id: 'security-tamper', title: '禁止关闭系统防护' },
]
const round1 = (value: number) => Math.round(value * 10) / 10

// 公网演示仓库：与本机仓库实现同一接口，全部数据为虚构示例，可在浏览器里真实交互。
export function createDemoRepository(): AgentTraceRepository {
  const createdAt = Date.now()
  const apps = buildDemoApps(createdAt)
  const ledger = buildDemoLedger(createdAt)
  const listeners = new Set<(event: AgentTraceEvent) => void>()
  const pending = new Map<string, { record: Approval; timer: ReturnType<typeof setTimeout> }>()
  let sequence = 0
  let nextPid = 9400
  let escalation = 0
  let mode: PolicyMode = 'ask'
  let config: DaemonConfig = {
    root: DEMO_ROOT,
    appsDir: DEMO_APPS_DIR,
    backupsDir: DEMO_BACKUPS_DIR,
    desktopDir: DEMO_DESKTOP_DIR,
    host: '127.0.0.1',
    port: 4399,
    metricsIntervalMs: 60000,
    snapshotIntervalMs: 5000,
    metricsRetentionHours: 168,
    logMaxBytes: 5 * MB,
    idleDays: IDLE_DAYS,
    sneakRunHours: SNEAK_HOURS,
    writeRateWarnMBPerMin: WRITE_WARN,
    logBytesWarn: LOG_WARN,
    diskBytesWarn: DISK_WARN,
    corsOrigins: [],
  }

  const now = () => Date.now()
  const active = () => apps.filter((app) => !app.removed)
  function find(id: string) {
    const app = apps.find((item) => item.id === id && !item.removed)
    if (!app) throw new ApiError('APP_NOT_FOUND', `未找到应用：${id}`, 404)
    return app
  }
  function emit(type: AgentTraceEvent['type'], payload: unknown) {
    listeners.forEach((listener) => listener({ type, payload }))
  }
  function append(
    entry: Omit<SystemLogEntry, 'id' | 'at' | 'appId' | 'detail' | 'durationMs'> &
      Partial<Pick<SystemLogEntry, 'appId' | 'detail' | 'durationMs'>>,
  ) {
    const record: SystemLogEntry = {
      id: 'demo-' + ++sequence,
      at: new Date().toISOString(),
      appId: null,
      detail: null,
      durationMs: null,
      ...entry,
    }
    ledger.unshift(record)
    emit('system_log', record)
    return record
  }
  function diskUsage(app: DemoApp): DiskUsage {
    const { programBytes, dataBytes, logBytes } = app.disk
    return {
      programBytes,
      dataBytes,
      logBytes,
      totalBytes: programBytes + dataBytes + logBytes,
      declaredPaths: [...app.dataPaths, ...app.outputPaths].map((rel) => app.cage + '\\' + rel.replace(/\//g, '\\')),
      externalPaths: app.externalPaths.map((item) => ({
        path: item.path,
        kind: 'external',
        exists: true,
        bytes: item.bytes,
      })),
    }
  }
  function daysIdle(app: DemoApp) {
    return app.lastUsedAt ? Math.max(0, Math.floor((now() - new Date(app.lastUsedAt).getTime()) / 86400000)) : 0
  }
  function summary(app: DemoApp): AppSummary {
    const idle = daysIdle(app)
    return {
      id: app.id,
      cage: DEMO_APPS_DIR + '\\' + app.id,
      name: app.name,
      type: app.type,
      version: app.version,
      status: app.status,
      running: app.status === 'running',
      mode: app.mode,
      errorReason: app.errorReason,
      static: app.static,
      pids: [...app.pids],
      ports: [...app.ports],
      url: app.url,
      memMB: app.memMB,
      readBytes: 0,
      writeBytes: 0,
      establishedExternal: app.establishedExternal,
      logCaptured: app.mode === 'managed' && !app.static,
      note: app.note,
      runningSince: app.runningSince,
      lastUsedAt: app.lastUsedAt,
      daysIdle: idle,
      idle: idle > IDLE_DAYS,
      lastExitCode: app.lastExitCode,
      description: app.description,
      envKeyNames: [...app.envKeyNames],
      dataPaths: [...app.dataPaths],
      outputPaths: [...app.outputPaths],
      externalPaths: app.externalPaths.map((item) => item.path),
      createdAt: app.createdAt,
      updatedAt: app.updatedAt,
      disk: diskUsage(app),
    }
  }
  function describePolicy(): Policy {
    return {
      mode,
      modes: ['deny', 'ask', 'allow'],
      approvalTimeoutMs: APPROVAL_TIMEOUT_MS,
      pending: pending.size,
      file: DEMO_ROOT + '\\policy.json',
      updatedAt: new Date(createdAt).toISOString(),
      actionTypes: ['run_command', 'read_path', 'list_path'],
      hardRedLines: HARD_RED_LINES,
      note: '硬红线在任何模式下都生效；AI 通过 MCP 申请卸载时强制进入待审批队列。',
    }
  }
  function health(): Health {
    return {
      service: 'agenttrace',
      version: '1.0.0',
      ok: true,
      root: config.root,
      appsDir: config.appsDir,
      host: config.host,
      port: config.port,
      pid: 4242,
      node: 'v22.20.0',
      startedAt: new Date(createdAt - 3 * 3600000).toISOString(),
      uptimeSec: Math.round((now() - createdAt) / 1000) + 10800,
      extensions: { installer: true, policyGuard: true, sse: true, systemLog: true },
    }
  }
  function stop(app: DemoApp) {
    const stoppedPids = [...app.pids]
    app.pids = []
    app.ports = []
    app.url = null
    app.memMB = null
    app.mode = null
    app.static = false
    app.note = null
    app.establishedExternal = 0
    app.runningSince = null
    app.processes = []
    if (app.status === 'running') app.status = 'stopped'
    app.updatedAt = new Date().toISOString()
    return stoppedPids
  }
  function removeApp(app: DemoApp, options: { keepData: boolean; deleteExternalPaths: string[] }): UninstallReceipt {
    const declared = app.externalPaths.map((item) => item.path)
    const unknown = options.deleteExternalPaths.filter((item) => !declared.includes(item))
    if (unknown.length > 0) {
      throw new ApiError('INVALID_EXTERNAL_PATH', `以下路径未在说明书中登记：${unknown.join(', ')}`, 400, { declared })
    }
    const steps: UninstallStep[] = []
    const stoppedPids = stop(app)
    steps.push({ step: 'stop', stoppedPids, killed: stoppedPids, staticClosed: false, remaining: [] })
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '')
    const backupTarget = config.backupsDir + '\\' + app.id + '-' + stamp
    const backup = options.keepData
      ? {
          target: backupTarget,
          entries: [
            { source: app.cage + '\\data', target: backupTarget + '\\data', bytes: app.disk.dataBytes },
            { source: app.cage + '\\outputs', target: backupTarget + '\\outputs', bytes: 0 },
          ],
          failures: [],
          totalBytes: app.disk.dataBytes,
        }
      : null
    steps.push(backup ? { step: 'backup', ...backup } : { step: 'backup', skipped: true })
    const shortcutFile = config.desktopDir + '\\AgentTrace - ' + app.name + '.lnk'
    const shortcutRemoved = app.shortcut
    app.shortcut = false
    steps.push({ step: 'shortcut', file: shortcutFile, removed: shortcutRemoved })
    steps.push({ step: 'recycle', cage: app.cage, recycled: true })
    const externalPaths = app.externalPaths.map((item) => ({
      path: item.path,
      exists: true,
      bytes: item.bytes,
      requested: options.deleteExternalPaths.includes(item.path),
      removed: options.deleteExternalPaths.includes(item.path),
    }))
    steps.push({ step: 'externalPaths', items: externalPaths })
    app.removed = true
    append({
      category: 'system',
      action: 'app.uninstall',
      appId: app.id,
      status: 'ok',
      actor: 'user',
      summary: `已卸载 ${app.name}，笼子移入回收站`,
      detail: { keepData: options.keepData, deleteExternalPaths: options.deleteExternalPaths, cage: app.cage },
      durationMs: 640,
    })
    emit('app_state', { appId: app.id, action: 'uninstalled', at: new Date().toISOString() })
    return {
      id: app.id,
      name: app.name,
      ok: true,
      keepData: options.keepData,
      backup,
      steps,
      externalPaths,
      cage: app.cage,
      recycled: true,
    }
  }

  return {
    mode: 'demo',
    health: async () => health(),
    listApps: async () => active().map(summary),
    appDetail: async (id) => {
      const app = find(id)
      const info = summary(app)
      return {
        ...info,
        processes: app.status === 'running' ? app.processes : [],
        metrics: app.metrics,
        network: {
          realtimeSpeed: false,
          reason: 'Windows 非管理员无法获取单进程实时网速，这里只提供活跃外部连接数',
          establishedExternal: app.establishedExternal,
        },
      } satisfies AppDetail
    },
    appLogs: async (id, tail = 200) => {
      const app = find(id)
      return {
        id: app.id,
        file: app.cage + '\\logs\\runtime.log',
        rotatedExists: false,
        lines: app.logs.slice(-tail),
        archives: [],
      } satisfies AppLogs
    },
    startApp: async (id) => {
      const app = find(id)
      if (app.status === 'running') throw new ApiError('ALREADY_RUNNING', `应用 ${app.id} 已在运行`, 409)
      if (app.portOwner) {
        append({
          category: 'system',
          action: 'app.start',
          appId: app.id,
          status: 'failed',
          actor: 'user',
          summary: `启动失败：端口 ${app.port} 已被本机其他程序占用`,
          detail: { code: 'EADDRINUSE', port: app.port },
        })
        throw new ApiError('SPAWN_FAILED', `启动失败：端口 ${app.port} 已被本机其他程序占用（EADDRINUSE）`, 500)
      }
      const pid = ++nextPid
      const startedAt = new Date().toISOString()
      app.status = 'running'
      app.mode = 'managed'
      app.errorReason = null
      app.static = app.type === 'static_web'
      app.pids = app.static ? [] : [pid]
      app.ports = app.port ? [app.port] : app.static ? [4533] : []
      app.url = app.type === 'web_service' || app.static ? `http://127.0.0.1:${app.ports[0]}/` : null
      app.memMB = app.static ? null : round1(app.metrics.at(-1)?.memMB ?? 64)
      app.runningSince = startedAt
      app.lastUsedAt = startedAt
      app.lastExitCode = null
      app.note = app.static ? '静态服务由守护进程内置提供，无独立进程' : null
      app.processes = app.static
        ? []
        : [
            {
              pid,
              ppid: 4120,
              name: app.type === 'portable_exe' ? 'dict.exe' : 'node.exe',
              exe: app.cage + '\\app\\' + (app.type === 'portable_exe' ? 'dict.exe' : 'server.mjs'),
              cmd: app.type === 'portable_exe' ? 'dict.exe' : 'node app/server.mjs',
              memMB: app.memMB ?? 0,
            },
          ]
      app.logs.push(`${startedAt.slice(0, 19).replace('T', ' ')} [info] 由 AgentTrace 启动`)
      app.updatedAt = startedAt
      append({
        category: 'system',
        action: 'app.start',
        appId: app.id,
        status: 'ok',
        actor: 'user',
        summary: `已启动 ${app.name}`,
        detail: { pid: app.pids[0] ?? null, ports: app.ports },
        durationMs: 260,
      })
      emit('app_state', { appId: app.id, action: 'started', at: startedAt })
      return {
        id: app.id,
        mode: 'managed',
        static: app.static,
        pid: app.pids[0] ?? null,
        ports: app.ports,
        url: app.url,
        startedAt,
      } satisfies StartResult
    },
    stopApp: async (id) => {
      const app = find(id)
      const stoppedPids = stop(app)
      const at = new Date().toISOString()
      app.logs.push(`${at.slice(0, 19).replace('T', ' ')} [info] 用户主动关闭`)
      append({
        category: 'system',
        action: 'app.stop',
        appId: app.id,
        status: 'ok',
        actor: 'user',
        summary: `已停止 ${app.name}`,
        detail: { stoppedPids },
        durationMs: 420,
      })
      emit('app_state', { appId: app.id, action: 'stopped', at })
      return { id: app.id, stoppedPids, killed: stoppedPids, staticClosed: false, remaining: [] } satisfies StopResult
    },
    runOnce: async (id) => {
      const app = find(id)
      if (app.type !== 'script') throw new ApiError('NOT_RUNNABLE', '只有 script 形态支持「运行一次」', 400)
      const at = new Date().toISOString()
      const output = ['扫描 12 个文件', '已改名 12 个文件', '完成，退出码 0'].join('\n')
      app.lastUsedAt = at
      app.lastExitCode = 0
      app.updatedAt = at
      for (const line of output.split('\n')) app.logs.push(`${at.slice(0, 19).replace('T', ' ')} [info] ${line}`)
      append({
        category: 'system',
        action: 'app.run',
        appId: app.id,
        status: 'ok',
        actor: 'user',
        summary: `运行一次 ${app.name}，退出码 0`,
        detail: { exitCode: 0 },
        durationMs: 1200,
      })
      emit('app_state', { appId: app.id, action: 'ran', at })
      return {
        id: app.id,
        exitCode: 0,
        signal: null,
        error: null,
        timedOut: false,
        durationMs: 1200,
        output,
        logFile: app.cage + '\\logs\\runtime.log',
      } satisfies RunResult
    },
    createShortcut: async (id) => {
      const app = find(id)
      app.shortcut = true
      const file = config.desktopDir + '\\AgentTrace - ' + app.name + '.lnk'
      append({
        category: 'system',
        action: 'app.shortcut.create',
        appId: app.id,
        status: 'ok',
        actor: 'user',
        summary: '已生成桌面托管快捷方式',
        detail: { file },
      })
      return { id: app.id, file, target: 'node', args: `agenttrace start ${app.id}` } satisfies ShortcutResult
    },
    removeShortcut: async (id) => {
      const app = find(id)
      const file = config.desktopDir + '\\AgentTrace - ' + app.name + '.lnk'
      const removed = app.shortcut
      app.shortcut = false
      append({
        category: 'system',
        action: 'app.shortcut.delete',
        appId: app.id,
        status: 'ok',
        actor: 'user',
        summary: removed ? '已移除桌面托管快捷方式' : '桌面没有托管快捷方式，无需移除',
        detail: { file },
      })
      return { id: app.id, file, removed } satisfies ShortcutResult
    },
    uninstall: async (id, options) => removeApp(find(id), options),
    checkup: async () => {
      const items: CheckupItem[] = []
      for (const app of active()) {
        const info = summary(app)
        if (app.status === 'error' && app.port && app.portOwner) {
          items.push({
            appId: app.id,
            name: app.name,
            category: 'port',
            severity: 'high',
            title: '端口冲突',
            detail: `声明端口 ${app.port} 已被本机其他进程占用（pid ${app.portOwner.pid} ${app.portOwner.name}）`,
            actions: [],
            hint: '占用者是别的程序：请到该程序释放端口，或把 port 改成空闲端口后重启',
          })
        }
        if (app.status === 'running' && app.runningSince) {
          const hours = round1((now() - new Date(app.runningSince).getTime()) / 3600000)
          if (hours > SNEAK_HOURS) {
            items.push({
              appId: app.id,
              name: app.name,
              category: 'runaway',
              severity: 'medium',
              title: '疑似偷跑',
              detail: `已连续运行 ${hours} 小时（阈值 ${SNEAK_HOURS} 小时），启动来源：${app.mode === 'external' ? '外部启动' : '托管启动'}`,
              actions: ['stop'],
            })
          }
        }
        const latest = app.metrics.at(-1)
        if (
          app.status === 'running' &&
          latest &&
          typeof latest.writeMBpm === 'number' &&
          latest.writeMBpm > WRITE_WARN
        ) {
          items.push({
            appId: app.id,
            name: app.name,
            category: 'runaway',
            severity: 'high',
            title: '磁盘写入异常',
            detail: `最近一次采样写入速率 ${latest.writeMBpm} MB/min（阈值 ${WRITE_WARN} MB/min）`,
            actions: ['stop', 'logs'],
          })
        }
        if (app.disk.logBytes > LOG_WARN) {
          items.push({
            appId: app.id,
            name: app.name,
            category: 'disk',
            severity: 'medium',
            title: '日志体积异常',
            detail: `logs/ 已达 ${round1(app.disk.logBytes / MB)} MB（阈值 ${LOG_WARN / MB} MB）`,
            actions: ['logs'],
          })
        }
        if (info.disk.totalBytes > DISK_WARN) {
          items.push({
            appId: app.id,
            name: app.name,
            category: 'disk',
            severity: 'medium',
            title: '磁盘占用过大',
            detail: `笼子总占用 ${round1(info.disk.totalBytes / MB)} MB（阈值 ${DISK_WARN / MB} MB）`,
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
            detail: `距上次使用 ${info.daysIdle} 天（阈值 ${IDLE_DAYS} 天）`,
            actions: ['uninstall'],
          })
        }
      }
      const counts: Record<string, number> = { runaway: 0, port: 0, disk: 0, idle: 0 }
      for (const item of items) counts[item.category] += 1
      return { generatedAt: new Date().toISOString(), checked: active().length, counts, items } satisfies CheckupResult
    },
    policy: async () => describePolicy(),
    updatePolicy: async (patch) => {
      if (patch.mode !== undefined) {
        if (!['deny', 'ask', 'allow'].includes(patch.mode)) {
          throw new ApiError('INVALID_POLICY', 'mode 只能是 deny / ask / allow', 400)
        }
        mode = patch.mode
      }
      append({
        category: 'system',
        action: 'policy.update',
        status: 'ok',
        actor: 'user',
        summary: `越界执行策略更新为 ${mode}`,
        detail: { mode, approvalTimeoutMs: APPROVAL_TIMEOUT_MS },
      })
      return describePolicy()
    },
    approvals: async () => [...pending.values()].map((item) => item.record),
    decide: async (id, decision: ApprovalDecision, note) => {
      const item = pending.get(id)
      if (!item) throw new ApiError('APPROVAL_NOT_FOUND', '审批项不存在、已处理或已超时', 404)
      if (decision !== 'approve' && decision !== 'reject') {
        throw new ApiError('INVALID_DECISION', 'decision 只能是 approve / reject', 400)
      }
      clearTimeout(item.timer)
      pending.delete(id)
      const { record } = item
      const resolved: ApprovalResolved = {
        id,
        kind: record.kind,
        appId: record.appId,
        decision,
        by: 'user',
        note: note ?? null,
        reason: decision === 'approve' ? 'approved' : 'rejected',
        at: new Date().toISOString(),
      }
      emit('approval_resolved', resolved)
      append({
        category: 'escalation',
        action: 'approval.' + decision,
        appId: record.appId,
        status: decision === 'approve' ? 'ok' : 'denied',
        actor: 'user',
        summary: `${record.title} → ${decision === 'approve' ? '同意' : '拒绝'}`,
        detail: { id, note: resolved.note, request: record.request },
      })
      if (decision === 'approve' && record.kind === 'custom_action') {
        append({
          category: 'escalation',
          action: 'custom_action.executed',
          appId: record.appId,
          status: 'ok',
          actor: 'mcp',
          summary: 'run_command 执行成功（退出码 0）',
          detail: { ...record.request, cwd: DEMO_APPS_DIR + '\\' + record.appId + '\\app', exitCode: 0 },
          durationMs: 1800,
        })
      }
      if (decision === 'approve' && record.kind === 'uninstall' && record.appId) {
        const target = apps.find((app) => app.id === record.appId && !app.removed)
        if (target) {
          removeApp(target, {
            keepData: record.request.keepData ?? false,
            deleteExternalPaths: record.request.deleteExternalPaths ?? [],
          })
        }
      }
      return resolved
    },
    systemLogs: async (filters: SystemLogQuery) => {
      const rows = ledger.filter((entry) => {
        if (filters.category && entry.category !== filters.category) return false
        if (filters.appId && entry.appId !== filters.appId) return false
        if (filters.status && entry.status !== filters.status) return false
        return true
      })
      const limit = Math.min(Math.max(filters.limit ?? 100, 1), 1000)
      return {
        file: DEMO_ROOT + '\\audit.jsonl',
        total: rows.length,
        entries: rows.slice(0, limit),
      } satisfies SystemLogPage
    },
    mcpConfig: async () =>
      ({
        config: {
          mcpServers: {
            agenttrace: {
              command: 'C:\\Program Files\\nodejs\\node.exe',
              args: [DEMO_ROOT + '\\app\\mcp\\server.mjs'],
              env: { AGENTTRACE_PORT: '4399' },
            },
          },
        },
        nodePath: 'C:\\Program Files\\nodejs\\node.exe',
        serverPath: DEMO_ROOT + '\\app\\mcp\\server.mjs',
        daemon: 'http://127.0.0.1:4399',
        note: '演示模式下的示例配置；真实路径请在本机真实模式的设置页复制。',
      }) satisfies McpConfig,
    config: async () => ({ ...config }),
    updateConfig: async (patch: ConfigPatch) => {
      if (patch.appsDir === undefined) throw new ApiError('EMPTY_CONFIG_PATCH', '没有可更新的配置项', 400)
      const next = patch.appsDir.trim()
      if (next === '') throw new ApiError('INVALID_CONFIG_VALUE', 'appsDir 的取值非法', 400)
      const previous = config.appsDir
      if (next !== previous) {
        if (/^[A-Za-z]:\\?$/.test(next) || next === '/') {
          throw new ApiError('INVALID_CONFIG_VALUE', 'appsDir 不能是磁盘根目录', 400)
        }
        if (next.startsWith(previous) || previous.startsWith(next)) {
          throw new ApiError('APPS_DIR_NESTED', '新的托管目录不能与当前目录互相嵌套', 400)
        }
        if (active().some((app) => app.status === 'running')) {
          throw new ApiError('APPS_DIR_BUSY', '有应用正在运行，请先全部停止再迁移托管目录', 409)
        }
        const existing = active()
        if (existing.length > 0 && patch.migrate !== true) {
          throw new ApiError(
            'APPS_DIR_NOT_EMPTY',
            `当前托管目录内已有 ${existing.length} 个应用，迁移请传 migrate: true`,
            409,
            { apps: existing.map((app) => app.id) },
          )
        }
        for (const app of existing) app.cage = next + '\\' + app.id
        config = { ...config, appsDir: next }
      }
      append({
        category: 'system',
        action: 'config.update',
        status: 'ok',
        actor: 'user',
        summary: `托管目录更新为 ${config.appsDir}`,
        detail: { appsDir: config.appsDir, migrate: patch.migrate === true },
      })
      return {
        config: { ...config },
        migrated: patch.migrate === true ? active().map((app) => app.id) : [],
        previousAppsDir: previous,
      } satisfies ConfigUpdateResult
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    async simulateEscalation() {
      const templates = DEMO_ESCALATIONS.filter((item) => apps.some((app) => app.id === item.appId && !app.removed))
      if (templates.length === 0) {
        throw new ApiError('NO_DEMO_APP', '演示应用已全部卸载，刷新页面即可重新开始演示', 409)
      }
      const template = templates[escalation++ % templates.length]
      const id = 'demo-apr-' + (sequence + 1)
      const created = new Date()
      const record: Approval = {
        id,
        kind: template.kind,
        appId: template.appId,
        title: template.title,
        request: { ...template.request },
        actor: 'mcp',
        createdAt: created.toISOString(),
        expiresAt: new Date(created.getTime() + APPROVAL_TIMEOUT_MS).toISOString(),
      }
      const timer = setTimeout(() => {
        if (!pending.delete(id)) return
        const resolved: ApprovalResolved = {
          id,
          kind: record.kind,
          appId: record.appId,
          decision: 'reject',
          by: 'timeout',
          note: '审批超时，自动拒绝',
          reason: 'timeout',
          at: new Date().toISOString(),
        }
        emit('approval_resolved', resolved)
        append({
          category: 'escalation',
          action: 'approval.timeout',
          appId: record.appId,
          status: 'denied',
          actor: 'system',
          summary: `${record.title} 超时自动拒绝`,
          detail: { id },
        })
      }, APPROVAL_TIMEOUT_MS) as ReturnType<typeof setTimeout> & { unref?: () => void }
      timer.unref?.()
      pending.set(id, { record, timer })
      emit('pending_approval', record)
      append({
        category: 'escalation',
        action: 'approval.requested',
        appId: record.appId,
        status: 'pending',
        actor: 'mcp',
        summary: record.title,
        detail: { id, request: record.request },
      })
    },
  }
}
