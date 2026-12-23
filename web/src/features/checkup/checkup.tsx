import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ChevronDown,
  CircleAlert,
  Copy,
  FileText,
  Moon,
  MoreHorizontal,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Square,
  Trash2,
} from 'lucide-react'
import { Dropdown } from '../../components/primitives/ui'
import { Hint, HoverCard, RowError } from '../../components/overlays/hint'
import { EmptyState, InlineError, useToast } from '../../components/overlays/feedback-controls'
import { Pill } from '../../components/patterns/kit'
import { PageActions } from '../../layouts/actions'
import { useStore } from '../../app/bootstrap/scope'
import { agentTraceScope, useTrace } from '../../app/bootstrap/agenttrace'
import { copyText } from '../../lib/clipboard'
import { failureText } from '../../services/agenttrace-api'
import { checkupTitle, plainText, relativeTime } from '../plain'
import { aiPrompt, typeLabel } from '../apps/format'
import { TypeIcon } from '../apps/type-icon'
import type { AppSummary, AppType, CheckupItem, CheckupResult, Severity } from '../../domain/agenttrace'
import './checkup.css'

const SEVERITY_ORDER: Record<Severity, number> = { high: 0, medium: 1, low: 2 }
const checkupCache = new Map<string, { result: CheckupResult; apps: AppSummary[]; appsChanged: number }>()
const RING_R = 31
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_R

const SEVERITY_LABELS: Record<Severity, string> = {
  high: '需要马上处理',
  medium: '建议处理',
  low: '轻度提醒',
}

// 从真实描述里提取「当前值 + 阈值/提醒线」用于直观水位条，提取不到就不渲染。
function parseThresholdMeter(detail: string) {
  const match = detail.match(/(\d+(?:\.\d+)?)\s*(MB\/min|GB|MB|小时|天).*?(?:阈值|提醒线)\s*(\d+(?:\.\d+)?)/i)
  if (!match) return null
  const value = Number(match[1])
  const unit = match[2]
  const limit = Number(match[3])
  if (!Number.isFinite(value) || !Number.isFinite(limit) || limit <= 0) return null
  const ceiling = Math.max(limit * 1.4, value * 1.1)
  return {
    value,
    limit,
    unit,
    fillPct: Math.min(100, Math.max(6, (value / ceiling) * 100)),
    limitPct: Math.min(92, Math.max(12, (limit / ceiling) * 100)),
  }
}

type RowProps = {
  item: CheckupItem
  busy: boolean
  done: boolean
  writable: boolean
  error: unknown
  onStop: () => void
  onDetail: () => void
  onCopy: () => void
  onUninstall: () => void
}

