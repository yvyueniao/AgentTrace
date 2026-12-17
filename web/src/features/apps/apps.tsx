import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import { RefreshCw } from 'lucide-react'
import { Button, Card, Drawer, Segmented, Status } from '../../components/primitives/ui'
import { EmptyState, InlineError, useToast } from '../../components/overlays/feedback-controls'
import { PageActions } from '../../layouts/actions'
import { useStore } from '../../app/bootstrap/scope'
import { agentTraceScope, useTrace } from '../../app/bootstrap/agenttrace'
import { failureText } from '../../services/agenttrace-api'
import { AppDetail } from './app-detail'
import { formatBytes, formatMemory, idleLabel, joinPath, statusView, typeLabel } from './format'
import type { AppSummary } from '../../domain/agenttrace'
import './apps.css'

type Filter = 'all' | 'running' | 'error' | 'idle'

function AppCard({
  app,
  busy,
  writable,
  onOpen,
  onAction,
}: {
  app: AppSummary
  busy: boolean
  writable: boolean
  onOpen: () => void
  onAction: (action: 'start' | 'stop' | 'run') => void
}) {
  const view = statusView(app)
  const total = Math.max(1, app.disk.totalBytes)
  const segments = [
    { key: 'program', label: '程序与依赖', bytes: app.disk.programBytes },
    { key: 'data', label: '我的数据与产出', bytes: app.disk.dataBytes },
    { key: 'logs', label: '日志', bytes: app.disk.logBytes },
  ]
  const diskLabel =
    `磁盘总占用 ${formatBytes(app.disk.totalBytes)}：` +
    segments.map((segment) => `${segment.label} ${formatBytes(segment.bytes)}`).join('，')
  const primary =
    app.type === 'script' && app.status !== 'running' ? (
      <Button type="primary" disabled={!writable || busy} onClick={() => onAction('run')}>
        运行一次
      </Button>
    ) : app.status === 'running' ? (
      <Button danger disabled={!writable || busy} onClick={() => onAction('stop')}>
        停止
      </Button>
    ) : (
      <Button type="primary" disabled={!writable || busy} onClick={() => onAction('start')}>
        启动
      </Button>
    )
  return (
    <article className="appCard">
      <header className="appHead">
        <button className="appName" onClick={onOpen}>
          {app.name}
        </button>
        <span className="typeTag">{typeLabel(app.type)}</span>
        <Status tone={view.tone}>{view.label}</Status>
      </header>
      {app.errorReason && <p className="reason">{app.errorReason}</p>}
      <div className="facts">
        <div>
          <span>内存占用</span>
          <strong>{formatMemory(app.memMB)}</strong>
        </div>
        <div>
          <span>磁盘总占用</span>
          <strong>{formatBytes(app.disk.totalBytes)}</strong>
        </div>
        <div>
          <span>上次使用</span>
          <strong>
            {idleLabel(app.daysIdle, app.lastUsedAt)}
            {app.idle && <Status tone="warning">久未使用</Status>}
          </strong>
        </div>
      </div>
      <div className="diskBar" role="img" aria-label={diskLabel}>
        {segments.map(
          (segment) =>
            segment.bytes > 0 && (
              <i
                key={segment.key}
                className={segment.key}
                style={{ width: ((segment.bytes / total) * 100).toFixed(1) + '%' }}
              />
            ),
        )}
      </div>
      <p className="diskNote">
        {segments.map((segment) => `${segment.label} ${formatBytes(segment.bytes)}`).join(' · ')}
      </p>
      <footer className="appActions">
        {primary}
        {app.url && (
          <a className="link" href={app.url} target="_blank" rel="noreferrer">
            打开链接
          </a>
        )}
        <Button type="text" onClick={onOpen}>
          查看详情
        </Button>
      </footer>
    </article>
  )
}

