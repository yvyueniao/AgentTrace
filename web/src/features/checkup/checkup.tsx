import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import dayjs from 'dayjs'
import { Copy, FileText, RefreshCw, Square, Trash2 } from 'lucide-react'
import { Button, Card, Status, type Tone } from '../../components/primitives/ui'
import { EmptyState, InlineError, useToast } from '../../components/overlays/feedback-controls'
import { PageActions } from '../../layouts/actions'
import { useStore } from '../../app/bootstrap/scope'
import { agentTraceScope, useTrace } from '../../app/bootstrap/agenttrace'
import { copyText } from '../../lib/clipboard'
import { failureText } from '../../services/agenttrace-api'
import { aiPrompt } from '../apps/format'
import type { CheckupCategory, CheckupItem, CheckupResult, Severity } from '../../domain/agenttrace'
import './checkup.css'

const GROUPS: { category: CheckupCategory; title: string; plain: string }[] = [
  { category: 'runaway', title: '异常与偷跑', plain: '有软件在偷偷占资源、疯狂写盘，或者留下了没人管的进程。' },
  { category: 'port', title: '端口冲突', plain: '软件想用的端口被别的程序占了。' },
  { category: 'disk', title: '日志或磁盘暴涨', plain: '软件的日志或占用空间长得太快。' },
  { category: 'idle', title: '久未使用', plain: '超过 14 天没打开过，可以考虑清理。' },
]
const SEVERITY_ORDER: Record<Severity, number> = { high: 0, medium: 1, low: 2 }
const SEVERITY_VIEW: Record<Severity, { tone: Tone; label: string }> = {
  high: { tone: 'error', label: '严重' },
  medium: { tone: 'warning', label: '需要关注' },
  low: { tone: 'info', label: '提醒' },
}

// 「一键体检」：按严重程度用白话分组，每条都给出能直接点的下一步。
export function CheckupPage() {
  const { store, can } = useStore(agentTraceScope)
  const trace = useTrace(store)
  const repository = trace.repository
  const navigate = useNavigate()
  const [result, setResult] = useState<CheckupResult | null>(null)
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [message, setMessage] = useState('')
  const [busyId, setBusyId] = useState('')
  const [toast, holder] = useToast()
  const writable = can('apps.write')

  const run = useCallback(async () => {
    if (!repository) return
    setPhase('loading')
    try {
      setResult(await repository.checkup())
      setPhase('ready')
      setMessage('')
    } catch (error) {
      setPhase('failed')
      setMessage(failureText(error, '体检没有跑完，请重试'))
    }
  }, [repository])
  useEffect(() => {
    void run()
  }, [run])

  const groups = useMemo(() => {
    if (!result) return []
    return GROUPS.map((group) => ({
      ...group,
      items: result.items
        .filter((item) => item.category === group.category)
        .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]),
    }))
      .filter((group) => group.items.length > 0)
      .sort((a, b) => SEVERITY_ORDER[a.items[0].severity] - SEVERITY_ORDER[b.items[0].severity])
  }, [result])

  async function stop(item: CheckupItem) {
    if (!repository) return
    setBusyId(item.appId)
    try {
      await repository.stopApp(item.appId)
      toast('success', `已停止「${item.name}」`)
    } catch (error) {
      toast('error', failureText(error))
    } finally {
      setBusyId('')
    }
    await run()
  }
  async function copyPrompt(item: CheckupItem) {
    const copied = await copyText(aiPrompt({ id: item.appId, name: item.name }))
    toast(copied ? 'success' : 'error', copied ? '已复制 2 行 AI 排障指令' : '浏览器拒绝了复制，请手动选中复制')
  }
  function openApp(appId: string, uninstall = false) {
    navigate('/apps?app=' + encodeURIComponent(appId) + (uninstall ? '&uninstall=1' : ''))
  }

  return (
    <div className="checkupPage stack">
      {holder}
      <PageActions>
        <Button icon={<RefreshCw size={16} />} loading={phase === 'loading'} onClick={() => void run()}>
          重新体检
        </Button>
      </PageActions>
      <Card className="checkupCard">
        <div className="cardHeading">
          <h2>一键体检</h2>
          {result && (
            <span className="total">
              共检查 {result.checked} 个软件，发现 {result.items.length} 个问题 ·{' '}
              {dayjs(result.generatedAt).format('YYYY-MM-DD HH:mm:ss')}
            </span>
          )}
        </div>
        {phase === 'failed' && <InlineError>{message}</InlineError>}
        {!repository || (phase === 'loading' && !result) ? (
          <p role="status">正在检查本机软件…</p>
        ) : groups.length === 0 ? (
          <EmptyState
            title="一切正常"
            description="没有发现异常、端口冲突、磁盘暴涨或久未使用的软件。"
            action={
              <Button onClick={() => void run()} icon={<RefreshCw size={16} />}>
                再查一次
              </Button>
            }
          />
        ) : (
          <div className="checkupGroups">
            {groups.map((group) => (
              <section key={group.category} className="checkupGroup" aria-label={group.title}>
                <header>
                  <h3>{group.title}</h3>
                  <span className="groupCount">{group.items.length} 项</span>
                  <p>{group.plain}</p>
                </header>
                <ul className="checkupItems">
                  {group.items.map((item) => {
                    const severity = SEVERITY_VIEW[item.severity]
                    return (
                      <li key={item.appId + item.title}>
                        <div className="itemHead">
                          <Status tone={severity.tone}>{severity.label}</Status>
                          <strong>{item.name}</strong>
                          <span className="itemTitle">{item.title}</span>
                        </div>
                        <p className="itemDetail">{item.detail}</p>
                        {item.hint && <p className="itemHint">{item.hint}</p>}
                        <div className="itemActions">
                          {item.actions.includes('stop') && (
                            <Button
                              danger
                              icon={<Square size={15} />}
                              disabled={!writable || busyId === item.appId}
                              loading={busyId === item.appId}
                              onClick={() => void stop(item)}
                            >
                              停止进程
                            </Button>
                          )}
                          <Button icon={<FileText size={15} />} onClick={() => openApp(item.appId)}>
                            打开详情看日志
                          </Button>
                          <Button icon={<Copy size={15} />} onClick={() => void copyPrompt(item)}>
                            复制 AI 排障指令
                          </Button>
                          {!item.hint && (
                            <Button
                              icon={<Trash2 size={15} />}
                              disabled={!writable}
                              onClick={() => openApp(item.appId, true)}
                            >
                              打开安全卸载向导
                            </Button>
                          )}
                        </div>
                      </li>
                    )
                  })}
                </ul>
              </section>
            ))}
          </div>
        )}
      </Card>
    </div>
  )
}
