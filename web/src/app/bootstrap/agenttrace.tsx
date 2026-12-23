import { useSyncExternalStore } from 'react'
import { Link, useMatch } from 'react-router'
import { PackagePlus, ShieldAlert, X } from 'lucide-react'
import { Button, Status } from '../../components/primitives/ui'
import { createLocalRepository, probeLocalBase } from '../../services/agenttrace-local'
import { createDemoRepository } from '../../mocks/agenttrace-demo'
import { approvalKindLabel } from '../../features/approvals/describe'
import type { Capability } from '../../domain/access'
import type {
  AgentTraceEvent,
  AgentTraceRepository,
  Approval,
  ApprovalDecision,
  ApprovalResolved,
  Health,
  RepositoryMode,
} from '../../domain/agenttrace'

export type ConnectionMode = 'probing' | RepositoryMode

// AI 提交装机方案时的提示：同时跟踪待确认与后台安装中的草稿，关掉页面再重开也能接回进度。
export type InstallNotice = { draftId: string; name: string; status: 'pending' | 'installing' }

// 全站软件详情抽屉的请求：任何页面都能就地滑出详情，不再跳回「我的软件」。
export type AppDetailRequest = { appId: string; title: string; autoUninstall: boolean; seq: number }

export type AgentTraceSnapshot = {
  mode: ConnectionMode
  repository: AgentTraceRepository | null
  health: Health | null
  approvals: readonly Approval[]
  notice: Approval | null
  draftNotice: InstallNotice | null
  appDetail: AppDetailRequest | null
  appsChanged: number
  revision: number
  reason: string
}

export type AgentTraceStore = {
  subscribe: (notify: () => void) => () => void
  getSnapshot: () => AgentTraceSnapshot
  init: () => Promise<void>
  select: (mode: RepositoryMode) => Promise<boolean>
  refreshApprovals: () => Promise<void>
  decide: (id: string, decision: ApprovalDecision, note?: string) => Promise<ApprovalResolved | undefined>
  simulate: () => Promise<void>
  resetDemo: () => Promise<void>
  dismissNotice: () => void
  dismissDraftNotice: () => void
  openAppDetail: (appId: string, options?: { title?: string; autoUninstall?: boolean }) => void
  closeAppDetail: () => void
  notifyAppsChanged: () => void
}

