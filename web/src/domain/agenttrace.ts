// AgentTrace 数据契约：本机真实仓库（HTTP + SSE）与公网演示仓库共用同一组类型与接口。
export type AppType = 'web_service' | 'static_web' | 'script' | 'portable_exe'
export type AppStatus = 'running' | 'stopped' | 'error'
// 图标：内置 72 个图形 + 8 套渐变底座（或 #RRGGBB 自定义底色），或装机时上传的一张自定义图片。
export type IconBasePreset = 'blue' | 'teal' | 'orange' | 'purple' | 'emerald' | 'rose' | 'indigo' | 'slate'
export type IconBase = IconBasePreset | `#${string}`
export type BuiltinIconName =
  | 'notebook'
  | 'book'
  | 'pen'
  | 'chart'
  | 'sync'
  | 'search'
  | 'translate'
  | 'graduation'
  | 'microscope'
  | 'calculator'
  | 'image'
  | 'sheet'
  | 'terminal'
  | 'globe'
  | 'bot'
  | 'sparkles'
  | 'brain'
  | 'code'
  | 'database'
  | 'file-text'
  | 'folder'
  | 'music'
  | 'video'
  | 'camera'
  | 'clock'
  | 'calendar'
  | 'wrench'
  | 'rocket'
  | 'cpu'
  | 'server'
  | 'cloud'
  | 'wifi'
  | 'shield'
  | 'lock'
  | 'key'
  | 'bug'
  | 'flame'
  | 'compass'
  | 'map-pin'
  | 'lightbulb'
  | 'palette'
  | 'pen-tool'
  | 'layers'
  | 'scissors'
  | 'headphones'
  | 'mic'
  | 'film'
  | 'gamepad'
  | 'trophy'
  | 'heart'
  | 'star'
  | 'bookmark'
  | 'tag'
  | 'mail'
  | 'message'
  | 'bell'
  | 'link'
  | 'download'
  | 'archive'
  | 'clipboard'
  | 'check-square'
  | 'timer'
  | 'trending-up'
  | 'pie-chart'
  | 'receipt'
  | 'wallet'
  | 'briefcase'
  | 'leaf'
  | 'sun'
  | 'moon'
  | 'coffee'
  | 'flask'
export type AppIconSpec =
  | { kind: 'builtin'; name: BuiltinIconName; base: IconBase }
  | { kind: 'custom'; file: string; bytes?: number; mime?: string }
// 展示顺序即后端白名单顺序：向导按这个顺序铺 72 个内置图标与 8 套底座。
export const BUILTIN_ICON_NAMES: readonly BuiltinIconName[] = [
  'notebook',
  'book',
  'pen',
  'chart',
  'sync',
  'search',
  'translate',
  'graduation',
  'microscope',
  'calculator',
  'image',
  'sheet',
  'terminal',
  'globe',
  'bot',
  'sparkles',
  'brain',
  'code',
  'database',
  'file-text',
  'folder',
  'music',
  'video',
  'camera',
  'clock',
  'calendar',
  'wrench',
  'rocket',
  'cpu',
  'server',
  'cloud',
  'wifi',
  'shield',
  'lock',
  'key',
  'bug',
  'flame',
  'compass',
  'map-pin',
  'lightbulb',
  'palette',
  'pen-tool',
  'layers',
  'scissors',
  'headphones',
  'mic',
  'film',
  'gamepad',
  'trophy',
  'heart',
  'star',
  'bookmark',
  'tag',
  'mail',
  'message',
  'bell',
  'link',
  'download',
  'archive',
  'clipboard',
  'check-square',
  'timer',
  'trending-up',
  'pie-chart',
  'receipt',
  'wallet',
  'briefcase',
  'leaf',
  'sun',
  'moon',
  'coffee',
  'flask',
]
export const ICON_BASES: readonly IconBasePreset[] = [
  'blue',
  'teal',
  'orange',
  'purple',
  'emerald',
  'rose',
  'indigo',
  'slate',
]
export function isPresetIconBase(value: string): value is IconBasePreset {
  return (ICON_BASES as readonly string[]).includes(value)
}
export function isHexIconBase(value: string): value is `#${string}` {
  return /^#[0-9a-fA-F]{6}$/.test(value)
}
export type RunMode = 'managed' | 'external'
export type RepositoryMode = 'local' | 'demo'
export type PolicyMode = 'deny' | 'ask' | 'allow'
export type ApprovalDecision = 'approve' | 'reject'
export type LogCategory = 'system' | 'mcp' | 'escalation'
export type LogStatus = 'ok' | 'denied' | 'failed' | 'pending'
export type CheckupCategory = 'runaway' | 'port' | 'disk' | 'idle'
export type Severity = 'high' | 'medium' | 'low'

