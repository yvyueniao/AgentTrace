import { useCallback, useEffect, useMemo, useState } from 'react'
import dayjs from 'dayjs'
import {
  Bot,
  ChevronDown,
  Clock,
  Copy,
  Cpu,
  FileText,
  RotateCcw,
  Settings2,
  ShieldCheck,
  Table2,
  User,
} from 'lucide-react'
import { Modal, Segmented, Select, Tooltip } from '../../components/primitives/ui'
import { DataTable, TablePager, useTableLayout, type DataColumn } from '../../components/patterns/data-table'
import { ColumnSettings } from '../../components/patterns/record-list'
import { Hint, HoverCard } from '../../components/overlays/hint'
import { EmptyState, InlineError, useToast } from '../../components/overlays/feedback-controls'
import { Pill, PillStatus } from '../../components/patterns/kit'
import { PageActions } from '../../layouts/actions'
import { useStore } from '../../app/bootstrap/scope'
import { agentTraceScope, useTrace } from '../../app/bootstrap/agenttrace'
import { copyText } from '../../lib/clipboard'
import { failureText } from '../../services/agenttrace-api'
import { actionLabel, plainText } from '../plain'
import { TypeIcon } from '../apps/type-icon'
import { actorLabel, approvalFacts, approvalKindLabel, countdown } from '../approvals/describe'
import type { AppSummary, AppType, Approval, LogCategory, LogStatus, SystemLogEntry } from '../../domain/agenttrace'
import './logs.css'

const LOG_PAGE_SIZES = [10, 20, 50]

type TimeRange = '' | '24h' | '3d' | '7d'
type ResultFilter = '' | 'ok' | 'denied' | 'failed' | 'blocked'

const RANGE_MS: Record<Exclude<TimeRange, ''>, number> = {
  '24h': 24 * 3600 * 1000,
  '3d': 3 * 24 * 3600 * 1000,
  '7d': 7 * 24 * 3600 * 1000,
}

const TIME_OPTIONS: { value: TimeRange; label: string }[] = [
  { value: '', label: '全部时间' },
  { value: '24h', label: '最近 24 小时' },
  { value: '3d', label: '最近 3 天' },
  { value: '7d', label: '最近 7 天' },
]

const RESULT_OPTIONS: { value: ResultFilter; label: string }[] = [
  { value: '', label: '全部结果' },
  { value: 'ok', label: '成功' },
  { value: 'denied', label: '已拦截' },
  { value: 'failed', label: '失败' },
  { value: 'blocked', label: '拦截或失败' },
]

const STATUS_VIEW: Record<LogStatus, { tone: 'success' | 'danger' | 'warning' | 'info'; label: string }> = {
  ok: { tone: 'success', label: '成功' },
  denied: { tone: 'danger', label: '已拦截' },
  failed: { tone: 'warning', label: '失败' },
  pending: { tone: 'info', label: '待确认' },
}

const ACTION_TITLES: Record<string, string> = {
  list_apps: '查看了软件列表',
  get_app_detail: '查看了软件情况',
  get_app_logs: '查看了运行记录',
  run_checkup: '执行了一次全面体检',
  'app.install': '安装了软件',
  'policy.update': '更新了 AI 权限设置',
  'approval.approve': '同意了 AI 的操作申请',
  'approval.reject': '拒绝了 AI 的操作申请',
  'custom_action.blocked': '已阻止高风险操作',
}

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function humanSummary(raw: string, appId: string | null | undefined, appName: string) {
  let text = plainText(raw)
  if (appId && appName) {
    text = text.replace(new RegExp(escapeRegExp(appId), 'g'), `「${appName}」`)
  }
  text = text
    .replace(/\buninstall_app\b/gi, '卸载软件')
    .replace(/\bget_app_logs\b/gi, '查看运行记录')
    .replace(/\bget_app_detail\b/gi, '查看软件情况')
    .replace(/\brun_checkup\b/gi, '一键体检')
    .replace(/\bPOLICY_DENIED\b/gi, '已被权限规则拦截')
    .replace(/越界执行策略更新为\s*ask/gi, 'AI 权限已更新为：每次询问')
    .replace(/越界执行策略更新为\s*deny/gi, 'AI 权限已更新为：一律拒绝')
    .replace(/越界执行策略更新为\s*allow/gi, 'AI 权限已更新为：自动允许')
    .replace(/命中硬红线[：:]?\s*/g, '已阻止高风险操作：')
    .replace(/桌面托管快捷方式/g, '桌面快捷方式')
  return text
}