function CheckRow({ item, busy, done, writable, error, onStop, onDetail, onCopy, onUninstall }: RowProps) {
  const canStop = item.actions.includes('stop')
  const canUninstall = item.actions.includes('uninstall')
  const cleanDetail = plainText(item.detail)
  const cleanHint = item.hint ? plainText(item.hint) : ''
  const meter = parseThresholdMeter(cleanDetail)

  const primaryBtn = canStop ? (
    <Pill
      kind="danger-outline"
      icon={<Square size={12} />}
      disabled={!writable || busy}
      loading={busy}
      onClick={onStop}
    >
      停止
    </Pill>
  ) : canUninstall ? (
    <Pill kind="outline" icon={<Trash2 size={13} />} disabled={!writable} onClick={onUninstall}>
      安全卸载
    </Pill>
  ) : (
    <Pill kind="outline" icon={<FileText size={13} />} onClick={onDetail}>
      查看详情
    </Pill>
  )

  return (
    <li
      className="checkRow"
      data-severity={item.severity}
      data-busy={busy || undefined}
      data-done={done || undefined}
      aria-busy={busy || undefined}
    >
      <span className="sevIcon" aria-hidden="true">
        {item.severity === 'high' ? (
          <CircleAlert size={16} />
        ) : item.severity === 'medium' ? (
          <AlertTriangle size={16} />
        ) : (
          <Moon size={16} />
        )}
      </span>
      <div className="checkText">
        <div className="checkTitleRow">
          <strong>{checkupTitle(item.title)}</strong>
          {cleanHint && <Hint title="处理建议" points={[cleanHint]} label={checkupTitle(item.title) + ' 处理建议'} />}
        </div>
        <span className="checkImpact">{cleanDetail}</span>
        {meter && (
          <div className="checkMeter" aria-hidden="true">
            <div className="checkMeterTrack">
              <i className="checkMeterFill" style={{ width: `${meter.fillPct.toFixed(1)}%` }} />
              <span className="checkMeterMark" style={{ left: `${meter.limitPct.toFixed(1)}%` }} />
            </div>
            <span className="checkMeterLegend">
              提醒线 {meter.limit} {meter.unit}
            </span>
          </div>
        )}
        {error !== null && <RowError error={error} />}
      </div>
      <div className="checkActions">
        {primaryBtn}
        <Dropdown
          trigger={['click']}
          menu={{
            items: [
              { key: 'copy', icon: <Copy size={14} />, label: '复制问题给 AI' },
              ...(canStop || canUninstall ? [{ key: 'detail', icon: <FileText size={14} />, label: '查看详情' }] : []),
              ...(canUninstall && canStop
                ? [{ key: 'uninstall', icon: <ShieldAlert size={14} />, label: '安全卸载', danger: true }]
                : []),
            ],
            onClick: ({ key }) => {
              if (key === 'copy') onCopy()
              if (key === 'detail') onDetail()
              if (key === 'uninstall') onUninstall()
            },
          }}
        >
          <button type="button" className="rowMore" aria-label={'「' + item.name + '」这一条的更多操作'}>
            <MoreHorizontal size={16} />
          </button>
        </Dropdown>
      </div>
    </li>
  )
}

