import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { ChevronDown, Copy, FileText, MoreHorizontal, ShieldAlert } from 'lucide-react'
import { Dropdown } from '../../components/primitives/ui'
import { RowError } from '../../components/overlays/hint'
import { InlineError, useToast } from '../../components/overlays/feedback-controls'
import { Pill, PillStatus } from '../../components/patterns/kit'
import { useStore } from '../../app/bootstrap/scope'
import { agentTraceScope, useTrace } from '../../app/bootstrap/agenttrace'
import { copyText } from '../../lib/clipboard'
import { failureText } from '../../services/agenttrace-api'
import { checkupTitle, plainText, relativeTime } from '../plain'
import { aiPrompt } from '../apps/format'
import { TypeIcon } from '../apps/type-icon'
import type { AppSummary, AppType, CheckupItem, CheckupResult, Severity } from '../../domain/agenttrace'
import './checkup.css'

const SEVERITY_ORDER: Record<Severity, number> = { high: 0, medium: 1, low: 2 }

type RowProps = {
  item: CheckupItem
  busy: boolean
  done: boolean
  writable: boolean
  error: unknown
  onStop: () => void
  onLogs: () => void
  onCopy: () => void
  onUninstall: () => void
}

// 每行只突出 1 个最核心的动作，其余收进「···」；动作全部是后端真实支持的。
function CheckRow({ item, busy, done, writable, error, onStop, onLogs, onCopy, onUninstall }: RowProps) {
  const canStop = item.actions.includes('stop')
  const canUninstall = item.actions.includes('uninstall')
  return (
    <li
      className="checkRow"
      data-severity={item.severity}
      data-busy={busy || undefined}
      data-done={done || undefined}
      aria-busy={busy || undefined}
    >
      <span className="sevDot" aria-hidden="true" />
      <div className="checkText">
        <strong>{checkupTitle(item.title)}</strong>
        <span className="checkImpact">{plainText(item.detail)}</span>
        {item.hint && <span className="checkImpact">{plainText(item.hint)}</span>}
        {error !== null && <RowError error={error} />}
      </div>
      <div className="checkActions">
        {canStop ? (
          <Pill kind="danger" disabled={!writable || busy} loading={busy} onClick={onStop}>
            停止
          </Pill>
        ) : (
          <Pill kind="outline" onClick={onLogs}>
            查看日志
          </Pill>
        )}
        <Dropdown
          trigger={['click']}
          menu={{
            items: [
              { key: 'copy', icon: <Copy size={14} />, label: '复制 AI 排障指令' },
              ...(canStop ? [{ key: 'logs', icon: <FileText size={14} />, label: '查看日志' }] : []),
              ...(canUninstall
                ? [{ key: 'uninstall', icon: <ShieldAlert size={14} />, label: '打开安全卸载', danger: true }]
                : []),
            ],
            onClick: ({ key }) => {
              if (key === 'copy') onCopy()
              if (key === 'logs') onLogs()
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

// 「一键体检」：按软件分组，一行一个问题，每行只给一个现在最该点的按钮。
export function CheckupPage() {
  const { store, can } = useStore(agentTraceScope)
  const trace = useTrace(store)
  const repository = trace.repository
  const navigate = useNavigate()
  const [result, setResult] = useState<CheckupResult | null>(null)
  const [apps, setApps] = useState<AppSummary[]>([])
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [message, setMessage] = useState('')
  const [busyKey, setBusyKey] = useState('')
  const [doneKey, setDoneKey] = useState('')
  const [rowErrors, setRowErrors] = useState<Record<string, unknown>>({})
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [now, setNow] = useState(() => Date.now())
  const [toast, holder] = useToast()
  const writable = can('apps.write')

  const run = useCallback(
    async (signal?: AbortSignal) => {
      if (!repository) return
      setPhase('loading')
      try {
        const [next, rows] = await Promise.all([repository.checkup(), repository.listApps({}, signal)])
        if (signal?.aborted) return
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
    // 切换本机/演示模式时仓库会换：先清掉上一份结果，并丢弃仍在路上的旧响应。
    setResult(null)
    setDoneKey('')
    const controller = new AbortController()
    void run(controller.signal)
    return () => controller.abort()
  }, [run])
  useEffect(() => {
    if (!result) return
    const timer = setInterval(() => setNow(Date.now()), 30000)
    return () => clearInterval(timer)
  }, [result])

  const groups = useMemo(() => {
    if (!result) return []
    const types = new Map(apps.map((app) => [app.id, app.type]))
    const order = [...result.items].sort(
      (a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.name.localeCompare(b.name, 'zh-CN'),
    )
    const byApp = new Map<string, { name: string; type: AppType | undefined; items: CheckupItem[] }>()
    for (const item of order) {
      const group = byApp.get(item.appId) ?? { name: item.name, type: types.get(item.appId), items: [] }
      group.items.push(item)
      byApp.set(item.appId, group)
    }
    return [...byApp.entries()]
  }, [result, apps])

  // 组数多时默认只展开第一组，其余可折叠；组数少则全部展开。
  useEffect(() => {
    if (groups.length < 5) {
      setCollapsed(new Set())
      return
    }
    const first = groups[0]?.[0]
    const next = new Set<string>()
    for (const [appId] of groups) {
      for (const band of ['blocking', 'advice']) {
        if (!(appId === first && band === 'blocking')) next.add(band + ':' + appId)
      }
    }
    setCollapsed(next)
  }, [groups])

  const bands = useMemo(() => {
    const build = (high: boolean) =>
      groups
        .map(([appId, group]) => [appId, { ...group, items: group.items.filter((item) => (item.severity === 'high') === high) }] as const)
        .filter(([, group]) => group.items.length > 0)
    return { blocking: build(true), advice: build(false) }
  }, [groups])
  const blockers = result?.items.filter((item) => item.severity === 'high').length ?? 0
  const advisories = (result?.items.length ?? 0) - blockers

  async function stop(item: CheckupItem) {
    if (!repository) return
    const key = item.appId + item.title
    setBusyKey(key)
    setRowErrors((current) => ({ ...current, [key]: undefined }))
    try {
      await repository.stopApp(item.appId)
      toast('success', `已停止「${item.name}」`)
      // 整行淡出后再重新体检，仍然存在的问题会重新出现。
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
  function openApp(appId: string, uninstall = false) {
    navigate('/apps?app=' + encodeURIComponent(appId) + (uninstall ? '&uninstall=1' : ''))
  }

  const keyOf = (item: CheckupItem) => item.appId + item.title
  function toggleGroup(key: string) {
    setCollapsed((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }
  function renderBand(band: 'blocking' | 'advice', title: string, list: typeof bands.blocking) {
    if (list.length === 0) return null
    const count = list.reduce((sum, [, group]) => sum + group.items.length, 0)
    return (
      <section className="checkupBand" aria-label={title}>
        <h2 className="bandTitle">
          {title}
          <span>{count}</span>
        </h2>
        {list.map(([appId, group]) => {
          const key = band + ':' + appId
          const folded = collapsed.has(key)
          const listId = 'checkup-' + key.replace(':', '-')
          return (
            <section key={key} className="checkupGroup" aria-label={group.name + ' 的问题'}>
              <header className="groupHead">
                <button
                  type="button"
                  className="groupToggle"
                  aria-expanded={!folded}
                  aria-controls={listId}
                  onClick={() => toggleGroup(key)}
                >
                  <ChevronDown
                    size={15}
                    className="groupChevron"
                    data-folded={folded || undefined}
                    aria-hidden="true"
                  />
                  <TypeIcon type={group.type} small />
                  <span className="groupName">{group.name}</span>
                  <PillStatus tone={band === 'blocking' ? 'danger' : 'warning'}>{group.items.length} 个问题</PillStatus>
                </button>
              </header>
              {!folded && (
                <ul className="checkupItems" id={listId}>
                  {group.items.map((item) => (
                    <CheckRow
                      key={item.appId + item.title}
                      item={item}
                      busy={busyKey === keyOf(item)}
                      done={doneKey === keyOf(item)}
                      writable={writable}
                      error={rowErrors[keyOf(item)] ?? null}
                      onStop={() => void stop(item)}
                      onLogs={() => openApp(item.appId)}
                      onCopy={() => void copyPrompt(item)}
                      onUninstall={() => openApp(item.appId, true)}
                    />
                  ))}
                </ul>
              )}
            </section>
          )
        })}
      </section>
    )
  }
  return (
    <div className="checkupPage stack">
      {holder}
      {result && (
        <section className="checkupDash" aria-label="体检概览">
          <div className="dashFacts">
            <div>
              <span>发现的问题</span>
              <strong>{result.items.length}</strong>
              <small>个</small>
            </div>
            <div>
              <span>其中阻断运行</span>
              <strong>{blockers}</strong>
              <small>个</small>
            </div>
            <div>
              <span>其中建议处理</span>
              <strong>{advisories}</strong>
              <small>个</small>
            </div>
            <div>
              <span>上次检查</span>
              <strong className="dashTime">{relativeTime(result.generatedAt, now)}</strong>
            </div>
          </div>
          <Pill kind="soft" loading={phase === 'loading'} onClick={() => void run()}>
            重新检查
          </Pill>
        </section>
      )}
      {phase === 'failed' ? (
        <InlineError>{plainText(message)}</InlineError>
      ) : !repository || (phase === 'loading' && !result) ? (
        <p role="status">正在检查本机软件…</p>
      ) : !result || groups.length === 0 ? (
        <div className="checkupAllClear">
          <span>都正常，没有要处理的事</span>
          <Pill kind="outline" onClick={() => void run()}>
            重新检查
          </Pill>
        </div>
      ) : (
        <div className="checkupGroups">
          {groups.length >= 5 && <p className="cardHint">已折叠其余 {groups.length - 1} 组，展开查看</p>}
          {renderBand('blocking', '阻断运行', bands.blocking)}
          {renderBand('advice', '建议处理', bands.advice)}
        </div>
      )}
    </div>
  )
}
