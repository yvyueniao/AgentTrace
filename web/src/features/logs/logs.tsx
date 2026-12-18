import { Fragment, useCallback, useEffect, useState } from 'react'
import dayjs from 'dayjs'
import { ChevronDown } from 'lucide-react'
import { Card, Checkbox, Segmented } from '../../components/primitives/ui'
import { EmptyState, InlineError, useToast } from '../../components/overlays/feedback-controls'
import { Pill, PillSelect, PillStatus } from '../../components/patterns/kit'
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
const PAGE_SIZE = 10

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

function entryDetail(entry: SystemLogEntry) {
  return entry.detail ? JSON.stringify(entry.detail, null, 2) : '（这条记录没有入参摘要）'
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
        <pre>{entryDetail(entry)}</pre>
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
  const [view, setView] = useState<'timeline' | 'table'>('timeline')
  const [expanded, setExpanded] = useState('')
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [truncated, setTruncated] = useState(false)
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [message, setMessage] = useState('')
  const [deciding, setDeciding] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const [toast, holder] = useToast()
  const decidable = can('approvals.decide')
  const approvals = trace.approvals

  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (!repository) return
      try {
        const [result, rows] = await Promise.all([
          repository.systemLogs(
            {
              category,
              appId,
              status: onlyBlocked ? ['denied', 'failed'] : '',
              limit: PAGE_SIZE,
              offset: (page - 1) * PAGE_SIZE,
            },
            signal,
          ),
          repository.listApps({}, signal),
        ])
        if (signal?.aborted) return
        setEntries(result.entries)
        setTotal(result.total)
        setTruncated(result.truncated)
        setApps(rows)
        setPhase('ready')
        setMessage('')
        // 删到最后一页没有内容时自动回到有内容的最后一页。
        if (result.entries.length === 0 && page > 1) {
          setPage(Math.max(1, Math.ceil(result.total / PAGE_SIZE)))
        }
      } catch (error) {
        if (signal?.aborted) return
        setPhase('failed')
        setMessage(failureText(error, '读取系统日志失败'))
      }
    },
    [repository, category, appId, onlyBlocked, page],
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
  // 筛选条件一变就回到第 1 页，避免停留在已不存在的页码。
  useEffect(() => {
    setPage(1)
  }, [category, appId, onlyBlocked, repository])
  useEffect(() => {
    void store.refreshApprovals().catch(() => {})
  }, [store, repository])
  useEffect(() => {
    if (approvals.length === 0) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [approvals.length])

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const visible = entries
  const appName = useCallback(
    (id: string | null | undefined) => (id ? (apps.find((app) => app.id === id)?.name ?? '') : ''),
    [apps],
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

  return (
    <div className="logsPage stack">
      {holder}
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
          <div className="logHeadingTools">
            <p className="total">共 {total} 条</p>
            <Segmented
              value={view}
              onChange={(value) => {
                setView(value as 'timeline' | 'table')
                setExpanded('')
              }}
              options={[
                { value: 'timeline', label: '时间线' },
                { value: 'table', label: '表格' },
              ]}
            />
          </div>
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
            kind={total > 0 ? 'filtered' : 'empty'}
            title={total > 0 ? '这一页没有记录了' : onlyBlocked ? '没有拦截或失败的记录' : '暂无记录'}
            description={
              total > 0 ? '回到上一页看看。' : onlyBlocked ? '放开筛选就能看到全部操作记录。' : '你和 AI 的每一步操作都会记在这里。'
            }
            action={
              total > 0 ? (
                <Pill kind="outline" onClick={() => setPage((current) => Math.max(1, current - 1))}>
                  上一页
                </Pill>
              ) : onlyBlocked ? (
                <Pill kind="outline" onClick={() => setOnlyBlocked(false)}>
                  显示全部
                </Pill>
              ) : undefined
            }
          />
        ) : (
          <>
            {truncated && <p className="logNote">日志较长，这里只读取最近的记录，更早的不再显示。</p>}
            {view === 'timeline' ? (
              <div className="logTimeline">
                {visible.map((entry) => (
                  <LogEntry key={entry.id} entry={entry} appName={appName(entry.appId)} />
                ))}
              </div>
            ) : (
              <div className="logTableWrap">
                <table className="logTable">
                  <thead>
                    <tr>
                      <th>时间</th>
                      <th>结果</th>
                      <th>类别</th>
                      <th>操作</th>
                      <th>应用</th>
                      <th>操作者</th>
                      <th aria-label="展开明细" />
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((entry) => {
                      const status = STATUS_VIEW[entry.status] ?? STATUS_VIEW.ok
                      const open = expanded === entry.id
                      return (
                        <Fragment key={entry.id}>
                          <tr
                            className="logTableRow"
                            aria-expanded={open}
                            onClick={() => setExpanded(open ? '' : entry.id)}
                          >
                            <td>
                              <time dateTime={entry.at}>{dayjs(entry.at).format('MM-DD HH:mm:ss')}</time>
                            </td>
                            <td>
                              <PillStatus tone={status.tone}>{status.label}</PillStatus>
                            </td>
                            <td>{CATEGORY_LABEL[entry.category] ?? '其他'}</td>
                            <td>{actionLabel(entry.action)}</td>
                            <td>{appName(entry.appId) || '—'}</td>
                            <td>{actorLabel(entry.actor)}</td>
                            <td>
                              <ChevronDown
                                size={14}
                                className="rowChevron"
                                data-open={open || undefined}
                                aria-hidden="true"
                              />
                            </td>
                          </tr>
                          {open && (
                            <tr className="logTableDetail">
                              <td colSpan={7}>
                                <p>
                                  耗时：{entry.durationMs === null ? '未记录' : entry.durationMs + ' 毫秒'} · 操作原码：
                                  <code className="atMono">{entry.action}</code>
                                </p>
                                <pre>{entryDetail(entry)}</pre>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <div className="logPager">
              <Pill
                kind="outline"
                disabled={page <= 1 || phase === 'loading'}
                onClick={() => setPage((current) => Math.max(1, current - 1))}
              >
                上一页
              </Pill>
              <span className="pagerText" role="status">
                第 {page} / {pageCount} 页 · 共 {total} 条
              </span>
              <Pill
                kind="outline"
                disabled={page >= pageCount || phase === 'loading'}
                onClick={() => setPage((current) => Math.min(pageCount, current + 1))}
              >
                下一页
              </Pill>
            </div>
          </>
        )}
      </Card>
    </div>
  )
}
