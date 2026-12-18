import { Component, Suspense, lazy, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { AppWindow, Boxes, MoreHorizontal, Package, RefreshCw, ScrollText, ShieldAlert, X } from 'lucide-react'
import { Dropdown, Skeleton } from '../../components/primitives/ui'
import { Drawer } from '../../components/overlays/drawer'
import { HoverCard } from '../../components/overlays/hint'
import { EmptyState, InlineError, useToast } from '../../components/overlays/feedback-controls'
import { Pill } from '../../components/patterns/kit'
import { useStore } from '../../app/bootstrap/scope'
import { agentTrace, agentTraceScope, useTrace } from '../../app/bootstrap/agenttrace'
import { failureText } from '../../services/agenttrace-api'
import { plainText, runResultText } from '../plain'
import { dirOpener } from '../open-dir'
import { AppDetail } from './app-detail'
import { OverviewBar, type AppsFilter } from './overview-bar'
import { resolveAppState, summarizeApps } from './status'
import { diskSegments, formatBytes, formatMemory, splitSize, typeLabel } from './format'
import { TypeIcon } from './type-icon'
import type { AppSummary } from '../../domain/agenttrace'
import './apps.css'

// 第一次点「3D 办公室」才加载 three；不做空闲预取。
const OfficeStage = lazy(() => import('../office/office-stage'))

class OfficeBoundary extends Component<{ onError: (reason: string) => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch() {
    this.props.onError('3D 代码没能加载成功')
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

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
  const view = resolveAppState(app)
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
      data-write-alert={view.kind === 'write-alert' || undefined}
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
        {view.kind === 'write-alert' ? (
          <span className="stateMeta">进程 I/O 写入 {app.writeMBpm} MB/min</span>
        ) : (
          <>
            {view.running && app.ports.length > 0 && <span className="stateMeta">端口 {app.ports[0]}</span>}
            {view.running && <span className="stateMeta">内存 {formatMemory(app.memMB)}</span>}
          </>
        )}
        {view.idle && view.detail && <span className="stateMeta">{view.detail}</span>}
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

// 公网演示模式专属的 60 秒体验导览：默认展开，右侧 × 收起；本机真实模式完全不渲染。
function DemoGuideBar({
  idleApp,
  onCheckup,
  onEscalation,
  onUninstall,
}: {
  idleApp: AppSummary | null
  onCheckup: () => void
  onEscalation: () => void
  onUninstall: () => void
}) {
  const [open, setOpen] = useState(true)
  if (!open) return null
  return (
    <div className="demoGuide" role="region" aria-label="60 秒体验导览">
      <span className="demoGuideTag">公网演示版 · 虚拟科研示例</span>
      <div className="demoGuideSteps">
        <Pill kind="ghost" onClick={onCheckup}>
          ① 看体检异常
        </Pill>
        <Pill kind="ghost" onClick={onEscalation}>
          ② 模拟 AI 越界审批
        </Pill>
        <Pill kind="ghost" disabled={!idleApp} onClick={onUninstall}>
          ③ 体验保数据卸载
        </Pill>
      </div>
      <button type="button" className="demoGuideClose" aria-label="收起导览" onClick={() => setOpen(false)}>
        <X size={14} />
      </button>
    </div>
  )
}

// 「我的软件」：顶部一条紧凑总览，卡片依次排开，完整信息点开右侧详情抽屉看。
export function AppsPage() {
  const { store, can } = useStore(agentTraceScope)
  const trace = useTrace(store)
  const repository = trace.repository
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [apps, setApps] = useState<AppSummary[]>([])
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [message, setMessage] = useState('')
  const [filter, setFilter] = useState<AppsFilter>('all')
  const [sort, setSort] = useState<'disk' | null>(null)
  const [view, setView] = useState<'cards' | 'office'>('cards')
  const [officeError, setOfficeError] = useState('')
  const [busyId, setBusyId] = useState('')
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

  const summary = useMemo(() => summarizeApps(apps), [apps])
  // 导览第三步要一个久未使用的示例；没有就置灰，不编造。
  const idleApp = useMemo(() => apps.find((app) => resolveAppState(app).idle) ?? null, [apps])
  const visible = useMemo(() => {
    const filtered = apps.filter((app) => {
      if (filter === 'all') return true
      const view = resolveAppState(app)
      return filter === 'running' ? view.running : view.needsAttention
    })
    if (sort !== 'disk') return filtered
    return [...filtered].sort((a, b) => b.disk.totalBytes - a.disk.totalBytes)
  }, [apps, filter, sort])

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
  const selected = apps.find((app) => app.id === selectedId)
  const viewing =
    sort === 'disk'
      ? '按磁盘占用排序'
      : filter === 'all'
        ? '全部托管'
        : filter === 'running'
          ? '运行中'
          : '需关注'
  function officeFallback(reason: string) {
    setOfficeError(reason)
    setView('cards')
  }
  async function guideEscalation() {
    // 先切到 3D 办公室：审批一到，门口机器人就举牌，审批提示同时弹出。
    setView('office')
    try {
      await agentTrace.simulate()
    } catch (error) {
      toast('error', plainText(failureText(error)))
    }
  }
  const subline =
    phase === 'ready' ? `正在看：${viewing} · ${visible.length} 个` : phase === 'failed' ? '软件列表没有读出来' : '正在读取软件列表…'
  return (
    <div className="appsPage stack">
      {demo && (
        <DemoGuideBar
          idleApp={idleApp}
          onCheckup={() => navigate('/checkup')}
          onEscalation={() => void guideEscalation()}
          onUninstall={() => idleApp && open(idleApp.id, true)}
        />
      )}
      {holder}
      <div className="pageHead">
        <p className="pageSub" role="status">
          {subline}
        </p>
        <div className="pageHeadEnd">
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
          <OverviewBar
            summary={summary}
            filter={filter}
            sort={sort}
            onFilter={setFilter}
            onSort={setSort}
            view={view}
            onView={setView}
            showViewSwitch
          />
          {officeError && (
            <div className="officeFallback" role="alert">
              <span>已回到卡片视图：{officeError}，软件状态不受影响。</span>
              <Pill kind="outline" onClick={() => setOfficeError('')}>
                知道了
              </Pill>
            </div>
          )}
          {view === 'office' ? (
            visible.length === 0 ? (
              <EmptyState
                kind="filtered"
                title="这里现在没有软件"
                description="换个指标看看，或者点「显示全部」。"
                action={
                  <Pill
                    kind="outline"
                    onClick={() => {
                      setFilter('all')
                      setSort(null)
                    }}
                  >
                    显示全部
                  </Pill>
                }
              />
            ) : (
              <OfficeBoundary onError={officeFallback}>
                <Suspense
                  fallback={
                    <div className="officeLoading" role="status">
                      <strong>正在加载 3D 办公室…</strong>
                      <span>第一次进入才加载，不影响卡片视图</span>
                    </div>
                  }
                >
                  <OfficeStage
                    apps={apps}
                    filter={filter}
                    sort={sort}
                    approvals={[...trace.approvals]}
                    repository={repository}
                    revision={trace.revision}
                    onOpenApp={(id) => open(id)}
                    onOpenApprovals={() => navigate('/logs?focus=approvals')}
                    onAction={(app, action) => void act(action, app)}
                    onFallback={officeFallback}
                  />
                </Suspense>
              </OfficeBoundary>
            )
          ) : visible.length === 0 ? (
            <EmptyState
              kind="filtered"
              title={filter === 'attention' ? '没有需要关注的软件' : '没有符合条件的软件'}
              description={filter === 'attention' ? '启动失败和写入活动异常都会出现在这里。' : undefined}
              action={
                <Pill
                  kind="outline"
                  onClick={() => {
                    setFilter('all')
                    setSort(null)
                  }}
                >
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
        preset="inspect"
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
