import { ApiError } from '../services/agenttrace-api'
import {
  buildDemoAppFromDraft,
  buildDemoApps,
  buildDemoDraft,
  buildDemoLedger,
  DEMO_APPS_DIR,
  DEMO_BACKUPS_DIR,
  DEMO_DESKTOP_DIR,
  DEMO_DRAFT_ID,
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
  AppParam,
  AppParamsPayload,
  AppSummary,
  CheckupItem,
  CheckupResult,
  ConfigPatch,
  ConfigUpdateResult,
  DaemonConfig,
  DiskUsage,
  Health,
  InstallDraft,
  InstallDraftPatch,
  LaunchPreview,
  McpConfig,
  McpInstallResult,
  McpTarget,
  McpTargetsStatus,
  ParamValue,
  Policy,
  PolicyMode,
  RunResult,
  ShortcutResult,
  SkillInstallResult,
  SkillStatus,
  SkillTargetStatus,
  StartResult,
  StopResult,
  SystemLogEntry,
  SystemLogPage,
  SystemLogQuery,
  UninstallProgressEvent,
  UninstallReceipt,
  UninstallStep,
} from '../domain/agenttrace'
import { BUILTIN_ICON_NAMES, isHexIconBase, isPresetIconBase } from '../domain/agenttrace'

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
const IS_TEST_ENV =
  Boolean((import.meta as { env?: { VITEST?: unknown } }).env?.VITEST) || typeof window === 'undefined'
const pause = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })

function makeDemoMcpTargets(): McpTarget[] {
  return [
    {
      id: 'trae',
      label: 'TRAE',
      format: 'json',
      configFile: 'C:\\Users\\DemoUser\\.trae\\mcp.json',
      detected: true,
      installed: true,
      upToDate: true,
      parseError: null,
    },
    {
      id: 'cursor',
      label: 'Cursor',
      format: 'json',
      configFile: 'C:\\Users\\DemoUser\\.cursor\\mcp.json',
      detected: true,
      installed: true,
      upToDate: false,
      parseError: null,
    },
    {
      id: 'claude-desktop',
      label: 'Claude Desktop',
      format: 'json',
      configFile: 'C:\\Users\\DemoUser\\AppData\\Roaming\\Claude\\claude_desktop_config.json',
      detected: true,
      installed: false,
      upToDate: false,
      parseError: null,
    },
    {
      id: 'claude-code',
      label: 'Claude Code',
      format: 'json',
      configFile: 'C:\\Users\\DemoUser\\.claude.json',
      detected: true,
      installed: true,
      upToDate: true,
      parseError: null,
    },
    {
      id: 'codex',
      label: 'Codex',
      format: 'toml',
      configFile: 'C:\\Users\\DemoUser\\.codex\\config.toml',
      detected: false,
      installed: false,
      upToDate: false,
      parseError: null,
    },
    {
      id: 'antigravity',
      label: 'Antigravity',
      format: 'json',
      configFile: 'C:\\Users\\DemoUser\\.gemini\\antigravity\\mcp_config.json',
      detected: true,
      installed: false,
      upToDate: false,
      parseError: null,
    },
  ]
}

function makeDemoSkillTargets(): SkillTargetStatus[] {
  return [
    {
      id: 'trae',
      label: 'TRAE',
      targetFile: 'C:\\Users\\DemoUser\\.trae\\skills\\agenttrace-install\\SKILL.md',
      detected: true,
      installed: true,
      upToDate: true,
    },
    {
      id: 'cursor',
      label: 'Cursor',
      targetFile: 'C:\\Users\\DemoUser\\.cursor\\skills\\agenttrace-install\\SKILL.md',
      detected: true,
      installed: true,
      upToDate: false,
    },
    {
      id: 'claude-desktop',
      label: 'Claude Desktop',
      targetFile: 'C:\\Users\\DemoUser\\.claude\\skills\\agenttrace-install\\SKILL.md',
      detected: true,
      installed: false,
      upToDate: false,
    },
    {
      id: 'claude-code',
      label: 'Claude Code',
      targetFile: 'C:\\Users\\DemoUser\\.claude\\skills\\agenttrace-install\\SKILL.md',
      detected: true,
      installed: true,
      upToDate: true,
    },
    {
      id: 'codex',
      label: 'Codex',
      targetFile: 'C:\\Users\\DemoUser\\.codex\\skills\\agenttrace-install\\SKILL.md',
      detected: false,
      installed: false,
      upToDate: false,
    },
    {
      id: 'antigravity',
      label: 'Antigravity',
      targetFile: 'C:\\Users\\DemoUser\\.agents\\skills\\agenttrace-install\\SKILL.md',
      detected: true,
      installed: false,
      upToDate: false,
    },
  ]
}

