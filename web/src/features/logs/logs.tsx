import { useCallback, useEffect, useMemo, useState } from 'react'
import dayjs from 'dayjs'
import { ShieldAlert } from 'lucide-react'
import { Card, Checkbox, Segmented } from '../../components/primitives/ui'
import { EmptyState, InlineError, useToast } from '../../components/overlays/feedback-controls'
import { Pill, PillSelect, PillStatus } from '../../components/patterns/kit'
import { PageActions } from '../../layouts/actions'
import { useStore } from '../../app/bootstrap/scope'
import { agentTraceScope, useTrace } from '../../app/bootstrap/agenttrace'
import { failureText } from '../../services/agenttrace-api'
import { actionLabel, plainText } from '../plain'
import { actorLabel, approvalFacts, approvalKindLabel, countdown } from '../approvals/describe'
import type { AppSummary, Approval, LogCategory, LogStatus, SystemLogEntry } from '../../domain/agenttrace'
import './logs.css'

const CATEGORY_LABEL: Record<LogCategory, string> = {
  system: '系统操作',
  mcp: 'AI 调用',
  escalation: '越界审批',
}
const STATUS_VIEW: Record<LogStatus, { tone: 'success' | 'danger' | 'warning' | 'info'; label: string }> = {
  ok: { tone: 'success', label: '成功' },
  denied: { tone: 'danger', label: '已拦截' },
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
        <PillStatus tone="warning">{approvalKindLabel(approval.kind)}</PillStatus>
        <strong>{approval.title}</strong>
        <span className="countdown" role="timer">
          倒计时 {countdown(approval.expiresAt, now)}
        </span>
      </header>
      <p className="approvalSource">
        申请来源：{actorLabel(approval.actor)} · 对应软件：{approval.appId ?? '（没有指定软件）'}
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
        <Pill kind="soft" loading={busy} disabled={!decidable} onClick={() => onDecide('approve')}>
          仅同意本次
        </Pill>
        <Pill kind="danger" loading={busy} disabled={!decidable} onClick={() => onDecide('reject')}>
          拒绝
        </Pill>
      </footer>
    </article>
  )
}

// 表面只留人话：动作给人话名称，操作原码只出现在展开的明细里。
function LogEntry({ entry, appName }: { entry: SystemLogEntry; appName: string }) {
  const status = STATUS_VIEW[entry.status] ?? STATUS_VIEW.ok
  const autoSummary = entry.summary === `${entry.action}：${entry.appId}`
  return (
    <details className="logEntry">
      <summary>
        <time dateTime={entry.at}>{dayjs(entry.at).format('MM-DD HH:mm:ss')}</time>
        <PillStatus tone={status.tone}>{status.label}</PillStatus>
        <span className="entryCategory">{CATEGORY_LABEL[entry.category] ?? '其他'}</span>
        <strong>{actionLabel(entry.action)}</strong>
        {appName && <span className="entryApp">{appName}</span>}
        {!autoSummary && <span className="entrySummary">{plainText(entry.summary)}</span>}
      </summary>
      <div className="entryDetail">
        <p>
          操作者：{actorLabel(entry.actor)} · 耗时：{entry.durationMs === null ? '未记录' : entry.durationMs + ' 毫秒'}{' '}
          · 操作原码：
          <code className="atMono">{entry.action}</code>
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
      toast('error', plainText(failureText(error, '模拟没有成功')))
    } finally {
      setSimulating(false)
    }
  }

  return (
    <div className="logsPage stack">
      {holder}
      <PageActions>
        {repository?.simulateEscalation && (
          <Pill kind="outline" icon={<ShieldAlert size={13} />} loading={simulating} onClick={() => void simulate()}>
            模拟越界审批
          </Pill>
        )}
      </PageActions>
      <Card className="logsCard">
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
        <div className="cardHeading">
          <h2>操作记录</h2>
          <p className="total">共 {visible.length} 条</p>
        </div>
        <div className="filters">
          <Segmented
            value={category}
            onChange={(value) => setCategory(value as LogCategory | '')}
            options={[
              { value: '', label: '全部' },
              { value: 'system', label: '系统操作' },
              { value: 'mcp', label: 'AI 调用' },
              { value: 'escalation', label: '越界审批' },
            ]}
          />
          <PillSelect
            ariaLabel="按软件筛选"
            value={appId}
            onChange={setAppId}
            options={[{ value: '', label: '全部软件' }, ...apps.map((app) => ({ value: app.id, label: app.name }))]}
          />
          <Checkbox checked={onlyBlocked} onChange={(event) => setOnlyBlocked(event.target.checked)}>
            只看拦截或失败
          </Checkbox>
        </div>
        {phase === 'failed' ? (
          <InlineError>{plainText(message)}</InlineError>
        ) : !repository || (phase === 'loading' && entries.length === 0) ? (
          <p role="status">正在读取操作记录…</p>
        ) : visible.length === 0 ? (
          <EmptyState
            kind={entries.length ? 'filtered' : 'empty'}
            title={entries.length ? '没有符合条件的记录' : '暂无记录'}
            description={entries.length ? '放宽筛选条件再看看。' : '你和 AI 的每一步操作都会记在这里。'}
          />
        ) : (
          <div className="logTimeline">
            {visible.map((entry) => (
              <LogEntry key={entry.id} entry={entry} appName={apps.find((app) => app.id === entry.appId)?.name ?? ''} />
            ))}
          </div>
        )}
      </Card>
    </div>
  )
}
