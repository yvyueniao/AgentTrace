import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { AppWindow, Boxes, MoreHorizontal, Package, RefreshCw, ScrollText, ShieldAlert } from 'lucide-react'
import { Dropdown, Segmented, Skeleton } from '../../components/primitives/ui'
import { Drawer } from '../../components/overlays/drawer'
import { Hint, HoverCard } from '../../components/overlays/hint'
import { EmptyState, InlineError, useToast } from '../../components/overlays/feedback-controls'
import { Pill, PillStatus } from '../../components/patterns/kit'
import { useStore } from '../../app/bootstrap/scope'
import { agentTraceScope, useTrace } from '../../app/bootstrap/agenttrace'
import { failureText } from '../../services/agenttrace-api'
import { plainText, runResultText } from '../plain'
import { dirOpener } from '../open-dir'
import { AppDetail } from './app-detail'
import { diskSegments, formatBytes, formatMemory, splitSize, statusView, typeLabel } from './format'
import { TypeIcon } from './type-icon'
import type { AppSummary } from '../../domain/agenttrace'
import './apps.css'

type Filter = 'all' | 'running' | 'error' | 'idle'

// 演示模式说明（最终口径，不得改写）。
export const DEMO_MODE_TEXT =
  '当前为公网体验版，所有软件与操作均为虚拟沙盒，可随意点击体验启停、体检与模拟审批，不会动你本机文件'

// 占用明细悬浮卡：只放三段体积、占比和一个真实动作。
function OccupancyCard({ disk, onOpenDir }: { disk: AppSummary['disk']; onOpenDir: (close: () => void) => void }) {
  const total = Math.max(1, disk.totalBytes)
  return (
    <div className="atPopBody">
      <strong>占用明细 · 共 {formatBytes(disk.totalBytes)}</strong>
      <dl className="occupancyList">
        {diskSegments(disk).map((segment) => (
          <div key={segment.key}>
            <dt>{segment.label}</dt>
            <dd>
              {formatBytes(segment.bytes)}
              <em>{((segment.bytes / total) * 100).toFixed(0)}%</em>
            </dd>
          </div>
        ))}
      </dl>
      <div className="atPopAction">
        <button type="button" className="atLink" onClick={() => onOpenDir(() => {})}>
          打开软件目录
        </button>
      </div>
    </div>
  )
}

function AppCard({
  app,
  busy,
  writable,
  demo,
  onOpen,
  onAction,
  onMenu,
}: {
  app: AppSummary
  busy: boolean
  writable: boolean
  demo: boolean
  onOpen: () => void
  onAction: (action: 'start' | 'stop' | 'run') => void
  onMenu: (key: string) => void
}) {
  const view = statusView(app)
  const total = Math.max(1, app.disk.totalBytes)
  const size = splitSize(formatBytes(app.disk.totalBytes))
  const diskLabel =
    `占用空间 ${formatBytes(app.disk.totalBytes)}：` +
    diskSegments(app.disk)
      .map((segment) => `${segment.label} ${formatBytes(segment.bytes)}`)
      .join('，')
  const primary =
    app.type === 'script' && app.status !== 'running' ? (
      <Pill kind="soft" disabled={!writable || busy} loading={busy} onClick={() => onAction('run')}>
        运行一次
      </Pill>
    ) : app.status === 'running' ? (
      <Pill kind="danger" disabled={!writable || busy} loading={busy} onClick={() => onAction('stop')}>
        停止
      </Pill>
    ) : (
      <Pill kind="soft" disabled={!writable || busy} loading={busy} onClick={() => onAction('start')}>
        启动
      </Pill>
    )
  return (
    <article
      className="appCard"
      data-type={app.type}
      onClick={(event) => {
        if ((event.target as HTMLElement).closest('button, a, .atHover')) return
        onOpen()
      }}
    >
      <header className="appHead">
        <TypeIcon type={app.type} />
        <button className="appName" onClick={onOpen} title={app.name}>
          {app.name}
        </button>
        <span className="typeTag">{typeLabel(app.type)}</span>
        <Dropdown
          trigger={['click']}
          menu={{
            items: [
              { key: 'detail', icon: <ScrollText size={14} />, label: '查看详情' },
              ...(!demo ? [{ key: 'openDir', icon: <Boxes size={14} />, label: '打开软件目录' }] : []),
              ...(app.url ? [{ key: 'openUrl', icon: <AppWindow size={14} />, label: '打开网页' }] : []),
              { key: 'shortcut', icon: <Package size={14} />, label: '生成桌面快捷方式' },
              { key: 'uninstall', icon: <ShieldAlert size={14} />, label: '安全卸载', danger: true },
            ],
            onClick: ({ key }) => onMenu(key),
          }}
        >
          <button type="button" className="appMore" aria-label={'「' + app.name + '」的更多操作'}>
            <MoreHorizontal size={16} />
          </button>
        </Dropdown>
      </header>
      <div className="appState">
        <span className="stateDot" data-tone={view.tone} aria-hidden="true" />
        <span className="stateText">{view.label}</span>
        {app.status === 'running' && app.ports.length > 0 && <span className="stateMeta">端口 {app.ports[0]}</span>}
        {app.status === 'running' && <span className="stateMeta">内存 {formatMemory(app.memMB)}</span>}
        {app.idle && <span className="idleTag">久未使用</span>}
      </div>
      <div className="appMetric">
        <HoverCard
          label="查看占用明细"
          content={
            <OccupancyCard
              disk={app.disk}
              onOpenDir={(close) => {
                close()
                onMenu('openDir')
              }}
            />
          }
        >
          <span className="metricText">
            <strong>{size.value}</strong>
            <span>{size.unit} 占用</span>
          </span>
          <span className="diskBar" role="img" aria-label={diskLabel}>
            {diskSegments(app.disk).map(
              (segment) =>
                segment.bytes > 0 && (
                  <i
                    key={segment.key}
                    className={segment.key}
                    style={{ width: ((segment.bytes / total) * 100).toFixed(1) + '%' }}
                  />
                ),
            )}
          </span>
        </HoverCard>
      </div>
      <footer className="appActions">{primary}</footer>
    </article>
  )
}