// 「我的软件」：只展示用户最关心的核心信息，监控曲线留在详情抽屉里。
export function AppsPage() {
  const { store, can } = useStore(agentTraceScope)
  const trace = useTrace(store)
  const repository = trace.repository
  const [params, setParams] = useSearchParams()
  const [apps, setApps] = useState<AppSummary[]>([])
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [message, setMessage] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [busyId, setBusyId] = useState('')
  const [toast, holder] = useToast()
  const writable = can('apps.write')
  const selectedId = params.get('app')
  const autoUninstall = params.get('uninstall') === '1'

  const load = useCallback(
    async (fresh: boolean, signal?: AbortSignal) => {
      if (!repository) return
      setPhase('loading')
      try {
        const rows = await repository.listApps({ fresh }, signal)
        if (signal?.aborted) return
        setApps(rows)
        setPhase('ready')
        setMessage('')
      } catch (error) {
        if (signal?.aborted) return
        setPhase('failed')
        setMessage(failureText(error, '读取软件列表失败'))
      }
    },
    [repository],
  )
  useEffect(() => {
    if (!repository) return
    const controller = new AbortController()
    void load(false, controller.signal)
    return () => controller.abort()
  }, [repository, trace.revision, load])
  // 切换本机/演示模式时先清空，避免短暂显示上一份列表。
  useEffect(() => {
    setApps([])
  }, [repository])

  const counts = useMemo(
    () => ({
      all: apps.length,
      running: apps.filter((app) => app.status === 'running').length,
      error: apps.filter((app) => app.status === 'error').length,
      idle: apps.filter((app) => app.idle).length,
    }),
    [apps],
  )
  const visible = useMemo(
    () =>
      apps.filter((app) =>
        filter === 'all'
          ? true
          : filter === 'running'
            ? app.status === 'running'
            : filter === 'error'
              ? app.status === 'error'
              : app.idle,
      ),
    [apps, filter],
  )

  function open(id: string, uninstall = false) {
    const next = new URLSearchParams(params)
    next.set('app', id)
    if (uninstall) next.set('uninstall', '1')
    else next.delete('uninstall')
    setParams(next)
  }
  function closeDetail() {
    const next = new URLSearchParams(params)
    next.delete('app')
    next.delete('uninstall')
    setParams(next, { replace: true })
  }
  async function act(action: 'start' | 'stop' | 'run', app: AppSummary) {
    if (!repository) return
    setBusyId(app.id)
    try {
      if (action === 'start') {
        await repository.startApp(app.id)
        toast('success', `已启动「${app.name}」`)
      } else if (action === 'stop') {
        await repository.stopApp(app.id)
        toast('success', `已停止「${app.name}」`)
      } else {
        const result = await repository.runOnce(app.id)
        toast(
          result.exitCode === 0 ? 'success' : 'warning',
          result.exitCode === 0
            ? `「${app.name}」运行完成，退出码 0`
            : `「${app.name}」运行结束，退出码 ${result.exitCode ?? '未知'}`,
        )
      }
    } catch (error) {
      toast('error', failureText(error))
    } finally {
      setBusyId('')
    }
    await load(true)
  }

  const selected = apps.find((app) => app.id === selectedId)
  return (
    <div className="appsPage stack">
      {holder}
      <PageActions>
        <Button icon={<RefreshCw size={16} />} loading={phase === 'loading'} onClick={() => void load(true)}>
          刷新
        </Button>
      </PageActions>
      <Card className="appsCard">
        <div className="cardHeading">
          <Segmented
            value={filter}
            onChange={(value) => setFilter(value as Filter)}
            options={[
              { value: 'all', label: `全部 ${counts.all}` },
              { value: 'running', label: `运行中 ${counts.running}` },
              { value: 'error', label: `异常 ${counts.error}` },
              { value: 'idle', label: `久未使用 ${counts.idle}` },
            ]}
          />
        </div>
        {phase === 'failed' && <InlineError>{message}</InlineError>}
        {!repository || (phase === 'loading' && apps.length === 0) ? (
          <p role="status">正在读取本机软件列表…</p>
        ) : visible.length === 0 ? (
          <EmptyState
            kind={apps.length ? 'filtered' : 'empty'}
            title={apps.length ? '没有符合条件的软件' : '还没有托管任何软件'}
            description={apps.length ? '换一个筛选条件试试。' : '让外部 AI 按标准流程装进来即可。'}
            action={apps.length ? <Button onClick={() => setFilter('all')}>显示全部</Button> : undefined}
          />
        ) : (
          <div className="appGrid">
            {visible.map((app) => (
              <AppCard
                key={app.id}
                app={app}
                busy={busyId === app.id}
                writable={writable}
                onOpen={() => open(app.id)}
                onAction={(action) => void act(action, app)}
              />
            ))}
          </div>
        )}
      </Card>
      <Drawer
        open={!!selectedId}
        title={selected?.name ?? '应用详情'}
        size="min(100vw, 720px)"
        destroyOnHidden
        onClose={closeDetail}
      >
        {selectedId && repository && (
          <div data-astra-page="/apps">
            <AppDetail
              appId={selectedId}
              cage={joinPath(trace.health?.appsDir ?? '', selectedId)}
              repository={repository}
              writable={writable}
              autoUninstall={autoUninstall}
              onClose={closeDetail}
              onChanged={() => void load(true)}
            />
          </div>
        )}
      </Drawer>
    </div>
  )
}
