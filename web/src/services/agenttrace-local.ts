import { ApiError, createApiClient } from './agenttrace-api'
import type {
  AgentTraceEvent,
  AgentTraceRepository,
  AppDetail,
  AppIconSpec,
  AppLogs,
  AppParam,
  AppParamsPayload,
  AppSummary,
  Approval,
  ApprovalDecision,
  ApprovalResolved,
  CheckupResult,
  ConfigPatch,
  ConfigUpdateResult,
  DaemonConfig,
  Health,
  InstallDraft,
  InstallDraftPatch,
  LauncherShortcut,
  LaunchPreview,
  McpConfig,
  McpInstallResult,
  McpTargetsStatus,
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

// 本机同源托管（例如用 --port 4499 启动后直接打开页面）只连当前 origin，绝不回落到日常 4399，
// 否则测试实例停掉后页面会静默连上日常实例，容易出现误操作。
// 只有公网域名或 Vite 开发服务器（5173/4173 等）打开时才去探测默认端口。
const DEV_SERVER_PORTS = new Set(['5173', '5174', '4173', '4174'])
export function localBaseCandidates(): string[] {
  if (typeof window !== 'undefined' && window.location) {
    const { protocol, hostname, origin, port } = window.location
    const localHost = hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]' || hostname === '::1'
    const httpLike = protocol === 'http:' || protocol === 'https:'
    if (localHost && httpLike && origin && origin !== 'null' && !DEV_SERVER_PORTS.has(port)) {
      return [origin]
    }
  }
  return [DEFAULT_API_BASE]
}
const PROBE_TIMEOUT_MS = 1200
const EVENT_TYPES: AgentTraceEvent['type'][] = [
  'pending_approval',
  'approval_resolved',
  'system_log',
  'app_state',
  'install_draft',
  'install_progress',
  'uninstall_progress',
]
// 浏览器给 .ico 的类型可能为空，按扩展名补齐，避免后端按 Content-Type 拒收。
const ICON_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
}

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
  const draft = (id: string) => '/api/install/drafts/' + encodeURIComponent(id)
  // 只在真实见过自定义图标时给出图标地址，避免前端渲染会 404 的 <img>；拼版本号防换图缓存。
  const customIcons = new Set<string>()
  const iconVersions = new Map<string, number>()
  function trackIcon(kind: 'draft' | 'app', id: string, icon: AppIconSpec | null | undefined, bump = false) {
    const key = kind + ':' + id
    if (icon?.kind === 'custom') {
      customIcons.add(key)
      if (bump || !iconVersions.has(key)) iconVersions.set(key, (iconVersions.get(key) ?? 0) + 1)
    } else {
      customIcons.delete(key)
      iconVersions.delete(key)
    }
  }
  function trackDraft(item: InstallDraft, bump = false) {
    trackIcon('draft', item.draftId, item.icon, bump)
    return item
  }
  // 图标上传走裸二进制：不能塞进 JSON 客户端（会 base64 膨胀并丢掉流式体积上限）。
  async function uploadIcon(draftId: string, file: File): Promise<InstallDraft> {
    const extension = file.name.slice(file.name.lastIndexOf('.')).toLowerCase()
    const rawType = file.type === 'image/vnd.microsoft.icon' ? 'image/x-icon' : file.type
    const controller = new AbortController()
    const timer = setTimeout(
      () => controller.abort(new ApiError('TIMEOUT', '上传图标超时，请检查图片大小或重试')),
      30000,
    )
    let response: Response
    try {
      response = await fetch(baseUrl + draft(draftId) + '/icon', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': rawType || ICON_TYPES[extension] || 'application/octet-stream' },
        body: file,
      })
    } catch (error) {
      if (error instanceof ApiError) throw error
      if (controller.signal.aborted) {
        const reason = controller.signal.reason
        throw reason instanceof ApiError ? reason : new ApiError('TIMEOUT', '上传图标超时，请重试')
      }
      throw new ApiError('NETWORK', '无法连接本机守护进程，图标上传失败')
    } finally {
      clearTimeout(timer)
    }
    const text = await response.text()
    let payload: {
      ok?: boolean
      data?: { draft?: InstallDraft }
      error?: { code?: string; message?: string; details?: unknown }
    }
    try {
      payload = text.trim() ? JSON.parse(text) : {}
    } catch {
      throw new ApiError('INVALID_RESPONSE', '守护进程返回了无法解析的内容', response.status)
    }
    const uploaded = payload.data?.draft
    if (!response.ok || payload.ok === false || !uploaded) {
      const error = payload.error
      throw new ApiError(
        error?.code ?? 'HTTP_' + response.status,
        error?.message ?? '请求失败（HTTP ' + response.status + '）',
        response.status,
        error?.details,
      )
    }
    return trackDraft(uploaded, true)
  }
  return {
    mode: 'local',
    health: (signal) => call<Health>('/api/health', { signal, timeoutMs: PROBE_TIMEOUT_MS }),
    listApps: async (options = {}, signal) => {
      const rows = await call<AppSummary[]>('/api/apps' + query({ fresh: options.fresh ? '1' : undefined }), { signal })
      for (const row of rows) trackIcon('app', row.id, row.icon)
      return rows
    },
    appDetail: async (id, options = {}, signal) => {
      const detail = await call<AppDetail>(
        app(id) + query({ fresh: options.fresh ? '1' : undefined, hours: options.hours }),
        { signal },
      )
      trackIcon('app', detail.id, detail.icon)
      return detail
    },
    appLogs: (id, tail = 200, signal) => call<AppLogs>(app(id) + '/logs' + query({ tail }), { signal }),
    startApp: (id) => call<StartResult>(app(id) + '/start', { method: 'POST', body: {} }),
    stopApp: (id) => call<StopResult>(app(id) + '/stop', { method: 'POST', body: {} }),
    runOnce: (id, options = {}) =>
      call<RunResult>(app(id) + '/run', {
        method: 'POST',
        body: { params: options.params, timeoutMs: options.timeoutMs },
      }),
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
    uninstall: (id, options) =>
      call<UninstallReceipt>(app(id) + '/uninstall', { method: 'POST', body: options, timeoutMs: 180000 }),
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
    installDrafts: async (signal) => {
      const data = await call<{ drafts: InstallDraft[] }>('/api/install/drafts', { signal })
      return data.drafts.map((item) => trackDraft(item))
    },
    installDraft: async (draftId, signal) => {
      const data = await call<{ draft: InstallDraft }>(draft(draftId), { signal })
      return trackDraft(data.draft)
    },
    updateInstallDraft: async (draftId, patch: InstallDraftPatch) => {
      const data = await call<{ draft: InstallDraft }>(draft(draftId), { method: 'PUT', body: patch })
      return trackDraft(data.draft)
    },
    confirmInstallDraft: async (draftId, body = {}) => {
      const data = await call<{ draft: InstallDraft }>(draft(draftId) + '/confirm', { method: 'POST', body })
      return trackDraft(data.draft)
    },
    cancelInstallDraft: async (draftId) => {
      const data = await call<{ draft: InstallDraft }>(draft(draftId) + '/cancel', { method: 'POST', body: {} })
      return trackDraft(data.draft)
    },
    uploadDraftIcon: (draftId, file) => uploadIcon(draftId, file),
    clearDraftIcon: async (draftId) => {
      const data = await call<{ draft: InstallDraft }>(draft(draftId) + '/icon', { method: 'DELETE' })
      return trackDraft(data.draft)
    },
    retryInstallDraft: async (draftId) => {
      const data = await call<{ draft: InstallDraft }>(draft(draftId) + '/retry', { method: 'POST', body: {} })
      return trackDraft(data.draft)
    },
    iconUrl: ({ kind, id }) => {
      const key = kind + ':' + id
      if (!customIcons.has(key)) return null
      const ver = iconVersions.get(key)
      const path = kind === 'draft' ? draft(id) + '/icon' : app(id) + '/icon'
      return baseUrl + path + (ver ? '?v=' + ver : '')
    },
    mcpConfig: () => call<McpConfig>('/api/mcp/config'),
    config: () => call<DaemonConfig>('/api/config'),
    updateConfig: (patch: ConfigPatch) => call<ConfigUpdateResult>('/api/config', { method: 'PUT', body: patch }),
    pickDirectory: (key: PickDirKey, target?: PickDirTarget) =>
      call<PickDirResult>('/api/fs/pick-dir', { method: 'POST', body: { key, ...target }, timeoutMs: 310000 }),
    openDirectory: (target) =>
      call<{ opened: boolean; path: string }>('/api/fs/open-dir', { method: 'POST', body: target }),
    launcherShortcut: () => call<LauncherShortcut>('/api/desktop/shortcut'),
    createLauncherShortcut: () => call<{ file: string }>('/api/desktop/shortcut', { method: 'POST', body: {} }),
    skillStatus: (signal) => call<SkillStatus>('/api/skill/status', { signal }),
    installSkill: (targets) =>
      call<SkillInstallResult>('/api/skill/install', { method: 'POST', body: targets ? { targets } : {} }),
    mcpTargets: (signal) => call<McpTargetsStatus>('/api/mcp/targets', { signal }),
    installMcp: (targets) =>
      call<McpInstallResult>('/api/mcp/install', { method: 'POST', body: targets ? { targets } : {} }),
    setDraftSecret: (draftId, key, value) =>
      call<{ draft: InstallDraft; key: string; configured: boolean }>(
        draft(draftId) + '/secrets/' + encodeURIComponent(key),
        { method: 'PUT', body: { value } },
      ),
    clearDraftSecret: (draftId, key) =>
      call<{ draft: InstallDraft; key: string; configured: boolean }>(
        draft(draftId) + '/secrets/' + encodeURIComponent(key),
        { method: 'DELETE' },
      ),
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

// 依次尝试候选地址，返回第一个真实可用的本机后台与它对应的 base。
export async function probeLocalBase(): Promise<{ base: string; health: Health } | null> {
  for (const base of localBaseCandidates()) {
    const health = await probeLocal(base)
    if (health) return { base, health }
  }
  return null
}
