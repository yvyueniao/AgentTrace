import { useCallback, useEffect, useMemo, useState } from 'react'
import dayjs from 'dayjs'
import { ShieldAlert } from 'lucide-react'
import { Button, Card, Checkbox, Segmented, Select, Status, type Tone } from '../../components/primitives/ui'
import { EmptyState, InlineError, useToast } from '../../components/overlays/feedback-controls'
import { PageActions } from '../../layouts/actions'
import { useStore } from '../../app/bootstrap/scope'
import { agentTraceScope, useTrace } from '../../app/bootstrap/agenttrace'
import { failureText } from '../../services/agenttrace-api'
import { actorLabel, approvalFacts, approvalKindLabel, countdown } from '../approvals/describe'
import type { AppSummary, Approval, LogCategory, LogStatus, SystemLogEntry } from '../../domain/agenttrace'
import './logs.css'

const CATEGORY_LABEL: Record<LogCategory, string> = {
  system: '系统操作',
  mcp: 'MCP 调用',
  escalation: '越权审批',
}
const STATUS_VIEW: Record<LogStatus, { tone: Tone; label: string }> = {
  ok: { tone: 'success', label: '成功' },
  denied: { tone: 'error', label: '已拦截' },
  failed: { tone: 'warning', label: '失败' },
  pending: { tone: 'info', label: '待审批' },
}

function ApprovalCard({
  approval,
  now,
  busy,
  decidable,
  onDecide,
}: {
  approval: Approval
  now: number
  busy: boolean
  decidable: boolean
  onDecide: (decision: 'approve' | 'reject') => void
}) {
  const facts = approvalFacts(approval)
  return (
    <article className="approvalCard">
      <header>
        <Status tone="warning">{approvalKindLabel(approval.kind)}</Status>
        <strong>{approval.title}</strong>
        <span className="countdown" role="timer">
          倒计时 {countdown(approval.expiresAt, now)}
        </span>
      </header>
      <p className="approvalSource">
        申请来源：{actorLabel(approval.actor)} · 目标应用：{approval.appId ?? '（没有指定应用）'}
      </p>
      <div className="approvalFacts">
        {facts.map((fact) => (
          <div key={fact.label} className={fact.label === '完整命令' || fact.label === '申请原因' ? 'wide' : undefined}>
            <span>{fact.label}</span>
            <strong>{fact.value}</strong>
          </div>
        ))}
      </div>
      <footer>
        <Button type="primary" loading={busy} disabled={!decidable} onClick={() => onDecide('approve')}>
          仅同意本次
        </Button>
        <Button danger loading={busy} disabled={!decidable} onClick={() => onDecide('reject')}>
          拒绝
        </Button>
      </footer>
    </article>
  )
}

function LogEntry({ entry }: { entry: SystemLogEntry }) {
  const status = STATUS_VIEW[entry.status] ?? STATUS_VIEW.ok
  return (
    <details className="logEntry">
      <summary>
        <time dateTime={entry.at}>{dayjs(entry.at).format('MM-DD HH:mm:ss')}</time>
        <Status tone={status.tone}>{status.label}</Status>
        <span className="entryCategory">{CATEGORY_LABEL[entry.category] ?? entry.category}</span>
        <strong>{entry.action}</strong>
        {entry.appId && <span className="entryApp">{entry.appId}</span>}
        <span className="entrySummary">{entry.summary}</span>
      </summary>
      <div className="entryDetail">
        <p>
          执行者：{actorLabel(entry.actor)} · 耗时：{entry.durationMs === null ? '未记录' : entry.durationMs + ' 毫秒'}
        </p>
        <pre>{entry.detail ? JSON.stringify(entry.detail, null, 2) : '（这条记录没有入参摘要）'}</pre>
      </div>
    </details>
  )
}