export function CheckupPage() {
  const { store, can } = useStore(agentTraceScope)
  const trace = useTrace(store)
  const repository = trace.repository
  const [result, setResult] = useState<CheckupResult | null>(null)
  const [apps, setApps] = useState<AppSummary[]>([])
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [message, setMessage] = useState('')
  const [busyKey, setBusyKey] = useState('')
  const [doneKey, setDoneKey] = useState('')
  const [rowErrors, setRowErrors] = useState<Record<string, unknown>>({})
  const [severityFilter, setSeverityFilter] = useState<Severity | 'all'>('all')
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [now, setNow] = useState(() => Date.now())
  const [toast, holder] = useToast()
  const writable = can('apps.write')

  const appsChanged = trace.appsChanged
  const appsChangedRef = useRef(appsChanged)
  appsChangedRef.current = appsChanged

  const run = useCallback(
    async (signal?: AbortSignal) => {
      if (!repository) return
      setPhase('loading')
      try {
        const [next, rows] = await Promise.all([repository.checkup(), repository.listApps({}, signal)])
        if (signal?.aborted) return
        checkupCache.set(repository.mode, { result: next, apps: rows, appsChanged: appsChangedRef.current })
        setResult(next)
        setApps(rows)
        setPhase('ready')
        setMessage('')
        setNow(Date.now())
      } catch (error) {
        if (signal?.aborted) return
        setPhase('failed')
        setMessage(failureText(error, '体检没有跑完，请重试'))
      }
    },
    [repository],
  )
  useEffect(() => {
    setDoneKey('')
    setSeverityFilter('all')
    if (!repository) return
    const cached = checkupCache.get(repository.mode)
    if (cached && cached.appsChanged === appsChangedRef.current) {
      setResult(cached.result)
      setApps(cached.apps)
      setPhase('ready')
      setMessage('')
      setNow(Date.now())
      return
    }
    setResult(null)
    const controller = new AbortController()
    void run(controller.signal)
    return () => controller.abort()
  }, [repository, run])
  // 抽屉里停掉或卸载了软件：体检结果跟着刷新，但保留当前筛选与展开状态。
  const seenChanged = useRef(appsChanged)
  useEffect(() => {
    if (appsChanged === seenChanged.current) return
    seenChanged.current = appsChanged
    void run()
  }, [appsChanged, run])
  useEffect(() => {
    if (!result) return
    const timer = setInterval(() => setNow(Date.now()), 30000)
    return () => clearInterval(timer)
  }, [result])

  const counts = useMemo(() => {
    const items = result?.items ?? []
    const high = items.filter((item) => item.severity === 'high').length
    const medium = items.filter((item) => item.severity === 'medium').length
    const low = items.filter((item) => item.severity === 'low').length
    const score = Math.max(0, 100 - high * 20 - medium * 6 - low * 2)
    const tone: 'good' | 'warn' | 'bad' = score >= 90 ? 'good' : score >= 60 ? 'warn' : 'bad'
    return { high, medium, low, total: items.length, score, tone }
  }, [result])

  // 按软件合并问题卡片：同一软件全部问题收进一张卡，不再上下重复。
  const groups = useMemo(() => {
    if (!result) return []
    const types = new Map(apps.map((app) => [app.id, app.type]))
    const items =
      severityFilter === 'all' ? result.items : result.items.filter((item) => item.severity === severityFilter)
    const sorted = [...items].sort(
      (a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.name.localeCompare(b.name, 'zh-CN'),
    )
    const byApp = new Map<
      string,
      { name: string; type: AppType | undefined; topSeverity: Severity; items: CheckupItem[] }
    >()
    for (const item of sorted) {
      const existing = byApp.get(item.appId)
      if (existing) {
        existing.items.push(item)
        if (SEVERITY_ORDER[item.severity] < SEVERITY_ORDER[existing.topSeverity]) {
          existing.topSeverity = item.severity
        }
      } else {
        byApp.set(item.appId, {
          name: item.name,
          type: types.get(item.appId),
          topSeverity: item.severity,
          items: [item],
        })
      }
    }
    return [...byApp.entries()].sort(
      ([, a], [, b]) =>
        SEVERITY_ORDER[a.topSeverity] - SEVERITY_ORDER[b.topSeverity] ||
        b.items.length - a.items.length ||
        a.name.localeCompare(b.name, 'zh-CN'),
    )
  }, [result, apps, severityFilter])

  // 全量视图下仅含严重问题的卡默认展开，只有普通建议/轻度提醒的卡默认折叠；筛选时全展开。
  useEffect(() => {
    if (severityFilter !== 'all') {
      setCollapsed(new Set())
      return
    }
    const next = new Set<string>()
    for (const [appId, group] of groups) {
      if (group.topSeverity !== 'high') next.add(appId)
    }
    setCollapsed(next)
  }, [groups, severityFilter])

  async function stop(item: CheckupItem) {
    if (!repository) return
    const key = item.appId + item.title
    setBusyKey(key)
    setRowErrors((current) => ({ ...current, [key]: undefined }))
    try {
      await repository.stopApp(item.appId)
      toast('success', `已停止「${item.name}」`)
      setDoneKey(key)
      await new Promise((resolve) => {
        setTimeout(resolve, 200)
      })
    } catch (error) {
      setRowErrors((current) => ({ ...current, [key]: error }))
    } finally {
      setBusyKey('')
    }
    await run()
    setDoneKey('')
  }
  async function copyPrompt(item: CheckupItem) {
    const copied = await copyText(aiPrompt({ id: item.appId, name: item.name }))
    toast(copied ? 'success' : 'error', copied ? '已复制 2 行 AI 排障指令' : '浏览器拒绝了复制，请手动选中复制')
  }
  function openApp(item: CheckupItem, uninstall = false) {
    store.openAppDetail(item.appId, { title: item.name, autoUninstall: uninstall })
  }
  function toggleGroup(appId: string) {
    setCollapsed((current) => {
      const next = new Set(current)
      if (next.has(appId)) next.delete(appId)
      else next.add(appId)
      return next
    })
  }

  const keyOf = (item: CheckupItem) => item.appId + item.title
  const dashOffset = RING_CIRCUMFERENCE * (1 - counts.score / 100)

  return (
    <div className="checkupPage stack">
      <PageActions>
        <div className="checkupHeaderBar">
          <div className="checkupHeaderStart">
            <span className="checkupSub" role="status">
              {result ? `上次检查：${relativeTime(result.generatedAt, now)}` : '正在检查本机软件…'}
            </span>
            {severityFilter !== 'all' && (
              <Pill kind="ghost" onClick={() => setSeverityFilter('all')}>
                显示全部
              </Pill>
            )}
          </div>
          <Pill kind="solid" icon={<RefreshCw size={13} />} loading={phase === 'loading'} onClick={() => void run()}>
            重新检查
          </Pill>
        </div>
      </PageActions>
      {holder}

      {result && (
        <section className="checkupOverview" aria-label="体检健康总览">
          <div className="scoreCard">
            <div className="scoreRingWrap">
              <HoverCard
                label="查看健康分计算规则"
                content={
                  <div className="atPopBody">
                    <strong>健康分规则 · 当前 {counts.score} 分</strong>
                    <dl className="occupancyList">
                      <div>
                        <dt>基础分</dt>
                        <dd>100 分</dd>
                      </div>
                      <div>
                        <dt>需要马上处理（-20/项）</dt>
                        <dd>
                          {counts.high} 项<em>-{counts.high * 20}</em>
                        </dd>
                      </div>
                      <div>
                        <dt>建议处理（-6/项）</dt>
                        <dd>
                          {counts.medium} 项<em>-{counts.medium * 6}</em>
                        </dd>
                      </div>
                      <div>
                        <dt>轻度提醒（-2/项）</dt>
                        <dd>
                          {counts.low} 项<em>-{counts.low * 2}</em>
                        </dd>
                      </div>
                    </dl>
                  </div>
                }
              >
                <div className="scoreRing" data-tone={counts.tone}>
                  <svg viewBox="0 0 80 80" aria-hidden="true">
                    <circle className="scoreTrack" cx="40" cy="40" r={RING_R} />
                    <circle
                      className="scoreArc"
                      cx="40"
                      cy="40"
                      r={RING_R}
                      strokeDasharray={RING_CIRCUMFERENCE.toFixed(2)}
                      strokeDashoffset={dashOffset.toFixed(2)}
                    />
                  </svg>
                  <div className="scoreCenter">
                    <strong>{counts.score}</strong>
                  </div>
                </div>
              </HoverCard>
            </div>
            <div className="scoreBody">
              <span className="heroMetricLabel">体检健康分</span>
              <strong className="scoreStatus">
                {counts.score >= 90 ? '状态良好' : counts.score >= 60 ? '轻度异常' : '需要关注'}
              </strong>
              <span className="scoreMeta">
                {counts.total > 0 ? `已检查 ${result.checked} 个软件 · ${counts.total} 项问题` : '全部正常'}
              </span>
            </div>
          </div>

          {(
            [
              ['high', '需要马上处理', counts.high, ['端口被占用或写入活动异常，可能影响软件正常运行或磁盘空间。']],
              ['medium', '建议处理', counts.medium, ['后台运行时间较长或日志/空间偏大，建议确认一下。']],
              ['low', '轻度提醒', counts.low, ['超过 14 天没用过的软件，可以留着或点安全卸载清理。']],
            ] as const
          ).map(([sev, label, count, hintPoints]) => {
            const active = severityFilter === sev
            return (
              <div key={sev} className="heroMetric" data-sev={sev} data-active={active || undefined}>
                <button
                  type="button"
                  className="heroMetricHit"
                  aria-pressed={active}
                  aria-label={`筛选${label}：${count} 项`}
                  onClick={() => setSeverityFilter(active ? 'all' : sev)}
                />
                <span className="heroMetricIcon" aria-hidden="true">
                  {sev === 'high' ? (
                    <CircleAlert size={18} strokeWidth={1.75} />
                  ) : sev === 'medium' ? (
                    <AlertTriangle size={18} strokeWidth={1.75} />
                  ) : (
                    <Moon size={18} strokeWidth={1.75} />
                  )}
                </span>
                <div className="heroMetricBody">
                  <span className="heroMetricLabel">{label}</span>
                  <div className="heroMetricVal">
                    <strong>{count}</strong>
                    <small>项</small>
                  </div>
                </div>
                <span className="heroMetricHint">
                  <Hint title={label} points={[...hintPoints]} label={label + ' 说明'} />
                </span>
              </div>
            )
          })}
        </section>
      )}

      {phase === 'failed' ? (
        <InlineError>{plainText(message)}</InlineError>
      ) : !repository || (phase === 'loading' && !result) ? (
        <p role="status">正在检查本机软件…</p>
      ) : !result || counts.total === 0 ? (
        <div className="checkupAllClear">
          <span className="allClearIcon" aria-hidden="true">
            <ShieldCheck size={20} />
          </span>
          <strong>全部软件状态正常，没有需要处理的问题</strong>
        </div>
      ) : groups.length === 0 ? (
        <EmptyState
          kind="filtered"
          title={`没有「${SEVERITY_LABELS[severityFilter as Severity]}」的问题`}
          description="点下方按钮可以查看全部检查结果。"
          action={
            <Pill kind="outline" onClick={() => setSeverityFilter('all')}>
              显示全部问题
            </Pill>
          }
        />
      ) : (
        <div className="checkupGroups">
          {groups.map(([appId, group]) => {
            const folded = collapsed.has(appId)
            const listId = 'checkup-' + appId
            return (
              <section
                key={appId}
                className="issueCard"
                data-severity={group.topSeverity}
                data-open={!folded || undefined}
                aria-label={group.name + ' 的问题'}
              >
                <button
                  type="button"
                  className="issueCardHead"
                  aria-expanded={!folded}
                  aria-controls={listId}
                  onClick={() => toggleGroup(appId)}
                >
                  <TypeIcon type={group.type} name={group.name} id={appId} size="lg" />
                  <span className="issueHeadBody">
                    <span className="groupName">{group.name}</span>
                    <span className="issueHeadMeta">
                      {group.type && <span className="typeTag">{typeLabel(group.type)}</span>}
                      <span className="groupCount">共 {group.items.length} 项问题</span>
                    </span>
                  </span>
                  <span className="sevPill" data-sev={group.topSeverity}>
                    {SEVERITY_LABELS[group.topSeverity]}
                  </span>
                  <ChevronDown
                    size={16}
                    className="groupChevron"
                    data-folded={folded || undefined}
                    aria-hidden="true"
                  />
                </button>
                {!folded && (
                  <ul className="issueCardBody" id={listId}>
                    {group.items.map((item) => (
                      <CheckRow
                        key={item.appId + item.title}
                        item={item}
                        busy={busyKey === keyOf(item)}
                        done={doneKey === keyOf(item)}
                        writable={writable}
                        error={rowErrors[keyOf(item)] ?? null}
                        onStop={() => void stop(item)}
                        onDetail={() => openApp(item)}
                        onCopy={() => void copyPrompt(item)}
                        onUninstall={() => openApp(item, true)}
                      />
                    ))}
                  </ul>
                )}
              </section>
            )
          })}
        </div>
      )}
    </div>
  )
}