function humanLogDisplay(entry: SystemLogEntry, appName: string): { title: string; note: string } {
  let title = ACTION_TITLES[entry.action] ?? actionLabel(entry.action)
  if (entry.action === 'uninstall_app' && entry.status === 'denied') {
    title = '申请卸载被拒绝或拦截'
  }
  const cleaned = humanSummary(entry.summary, entry.appId, appName).trim()
  const isRedundant =
    !cleaned ||
    cleaned === `${entry.action}：${entry.appId ?? ''}` ||
    new RegExp(`^${escapeRegExp(entry.action)}\\s*(成功|失败)?$`, 'i').test(cleaned) ||
    cleaned === title
  return {
    title,
    note: isRedundant ? '' : cleaned,
  }
}

function humanApprovalTitle(approval: Approval, appName?: string) {
  const label = appName ? `「${appName}」` : approval.appId ? `「${approval.appId}」` : '软件'
  if (approval.kind === 'uninstall') {
    return `AI 想要卸载${label}`
  }
  if (approval.request.actionType === 'run_command') {
    return `AI 想在${label}内执行命令`
  }
  return humanSummary(approval.title, approval.appId, appName ?? '')
}

function actionIcon(action: string) {
  if (action.includes('approval') || action.includes('policy') || action.includes('blocked')) return ShieldCheck
  if (action.includes('config') || action.includes('params') || action.includes('setting')) return Settings2
  if (action.includes('checkup')) return Cpu
  return FileText
}

function entryDetail(entry: SystemLogEntry) {
  return entry.detail ? JSON.stringify(entry.detail, null, 2) : '（这条记录没有附带参数明细）'
}

function ActorBadge({ actor }: { actor: string }) {
  if (actor === 'mcp') {
    return (
      <span className="actorBadge" data-actor="ai">
        <Bot size={12} aria-hidden="true" />
        AI 助手
      </span>
    )
  }
  if (actor === 'user') {
    return (
      <span className="actorBadge" data-actor="user">
        <User size={12} aria-hidden="true" />我
      </span>
    )
  }
  if (actor === 'timeout' || actor === 'system') {
    return (
      <span className="actorBadge" data-actor="system">
        <Cpu size={12} aria-hidden="true" />
        系统
      </span>
    )
  }
  return (
    <span className="actorBadge" data-actor="system">
      {actorLabel(actor)}
    </span>
  )
}

function AppChip({ name, type, onOpen }: { name: string; type?: AppType; onOpen?: () => void }) {
  const body = (
    <>
      <i className="appChipDot" aria-hidden="true" />
      <span>{name}</span>
    </>
  )
  if (!onOpen) {
    return (
      <span className="appChip" data-type={type ?? 'portable_exe'}>
        {body}
      </span>
    )
  }
  return (
    <button
      type="button"
      className="appChip"
      data-type={type ?? 'portable_exe'}
      title={'查看「' + name + '」的详情'}
      onClick={onOpen}
    >
      {body}
    </button>
  )
}

function ApprovalCard({
  approval,
  app,
  now,
  busy,
  decidable,
  onDecide,
}: {
  approval: Approval
  app?: AppSummary
  now: number
  busy: boolean
  decidable: boolean
  onDecide: (decision: 'approve' | 'reject') => void
}) {
  const facts = approvalFacts(approval)
  return (
    <article className="approvalCard">
      <header className="approvalHeader">
        <span className="approvalBotIcon" aria-hidden="true">
          <Bot size={18} />
        </span>
        <div className="approvalTitleGroup">
          <div className="approvalTitleTop">
            <span className="approvalKindBadge">{approvalKindLabel(approval.kind)}</span>
            <strong>{humanApprovalTitle(approval, app?.name)}</strong>
          </div>
          <p className="approvalSource">
            <span>发起者：{actorLabel(approval.actor)}</span>
            {app ? (
              <span className="approvalAppRef">
                <span>· 关联软件：</span>
                <TypeIcon type={app.type} name={app.name} size="sm" />
                <span>{app.name}</span>
              </span>
            ) : approval.appId ? (
              <span>· 关联软件：{approval.appId}</span>
            ) : null}
          </p>
        </div>
        <span className="countdown" role="timer">
          <Clock size={12} aria-hidden="true" />
          剩余 {countdown(approval.expiresAt, now)}
        </span>
      </header>
      {facts.length > 0 && (
        <div className="approvalFacts">
          {facts.map((fact) => (
            <div
              key={fact.label}
              className={fact.label === '完整命令' || fact.label === '申请原因' ? 'wide' : undefined}
            >
              <span>{fact.label}</span>
              <strong>{humanSummary(fact.value, approval.appId, app?.name ?? '')}</strong>
            </div>
          ))}
        </div>
      )}
      <footer className="approvalFooter">
        <Pill kind="solid" loading={busy} disabled={!decidable} onClick={() => onDecide('approve')}>
          {approval.kind === 'uninstall' ? '允许本次卸载' : '仅同意本次'}
        </Pill>
        <Pill kind="danger-outline" loading={busy} disabled={!decidable} onClick={() => onDecide('reject')}>
          拒绝
        </Pill>
      </footer>
    </article>
  )
}