export type ExternalPath = {
  path: string
  declared?: string
  kind: string
  exists: boolean
  bytes: number
}
export type DiskUsage = {
  programBytes: number
  dataBytes: number
  logBytes: number
  totalBytes: number
  declaredPaths: string[]
  externalPaths: ExternalPath[]
  // 笼外自定义数据目录：单独分桶，不并进 dataBytes / totalBytes。
  customDataDir: { path: string; exists: boolean; bytes: number } | null
}
export type AppSummary = {
  id: string
  cage: string
  name: string
  type: AppType
  version: string | null
  status: AppStatus
  running: boolean
  mode: RunMode | null
  errorReason: string | null
  static: boolean
  pids: number[]
  ports: number[]
  url: string | null
  memMB: number | null
  readBytes: number
  writeBytes: number
  establishedExternal: number
  logCaptured: boolean
  note: string | null
  runningSince: string | null
  lastUsedAt: string | null
  daysIdle: number
  idle: boolean
  lastExitCode: number | null
  writeMBpm: number | null
  writeAlert: boolean
  description: string
  usageHint?: string
  envKeyNames: string[]
  dataPaths: string[]
  outputPaths: string[]
  externalPaths: string[]
  createdAt: string | null
  updatedAt: string | null
  disk: DiskUsage
  icon: AppIconSpec | null
  dataDir: { custom: boolean; path: string; exists: boolean; bytes: number } | null
}
export type ProcessInfo = {
  pid: number
  ppid: number
  name: string
  exe: string
  cmd: string
  memMB: number
}
export type MetricPoint = {
  t: string
  mode: RunMode | null
  kind: string
  pids: number[]
  memMB: number | null
  readMB: number
  writeMB: number
  readMBpm: number | null
  writeMBpm: number | null
  listenPorts: number[]
  establishedExternal: number
  note?: string
}
export type AppDetail = AppSummary & {
  processes: ProcessInfo[]
  metrics: MetricPoint[]
  network: { realtimeSpeed: boolean; reason: string; establishedExternal: number }
}
export type AppLogs = {
  id: string
  file: string
  rotatedExists: boolean
  lines: string[]
  archives: { file: string; lines: string[] }[]
}
export type StartResult = {
  id: string
  mode: RunMode
  static: boolean
  pid: number | null
  ports: number[]
  url: string | null
  logFile?: string
  startedAt?: string
}
export type StopResult = {
  id: string
  stoppedPids: number[]
  killed: unknown[]
  staticClosed: boolean
  remaining: number[]
}
export type RunResult = {
  id: string
  exitCode: number | null
  signal: string | null
  error: string | null
  timedOut: boolean
  durationMs: number
  output: string
  logFile: string
}
export type ShortcutResult = { id: string; file: string; target?: string; args?: string; removed?: boolean }
export type UninstallExternalItem = {
  path: string
  exists: boolean
  bytes: number
  requested: boolean
  removed: boolean
}
export type UninstallStep = {
  step: 'stop' | 'backup' | 'shortcut' | 'recycle' | 'externalPaths' | 'customDataDir'
  stoppedPids?: number[]
  killed?: unknown[]
  staticClosed?: boolean
  remaining?: number[]
  skipped?: boolean
  target?: string
  entries?: { source: string; target: string; bytes: number }[]
  failures?: { source: string; error: string }[]
  totalBytes?: number
  file?: string
  removed?: boolean
  cage?: string
  recycled?: boolean
  items?: UninstallExternalItem[]
  path?: string
  exists?: boolean
  bytes?: number
  kept?: boolean
  note?: string
}
export type UninstallReceipt = {
  id: string
  name: string
  ok: boolean
  keepData: boolean
  backup: { target: string; entries: unknown[]; failures: unknown[]; totalBytes: number } | null
  steps: UninstallStep[]
  externalPaths: UninstallExternalItem[]
  cage: string
  recycled: boolean
}
export type CheckupItem = {
  appId: string
  name: string
  category: CheckupCategory
  severity: Severity
  title: string
  detail: string
  actions: string[]
  hint?: string
}
export type CheckupResult = {
  generatedAt: string
  checked: number
  counts: Record<string, number>
  items: CheckupItem[]
}
export type Policy = {
  mode: PolicyMode
  modes: PolicyMode[]
  approvalTimeoutMs: number
  pending: number
  file: string
  updatedAt: string | null
  actionTypes: string[]
  hardRedLines: { id: string; title: string }[]
  note: string
}
export type ApprovalRequest = {
  actionType?: string
  command?: string | null
  targetPaths?: string[]
  cwd?: string | null
  reason?: string
  keepData?: boolean
  deleteExternalPaths?: string[]
}
export type Approval = {
  id: string
  kind: 'custom_action' | 'uninstall' | string
  appId: string | null
  title: string
  request: ApprovalRequest
  actor: string
  createdAt: string
  expiresAt: string
}
export type ApprovalResolved = {
  id: string
  kind: string
  appId: string | null
  decision: ApprovalDecision
  by: string
  note: string | null
  reason: string
  at: string
}
export type SystemLogEntry = {
  id: string
  at: string
  category: LogCategory
  action: string
  appId: string | null
  status: LogStatus
  actor: string
  summary: string
  detail: unknown
  durationMs: number | null
}
export type SystemLogQuery = {
  category?: LogCategory | ''
  appId?: string
  status?: LogStatus | LogStatus[] | ''
  since?: string
  limit?: number
  offset?: number
}
export type SystemLogPage = {
  file: string
  total: number
  offset: number
  truncated: boolean
  entries: SystemLogEntry[]
}

