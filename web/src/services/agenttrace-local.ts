import { createApiClient } from './agenttrace-api'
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
  CheckupResult,
  ConfigPatch,
  ConfigUpdateResult,
  DaemonConfig,
  Health,
  LauncherShortcut,
  LaunchPreview,
  McpConfig,
  ParamValue,
  PickDirKey,
  PickDirResult,
  PickDirTarget,
  Policy,
  PolicyMode,
  RunResult,
  ShortcutResult,
  SkillInstallResult,
  SkillStatus,
  StartResult,
  StopResult,
  SystemLogPage,
  SystemLogQuery,
  UninstallReceipt,
} from '../domain/agenttrace'

// 守护进程只监听回环地址，公网部署时这里必然连不通，页面会自动落到演示仓库。
export const DEFAULT_API_BASE = 'http://127.0.0.1:4399'
const PROBE_TIMEOUT_MS = 1200
const EVENT_TYPES: AgentTraceEvent['type'][] = ['pending_approval', 'approval_resolved', 'system_log', 'app_state']

function query(values: Record<string, string | number | undefined>) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== '') search.set(key, String(value))
  }
  const text = search.toString()
  return text ? '?' + text : ''
}

export function createLocalRepository(baseUrl = DEFAULT_API_BASE): AgentTraceRepository {
  const call = createApiClient(baseUrl)
  const app = (id: string) => '/api/apps/' + encodeURIComponent(id)
  return {
    mode: 'local',
    health: (signal) => call<Health>('/api/health', { signal, timeoutMs: PROBE_TIMEOUT_MS }),
    listApps: (options = {}, signal) =>
      call<AppSummary[]>('/api/apps' + query({ fresh: options.fresh ? '1' : undefined }), { signal }),
    appDetail: (id, options = {}, signal) =>
      call<AppDetail>(app(id) + query({ fresh: options.fresh ? '1' : undefined, hours: options.hours }), { signal }),
    appLogs: (id, tail = 200, signal) => call<AppLogs>(app(id) + '/logs' + query({ tail }), { signal }),
    startApp: (id) => call<StartResult>(app(id) + '/start', { method: 'POST', body: {} }),
    stopApp: (id) => call<StopResult>(app(id) + '/stop', { method: 'POST', body: {} }),
    runOnce: (id, options = {}) =>
      call<RunResult>(app(id) + '/run', { method: 'POST', body: { params: options.params, timeoutMs: options.timeoutMs } }),
    appParams: (id, signal) => call<AppParamsPayload>(app(id) + '/params', { signal }),
    updateAppParams: (id, params: AppParam[]) =>
      call<AppParamsPayload>(app(id) + '/params', { method: 'PUT', body: { params } }),
    setParamSecret: (id, key, value) =>
      call<{ key: string; configured: boolean }>(app(id) + '/params/' + encodeURIComponent(key) + '/secret', {
        method: 'PUT',
        body: { value },
      }),
    clearParamSecret: (id, key) =>
      call<{ key: string; configured: boolean }>(app(id) + '/params/' + encodeURIComponent(key) + '/secret', {
        method: 'DELETE',
      }),
    previewLaunch: (id, values: Record<string, ParamValue> = {}) =>
      call<LaunchPreview>(app(id) + '/params/preview', { method: 'POST', body: { values } }),
    createShortcut: (id) => call<ShortcutResult>(app(id) + '/shortcut', { method: 'POST', body: {} }),
    removeShortcut: (id) => call<ShortcutResult>(app(id) + '/shortcut', { method: 'DELETE' }),
    uninstall: (id, options) => call<UninstallReceipt>(app(id) + '/uninstall', { method: 'POST', body: options }),
    checkup: () => call<CheckupResult>('/api/checkup', { method: 'POST', body: {} }),
    policy: () => call<Policy>('/api/policy'),
    updatePolicy: (patch: { mode?: PolicyMode }) => call<Policy>('/api/policy', { method: 'PUT', body: patch }),
    approvals: () => call<{ approvals: Approval[] }>('/api/approvals').then((data) => data.approvals),
    decide: (id, decision: ApprovalDecision, note) =>
      call<ApprovalResolved>('/api/approvals/' + encodeURIComponent(id) + '/decision', {
        method: 'POST',
        body: { decision, note },
      }),
    systemLogs: (filters: SystemLogQuery, signal) =>
      call<SystemLogPage>(
        '/api/system/logs' +
          query({
            category: filters.category,
            appId: filters.appId,
            status: Array.isArray(filters.status) ? filters.status.join(',') : filters.status,
            since: filters.since,
            limit: filters.limit,
            offset: filters.offset,
          }),
        { signal },
      ),
    mcpConfig: () => call<McpConfig>('/api/mcp/config'),
    config: () => call<DaemonConfig>('/api/config'),
    updateConfig: (patch: ConfigPatch) => call<ConfigUpdateResult>('/api/config', { method: 'PUT', body: patch }),
    pickDirectory: (key: PickDirKey, target?: PickDirTarget) =>
      call<PickDirResult>('/api/fs/pick-dir', { method: 'POST', body: { key, ...target } }),
    openDirectory: (target) =>
      call<{ opened: boolean; path: string }>('/api/fs/open-dir', { method: 'POST', body: target }),
    launcherShortcut: () => call<LauncherShortcut>('/api/desktop/shortcut'),
    createLauncherShortcut: () => call<{ file: string }>('/api/desktop/shortcut', { method: 'POST', body: {} }),
    skillStatus: (signal) => call<SkillStatus>('/api/skill/status', { signal }),
    installSkill: (targets) =>
      call<SkillInstallResult>('/api/skill/install', { method: 'POST', body: targets ? { targets } : {} }),
    subscribe(listener) {
      const source = new EventSource(baseUrl + '/api/events')
      const handlers = EVENT_TYPES.map((type) => {
        const handler = (event: Event) => {
          try {
            listener({ type, payload: JSON.parse((event as MessageEvent).data) })
          } catch {
            /* 丢弃损坏的一帧 */
          }
        }
        source.addEventListener(type, handler)
        return { type, handler }
      })
      return () => {
        for (const { type, handler } of handlers) source.removeEventListener(type, handler)
        source.close()
      }
    },
  }
}

// 启动探测：短超时内拿到 /api/health 才算本机真实模式。
export async function probeLocal(baseUrl = DEFAULT_API_BASE): Promise<Health | null> {
  try {
    return await createLocalRepository(baseUrl).health()
  } catch {
    return null
  }
}