type LogRow = SystemLogEntry & {
  name: string
  note: string
  appName: string
  appType?: AppType
}

// 「系统日志」：顶部自适应 AI 审批提醒，下方提供四维筛选卡与时间线 / 底座表格双视图。
export function LogsPage() {
  const { store, can } = useStore(agentTraceScope)
  const trace = useTrace(store)
  const repository = trace.repository
  const [entries, setEntries] = useState<SystemLogEntry[]>([])
  const [apps, setApps] = useState<AppSummary[]>([])
  const [category, setCategory] = useState<LogCategory | ''>('')
  const [timeRange, setTimeRange] = useState<TimeRange>('')
  const [resultFilter, setResultFilter] = useState<ResultFilter>('')
  const [appId, setAppId] = useState('')
  const [view, setView] = useState<'timeline' | 'table'>('timeline')
  const [expandedId, setExpandedId] = useState('')
  const [detailEntry, setDetailEntry] = useState<SystemLogEntry | null>(null)
  const [columnsOpen, setColumnsOpen] = useState(false)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)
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
      const since = timeRange ? new Date(Date.now() - RANGE_MS[timeRange]).toISOString() : undefined
      const statusParam = resultFilter === 'blocked' ? ['denied', 'failed'] : resultFilter
      try {
        const [result, rows] = await Promise.all([
          repository.systemLogs(
            {
              category,
              appId,
              status: statusParam as LogStatus | LogStatus[] | '',
              since,
              limit: pageSize,
              offset: (page - 1) * pageSize,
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
          setPage(Math.max(1, Math.ceil(result.total / pageSize)))
        }
      } catch (error) {
        if (signal?.aborted) return
        setPhase('failed')
        setMessage(failureText(error, '读取操作记录失败'))
      }
    },
    [repository, category, appId, timeRange, resultFilter, page, pageSize],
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

  // 筛选条件或每页条数变化时回到第 1 页，避免停留在已不存在的页码。
  useEffect(() => {
    setPage(1)
  }, [category, appId, timeRange, resultFilter, repository, pageSize])

  useEffect(() => {
    void store.refreshApprovals().catch(() => {})
  }, [store, repository])

  useEffect(() => {
    if (approvals.length === 0) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [approvals.length])

  const appMap = useMemo(() => new Map(apps.map((app) => [app.id, app])), [apps])

  const tableRows: LogRow[] = useMemo(
    () =>
      entries.map((entry) => {
        const app = entry.appId ? appMap.get(entry.appId) : undefined
        const appName = app?.name ?? ''
        const display = humanLogDisplay(entry, appName)
        return {
          ...entry,
          name: display.title,
          note: display.note,
          appName,
          appType: app?.type,
        }
      }),
    [entries, appMap],
  )

  const columns: DataColumn<LogRow>[] = useMemo(
    () => [
      {
        key: 'at',
        title: '时间',
        width: 132,
        minWidth: 112,
        render: (row) => <time dateTime={row.at}>{dayjs(row.at).format('MM-DD HH:mm:ss')}</time>,
      },
      {
        key: 'actor',
        title: '操作者',
        width: 104,
        minWidth: 92,
        render: (row) => <ActorBadge actor={row.actor} />,
      },
      {
        key: 'action',
        title: '操作内容',
        width: 320,
        minWidth: 180,
        required: true,
        render: (row) => {
          const Icon = actionIcon(row.action)
          const btn = (
            <button
              type="button"
              className="dtOpen logTableActionBtn"
              onClick={(event) => {
                event.stopPropagation()
                setDetailEntry(row)
              }}
            >
              <span className="logTableActionIcon" aria-hidden="true">
                <Icon size={14} />
              </span>
              <span className="logTableActionText">
                <span className="logTableActionTitle">{row.name}</span>
                {row.note && <span className="logTableActionSub">{row.note}</span>}
              </span>
            </button>
          )
          if (!row.note) return btn
          return (
            <HoverCard
              label={`查看「${row.name}」详细说明`}
              content={
                <div className="atPopBody">
                  <strong>{row.name}</strong>
                  <p>{row.note}</p>
                </div>
              }
            >
              {btn}
            </HoverCard>
          )
        },
      },
      {
        key: 'app',
        title: '关联软件',
        width: 168,
        minWidth: 120,
        render: (row) =>
          row.appName ? (
            <span className="logAppCell">
              <AppChip
                name={row.appName}
                type={row.appType}
                onOpen={() => store.openAppDetail(row.appId ?? '', { title: row.appName })}
              />
            </span>
          ) : (
            <span className="logEmptyCell">—</span>
          ),
      },
      {
        key: 'status',
        title: '结果',
        width: 108,
        minWidth: 96,
        render: (row) => {
          const status = STATUS_VIEW[row.status] ?? STATUS_VIEW.ok
          return <PillStatus tone={status.tone}>{status.label}</PillStatus>
        },
      },
    ],
    [store],
  )

  const tableLayout = useTableLayout('agenttrace.system-logs', columns)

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

  async function handleCopyEntry(entry: SystemLogEntry) {
    const ok = await copyText(entryDetail(entry))
    toast(ok ? 'success' : 'error', ok ? '已复制记录明细' : '复制失败，请手动复制')
  }

  const appFilterOptions = useMemo(
    () => [{ value: '', label: '全部软件' }, ...apps.map((app) => ({ value: app.id, label: app.name }))],
    [apps],
  )

  const hasFilters = Boolean(category || timeRange || resultFilter || appId)

  function resetFilters() {
    setCategory('')
    setTimeRange('')
    setResultFilter('')
    setAppId('')
    setPage(1)
  }

  const detailApp = detailEntry?.appId ? appMap.get(detailEntry.appId) : undefined
  const detailDisplay = detailEntry ? humanLogDisplay(detailEntry, detailApp?.name ?? '') : null
  const detailStatus = detailEntry ? (STATUS_VIEW[detailEntry.status] ?? STATUS_VIEW.ok) : STATUS_VIEW.ok

  const pager = (
    <TablePager
      unit="条记录"
      total={total}
      page={page}
      size={pageSize}
      sizes={LOG_PAGE_SIZES}
      change={(nextPage, nextSize) => {
        if (nextSize !== pageSize) {
          setPageSize(nextSize)
          setPage(1)
        } else {
          setPage(nextPage)
        }
      }}
    />
  )

  return (
    <div className="logsPage stack">
      {holder}
      <PageActions>
        <div className="logsHeaderBar">
          <div className="logsHeaderStart">
            <span className="logsSub">共 {total} 条记录</span>
            {approvals.length > 0 && <span className="pendingBadge">{approvals.length} 条待你确认</span>}
          </div>
          <Segmented
            value={view}
            onChange={(value) => {
              setView(value as 'timeline' | 'table')
              setExpandedId('')
            }}
            options={[
              {
                value: 'timeline',
                label: (
                  <span className="viewSegItem">
                    <Clock size={14} aria-hidden="true" />
                    时间线
                  </span>
                ),
              },
              {
                value: 'table',
                label: (
                  <span className="viewSegItem">
                    <Table2 size={14} aria-hidden="true" />
                    表格
                  </span>
                ),
              },
            ]}
          />
        </div>
      </PageActions>

      <section className="approvalsArea" aria-label="待你确认">
        {approvals.length === 0 ? (
          <div className="approvalClearBar" role="status">
            <span className="approvalClearIcon" aria-hidden="true">
              <ShieldCheck size={16} />
            </span>
            <span className="approvalClearText">目前没有需要你确认的操作</span>
            <Hint
              title="什么时候需要你确认"
              label="什么时候需要你确认"
              points={[
                '当 AI 申请卸载软件，或想在软件文件夹之外执行操作时，会先暂停在这里等你批准。',
                '如果超时未处理，系统会自动拒绝该申请，不会擅自改动你的文件。',
              ]}
            />
          </div>
        ) : (
          <div className="approvalList">
            {approvals.map((approval) => (
              <ApprovalCard
                key={approval.id}
                approval={approval}
                app={approval.appId ? appMap.get(approval.appId) : undefined}
                now={now}
                busy={deciding === approval.id}
                decidable={decidable}
                onDecide={(decision) => void decide(approval.id, decision)}
              />
            ))}
          </div>
        )}
      </section>

      <div className="logsFilterCard" role="region" aria-label="筛选操作记录">
        <Segmented
          value={category}
          onChange={(value) => setCategory(value as LogCategory | '')}
          options={[
            { value: '', label: '全部操作' },
            { value: 'system', label: '我的操作' },
            { value: 'mcp', label: 'AI 的操作' },
            { value: 'escalation', label: '审批与拦截' },
          ]}
        />
        <div className="logsFilterControls">
          <Select
            className="logsRangeSelect"
            aria-label="按时间筛选"
            popupMatchSelectWidth={false}
            value={timeRange}
            onChange={(value) => setTimeRange(value as TimeRange)}
            options={TIME_OPTIONS}
          />
          <Select
            className="logsStatusSelect"
            aria-label="按操作结果筛选"
            popupMatchSelectWidth={false}
            value={resultFilter}
            onChange={(value) => setResultFilter(value as ResultFilter)}
            options={RESULT_OPTIONS}
          />
          <Select
            className="logsAppSelect"
            aria-label="按软件筛选"
            popupMatchSelectWidth={false}
            value={appId}
            onChange={setAppId}
            options={appFilterOptions}
          />
          <Pill kind="ghost" icon={<RotateCcw size={14} />} disabled={!hasFilters} onClick={resetFilters}>
            重置
          </Pill>
          {view === 'table' && (
            <Tooltip title="自定义显示的列和顺序">
              <Pill kind="outline" icon={<Settings2 size={14} />} onClick={() => setColumnsOpen(true)}>
                列设置
              </Pill>
            </Tooltip>
          )}
        </div>
      </div>

      {phase === 'failed' ? (
        <InlineError>{plainText(message)}</InlineError>
      ) : !repository || (phase === 'loading' && entries.length === 0) ? (
        <p className="logsLoading" role="status">
          正在读取操作记录…
        </p>
      ) : tableRows.length === 0 ? (
        <EmptyState
          kind={total > 0 || hasFilters ? 'filtered' : 'empty'}
          title={total > 0 ? '这一页没有记录了' : hasFilters ? '没有符合条件的记录' : '暂无操作记录'}
          description={
            total > 0
              ? '回到上一页看看。'
              : hasFilters
                ? '放宽时间、结果或软件筛选就能看到更多记录。'
                : '你和 AI 的每一步操作都会记在这里。'
          }
          action={
            total > 0 ? (
              <Pill kind="outline" onClick={() => setPage((current) => Math.max(1, current - 1))}>
                上一页
              </Pill>
            ) : hasFilters ? (
              <Pill kind="outline" onClick={resetFilters}>
                重置筛选
              </Pill>
            ) : undefined
          }
        />
      ) : (
        <>
          {truncated && <p className="logNote">日志较长，这里只读取最近的记录，更早的不再显示。</p>}
          {view === 'timeline' ? (
            <>
              <ol className="timelineList">
                {tableRows.map((row) => {
                  const status = STATUS_VIEW[row.status] ?? STATUS_VIEW.ok
                  const open = expandedId === row.id
                  return (
                    <li key={row.id} className="timelineItem" data-status={row.status}>
                      <div className="timelineRail" aria-hidden="true">
                        <span className="timelineDot" />
                      </div>
                      <article className="timelineCard" data-open={open || undefined}>
                        <button
                          type="button"
                          className="timelineHead"
                          aria-expanded={open}
                          onClick={() => setExpandedId(open ? '' : row.id)}
                        >
                          <time dateTime={row.at}>{dayjs(row.at).format('MM-DD HH:mm:ss')}</time>
                          <ActorBadge actor={row.actor} />
                          <div className="timelineMain">
                            <strong>{row.name}</strong>
                            {row.note && <span className="timelineNote">{row.note}</span>}
                          </div>
                          {row.appName && <AppChip name={row.appName} type={row.appType} />}
                          <div className="timelineEnd">
                            <PillStatus tone={status.tone}>{status.label}</PillStatus>
                            <ChevronDown
                              size={15}
                              className="timelineChevron"
                              data-open={open || undefined}
                              aria-hidden="true"
                            />
                          </div>
                        </button>
                        {open && (
                          <div className="timelineDetail">
                            <div className="detailMetaRow">
                              <span>
                                执行者：{actorLabel(row.actor)} · 耗时：
                                {row.durationMs === null ? '未记录' : `${row.durationMs} 毫秒`} · 原码：
                                <code className="atMono">{row.action}</code>
                              </span>
                              <div className="timelineActions">
                                {row.appId && (
                                  <Pill
                                    kind="ghost"
                                    icon={<FileText size={13} />}
                                    onClick={() => store.openAppDetail(row.appId ?? '', { title: row.appName })}
                                  >
                                    查看软件详情
                                  </Pill>
                                )}
                                <Pill kind="ghost" icon={<Copy size={13} />} onClick={() => void handleCopyEntry(row)}>
                                  复制明细
                                </Pill>
                              </div>
                            </div>
                            <pre>{entryDetail(row)}</pre>
                          </div>
                        )}
                      </article>
                    </li>
                  )
                })}
              </ol>
              <div className="logsPagerCard">{pager}</div>
            </>
          ) : (
            <div className="logsTableCard">
              <DataTable
                paginationKey={`${page}:${pageSize}`}
                label="系统操作记录表"
                rows={tableRows}
                columns={tableLayout.visible}
                pinned={tableLayout.pinned}
                widths={tableLayout.widths}
                saveWidths={tableLayout.saveWidths}
                actions={(row) => (
                  <div className="logRowActions">
                    <Pill kind="ghost" icon={<FileText size={13} />} onClick={() => setDetailEntry(row)}>
                      详情
                    </Pill>
                  </div>
                )}
              />
              <div className="logsTableFooter">{pager}</div>
            </div>
          )}
        </>
      )}

      <ColumnSettings open={columnsOpen} close={() => setColumnsOpen(false)}>
        {tableLayout.controls}
      </ColumnSettings>

      <Modal
        open={!!detailEntry}
        centered
        destroyOnHidden
        interaction="view"
        width="min(560px, 100vw - 24px)"
        title="操作记录详情"
        onCancel={() => setDetailEntry(null)}
        footer={
          detailEntry ? (
            <div className="logModalFooter" data-astra-page="/logs">
              <Pill kind="outline" icon={<Copy size={13} />} onClick={() => void handleCopyEntry(detailEntry)}>
                复制明细
              </Pill>
              <Pill kind="solid" onClick={() => setDetailEntry(null)}>
                关闭
              </Pill>
            </div>
          ) : null
        }
      >
        {detailEntry && detailDisplay && (
          <div className="logDetailModal" data-astra-page="/logs">
            <div className="logModalTop">
              <div className="logModalTitle">
                <strong>{detailDisplay.title}</strong>
                {detailDisplay.note && <span>{detailDisplay.note}</span>}
              </div>
              <PillStatus tone={detailStatus.tone}>{detailStatus.label}</PillStatus>
            </div>
            <dl className="logModalMeta">
              <div>
                <dt>记录时间</dt>
                <dd>{dayjs(detailEntry.at).format('YYYY-MM-DD HH:mm:ss')}</dd>
              </div>
              <div>
                <dt>操作者</dt>
                <dd>{actorLabel(detailEntry.actor)}</dd>
              </div>
              <div>
                <dt>关联软件</dt>
                <dd>{detailApp?.name ?? detailEntry.appId ?? '—'}</dd>
              </div>
              <div>
                <dt>耗时 / 原码</dt>
                <dd>
                  {detailEntry.durationMs === null ? '未记录' : `${detailEntry.durationMs} 毫秒`} ·{' '}
                  <code className="atMono">{detailEntry.action}</code>
                </dd>
              </div>
            </dl>
            <div className="logModalPreWrap">
              <span className="logModalPreLabel">附带明细</span>
              <pre>{entryDetail(detailEntry)}</pre>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