// 可调参数：普通值落盘在说明书里，密钥只写笼内 .env，接口只回传是否已配置。
export type ParamValue = string | number | boolean
export type AppParamType = 'text' | 'path' | 'number' | 'switch' | 'select' | 'secret'
export type AppParam = {
  key: string
  label: string
  desc?: string
  type: AppParamType
  value?: ParamValue
  min?: number
  max?: number
  step?: number
  unit?: string
  options?: [string, string][]
  arg?: string
  quote?: boolean
  flag?: string
  envKey?: string
  required?: boolean
  configured?: boolean
}
export type AppParamsPayload = { id: string; params: AppParam[]; secrets: Record<string, boolean> }
export type LaunchPreview = { command: string; args: string[]; program: string; cwd: string }
export type PickDirKey = 'appsDir' | 'desktopDir' | 'backupsDir' | 'param' | 'draftDataDir'
export type PickDirTarget = { appId: string; paramKey: string; initialDir?: string } | { draftId: string }
export type McpConfig = {
  config: { mcpServers: { agenttrace: { command: string; args: string[]; env: Record<string, string> } } }
  nodePath: string
  serverPath: string
  daemon: string
  note: string
}
export type McpTarget = {
  id: string
  label: string
  format: 'json' | 'toml'
  detected: boolean
  installed: boolean
  upToDate: boolean
  configFile: string
  parseError: string | null
}
export type McpTargetsStatus = {
  entry: { command: string; args: string[]; env: Record<string, string> }
  targets: McpTarget[]
}
export type McpInstallResult = {
  entry: { command: string; args: string[]; env: Record<string, string> }
  installed: { id: string; label: string; format: 'json' | 'toml'; configFile: string; backupFile: string | null }[]
  targets: McpTarget[]
}
export type DaemonConfig = {
  root: string
  appsDir: string
  backupsDir: string
  desktopDir: string
  host: string
  port: number
  metricsIntervalMs: number
  snapshotIntervalMs: number
  metricsRetentionHours: number
  logMaxBytes: number
  idleDays: number
  sneakRunHours: number
  writeRateWarnMBPerMin: number
  logBytesWarn: number
  diskBytesWarn: number
  corsOrigins: string[]
}
export type ConfigPatch = { appsDir?: string; desktopDir?: string; backupsDir?: string; migrate?: boolean }
export type ConfigUpdateResult = { config: DaemonConfig; migrated: string[]; previousAppsDir: string }
// 目录只能用白名单 key 指代，接口不接收任意路径字符串。
export type DirKey = 'appsDir' | 'desktopDir' | 'root' | 'backupsDir' | 'skill'
export type OpenDirTarget = { key: DirKey } | { key: 'app' | 'appOutputs'; appId: string }
export type PickDirResult = { ok: true; path: string } | { ok: false; message: string }
export type LauncherShortcut = { file: string; exists: boolean }
export type SkillTargetStatus = {
  id: string
  label: string
  detected: boolean
  installed: boolean
  upToDate: boolean
  targetFile: string
}
export type SkillStatus = { sourceFile: string; targets: SkillTargetStatus[] }
export type SkillInstallResult = {
  sourceFile: string
  installed: { id: string; label: string; targetFile: string; updated: boolean }[]
  targets: SkillTargetStatus[]
}
export type Health = {
  service: string
  version: string
  ok: boolean
  root: string
  appsDir: string
  host: string
  port: number
  pid: number
  node: string
  startedAt: string
  uptimeSec: number
  extensions: Record<string, boolean>
}
export type AgentTraceEvent = {
  type:
    | 'pending_approval'
    | 'approval_resolved'
    | 'system_log'
    | 'app_state'
    | 'install_draft'
    | 'install_progress'
    | 'uninstall_progress'
  payload: unknown
}
export type UninstallProgressEvent = {
  appId: string
  name: string
  step: 'stop' | 'backup' | 'shortcut' | 'recycle' | 'externalPaths' | 'done' | 'failed'
  status: 'running' | 'done' | 'skipped' | 'failed'
  message: string
  at: string
  code?: string | null
}