// 「我的软件」：卡片只留名称、状态与占用，完整信息点开右侧详情抽屉看。
export function AppsPage() {
  const { store, can } = useStore(agentTraceScope)
  const trace = useTrace(store)
  const repository = trace.repository
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [apps, setApps] = useState<AppSummary[]>([])
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [message, setMessage] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [busyId, setBusyId] = useState('')
  const [simulating, setSimulating] = useState(false)
  const [toast, holder] = useToast()
  const writable = can('apps.write')
  const demo = trace.mode === 'demo'
  const selectedId = params.get('app')
  const autoUninstall = params.get('uninstall') === '1'
  const openDir = dirOpener(repository, (kind, text) => toast(kind, text))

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
        toast(result.exitCode === 0 && !result.timedOut ? 'success' : 'warning', runResultText(app.name, result))
      }
    } catch (error) {
      toast('error', plainText(failureText(error)))
    } finally {
      setBusyId('')
    }
    await load(true)
  }
  async function menu(key: string, app: AppSummary) {
    if (key === 'detail') return open(app.id)
    if (key === 'uninstall') return open(app.id, true)
    if (key === 'openUrl' && app.url) return window.open(app.url, '_blank', 'noopener')
    if (key === 'openDir') return void openDir({ key: 'app', appId: app.id })
    if (!repository || !writable) return
    try {
      if (key === 'shortcut') {
        await repository.createShortcut(app.id)
        toast('success', `「${app.name}」的桌面快捷方式已生成`)
      }
    } catch (error) {
      toast('error', plainText(failureText(error)))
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

  const selected = apps.find((app) => app.id === selectedId)
  const subline =
    phase === 'ready'
      ? `${counts.all} 个软件 · ${counts.running} 个正在运行`
      : phase === 'failed'
        ? '软件列表没有读出来'
        : '正在读取软件列表…'
  return (
    <div className="appsPage stack">
      {holder}
      <div className="pageHead">
        <p className="pageSub" role="status">
          {subline}
        </p>
        <div className="pageHeadEnd">
          {trace.mode === 'demo' && (
            <>
              <PillStatus tone="warning">演示模式</PillStatus>
              <Hint title="演示模式是什么" points={[DEMO_MODE_TEXT]} label="演示模式说明" />
            </>
          )}
          {repository?.simulateEscalation && (
            <Pill kind="outline" icon={<ShieldAlert size={13} />} loading={simulating} onClick={() => void simulate()}>
              模拟越界审批
            </Pill>
          )}
          <Pill
            kind="ghost"
            icon={<RefreshCw size={13} />}
            loading={phase === 'loading'}
            onClick={() => void load(true)}
          >
            刷新
          </Pill>
        </div>
      </div>
      {phase === 'failed' ? (
        <InlineError>{message}</InlineError>
      ) : !repository || (phase === 'loading' && apps.length === 0) ? (
        <div className="appGrid" aria-busy="true" role="status" aria-label="正在读取软件列表">
          {[0, 1, 2].map((item) => (
            <Skeleton key={item} active paragraph={{ rows: 3 }} title />
          ))}
        </div>
      ) : apps.length === 0 ? (
        <EmptyState
          kind="empty"
          title="还没有托管任何软件"
          description="让 AI 按标准流程装进来，装好就会出现在这里。"
          action={
            <Pill kind="soft" onClick={() => navigate('/settings?tab=mcp')}>
              去装一个
            </Pill>
          }
        />
      ) : (
        <>
          <div className="filters">
            <Segmented
              value={filter}
              onChange={(value) => setFilter(value as Filter)}
              options={[
                { value: 'all', label: `全部 ${counts.all}` },
                { value: 'running', label: `运行中 ${counts.running}` },
                { value: 'error', label: `出错了 ${counts.error}` },
                { value: 'idle', label: `久未使用 ${counts.idle}` },
              ]}
            />
          </div>
          {visible.length === 0 ? (
            <EmptyState
              kind="filtered"
              title="没有符合条件的软件"
              action={
                <Pill kind="outline" onClick={() => setFilter('all')}>
                  显示全部
                </Pill>
              }
            />
          ) : (
            <div className="appGrid">
              {visible.map((app) => (
                <AppCard
                  key={app.id}
                  app={app}
                  busy={busyId === app.id}
                  writable={writable}
                  demo={demo}
                  onOpen={() => open(app.id)}
                  onAction={(action) => void act(action, app)}
                  onMenu={(key) => void menu(key, app)}
                />
              ))}
            </div>
          )}
        </>
      )}
      <Drawer
        open={!!selectedId}
        title={selected?.name ?? '软件详情'}
        size="min(100vw, 420px)"
        destroyOnHidden
        onClose={closeDetail}
      >
        {selectedId && repository && (
          <div data-astra-page="/apps">
            <AppDetail
              appId={selectedId}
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
