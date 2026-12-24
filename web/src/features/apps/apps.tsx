import {
  Component,
  Suspense,
  lazy,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import {
  AlertTriangle,
  AppWindow,
  Box,
  Boxes,
  CircleAlert,
  ExternalLink,
  FolderOpen,
  Info,
  LayoutGrid,
  Moon,
  MoreHorizontal,
  Package,
  Play,
  RefreshCw,
  ScrollText,
  ShieldAlert,
  Square,
  Trash2,
  X,
} from 'lucide-react'
import { Dropdown, Segmented, Skeleton } from '../../components/primitives/ui'
import { HoverCard } from '../../components/overlays/hint'
import { EmptyState, InlineError, useToast } from '../../components/overlays/feedback-controls'
import { Pill } from '../../components/patterns/kit'
import { ContentHost, PageActions } from '../../layouts/actions'
import { useStore } from '../../app/bootstrap/scope'
import { agentTrace, agentTraceScope, useTrace } from '../../app/bootstrap/agenttrace'
import { failureText } from '../../services/agenttrace-api'
import { plainText, runResultText } from '../plain'
import { dirOpener } from '../open-dir'
import { OverviewBar, type AppsFilter } from './overview-bar'
import { resolveAppState, summarizeApps } from './status'
import { diskSegments, formatBytes, formatMemory, splitSize, typeLabel, usageGuideFor } from './format'
import { TypeIcon } from './type-icon'
import type { AppSummary } from '../../domain/agenttrace'
import './apps.css'

// 第一次点「3D 办公室」才加载 three；不做空闲预取。
const OfficeStage = lazy(() => import('../office/office-stage'))

class OfficeBoundary extends Component<
  { onError: (reason: string) => void; children: ReactNode },
  { failed: boolean }
> {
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
            <dt>
              <span className="occupancyLabel">
                <i className="occupancyDot" data-seg={segment.key} aria-hidden="true" />
                {segment.label}
              </span>
            </dt>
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
  selected,
  busy,
  writable,
  demo,
  iconUrl,
  onOpen,
  onAction,
  onMenu,
}: {
  app: AppSummary
  selected: boolean
  busy: boolean
  writable: boolean
  demo: boolean
  iconUrl: string | null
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
  const mainAction = view.running ? (
    <Pill
      kind="danger-outline"
      className="cardBtn cardBtnMain"
      icon={<Square size={12} />}
      disabled={!writable || busy}
      loading={busy}
      onClick={() => onAction('stop')}
    >
      停止
    </Pill>
  ) : app.type === 'script' ? (
    <Pill
      kind="solid"
      className="cardBtn cardBtnMain"
      icon={<Play size={13} />}
      disabled={!writable || busy}
      loading={busy}
      onClick={() => onAction('run')}
    >
      运行一次
    </Pill>
  ) : (
    <Pill
      kind="solid"
      className="cardBtn cardBtnMain"
      icon={<Play size={13} />}
      disabled={!writable || busy}
      loading={busy}
      onClick={() => onAction('start')}
    >
      启动
    </Pill>
  )

  const stateBadgeText = view.kind === 'external' ? '从其他地方打开' : view.kind === 'stopped' ? '未运行' : view.label
  const stateNumberText =
    view.kind === 'running' || view.kind === 'external' ? (app.static ? '内置服务' : formatMemory(app.memMB)) : ''
  const guide = usageGuideFor(app)

  return (
    <article
      className="appCard"
      data-type={app.type}
      data-state={view.kind}
      data-selected={selected || undefined}
      data-write-alert={view.kind === 'write-alert' || undefined}
      onClick={(event) => {
        if ((event.target as HTMLElement).closest('button, a, .atHover')) return
        onOpen()
      }}
    >
      <header className="cardTop">
        <TypeIcon type={app.type} name={app.name} id={app.id} size="lg" icon={app.icon} iconUrl={iconUrl} />
        <div className="cardTitle">
          <button className="appName" onClick={onOpen} title={app.name}>
            {app.name}
          </button>
          <p className="appDesc" title={app.description}>
            {app.description || typeLabel(app.type)}
          </p>
        </div>
        <Dropdown
          trigger={['click']}
          menu={{
            items: [
              { key: 'detail', icon: <ScrollText size={14} />, label: '查看详情' },
              ...(!demo ? [{ key: 'openDir', icon: <Boxes size={14} />, label: '打开软件目录' }] : []),
              ...(!demo && app.type === 'script'
                ? [{ key: 'openOutputs', icon: <FolderOpen size={14} />, label: '打开产出目录' }]
                : []),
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
      <div className="cardMid">
        <div className="cardStateRow">
          <span className="statePill" data-state={view.kind}>
            {view.kind === 'running' ? (
              <span className="breatheDot" aria-hidden="true" />
            ) : view.kind === 'external' ? (
              <ExternalLink size={12} aria-hidden="true" />
            ) : view.kind === 'failed' ? (
              <CircleAlert size={12} aria-hidden="true" />
            ) : view.kind === 'write-alert' ? (
              <AlertTriangle size={12} aria-hidden="true" />
            ) : view.kind === 'idle' ? (
              <Moon size={12} aria-hidden="true" />
            ) : (
              <span className="stateDot" data-tone={view.tone} aria-hidden="true" />
            )}
            <span>{stateBadgeText}</span>
          </span>
          {stateNumberText && <span className="stateNum">{stateNumberText}</span>}
          <span className="typeTag">{typeLabel(app.type)}</span>
          {guide && (
            <p className="cardUsageHint" title={guide}>
              <Info size={12} aria-hidden="true" />
              <span>{guide}</span>
            </p>
          )}
        </div>
      </div>
      <footer className="cardFoot">
        <div className="cardUsage">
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
            <div className="usageMeta">
              <span className="metricText">
                <span>占用空间</span>
                <strong>
                  {size.value} {size.unit}
                </strong>
              </span>
            </div>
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
        <div className="appActions">
          {mainAction}
          {app.type === 'script' ? (
            <Pill
              kind="outline"
              className="cardBtn"
              icon={<FolderOpen size={13} />}
              title="打开脚本产出目录"
              disabled={!writable || busy}
              onClick={() => onMenu('openOutputs')}
            >
              产出
            </Pill>
          ) : app.type === 'portable_exe' ? (
            <Pill
              kind="outline"
              className="cardBtn"
              icon={<FolderOpen size={13} />}
              title="打开软件所在目录"
              disabled={!writable || busy}
              onClick={() => onMenu('openDir')}
            >
              目录
            </Pill>
          ) : (
            <Pill
              kind="outline"
              className="cardBtn"
              icon={<ExternalLink size={13} />}
              title={view.running ? '在新标签页打开网页' : '启动并打开网页'}
              disabled={!writable || busy}
              onClick={() => onMenu('openAndLaunch')}
            >
              打开
            </Pill>
          )}
          <Pill
            kind="outline"
            className="cardBtn cardBtnDanger"
            icon={<Trash2 size={13} />}
            title="安全卸载（支持先备份个人数据）"
            disabled={!writable || busy}
            onClick={() => onMenu('uninstall')}
          >
            卸载
          </Pill>
        </div>
      </footer>
    </article>
  )
}

// 公网演示模式专属的 60 秒体验导览：默认展开，右侧 × 收起；本机真实模式完全不渲染。
function DemoGuideBar({
  totalCount,
  idleApp,
  onInstallTheater,
  onCheckup,
  onEscalation,
  onUninstall,
  onOffice,
  onReset,
}: {
  totalCount: number
  idleApp: AppSummary | null
  onInstallTheater: () => void
  onCheckup: () => void
  onEscalation: () => void
  onUninstall: () => void
  onOffice: () => void
  onReset: () => void
}) {
  const [open, setOpen] = useState(true)
  if (!open) return null
  const floors = Math.max(1, Math.ceil(totalCount / 9))
  return (
    <div className="demoGuide" role="region" aria-label="60 秒体验导览">
      <span className="demoGuideTag">
        公网演示版 · {totalCount} 个实测规模示例（{floors} 层 3D 办公室）
      </span>
      <div className="demoGuideSteps">
        <Pill kind="ghost" onClick={onInstallTheater}>
          ① 体验 AI 装机剧场
        </Pill>
        <Pill kind="ghost" onClick={onCheckup}>
          ② 看体检异常
        </Pill>
        <Pill kind="ghost" onClick={onEscalation}>
          ③ 模拟 AI 越界审批
        </Pill>
        <Pill kind="ghost" disabled={!idleApp} onClick={onUninstall}>
          ④ 体验保数据卸载
        </Pill>
        <Pill kind="ghost" onClick={onOffice}>
          ⑤ 逛双层 3D 办公室
        </Pill>
        <Pill kind="outline" onClick={onReset}>
          重置演示
        </Pill>
      </div>
      <button type="button" className="demoGuideClose" aria-label="收起导览" onClick={() => setOpen(false)}>
        <X size={14} />
      </button>
    </div>
  )
}

const CARD_PAGE_SIZE = 24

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
  const [visibleLimit, setVisibleLimit] = useState(CARD_PAGE_SIZE)
  const scrollHost = useContext(ContentHost)
  const loadMoreRef = useRef<HTMLDivElement>(null)
  const [view, setView] = useState<'cards' | 'office'>(() => (params.get('view') === 'office' ? 'office' : 'cards'))
  const [officeError, setOfficeError] = useState('')
  const [busyId, setBusyId] = useState('')
  const [lastRun, setLastRun] = useState<{
    appId: string
    appName: string
    ok: boolean
    durationMs: number
    exitCode: number | null
    snippet: string
  } | null>(null)
  const [toast, holder] = useToast()
  const writable = can('apps.write')
  const demo = trace.mode === 'demo'
  // 详情抽屉现在是全站的：卡片高亮跟着全站抽屉走，不再靠地址栏参数。
  const selectedId = trace.appDetail?.appId ?? null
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
  const appsChanged = trace.appsChanged
  const seenChanged = useRef(appsChanged)
  useEffect(() => {
    if (!repository) return
    // 抽屉里启停或卸载过软件：这一轮强制重新扫描，卡片状态立刻跟上。
    const fresh = appsChanged !== seenChanged.current
    seenChanged.current = appsChanged
    const controller = new AbortController()
    void load(fresh, controller.signal)
    return () => controller.abort()
  }, [repository, trace.revision, appsChanged, load])
  // 外部深链 /apps?app=xxx 仍然可用：转交给全站详情抽屉，并清掉地址栏参数。
  const linkedId = params.get('app')
  const linkedUninstall = params.get('uninstall') === '1'
  useEffect(() => {
    if (!linkedId) return
    store.openAppDetail(linkedId, { autoUninstall: linkedUninstall })
    const next = new URLSearchParams(params)
    next.delete('app')
    next.delete('uninstall')
    setParams(next, { replace: true })
  }, [linkedId, linkedUninstall, params, setParams, store])
  // 切换本机/演示模式或筛选排序时重置分批展示数量。
  useEffect(() => {
    setApps([])
    setVisibleLimit(CARD_PAGE_SIZE)
  }, [repository])
  useEffect(() => {
    setVisibleLimit(CARD_PAGE_SIZE)
  }, [filter, sort])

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

  useEffect(() => {
    if (view !== 'cards' || visible.length <= visibleLimit) return
    const target = loadMoreRef.current
    if (!target || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleLimit((n) => Math.min(visible.length, n + CARD_PAGE_SIZE))
        }
      },
      { root: scrollHost?.current ?? null, rootMargin: '240px 0px' },
    )
    observer.observe(target)
    return () => observer.disconnect()
  }, [view, visible.length, visibleLimit, scrollHost])

  function open(id: string, uninstall = false) {
    store.openAppDetail(id, { title: apps.find((app) => app.id === id)?.name, autoUninstall: uninstall })
  }
  async function act(action: 'start' | 'stop' | 'run', app: AppSummary) {
    if (!repository) return
    setBusyId(app.id)
    try {
      if (action === 'start') {
        await repository.startApp(app.id)
        const guide = !app.url ? usageGuideFor(app) : ''
        toast('success', guide ? `已启动「${app.name}」：${guide}` : `已启动「${app.name}」`)
      } else if (action === 'stop') {
        await repository.stopApp(app.id)
        toast('success', `已停止「${app.name}」`)
      } else {
        const result = await repository.runOnce(app.id)
        const ok = result.exitCode === 0 && !result.timedOut
        const snippet = result.output.trim().split(/\r?\n/).filter(Boolean).slice(-2).join(' | ')
        setLastRun({
          appId: app.id,
          appName: app.name,
          ok,
          durationMs: result.durationMs,
          exitCode: result.exitCode,
          snippet,
        })
        toast(ok ? 'success' : 'warning', runResultText(app.name, result))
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
    if (key === 'openDir') {
      if (demo) {
        toast('info', `演示模式不访问本地文件夹，已为你打开「${app.name}」详情`)
        return open(app.id)
      }
      return void openDir({ key: 'app', appId: app.id })
    }
    if (key === 'openOutputs') {
      if (demo) {
        toast('info', `演示模式不访问本地文件夹，已为你打开「${app.name}」详情`)
        return open(app.id)
      }
      return void openDir({ key: 'appOutputs', appId: app.id })
    }
    if (key === 'openAndLaunch') {
      if (!repository) return
      const st = resolveAppState(app)
      if (demo) {
        if (!st.running) {
          setBusyId(app.id)
          try {
            await repository.startApp(app.id)
          } finally {
            setBusyId('')
          }
          await load(true)
        }
        toast('info', `演示模式已模拟打开「${app.name}」；Windows 本机版会直接跳转到托管网页`)
        return
      }
      if (st.running && app.url) {
        const win = window.open(app.url, '_blank', 'noopener')
        if (!win) toast('info', `浏览器拦截了弹窗，请前往 ${app.url} 打开`)
        return
      }
      setBusyId(app.id)
      try {
        const res = await repository.startApp(app.id)
        const targetUrl = res.url || app.url
        if (targetUrl) {
          const win = window.open(targetUrl, '_blank', 'noopener')
          toast(
            win ? 'success' : 'info',
            win ? `已启动并打开「${app.name}」` : `已启动「${app.name}」，如未弹窗请点击详情打开`,
          )
        } else {
          toast('success', `已启动「${app.name}」`)
        }
      } catch (error) {
        toast('error', plainText(failureText(error)))
      } finally {
        setBusyId('')
      }
      await load(true)
      return
    }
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
  const viewing =
    sort === 'disk' ? '按磁盘占用排序' : filter === 'all' ? '全部托管' : filter === 'running' ? '运行中' : '需关注'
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
  const filtered = filter !== 'all' || sort !== null
  const subline =
    phase === 'ready'
      ? filtered
        ? `正在看：${viewing} · ${visible.length} 个`
        : `共 ${apps.length} 个软件 · ${summary.running} 个正在运行`
      : phase === 'failed'
        ? '软件列表没有读出来'
        : '正在读取软件列表…'
  return (
    <div className="appsPage stack">
      <PageActions>
        <div className="appsHeaderBar">
          <div className="pageHeadStart">
            <p className="pageSub" role="status">
              {subline}
            </p>
            {phase === 'ready' && filtered && (
              <Pill
                kind="ghost"
                onClick={() => {
                  setFilter('all')
                  setSort(null)
                }}
              >
                显示全部
              </Pill>
            )}
          </div>
          <div className="pageHeadEnd">
            {apps.length > 0 && (
              <Segmented
                value={view}
                onChange={(nextView) => setView(nextView as 'cards' | 'office')}
                options={[
                  { value: 'cards', label: '卡片视图', icon: <LayoutGrid size={14} /> },
                  { value: 'office', label: '3D 办公室', icon: <Box size={14} /> },
                ]}
              />
            )}
            <Pill
              kind="outline"
              icon={<RefreshCw size={13} />}
              loading={phase === 'loading'}
              onClick={() => void load(true)}
            >
              刷新
            </Pill>
          </div>
        </div>
      </PageActions>
      {demo && (
        <DemoGuideBar
          totalCount={apps.length || 339}
          idleApp={idleApp}
          onInstallTheater={() => navigate('/install/demo-sample')}
          onCheckup={() => navigate('/checkup')}
          onEscalation={() => void guideEscalation()}
          onUninstall={() => idleApp && open(idleApp.id, true)}
          onOffice={() => setView('office')}
          onReset={() => {
            if (!repository?.resetDemo) return
            void repository.resetDemo().then(async () => {
              await load(true)
              toast('success', '演示沙盒已恢复初始状态（339 个软件与待确认装机草稿已重置）')
            })
          }}
        />
      )}
      {holder}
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
          {view === 'cards' && lastRun && (
            <div className="scriptRunBanner" data-tone={lastRun.ok ? 'success' : 'warning'} role="status">
              <div className="scriptRunText">
                <strong>
                  「{lastRun.appName}」{lastRun.ok ? '已运行完成' : `运行异常（退出码 ${lastRun.exitCode ?? '未知'}）`}{' '}
                  · 用时 {Math.max(1, Math.round(lastRun.durationMs / 1000))} 秒
                </strong>
                <span>{lastRun.snippet || '本次运行无终端输出，可点击右侧打开产出目录或查看详情日志。'}</span>
              </div>
              <div className="scriptRunActions">
                {!demo && (
                  <Pill
                    kind="solid"
                    icon={<FolderOpen size={13} />}
                    onClick={() => void openDir({ key: 'appOutputs', appId: lastRun.appId })}
                  >
                    打开产出目录
                  </Pill>
                )}
                <Pill kind="outline" onClick={() => open(lastRun.appId)}>
                  查看详情
                </Pill>
                <button
                  type="button"
                  className="appMore"
                  aria-label="关闭运行结果提示"
                  onClick={() => setLastRun(null)}
                >
                  <X size={15} />
                </button>
              </div>
            </div>
          )}
          {view === 'cards' && (
            <OverviewBar summary={summary} filter={filter} sort={sort} onFilter={setFilter} onSort={setSort} />
          )}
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
            <>
              <div className="appGrid">
                {visible.slice(0, visibleLimit).map((app) => (
                  <AppCard
                    key={app.id}
                    app={app}
                    selected={selectedId === app.id}
                    busy={busyId === app.id}
                    writable={writable}
                    demo={demo}
                    iconUrl={repository?.iconUrl({ kind: 'app', id: app.id }) ?? null}
                    onOpen={() => open(app.id)}
                    onAction={(action) => void act(action, app)}
                    onMenu={(key) => void menu(key, app)}
                  />
                ))}
              </div>
              {visible.length > visibleLimit && (
                <div className="appGridMore" ref={loadMoreRef}>
                  <span>
                    下滑自动加载更多（已显示 {Math.min(visibleLimit, visible.length)} / {visible.length} 个）
                  </span>
                  <Pill kind="outline" onClick={() => setVisibleLimit((n) => n + CARD_PAGE_SIZE)}>
                    立即加载 {Math.min(CARD_PAGE_SIZE, visible.length - visibleLimit)} 个
                  </Pill>
                  <Pill kind="ghost" onClick={() => setVisibleLimit(visible.length)}>
                    展开全部
                  </Pill>
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  )
}
