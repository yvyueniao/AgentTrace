import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { Copy, FileText, MoreHorizontal, ShieldAlert } from 'lucide-react'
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
  return (
    <div className="checkupPage stack">
      {holder}
      {result && (
        <div className="pageHead">
          <p className="pageSub" role="status">
            {result.items.length ? `发现 ${result.items.length} 个问题 · ` : ''}
            {relativeTime(result.generatedAt, now)}
          </p>
          <Pill kind="outline" loading={phase === 'loading'} onClick={() => void run()}>
            重新检查
          </Pill>
        </div>
      )}
      {phase === 'failed' ? (
        <InlineError>{plainText(message)}</InlineError>
      ) : !repository || (phase === 'loading' && !result) ? (
        <p role="status">正在检查本机软件…</p>
      ) : groups.length === 0 ? (
        <div className="checkupAllClear">
          <span>都正常，没有要处理的事</span>
          <Pill kind="outline" onClick={() => void run()}>
            重新检查
          </Pill>
        </div>
      ) : (
        <div className="checkupGroups">
          {groups.map(([appId, group]) => (
            <section key={appId} className="checkupGroup" aria-label={group.name + ' 的问题'}>
              <header className="groupHead">
                <TypeIcon type={group.type} small />
                <h3>{group.name}</h3>
                <PillStatus tone="warning">{group.items.length} 个问题</PillStatus>
              </header>
              <ul className="checkupItems">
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
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