function createStore(): AgentTraceStore {
  const listeners = new Set<() => void>()
  let snapshot: AgentTraceSnapshot = {
    mode: 'probing',
    repository: null,
    health: null,
    approvals: [],
    notice: null,
    draftNotice: null,
    appDetail: null,
    appsChanged: 0,
    revision: 0,
    reason: '',
  }
  let detach: (() => void) | null = null
  let initializing: Promise<void> | null = null
  let detailSeq = 0

  function publish(patch: Partial<AgentTraceSnapshot>) {
    snapshot = { ...snapshot, ...patch }
    listeners.forEach((notify) => notify())
  }
  function onEvent(event: AgentTraceEvent) {
    if (event.type === 'pending_approval') {
      const approval = event.payload as Approval
      publish({
        approvals: [...snapshot.approvals.filter((item) => item.id !== approval.id), approval],
        notice: approval,
        revision: snapshot.revision + 1,
      })
      return
    }
    if (event.type === 'approval_resolved') {
      const resolved = event.payload as ApprovalResolved
      publish({
        approvals: snapshot.approvals.filter((item) => item.id !== resolved.id),
        notice: snapshot.notice?.id === resolved.id ? null : snapshot.notice,
        revision: snapshot.revision + 1,
      })
      return
    }
    if (event.type === 'install_draft') {
      const payload = event.payload as { action?: string; draftId?: string; name?: string; status?: string }
      const activeStatus = payload.status === 'installing' || payload.status === 'pending' ? payload.status : null
      const same = snapshot.draftNotice?.draftId === payload.draftId
      publish({
        draftNotice:
          payload.draftId && activeStatus
            ? { draftId: payload.draftId, name: payload.name ?? '未命名软件', status: activeStatus }
            : same
              ? null
              : snapshot.draftNotice,
        appsChanged: payload.status === 'installed' ? snapshot.appsChanged + 1 : snapshot.appsChanged,
        revision: snapshot.revision + 1,
      })
      return
    }
    if (event.type === 'install_progress') {
      const payload = event.payload as { draftId?: string; phase?: string }
      if (payload.phase === 'done' || payload.phase === 'failed') {
        const same = Boolean(payload.draftId && snapshot.draftNotice?.draftId === payload.draftId)
        publish({
          draftNotice: same ? null : snapshot.draftNotice,
          appsChanged: payload.phase === 'done' ? snapshot.appsChanged + 1 : snapshot.appsChanged,
          revision: snapshot.revision + 1,
        })
        return
      }
    }
    if ((event.type as string) === 'hello' && snapshot.repository && snapshot.draftNotice) {
      void syncPendingDrafts(snapshot.repository, { reconcile: true })
    }
    publish({ revision: snapshot.revision + 1 })
  }
  // AI 可能在我们连上之前就发起了审批：连上后立刻补一次待审批快照，红点与提示条马上亮起。
  async function syncApprovals(repository: AgentTraceRepository) {
    try {
      const pending = await repository.approvals()
      if (pending.length === 0) return
      const known = new Set(snapshot.approvals.map((item) => item.id))
      publish({
        approvals: [...snapshot.approvals, ...pending.filter((item) => !known.has(item.id))],
        notice: snapshot.notice ?? pending[0],
      })
    } catch {
      /* 读取待审批失败不影响连接 */
    }
  }
  async function syncPendingDrafts(repository: AgentTraceRepository, { reconcile = false } = {}) {
    try {
      const drafts = await repository.installDrafts()
      const active =
        drafts.find((item) => item.status === 'installing') ?? drafts.find((item) => item.status === 'pending')
      if (reconcile) {
        if (active) {
          publish({
            draftNotice: {
              draftId: active.draftId,
              name: active.plan.name || '未命名软件',
              status: active.status === 'installing' ? 'installing' : 'pending',
            },
          })
        } else if (snapshot.draftNotice !== null) {
          publish({ draftNotice: null })
        }
        return
      }
      if (active && !snapshot.draftNotice) {
        publish({
          draftNotice: {
            draftId: active.draftId,
            name: active.plan.name || '未命名软件',
            status: active.status === 'installing' ? 'installing' : 'pending',
          },
        })
      }
    } catch {
      /* 读取待确认草稿失败不影响连接 */
    }
  }
  async function connect(mode: RepositoryMode, reason: string) {
    if (mode === 'local') {
      const local = await probeLocalBase()
      if (!local) return false
      const repository = createLocalRepository(local.base)
      detach?.()
      detach = repository.subscribe(onEvent)
      publish({
        mode,
        repository,
        health: local.health,
        approvals: [],
        notice: null,
        draftNotice: null,
        // 换了仓库后原来的软件可能不存在，先收起抽屉。
        appDetail: null,
        reason,
        revision: snapshot.revision + 1,
      })
      await Promise.all([syncApprovals(repository), syncPendingDrafts(repository)])
      return true
    }
    const repository = createDemoRepository()
    detach?.()
    detach = repository.subscribe(onEvent)
    const health = await repository.health()
    publish({
      mode,
      repository,
      health,
      approvals: [],
      notice: null,
      draftNotice: null,
      appDetail: null,
      reason,
      revision: snapshot.revision + 1,
    })
    await syncApprovals(repository)
    return true
  }

  return {
    subscribe(notify) {
      listeners.add(notify)
      return () => {
        listeners.delete(notify)
      }
    },
    getSnapshot: () => snapshot,
    init() {
      initializing ??= (async () => {
        const connected = await connect('local', '')
        if (!connected) {
          await connect('demo', '没有检测到本机的 AgentTrace 后台服务，已进入公网演示模式，数据均为虚拟沙盒示例')
        }
      })()
      return initializing
    },
    async select(mode) {
      const connected = await connect(mode, mode === 'demo' ? '已手动切换到公网演示模式，数据均为虚构示例' : '')
      if (!connected) {
        await connect('demo', '本机的 AgentTrace 后台服务没有回应，仍为公网演示模式')
      }
      return connected
    },
    async refreshApprovals() {
      const repository = snapshot.repository
      if (!repository) return
      const approvals = await repository.approvals()
      publish({
        approvals,
        notice: approvals.some((item) => item.id === snapshot.notice?.id) ? snapshot.notice : null,
      })
    },
    async decide(id, decision, note) {
      const repository = snapshot.repository
      if (!repository) return undefined
      const resolved = await repository.decide(id, decision, note)
      publish({
        approvals: snapshot.approvals.filter((item) => item.id !== id),
        notice: snapshot.notice?.id === id ? null : snapshot.notice,
      })
      return resolved
    },
    async simulate() {
      await snapshot.repository?.simulateEscalation?.()
    },
    async resetDemo() {
      await snapshot.repository?.resetDemo?.()
      publish({ approvals: [], notice: null, appDetail: null, revision: snapshot.revision + 1 })
    },
    dismissNotice() {
      publish({ notice: null })
    },
    dismissDraftNotice() {
      publish({ draftNotice: null })
    },
    openAppDetail(appId, options = {}) {
      if (!appId) return
      detailSeq += 1
      publish({
        appDetail: {
          appId,
          title: options.title ?? '软件详情',
          autoUninstall: options.autoUninstall === true,
          seq: detailSeq,
        },
      })
    },
    closeAppDetail() {
      if (!snapshot.appDetail) return
      publish({ appDetail: null })
    },
    // 抽屉里启停或卸载了软件：所在页面据此重新读取，不动当前筛选与展开状态。
    notifyAppsChanged() {
      publish({ revision: snapshot.revision + 1, appsChanged: snapshot.appsChanged + 1 })
    },
  }
}

