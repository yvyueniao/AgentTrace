import { useState, useSyncExternalStore } from 'react'
import { Link } from 'react-router'
import { Info, ShieldAlert, X } from 'lucide-react'
import { Button } from '../../components/primitives/ui'
import { createLocalRepository, probeLocal } from '../../services/agenttrace-local'
import { createDemoRepository } from '../../mocks/agenttrace-demo'
import { approvalKindLabel, approvalSummary } from '../../features/approvals/describe'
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

export type AgentTraceSnapshot = {
  mode: ConnectionMode
  repository: AgentTraceRepository | null
  health: Health | null
  approvals: readonly Approval[]
  notice: Approval | null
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
  dismissNotice: () => void
}

function createStore(): AgentTraceStore {
  const listeners = new Set<() => void>()
  let snapshot: AgentTraceSnapshot = {
    mode: 'probing',
    repository: null,
    health: null,
    approvals: [],
    notice: null,
    revision: 0,
    reason: '',
  }
  let detach: (() => void) | null = null
  let initializing: Promise<void> | null = null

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
  async function connect(mode: RepositoryMode, reason: string) {
    if (mode === 'local') {
      const health = await probeLocal()
      if (!health) return false
      const repository = createLocalRepository()
      detach?.()
      detach = repository.subscribe(onEvent)
      publish({ mode, repository, health, approvals: [], notice: null, reason, revision: snapshot.revision + 1 })
      await syncApprovals(repository)
      return true
    }
    const repository = createDemoRepository()
    detach?.()
    detach = repository.subscribe(onEvent)
    const health = await repository.health()
    publish({ mode, repository, health, approvals: [], notice: null, reason, revision: snapshot.revision + 1 })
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
          await connect('demo', '未检测到本机守护进程（127.0.0.1:4399），已自动进入公网演示模式，数据均为虚构示例')
        }
      })()
      return initializing
    },
    async select(mode) {
      const connected = await connect(mode, mode === 'demo' ? '已手动切换到公网演示模式，数据均为虚构示例' : '')
      if (!connected) {
        await connect('demo', '本机守护进程未响应（127.0.0.1:4399），仍为公网演示模式')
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
    dismissNotice() {
      publish({ notice: null })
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

export function modeBadge(mode: ConnectionMode) {
  if (mode === 'local') return '本机真实模式'
  if (mode === 'demo') return '公网演示模式'
  return '正在连接本机守护进程…'
}

export function ModeControl() {
  const { mode } = useTrace()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const target: RepositoryMode = mode === 'local' ? 'demo' : 'local'
  async function switchMode() {
    setBusy(true)
    setMessage('')
    try {
      const connected = await agentTrace.select(target)
      setMessage(connected ? '' : '本机守护进程未响应，仍为演示模式')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="modeControl">
      <Button size="small" type="text" loading={busy} onClick={switchMode}>
        {mode === 'local' ? '切换到演示模式' : '切换到本机模式'}
      </Button>
      {message && (
        <span className="modeReason" role="status">
          {message}
        </span>
      )}
    </div>
  )
}

// 任何页面收到待审批事件都会看到这条提示，可一键直达审批。
export function ApprovalBanner() {
  const { notice } = useTrace()
  if (!notice) return null
  return (
    <div className="approvalBanner" role="alert">
      <ShieldAlert size={18} aria-hidden />
      <div className="bannerText">
        <strong>
          待你审批（{approvalKindLabel(notice.kind)}）：{notice.title}
        </strong>
        <p>{approvalSummary(notice)}</p>
      </div>
      <Link className="link" to="/logs">
        前往审批
      </Link>
      <Button type="text" size="small" aria-label="关闭审批提示" onClick={agentTrace.dismissNotice}>
        <X size={15} />
      </Button>
    </div>
  )
}

// 公网演示提示栏：让评委不装后端也能体验完整亮点。
export function DemoHint() {
  const { mode, repository, reason } = useTrace()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState('')
  if (mode !== 'demo' || !repository?.simulateEscalation) return null
  async function simulate() {
    setBusy(true)
    setFailed('')
    try {
      await agentTrace.simulate()
    } catch (error) {
      setFailed(error instanceof Error ? error.message : '模拟失败')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="demoHint" role="status">
      <Info size={16} aria-hidden />
      <span>
        当前为公网演示模式：{reason || '示例软件、曲线、日志与审批全部是虚构数据，可以随意点击体验。'}
        {failed && <em role="alert">{failed}</em>}
      </span>
      <Button size="small" loading={busy} onClick={simulate}>
        模拟 AI 发起越界审批
      </Button>
    </div>
  )
}