// 演示用的可调参数：全部存在内存里，密钥只记「是否已配置」，永远不回传值。
const DEMO_PARAMS: Record<string, AppParam[]> = {
  'thesis-renamer': [
    {
      key: 'outDir',
      label: '输出文件夹',
      desc: '改名后的论文文件会集中输出到这个文件夹，不影响原目录。',
      type: 'path',
      value: '',
      arg: '--out',
      quote: true,
    },
    {
      key: 'batch',
      label: '每批处理数量',
      desc: '一次连续处理的论文篇数；电脑内存偏小时调小可避免卡顿。',
      type: 'number',
      value: 200,
      min: 1,
      max: 5000,
      step: 50,
      unit: '个',
      arg: '--batch',
    },
    {
      key: 'dryRun',
      label: '只预览不落盘',
      desc: '开启后只打印将要修改的文件名列表，不会真的改动磁盘文件。',
      type: 'switch',
      value: false,
      flag: '--dry-run',
    },
    {
      key: 'rule',
      label: '命名规则',
      desc: '决定重命名后的 PDF 文件名格式，按课程或导师要求选择即可。',
      type: 'select',
      value: '学号-姓名-题目',
      options: [
        ['学号-姓名-题目', '学号-姓名-题目'],
        ['姓名-题目', '姓名-题目'],
      ],
      arg: '--rule',
      quote: true,
    },
    {
      key: 'apiKey',
      label: '转写服务密钥',
      desc: '可选：用于识别扫描版 PDF 标题；只存软件自己的 .env，不填也能按原文件名处理。',
      type: 'secret',
      envKey: 'RENAMER_API_KEY',
    },
  ],
}

function baseCommand(app: DemoApp) {
  if (app.type === 'portable_exe') return 'app/dict.exe'
  if (app.type === 'script') return 'node app/rename.mjs'
  return 'node app/server.mjs'
}