export const agentTrace = createStore()

// 页面通过底座的 scope 工厂拿到仓库与权限，仓库本身是跨页面共享的单例。
export function agentTraceScope(can: (capability: Capability) => boolean) {
  return { store: agentTrace, can }
}

export function useTrace(store: AgentTraceStore = agentTrace) {
  return useSyncExternalStore(store.subscribe, store.getSnapshot)
}

// 侧边栏模式入口的固定三句文案。
export function modeLabel(mode: ConnectionMode) {
  if (mode === 'local') return '本机已连接'
  if (mode === 'demo') return '演示模式 · 虚拟沙盒'
  return '正在连接本机…'
}

// 任何页面收到待审批事件都会看到这条提示，可一键直达审批。
export function ApprovalBanner() {
  const { notice } = useTrace()
  if (!notice) return null
  return (
    <div className="approvalBanner" role="alert">
      <ShieldAlert size={18} aria-hidden />
      <div className="bannerText">
        <Status tone="warning">{approvalKindLabel(notice.kind)}</Status>
        <strong>{notice.title}</strong>
      </div>
      <Link className="bannerAction" to="/logs?focus=approvals">
        去审批
      </Link>
      <Button type="text" size="small" aria-label="关闭审批提示" onClick={agentTrace.dismissNotice}>
        <X size={15} />
      </Button>
    </div>
  )
}

// AI 提交装机方案时的提示条：与审批提示条同款样式，一键直达装机确认向导。
export function InstallDraftBanner() {
  const { draftNotice } = useTrace()
  const installMatch = useMatch('/install/:draftId')
  if (!draftNotice) return null
  // 已经在这张草稿的向导页里，就不再重复提示「去核对」。
  if (installMatch?.params.draftId === draftNotice.draftId) return null
  const installing = draftNotice.status === 'installing'
  return (
    <div className="approvalBanner" role="alert">
      <PackagePlus size={18} aria-hidden />
      <div className="bannerText">
        <Status tone="info">{installing ? '正在安装' : '装机确认'}</Status>
        <strong>
          {installing
            ? `「${draftNotice.name}」正在后台安装中，点击可查看实时进度`
            : `AI 提交了装机方案「${draftNotice.name}」，需要你核对后确认`}
        </strong>
      </div>
      <Link className="bannerAction" to={`/install/${draftNotice.draftId}`}>
        {installing ? '查看进度' : '去核对'}
      </Link>
      <Button type="text" size="small" aria-label="关闭装机提示" onClick={agentTrace.dismissDraftNotice}>
        <X size={15} />
      </Button>
    </div>
  )
}