// 装机草稿：AI 只能提方案，落盘必须由人在图形化向导里点「确认安装」。
export type InstallDraftStatus = 'pending' | 'installing' | 'installed' | 'failed' | 'cancelled' | 'expired'
export type InstallPhase = 'idle' | 'scaffold' | 'deps' | 'finalize' | 'done' | 'failed'
export type InstallRiskTier = 'high' | 'medium' | 'low'
export type InstallSecurityFinding = {
  severity: 'red' | 'yellow' | string
  rule?: string
  title?: string
  file?: string
  line?: number
  snippet?: string
  riskTier?: InstallRiskTier
  riskLabel?: string
  plainReason?: string
}
export type InstallDraft = {
  draftId: string
  status: InstallDraftStatus
  createdAt: string
  updatedAt: string
  expiresAt: string
  createdBy: 'mcp' | 'user'
  wizardUrl: string
  plan: {
    id: string
    type: AppType
    name: string
    description: string
    usageHint?: string
    source: { kind: 'local' | 'zip' | 'git'; path?: string; url?: string; ref?: string }
    port: number | null
    requirements?: { node?: string; python?: string; diskMB?: number; gpu?: boolean }
    shortcut: boolean
    envKeyNames: string[]
    params: AppParam[]
    manifest?: Record<string, unknown>
    dataPaths: string[]
    outputPaths: string[]
    externalPaths: string[]
    verifyTimeoutMs?: number
  }
  dataDir: {
    mode: 'default' | 'custom'
    path: string
    support: { supported: boolean; via: 'env' | 'arg' | 'none'; evidence: string }
    wiring: { envKey: string | null; arg: string[] | null }
  }
  icon: AppIconSpec | null
  acceptRisk: boolean
  configuredSecrets?: Record<string, boolean>
  preflight: {
    ok: boolean
    environment?: unknown
    security: {
      level: 'green' | 'yellow' | 'red' | 'unknown'
      findings: unknown[]
      findingCount: number
      scannedFiles: number
      truncated: boolean
      blocked: boolean
      requiresConsent?: boolean
      redCount?: number
      tierCounts?: { high: number; medium: number; low: number }
      reason?: string
      coverage?: string
    }
    port: number | null
    requiresUserConsent: boolean
    blockers: string[]
    warnings: string[]
  }
  dependencyPreview: {
    available: boolean
    reason?: string
    plans: { kind: 'npm' | 'pip'; command: string; cwd: string }[]
  }
  targets: {
    cage: string
    appDir: string
    dataDir: string
    outputsDir: string
    logsDir: string
    manifest: string
    shortcut: string | null
  }
  progress: { phase: InstallPhase; message: string; at: string }
  result: null | {
    appId: string
    app: unknown
    verification: unknown
    shortcut: unknown
    handover: { manifest: string; logFile: string; dataDir: string; outputsDir: string; url: string | null }
  }
  error: null | { code: string; message: string; details?: unknown }
}
export type InstallDraftPatch = {
  name?: string
  description?: string
  shortcut?: boolean
  acceptRisk?: boolean
  icon?: { kind: 'builtin'; name: BuiltinIconName; base: IconBase } | null
  dataDir?: { mode: 'default' | 'custom'; path?: string }
  paramValues?: Record<string, ParamValue>
}