// 公网演示仓库：与本机仓库实现同一接口，全部数据为虚构示例，可在浏览器里真实交互。
export function createDemoRepository(): AgentTraceRepository {
  const createdAt = Date.now()
  let apps = buildDemoApps(createdAt)
  let ledger = buildDemoLedger(createdAt)
  let draftState = buildDemoDraft(createdAt)
  let mcpTargetList = makeDemoMcpTargets()
  let skillTargetList = makeDemoSkillTargets()
  const listeners = new Set<(event: AgentTraceEvent) => void>()
  const pending = new Map<string, { record: Approval; timer: ReturnType<typeof setTimeout> }>()
  const demoTimers = new Set<ReturnType<typeof setTimeout>>()
  let params = new Map(Object.entries(DEMO_PARAMS).map(([id, list]) => [id, list.map((param) => ({ ...param }))]))
  const secrets = new Map<string, string>()
  let sequence = 0
  let nextPid = 9400
  let escalation = 0
  let mode: PolicyMode = 'ask'
  const makeConfig = (): DaemonConfig => ({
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
  })
  let config: DaemonConfig = makeConfig()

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
      customDataDir: app.customDataDir
        ? { path: app.customDataDir.path, exists: true, bytes: app.customDataDir.bytes }
        : null,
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
      writeMBpm: app.metrics.at(-1)?.writeMBpm ?? null,
      writeAlert: (app.metrics.at(-1)?.writeMBpm ?? 0) > WRITE_WARN,
      description: app.description,
      usageHint: app.usageHint,
      envKeyNames: [...app.envKeyNames],
      dataPaths: [...app.dataPaths],
      outputPaths: [...app.outputPaths],
      externalPaths: app.externalPaths.map((item) => item.path),
      createdAt: app.createdAt,
      updatedAt: app.updatedAt,
      disk: diskUsage(app),
      icon: app.icon,
      dataDir: app.customDataDir
        ? { custom: true, path: app.customDataDir.path, exists: true, bytes: app.customDataDir.bytes }
        : null,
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
    if (app.customDataDir) {
      // 笼外自定义数据目录永不删除：回执里如实写「保留不动」。
      steps.push({
        step: 'customDataDir',
        path: app.customDataDir.path,
        exists: true,
        bytes: app.customDataDir.bytes,
        kept: true,
        note: '你的数据位于该目录，默认完整保留不动',
      })
    }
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

  function paramsOf(id: string) {
    const list = params.get(id) ?? []
    const payloadSecrets: Record<string, boolean> = {}
    const visible = list.map((param) => {
      if (param.type !== 'secret') return { ...param }
      const configured = secrets.has(id + '|' + param.envKey)
      payloadSecrets[param.key] = configured
      return { ...param, configured }
    })
    return { id, params: visible, secrets: payloadSecrets } satisfies AppParamsPayload
  }

  // 演示里的两条模拟申请共用一条提交路径。
  async function raise(template: (typeof DEMO_ESCALATIONS)[number]) {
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
  }

  // 装机草稿：演示沙盒里的内存副本，规则与本机一致（不支持外迁就拒绝，不放行假能力）。
  function requireDraft(id: string) {
    if (id !== DEMO_DRAFT_ID) throw new ApiError('DRAFT_NOT_FOUND', `没有找到这个装机方案：${id}`, 404)
    return draftState
  }
  function requirePending() {
    if (draftState.status !== 'pending') {
      throw new ApiError('DRAFT_NOT_PENDING', '这个装机方案已经处理过了，不能再修改', 409)
    }
  }
  function applyPatch(next: InstallDraft, patch: InstallDraftPatch) {
    if (patch.name !== undefined) next.plan.name = patch.name
    if (patch.description !== undefined) next.plan.description = patch.description
    if (patch.acceptRisk !== undefined) next.acceptRisk = patch.acceptRisk
    if (patch.shortcut !== undefined) {
      next.plan.shortcut = patch.shortcut
      next.targets.shortcut = patch.shortcut ? DEMO_DESKTOP_DIR + '\\AgentTrace - ' + next.plan.name + '.lnk' : null
    }
    if (patch.paramValues !== undefined) {
      for (const [key, value] of Object.entries(patch.paramValues)) {
        const target = next.plan.params.find((p) => p.key === key)
        if (!target) throw new ApiError('INVALID_PARAM_VALUE', `未知参数：${key}`, 400)
        if (target.type === 'secret') {
          throw new ApiError('SECRET_NOT_OVERRIDABLE', '密钥只能装好后在软件详情填写，草稿阶段不保存明文', 400)
        }
        if (target.type === 'number') {
          if (typeof value !== 'number' || !Number.isFinite(value)) {
            throw new ApiError('INVALID_PARAM_VALUE', `参数「${target.label}」必须是数字`, 400)
          }
          if ((target.min !== undefined && value < target.min) || (target.max !== undefined && value > target.max)) {
            throw new ApiError('INVALID_PARAM_VALUE', `参数「${target.label}」超出允许范围`, 400)
          }
        } else if (target.type === 'switch') {
          if (typeof value !== 'boolean') {
            throw new ApiError('INVALID_PARAM_VALUE', `参数「${target.label}」只能是开启或关闭`, 400)
          }
        } else if (target.type === 'select') {
          const allowed = (target.options ?? []).map((opt) => opt[0])
          if (typeof value !== 'string' || !allowed.includes(value)) {
            throw new ApiError('INVALID_PARAM_VALUE', `参数「${target.label}」不在可选范围内`, 400)
          }
        } else if (typeof value !== 'string') {
          throw new ApiError('INVALID_PARAM_VALUE', `参数「${target.label}」必须是文字`, 400)
        }
        target.value = value
      }
    }
    if (patch.icon !== undefined) {
      if (
        patch.icon &&
        (!BUILTIN_ICON_NAMES.includes(patch.icon.name) ||
          (!isPresetIconBase(patch.icon.base) && !isHexIconBase(patch.icon.base)))
      ) {
        throw new ApiError('INVALID_ICON', '这个图标不在可选范围内', 400)
      }
      const normalizedBase =
        patch.icon && isHexIconBase(patch.icon.base)
          ? (patch.icon.base.toLowerCase() as `#${string}`)
          : patch.icon?.base
      next.icon = patch.icon ? { kind: 'builtin', name: patch.icon.name, base: normalizedBase! } : null
    }
    if (patch.dataDir !== undefined) {
      const { support, wiring } = next.dataDir
      if (patch.dataDir.mode === 'custom') {
        if (!support.supported) {
          throw new ApiError('DATA_DIR_UNSUPPORTED', '这个软件把数据位置写死了，不能把数据挪到别处', 400)
        }
        const path = (patch.dataDir.path ?? '').trim()
        if (path === '') throw new ApiError('DATA_DIR_INVALID', '请先选择数据目录', 400)
        if (path.toLowerCase().startsWith(next.targets.cage.toLowerCase())) {
          throw new ApiError('DATA_DIR_INSIDE_CAGE', '数据目录不能放在软件自己的文件夹里', 400)
        }
        const wired =
          support.via === 'env'
            ? Boolean(wiring.envKey)
            : support.via === 'arg'
              ? (wiring.arg ?? []).some((token) => token.includes('${DATA}'))
              : false
        if (!wired) throw new ApiError('DATA_DIR_NOT_WIRED', '没有找到把数据目录接进软件的方式，不能外迁', 400)
        next.dataDir.mode = 'custom'
        next.dataDir.path = path
        next.targets.dataDir = path
      } else {
        next.dataDir.mode = 'default'
        next.dataDir.path = next.targets.cage + '\\data'
        next.targets.dataDir = next.dataDir.path
      }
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
    runOnce: async (id, options = {}) => {
      const app = find(id)
      if (app.type !== 'script') throw new ApiError('NOT_RUNNABLE', '只有 script 形态支持「运行一次」', 400)
      const at = new Date().toISOString()
      const overrides = options.params ?? {}
      const declared = params.get(app.id) ?? []
      const secretKeys = new Set(declared.filter((param) => param.type === 'secret').map((param) => param.key))
      if (Object.keys(overrides).some((key) => secretKeys.has(key))) {
        throw new ApiError('SECRET_NOT_OVERRIDABLE', '密钥只能在本机填写，不能通过运行接口临时传入', 400)
      }
      const values = {
        ...Object.fromEntries(
          declared.filter((param) => param.type !== 'secret').map((param) => [param.key, param.value]),
        ),
        ...overrides,
      }
      const output = [
        '扫描 12 个文件',
        `使用参数：${JSON.stringify(values)}`,
        '已改名 12 个文件',
        '完成，退出码 0',
      ].join('\n')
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
        detail: { exitCode: 0, params: values },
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
    appParams: async (id) => {
      find(id)
      return paramsOf(id)
    },
    updateAppParams: async (id, next) => {
      find(id)
      if (next.some((param) => param.type === 'secret' && param.value !== undefined && param.value !== '')) {
        throw new ApiError('SECRET_VALUE_IN_MANIFEST', '密钥不能写进说明书，只允许在笼子本地的 .env 里填写', 400)
      }
      params.set(
        id,
        next.map((param) => (param.type === 'secret' ? { ...param, value: undefined } : { ...param })),
      )
      return paramsOf(id)
    },
    setParamSecret: async (id, key, value) => {
      const app = find(id)
      const param = (params.get(id) ?? []).find((item) => item.key === key && item.type === 'secret')
      if (!param) throw new ApiError('PARAM_NOT_FOUND', `未找到密钥参数：${key}`, 404)
      if (typeof value !== 'string' || value.trim() === '')
        throw new ApiError('INVALID_PARAM_VALUE', '密钥不能为空', 400)
      secrets.set(app.id + '|' + param.envKey, value)
      append({
        category: 'system',
        action: 'app.params.secret.set',
        appId: app.id,
        status: 'ok',
        actor: 'user',
        summary: `已更新密钥「${param.label}」`,
        detail: { key, envKey: param.envKey },
      })
      return { key, configured: true }
    },
    clearParamSecret: async (id, key) => {
      const app = find(id)
      const param = (params.get(id) ?? []).find((item) => item.key === key && item.type === 'secret')
      if (!param) throw new ApiError('PARAM_NOT_FOUND', `未找到密钥参数：${key}`, 404)
      secrets.delete(app.id + '|' + param.envKey)
      append({
        category: 'system',
        action: 'app.params.secret.clear',
        appId: app.id,
        status: 'ok',
        actor: 'user',
        summary: `已清空密钥「${param.label}」`,
        detail: { key, envKey: param.envKey },
      })
      return { key, configured: false }
    },
    previewLaunch: async (id, values: Record<string, ParamValue> = {}) => {
      const app = find(id)
      const declared = params.get(id) ?? []
      const secretKeys = new Set(declared.filter((param) => param.type === 'secret').map((param) => param.key))
      if (Object.keys(values).some((key) => secretKeys.has(key))) {
        throw new ApiError('SECRET_NOT_OVERRIDABLE', '密钥只能在本机填写，不能通过接口临时传入', 400)
      }
      const base = baseCommand(app).split(' ')
      const rawArgs = base.slice(1)
      const display = [...base]
      for (const param of declared) {
        if (param.type === 'secret') continue
        const value = values[param.key] === undefined ? param.value : values[param.key]
        if (param.type === 'switch') {
          if (value === true && param.flag) {
            rawArgs.push(param.flag)
            display.push(param.flag)
          }
          continue
        }
        if (param.arg === undefined) continue
        if (param.arg !== '') {
          rawArgs.push(param.arg)
          display.push(param.arg)
        }
        rawArgs.push(String(value))
        display.push(param.quote ? `"${String(value).replaceAll('"', '\\"')}"` : String(value))
      }
      return {
        command: display.join(' '),
        args: rawArgs,
        program: base[0],
        cwd: app.cage + '\\app',
      } satisfies LaunchPreview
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
    uninstall: async (id, options) => {
      const app = find(id)
      const declared = app.externalPaths.map((item) => item.path)
      const unknown = options.deleteExternalPaths.filter((item) => !declared.includes(item))
      if (unknown.length > 0) {
        throw new ApiError('INVALID_EXTERNAL_PATH', `以下路径未在说明书中登记：${unknown.join(', ')}`, 400, {
          declared,
        })
      }
      if (!IS_TEST_ENV) {
        const pushStep = (
          step: UninstallProgressEvent['step'],
          status: UninstallProgressEvent['status'],
          message: string,
        ) => {
          emit('uninstall_progress', {
            appId: app.id,
            name: app.name,
            step,
            status,
            message,
            at: new Date().toISOString(),
          } satisfies UninstallProgressEvent)
        }
        pushStep('stop', 'running', '正在停止受管进程…')
        await pause(280)
        pushStep('stop', 'done', '已停止运行中的进程')
        pushStep(
          'backup',
          options.keepData ? 'running' : 'skipped',
          options.keepData ? '正在备份笼内 data 与 outputs 目录…' : '按你的选择跳过备份',
        )
        await pause(360)
        if (options.keepData) pushStep('backup', 'done', '数据已完整备份到 backups 目录')
        pushStep('shortcut', 'running', '正在清理桌面快捷方式…')
        await pause(240)
        pushStep('shortcut', 'done', '桌面快捷方式已检查并清理')
        pushStep('recycle', 'running', '正在将整个软件目录移入回收站…')
        await pause(360)
        pushStep('recycle', 'done', '托管目录已移入回收站')
        pushStep('externalPaths', 'running', '正在核对管理范围外路径…')
        await pause(220)
        pushStep('externalPaths', 'done', '管理范围外路径已按设置处理')
      }
      const receipt = removeApp(app, options)
      if (!IS_TEST_ENV) {
        emit('uninstall_progress', {
          appId: app.id,
          name: app.name,
          step: 'done',
          status: 'done',
          message: '安全卸载完成',
          at: new Date().toISOString(),
        } satisfies UninstallProgressEvent)
      }
      return receipt
    },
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
            detail: `声明端口 ${app.port} 已被本机其他进程占用（运行编号 ${app.portOwner.pid} ${app.portOwner.name}）`,
            actions: [],
            hint: '占用者是别的程序：请到该程序释放端口，或把说明书里的端口改成空闲端口后重启',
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
            title: '写入活动异常',
            detail: `最近一次采样进程 I/O 写入速率 ${latest.writeMBpm} MB/min（阈值 ${WRITE_WARN} MB/min）`,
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
            detail: `运行日志已占 ${round1(app.disk.logBytes / MB)} MB（阈值 ${LOG_WARN / MB} MB）`,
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
      const statuses = new Set(
        (Array.isArray(filters.status) ? filters.status : String(filters.status ?? '').split(','))
          .map((item) => item.trim())
          .filter(Boolean),
      )
      const sinceMs = filters.since ? Date.parse(filters.since) : NaN
      const rows = ledger.filter((entry) => {
        if (filters.category && entry.category !== filters.category) return false
        if (filters.appId && entry.appId !== filters.appId) return false
        if (statuses.size > 0 && !statuses.has(entry.status)) return false
        if (Number.isFinite(sinceMs) && Date.parse(entry.at) < sinceMs) return false
        return true
      })
      const limit = Math.min(Math.max(filters.limit ?? 100, 1), 1000)
      const offset = Number.isInteger(filters.offset) && Number(filters.offset) > 0 ? Number(filters.offset) : 0
      return {
        file: DEMO_ROOT + '\\audit.jsonl',
        total: rows.length,
        offset,
        truncated: false,
        entries: rows.slice(offset, offset + limit),
      } satisfies SystemLogPage
    },
    installDrafts: async () => [draftState],
    installDraft: async (id) => requireDraft(id),
    updateInstallDraft: async (id, patch: InstallDraftPatch) => {
      requireDraft(id)
      requirePending()
      const next = structuredClone(draftState)
      applyPatch(next, patch)
      next.updatedAt = new Date().toISOString()
      draftState = next
      return next
    },
    // 演示沙盒：真实浏览器走分阶段进度推送，单测环境同步完成。
    confirmInstallDraft: async (id, body = {}) => {
      requireDraft(id)
      requirePending()
      const acceptRisk = body.acceptRisk ?? draftState.acceptRisk
      const needsConsent =
        draftState.preflight.security.level === 'red' ||
        (draftState.preflight.requiresUserConsent && draftState.preflight.security.requiresConsent === true)
      if (needsConsent && acceptRisk !== true) {
        throw new ApiError('RISK_NOT_ACCEPTED', '这个软件需要你勾选风险确认后才能安装', 409)
      }
      const finalizeDraft = () => {
        const at = new Date().toISOString()
        const next = structuredClone(draftState)
        next.status = 'installed'
        next.updatedAt = at
        next.acceptRisk = acceptRisk
        next.progress = { phase: 'done', message: '演示沙盒安装与验活完成（未改动你的本机文件）', at }
        const app = buildDemoAppFromDraft(next, Date.now())
        apps = [...apps.filter((item) => item.id !== app.id), app]
        if (next.plan.params.length > 0) {
          params.set(
            app.id,
            next.plan.params.map((item) => ({ ...item })),
          )
        }
        next.result = {
          appId: app.id,
          app: summary(app),
          verification: { ok: true, note: '演示模式：虚拟沙盒已完成阶段演练，未触碰本机磁盘' },
          shortcut: app.shortcut ? { file: next.targets.shortcut } : null,
          handover: {
            manifest: next.targets.manifest,
            logFile: next.targets.logsDir + '\\install.log',
            dataDir: next.targets.dataDir,
            outputsDir: next.targets.outputsDir,
            url: app.url,
          },
        }
        draftState = next
        append({
          category: 'system',
          action: 'install.draft.confirm',
          appId: app.id,
          status: 'ok',
          actor: 'user',
          summary: `演示沙盒：已确认安装 ${app.name}（未在你电脑安装任何东西）`,
          detail: { draftId: id },
        })
        emit('install_progress', {
          draftId: id,
          phase: 'done',
          message: next.progress.message,
          at,
        })
        emit('app_state', { appId: app.id, action: 'installed', at })
        return next
      }

      if (IS_TEST_ENV) return finalizeDraft()

      const startAt = new Date().toISOString()
      const installing = structuredClone(draftState)
      installing.status = 'installing'
      installing.acceptRisk = acceptRisk
      installing.updatedAt = startAt
      installing.progress = {
        phase: 'scaffold',
        message: '正在创建标准 5 子目录托管笼子并复制程序文件…',
        at: startAt,
      }
      draftState = installing
      emit('install_progress', {
        draftId: id,
        phase: 'scaffold',
        message: installing.progress.message,
        at: startAt,
      })

      const schedule = (ms: number, fn: () => void) => {
        const timer = setTimeout(() => {
          demoTimers.delete(timer)
          fn()
        }, ms)
        demoTimers.add(timer)
      }
      schedule(900, () => {
        if (draftState.draftId !== id || draftState.status !== 'installing') return
        const at = new Date().toISOString()
        draftState = {
          ...draftState,
          updatedAt: at,
          progress: {
            phase: 'deps',
            message: '正在笼内独立虚拟环境安装依赖包（FastAPI / PyMuPDF）…',
            at,
          },
        }
        emit('install_progress', { draftId: id, phase: 'deps', message: draftState.progress.message, at })
      })
      schedule(2400, () => {
        if (draftState.draftId !== id || draftState.status !== 'installing') return
        const at = new Date().toISOString()
        draftState = {
          ...draftState,
          updatedAt: at,
          progress: {
            phase: 'finalize',
            message: '正在拉起进程执行真机 HTTP 验活并生成桌面快捷方式…',
            at,
          },
        }
        emit('install_progress', { draftId: id, phase: 'finalize', message: draftState.progress.message, at })
      })
      schedule(3800, () => {
        if (draftState.draftId !== id || draftState.status !== 'installing') return
        finalizeDraft()
      })
      return installing
    },
    cancelInstallDraft: async (id) => {
      requireDraft(id)
      requirePending()
      const at = new Date().toISOString()
      const next = structuredClone(draftState)
      next.status = 'cancelled'
      next.updatedAt = at
      draftState = next
      append({
        category: 'system',
        action: 'install.draft.cancel',
        status: 'ok',
        actor: 'user',
        summary: '演示沙盒：已取消装机方案',
        detail: { draftId: id },
      })
      return next
    },
    retryInstallDraft: async (id) => {
      requireDraft(id)
      if (draftState.status !== 'failed') {
        throw new ApiError('DRAFT_NOT_FAILED', '只有安装失败的草稿可以重新尝试', 409)
      }
      const at = new Date().toISOString()
      const next = structuredClone(draftState)
      next.status = 'pending'
      next.error = null
      next.result = null
      next.progress = { phase: 'idle', message: '已重置为待确认，请核对后重新安装', at }
      next.expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString()
      next.updatedAt = at
      draftState = next
      append({
        category: 'system',
        action: 'install.draft.retry',
        status: 'ok',
        actor: 'user',
        summary: '演示沙盒：已重置失败的装机方案',
        detail: { draftId: id },
      })
      return next
    },
    uploadDraftIcon: async () => {
      throw new ApiError('DEMO_ONLY', '演示模式不能上传图标', 400)
    },
    clearDraftIcon: async () => {
      throw new ApiError('DEMO_ONLY', '演示模式不能上传图标', 400)
    },
    iconUrl: () => null,
    setDraftSecret: async (draftId, key, value) => {
      requireDraft(draftId)
      requirePending()
      const param = draftState.plan.params.find((item) => item.key === key && item.type === 'secret')
      if (!param) throw new ApiError('PARAM_NOT_FOUND', `未找到密钥参数：${key}`, 404)
      if (typeof value !== 'string' || value.trim() === '') {
        throw new ApiError('INVALID_PARAM_VALUE', '密钥不能为空', 400)
      }
      secrets.set(`${draftId}|${key}`, value)
      const next = structuredClone(draftState)
      next.configuredSecrets = { ...(next.configuredSecrets ?? {}), [key]: true }
      next.updatedAt = new Date().toISOString()
      draftState = next
      return { draft: next, key, configured: true }
    },
    clearDraftSecret: async (draftId, key) => {
      requireDraft(draftId)
      requirePending()
      const param = draftState.plan.params.find((item) => item.key === key && item.type === 'secret')
      if (!param) throw new ApiError('PARAM_NOT_FOUND', `未找到密钥参数：${key}`, 404)
      secrets.delete(`${draftId}|${key}`)
      const next = structuredClone(draftState)
      next.configuredSecrets = { ...(next.configuredSecrets ?? {}), [key]: false }
      next.updatedAt = new Date().toISOString()
      draftState = next
      return { draft: next, key, configured: false }
    },
    mcpTargets: async () =>
      ({
        entry: {
          command: 'C:\\Program Files\\nodejs\\node.exe',
          args: [DEMO_ROOT + '\\app\\mcp\\server.mjs'],
          env: { AGENTTRACE_PORT: '4399' },
        },
        targets: mcpTargetList.map((item) => ({ ...item })),
      }) satisfies McpTargetsStatus,
    installMcp: async (targets) => {
      const ids = new Set(
        targets && targets.length > 0 ? targets : mcpTargetList.filter((t) => t.detected).map((t) => t.id),
      )
      const installed: McpInstallResult['installed'] = []
      mcpTargetList = mcpTargetList.map((item) => {
        if (!ids.has(item.id)) return item
        installed.push({
          id: item.id,
          label: item.label,
          format: item.format,
          configFile: item.configFile,
          backupFile: item.installed ? item.configFile + '.bak' : null,
        })
        return { ...item, installed: true, upToDate: true }
      })
      append({
        category: 'system',
        action: 'mcp.install',
        status: 'ok',
        actor: 'user',
        summary: `演示沙盒：已模拟写入 MCP 配置到 ${installed.map((i) => i.label).join('、')}`,
        detail: { targets: [...ids] },
      })
      return {
        entry: {
          command: 'C:\\Program Files\\nodejs\\node.exe',
          args: [DEMO_ROOT + '\\app\\mcp\\server.mjs'],
          env: { AGENTTRACE_PORT: '4399' },
        },
        installed,
        targets: mcpTargetList.map((item) => ({ ...item })),
      } satisfies McpInstallResult
    },
    skillStatus: async () =>
      ({
        sourceFile: DEMO_ROOT + '\\app\\skill\\agenttrace-install\\SKILL.md',
        targets: skillTargetList.map((item) => ({ ...item })),
      }) satisfies SkillStatus,
    installSkill: async (targets) => {
      const ids = new Set(
        targets && targets.length > 0 ? targets : skillTargetList.filter((t) => t.detected).map((t) => t.id),
      )
      const installed: SkillInstallResult['installed'] = []
      skillTargetList = skillTargetList.map((item) => {
        if (!ids.has(item.id)) return item
        installed.push({
          id: item.id,
          label: item.label,
          targetFile: item.targetFile,
          updated: item.installed && !item.upToDate,
        })
        return { ...item, installed: true, upToDate: true }
      })
      append({
        category: 'system',
        action: 'skill.install',
        status: 'ok',
        actor: 'user',
        summary: `演示沙盒：已模拟安装装机技能到 ${installed.map((i) => i.label).join('、')}`,
        detail: { targets: [...ids] },
      })
      return {
        sourceFile: DEMO_ROOT + '\\app\\skill\\agenttrace-install\\SKILL.md',
        installed,
        targets: skillTargetList.map((item) => ({ ...item })),
      } satisfies SkillInstallResult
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
      if (patch.appsDir === undefined && patch.desktopDir === undefined && patch.backupsDir === undefined) {
        throw new ApiError('EMPTY_CONFIG_PATCH', '没有可更新的配置项', 400)
      }
      const previous = config.appsDir
      let migratedApps: string[] = []
      if (patch.appsDir !== undefined) {
        const next = patch.appsDir.trim()
        if (next === '') throw new ApiError('INVALID_CONFIG_VALUE', 'appsDir 的取值非法', 400)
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
          if (patch.migrate === true) migratedApps = existing.map((app) => app.id)
        }
      }
      if (patch.desktopDir !== undefined) {
        const nextDesktop = patch.desktopDir.trim()
        if (nextDesktop === '') throw new ApiError('INVALID_CONFIG_VALUE', 'desktopDir 的取值非法', 400)
        config = { ...config, desktopDir: nextDesktop }
      }
      if (patch.backupsDir !== undefined) {
        const nextBackups = patch.backupsDir.trim()
        if (nextBackups === '') throw new ApiError('INVALID_CONFIG_VALUE', 'backupsDir 的取值非法', 400)
        if (/^[A-Za-z]:\\?$/.test(nextBackups) || nextBackups === '/') {
          throw new ApiError('INVALID_CONFIG_VALUE', 'backupsDir 不能是磁盘根目录', 400)
        }
        config = { ...config, backupsDir: nextBackups }
      }
      append({
        category: 'system',
        action: 'config.update',
        status: 'ok',
        actor: 'user',
        summary: '已更新目录与存储设置',
        detail: { appsDir: config.appsDir, desktopDir: config.desktopDir, backupsDir: config.backupsDir },
      })
      return {
        config: { ...config },
        migrated: migratedApps,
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
      await raise(templates[escalation++ % templates.length])
    },
    async simulateUninstall() {
      const template = DEMO_ESCALATIONS.find(
        (item) => item.kind === 'uninstall' && apps.some((app) => app.id === item.appId && !app.removed),
      )
      if (!template) throw new ApiError('NO_DEMO_APP', '演示应用已全部卸载，刷新页面即可重新开始演示', 409)
      await raise(template)
    },
    async resetDemo() {
      for (const item of pending.values()) clearTimeout(item.timer)
      pending.clear()
      for (const timer of demoTimers) clearTimeout(timer)
      demoTimers.clear()
      apps = buildDemoApps(Date.now())
      ledger = buildDemoLedger(Date.now())
      draftState = buildDemoDraft(Date.now())
      mcpTargetList = makeDemoMcpTargets()
      skillTargetList = makeDemoSkillTargets()
      params = new Map(Object.entries(DEMO_PARAMS).map(([id, list]) => [id, list.map((param) => ({ ...param }))]))
      secrets.clear()
      sequence = 0
      escalation = 0
      nextPid = 9400
      mode = 'ask'
      config = makeConfig()
      emit('app_state', { action: 'reset', at: new Date().toISOString() })
    },
  }
}