// 「系统日志」：上面是待你审批的请求，下面是平台与 AI 的操作账本。
export function LogsPage() {
  const { store, can } = useStore(agentTraceScope)
  const trace = useTrace(store)
  const repository = trace.repository
  const [entries, setEntries] = useState<SystemLogEntry[]>([])
  const [apps, setApps] = useState<AppSummary[]>([])
  const [category, setCategory] = useState<LogCategory | ''>('')
  const [appId, setAppId] = useState('')
  const [onlyBlocked, setOnlyBlocked] = useState(false)
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [message, setMessage] = useState('')
  const [deciding, setDeciding] = useState('')
  const [simulating, setSimulating] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [toast, holder] = useToast()
  const decidable = can('approvals.decide')
  const approvals = trace.approvals

  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (!repository) return
      try {
        const [page, rows] = await Promise.all([
          repository.systemLogs({ category, appId, limit: 200 }, signal),
          repository.listApps({}, signal),
        ])
        if (signal?.aborted) return
        setEntries(page.entries)
        setApps(rows)
        setPhase('ready')
        setMessage('')
      } catch (error) {
        if (signal?.aborted) return
        setPhase('failed')
        setMessage(failureText(error, '读取系统日志失败'))
      }
    },
    [repository, category, appId],
  )
  useEffect(() => {
    if (!repository) return
    // 实时事件可能连着来，合并成一次读取；仓库切换时丢弃仍在路上的旧响应。
    const controller = new AbortController()
    const timer = setTimeout(() => void load(controller.signal), 200)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [repository, trace.revision, load])
  useEffect(() => {
    void store.refreshApprovals().catch(() => {})
  }, [store, repository])
  useEffect(() => {
    if (approvals.length === 0) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [approvals.length])

  const visible = useMemo(
    () => (onlyBlocked ? entries.filter((entry) => entry.status === 'denied' || entry.status === 'failed') : entries),
    [entries, onlyBlocked],
  )

  async function decide(id: string, decision: 'approve' | 'reject') {
    setDeciding(id)
    try {
      await store.decide(id, decision)
      toast(decision === 'approve' ? 'success' : 'info', decision === 'approve' ? '已同意本次申请' : '已拒绝该申请')
    } catch (error) {
      toast('error', failureText(error))
    } finally {
      setDeciding('')
    }
  }
  async function simulate() {
    setSimulating(true)
    try {
      await store.simulate()
    } catch (error) {
      toast('error', failureText(error, '模拟失败'))
    } finally {
      setSimulating(false)
    }
  }

  return (
    <div className="logsPage stack">
      {holder}
      <PageActions>
        {repository?.simulateEscalation && (
          <Button icon={<ShieldAlert size={16} />} loading={simulating} onClick={() => void simulate()}>
            模拟越界审批
          </Button>
        )}
      </PageActions>
      <Card className="logsCard">
        <p className="logsIntro">平台与 AI 的操作账本（不含单个软件自身的运行日志）</p>
        <section className="approvalsArea" aria-label="待你审批">
          <h2>待你审批</h2>
          {approvals.length === 0 ? (
            <p className="approvalsEmpty" role="status">
              暂无待审批请求
            </p>
          ) : (
            <div className="approvalList">
              {approvals.map((approval) => (
                <ApprovalCard
                  key={approval.id}
                  approval={approval}
                  now={now}
                  busy={deciding === approval.id}
                  decidable={decidable}
                  onDecide={(decision) => void decide(approval.id, decision)}
                />
              ))}
            </div>
          )}
        </section>
      </Card>
      <Card className="logsCard">
        <div className="filters">
          <Segmented
            value={category}
            onChange={(value) => setCategory(value as LogCategory | '')}
            options={[
              { value: '', label: '全部' },
              { value: 'system', label: '系统操作' },
              { value: 'mcp', label: 'MCP 调用' },
              { value: 'escalation', label: '越权审批' },
            ]}
          />
          <Select
            aria-label="按应用筛选"
            value={appId}
            onChange={setAppId}
            options={[{ value: '', label: '全部应用' }, ...apps.map((app) => ({ value: app.id, label: app.name }))]}
          />
          <Checkbox checked={onlyBlocked} onChange={(event) => setOnlyBlocked(event.target.checked)}>
            只看拦截或失败
          </Checkbox>
          <span className="total">共 {visible.length} 条</span>
        </div>
        {phase === 'failed' && <InlineError>{message}</InlineError>}
        {!repository || (phase === 'loading' && entries.length === 0) ? (
          <p role="status">正在读取系统日志…</p>
        ) : visible.length === 0 ? (
          <EmptyState
            kind={entries.length ? 'filtered' : 'empty'}
            title={entries.length ? '没有符合条件的记录' : '暂无记录'}
            description={entries.length ? '放宽筛选条件再看看。' : '操作与 AI 调用会记在这里。'}
          />
        ) : (
          <div className="logTimeline">
            {visible.map((entry) => (
              <LogEntry key={entry.id} entry={entry} />
            ))}
          </div>
        )}
      </Card>
    </div>
  )
}