// 双模仓库：页面只依赖这个接口，不关心数据来自本机守护进程还是公网演示。
export interface AgentTraceRepository {
  readonly mode: RepositoryMode
  health(signal?: AbortSignal): Promise<Health>
  listApps(options?: { fresh?: boolean }, signal?: AbortSignal): Promise<AppSummary[]>
  appDetail(id: string, options?: { fresh?: boolean; hours?: number }, signal?: AbortSignal): Promise<AppDetail>
  appLogs(id: string, tail?: number, signal?: AbortSignal): Promise<AppLogs>
  startApp(id: string): Promise<StartResult>
  stopApp(id: string): Promise<StopResult>
  runOnce(id: string, options?: { params?: Record<string, ParamValue>; timeoutMs?: number }): Promise<RunResult>
  appParams(id: string, signal?: AbortSignal): Promise<AppParamsPayload>
  updateAppParams(id: string, params: AppParam[]): Promise<AppParamsPayload>
  setParamSecret(id: string, key: string, value: string): Promise<{ key: string; configured: boolean }>
  clearParamSecret(id: string, key: string): Promise<{ key: string; configured: boolean }>
  previewLaunch(id: string, values?: Record<string, ParamValue>): Promise<LaunchPreview>
  createShortcut(id: string): Promise<ShortcutResult>
  removeShortcut(id: string): Promise<ShortcutResult>
  uninstall(id: string, options: { keepData: boolean; deleteExternalPaths: string[] }): Promise<UninstallReceipt>
  checkup(): Promise<CheckupResult>
  policy(): Promise<Policy>
  updatePolicy(patch: { mode?: PolicyMode }): Promise<Policy>
  approvals(): Promise<Approval[]>
  decide(id: string, decision: ApprovalDecision, note?: string): Promise<ApprovalResolved>
  systemLogs(query: SystemLogQuery, signal?: AbortSignal): Promise<SystemLogPage>
  // 装机草稿：AI 提方案，人在向导里核对后确认；两种模式都必须提供。
  installDrafts(signal?: AbortSignal): Promise<InstallDraft[]>
  installDraft(draftId: string, signal?: AbortSignal): Promise<InstallDraft>
  updateInstallDraft(draftId: string, patch: InstallDraftPatch): Promise<InstallDraft>
  confirmInstallDraft(draftId: string, body?: { acceptRisk?: boolean }): Promise<InstallDraft>
  cancelInstallDraft(draftId: string): Promise<InstallDraft>
  uploadDraftIcon(draftId: string, file: File): Promise<InstallDraft>
  clearDraftIcon(draftId: string): Promise<InstallDraft>
  retryInstallDraft(draftId: string): Promise<InstallDraft>
  // 只有确认存在自定义图标时才给出地址，否则返回 null（不返回会 404 的地址）。
  iconUrl(target: { kind: 'draft' | 'app'; id: string }): string | null
  mcpConfig(): Promise<McpConfig>
  config(): Promise<DaemonConfig>
  updateConfig(patch: ConfigPatch): Promise<ConfigUpdateResult>
  subscribe(listener: (event: AgentTraceEvent) => void): () => void
  // 仅演示仓库提供：模拟外部 AI 发起的申请，以及把沙盒重置回初始状态。
  simulateEscalation?(): Promise<void>
  simulateUninstall?(): Promise<void>
  resetDemo?(): Promise<void>
  // 仅本机仓库提供：系统文件夹选择框、资源管理器与桌面启动快捷方式（演示模式不提供）。
  pickDirectory?(key: PickDirKey, target?: PickDirTarget): Promise<PickDirResult>
  openDirectory?(target: OpenDirTarget): Promise<{ opened: boolean; path: string }>
  launcherShortcut?(): Promise<LauncherShortcut>
  createLauncherShortcut?(): Promise<{ file: string }>
  skillStatus?(signal?: AbortSignal): Promise<SkillStatus>
  installSkill?(targets?: string[]): Promise<SkillInstallResult>
  mcpTargets?(signal?: AbortSignal): Promise<McpTargetsStatus>
  installMcp?(targets?: string[]): Promise<McpInstallResult>
  setDraftSecret?(
    draftId: string,
    key: string,
    value: string,
  ): Promise<{ draft: InstallDraft; key: string; configured: boolean }>
  clearDraftSecret?(draftId: string, key: string): Promise<{ draft: InstallDraft; key: string; configured: boolean }>
}
