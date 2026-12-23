import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ChevronDown,
  CircleAlert,
  Clock,
  Copy,
  Cpu,
  ExternalLink,
  FolderOpen,
  HardDrive,
  Info,
  Link2,
  Play,
  Square,
  Trash2,
  Unlink,
} from 'lucide-react'
import { Dropdown, Segmented, Status } from '../../components/primitives/ui'
import { RowError } from '../../components/overlays/hint'
import { InlineError, useToast } from '../../components/overlays/feedback-controls'
import { Pill } from '../../components/patterns/kit'
import { copyText } from '../../lib/clipboard'
import { failureText } from '../../services/agenttrace-api'
import { plainText, runResultText } from '../plain'
import { dirOpener } from '../open-dir'
import {
  aiPrompt,
  diskSegments,
  formatBytes,
  formatMemory,
  idleLabel,
  metricSamples,
  typeLabel,
  usageGuideFor,
} from './format'
import { ParamsPanel } from './params-panel'
import { resolveAppState } from './status'
import { TrendChart } from './trend-chart'
import { TypeIcon } from './type-icon'
import { UninstallWizard } from './uninstall-wizard'
import type { Axis } from '../../components/charts/chart-model'
import type { AgentTraceRepository, AppDetail as AppDetailData, AppLogs } from '../../domain/agenttrace'

const MB = 1024 * 1024
const MEMORY_AXIS: Axis = { name: '内存占用', unit: ' MB', precision: 1, domain: [0, 1024] }
const DISK_AXIS: Axis = { name: '进程 I/O 读写速率', unit: ' MB/min', precision: 2, domain: [0, 60] }
const MEMORY_SERIES = [{ id: 'mem', name: '内存占用', color: 0 }]
const DISK_SERIES = [
  { id: 'read', name: '进程 I/O 读取速率', color: 2 },
  { id: 'write', name: '进程 I/O 写入速率', color: 3 },
]

// 软件详情抽屉：顶部名片与异常置顶、3 格核心指标、文件位置、占用明细、参数面板、趋势图、折叠运行日志与安全卸载向导。
export function AppDetail({
  appId,
  repository,
  writable,
  autoUninstall,
  onClose,
  onChanged,
}: {
  appId: string
  repository: AgentTraceRepository
  writable: boolean
  autoUninstall: boolean
  onClose: () => void
  onChanged: () => void
}) {
  const [detail, setDetail] = useState<AppDetailData | null>(null)
  const [logs, setLogs] = useState<AppLogs | null>(null)
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [rowError, setRowError] = useState<unknown>(null)
  const [span, setSpan] = useState<60 | 1440>(60)
  const [uninstallOpen, setUninstallOpen] = useState(autoUninstall)
  const [removed, setRemoved] = useState(false)
  const [lastRun, setLastRun] = useState<{
    ok: boolean
    durationMs: number
    exitCode: number | null
    snippet: string
  } | null>(null)
  const [toast, holder] = useToast()
  const openDir = dirOpener(repository, (kind, text) => toast(kind, text))

  const load = useCallback(
    async (fresh: boolean, signal?: AbortSignal) => {
      setPhase('loading')
      try {
        const [nextDetail, nextLogs] = await Promise.all([
          repository.appDetail(appId, { fresh, hours: 24 }),
          repository.appLogs(appId, 200),
        ])
        if (signal?.aborted) return
        setDetail(nextDetail)
        setLogs(nextLogs)
        setPhase('ready')
        setMessage('')
      } catch (error) {
        if (signal?.aborted) return
        setPhase('failed')
        setMessage(failureText(error, '读取应用详情失败'))
      }
    },
    [repository, appId],
  )
  useEffect(() => {
    const controller = new AbortController()
    void load(false, controller.signal)
    return () => controller.abort()
  }, [load])

  const memorySamples = useMemo(
    () => metricSamples(detail?.metrics ?? [], span, { mem: (point) => point.memMB }),
    [detail, span],
  )
  const diskSamples = useMemo(
    () =>
      metricSamples(detail?.metrics ?? [], span, {
        read: (point) => point.readMBpm,
        write: (point) => point.writeMBpm,
      }),
    [detail, span],
  )

  async function act(action: 'start' | 'stop' | 'run' | 'shortcut' | 'unlink') {
    setBusy(true)
    setRowError(null)
    try {
      if (action === 'start') {
        await repository.startApp(appId)
        const guide = detail && !detail.url ? usageGuideFor(detail) : ''
        toast('success', guide ? `已启动：${guide}` : '已启动')
      } else if (action === 'stop') {
        await repository.stopApp(appId)
        toast('success', '已停止')
      } else if (action === 'run') {
        const result = await repository.runOnce(appId)
        const ok = result.exitCode === 0 && !result.timedOut
        const snippet = result.output.trim().split(/\r?\n/).filter(Boolean).slice(-2).join(' | ')
        setLastRun({ ok, durationMs: result.durationMs, exitCode: result.exitCode, snippet })
        toast(ok ? 'success' : 'warning', runResultText(detail?.name ?? '软件', result))
      } else if (action === 'shortcut') {
        await repository.createShortcut(appId)
        toast('success', '桌面快捷方式已生成')
      } else {
        const result = await repository.removeShortcut(appId)
        toast('info', result.removed ? '桌面上的快捷方式已移除' : '桌面上本来就没有它的快捷方式')
      }
    } catch (error) {
      setRowError(error)
    } finally {
      setBusy(false)
    }
    await load(true)
    onChanged()
  }

  async function copyPrompt() {
    if (!detail) return
    const copied = await copyText(aiPrompt({ id: detail.id, name: detail.name }))
    toast(copied ? 'success' : 'error', copied ? '已复制 AI 排障指令' : '复制没有成功，请手动选中复制')
  }

  if (!detail) {
    return (
      <div className="appDetail">
        {holder}
        {phase === 'failed' ? <InlineError>{plainText(message)}</InlineError> : <p role="status">正在读取软件详情…</p>}
      </div>
    )
  }
  const view = resolveAppState(detail)
  const guide = usageGuideFor(detail)
  const total = Math.max(1, detail.disk.totalBytes)
  const segments = diskSegments(detail.disk)
  const diskLabel =
    `占用空间 ${formatBytes(detail.disk.totalBytes)}：` +
    segments.map((s) => `${s.label} ${formatBytes(s.bytes)}`).join('，')
  const lines = logs?.lines ?? []
  const prominent =
    detail.status === 'error' ||
    view.kind === 'write-alert' ||
    lines.length >= 200 ||
    detail.disk.logBytes > 2 * MB ||
    Boolean(logs?.rotatedExists)
  const primary =
    detail.type === 'script' && detail.status !== 'running' ? (
      <Pill
        kind="solid"
        icon={<Play size={13} />}
        disabled={!writable || busy}
        loading={busy}
        onClick={() => act('run')}
      >
        运行一次
      </Pill>
    ) : detail.status === 'running' ? (
      <Pill
        kind="danger"
        icon={<Square size={12} />}
        disabled={!writable || busy}
        loading={busy}
        onClick={() => act('stop')}
      >
        停止
      </Pill>
    ) : (
      <Pill
        kind="solid"
        icon={<Play size={13} />}
        disabled={!writable || busy}
        loading={busy}
        onClick={() => act('start')}
      >
        启动
      </Pill>
    )

  return (
    <div className="appDetail">
      {holder}
      {phase === 'failed' && <InlineError>{plainText(message)}</InlineError>}

      <section className="detailSection">
        <div className="detailHero" data-type={detail.type}>
          <TypeIcon
            type={detail.type}
            name={detail.name}
            id={detail.id}
            size="lg"
            icon={detail.icon}
            iconUrl={repository.iconUrl({ kind: 'app', id: detail.id })}
          />
          <div className="detailHeroBody">
            <div className="detailHeroMeta">
              <Status tone={view.tone}>{view.label}</Status>
              <span className="typeTag">{typeLabel(detail.type)}</span>
              {detail.version && <span className="paths">v{detail.version}</span>}
              {detail.note && <span className="paths">{plainText(detail.note)}</span>}
            </div>
            {detail.description && <p className="detailDesc">{plainText(detail.description)}</p>}
          </div>
        </div>

        {guide && (
          <div className="detailUsageGuide" role="note">
            <Info size={15} aria-hidden="true" />
            <div>
              <strong>使用方式</strong>
              <span>{guide}</span>
            </div>
          </div>
        )}

        {(detail.status === 'error' || view.kind === 'write-alert') && (
          <div className="detailAlert" data-tone={detail.status === 'error' ? 'error' : 'warning'} role="alert">
            <div className="detailAlertIcon" aria-hidden="true">
              {detail.status === 'error' ? <CircleAlert size={16} /> : <AlertTriangle size={16} />}
            </div>
            <div className="detailAlertBody">
              <strong>{detail.status === 'error' ? '启动出了问题' : '正在大量写入文件'}</strong>
              <p>
                {detail.status === 'error'
                  ? plainText(detail.errorReason || '上次启动没有成功')
                  : `进程 I/O 写入速率 ${detail.writeMBpm ?? 0} MB/min，超出提醒线`}
              </p>
            </div>
            <Pill kind="outline" icon={<Copy size={13} />} onClick={copyPrompt}>
              复制问题给 AI
            </Pill>
          </div>
        )}

        <div className="detailActions">
          {primary}
          {detail.url && (
            <Pill
              kind="outline"
              icon={<ExternalLink size={13} />}
              onClick={() => window.open(detail.url!, '_blank', 'noopener')}
            >
              打开网页
            </Pill>
          )}
          {detail.type === 'script' && repository.openDirectory && (
            <Pill
              kind="outline"
              icon={<FolderOpen size={13} />}
              onClick={() => void openDir({ key: 'appOutputs', appId: detail.id })}
            >
              打开产出目录
            </Pill>
          )}
          <Dropdown
            trigger={['click']}
            disabled={!writable || busy}
            menu={{
              items: [
                { key: 'shortcut', icon: <Link2 size={14} />, label: '生成桌面快捷方式' },
                { key: 'unlink', icon: <Unlink size={14} />, label: '移除桌面快捷方式' },
              ],
              onClick: ({ key }) => void act(key as 'shortcut' | 'unlink'),
            }}
          >
            <Pill kind="outline" icon={<Link2 size={13} />} disabled={!writable || busy}>
              快捷方式
              <ChevronDown size={13} aria-hidden="true" />
            </Pill>
          </Dropdown>
          <Pill
            kind="danger-outline"
            icon={<Trash2 size={13} />}
            disabled={!writable || busy}
            onClick={() => setUninstallOpen(true)}
          >
            安全卸载
          </Pill>
        </div>

        {lastRun && (
          <div className="detailRunSummary" data-tone={lastRun.ok ? 'success' : 'warning'} role="status">
            <div className="detailRunText">
              <strong>
                {lastRun.ok ? '上次运行完成' : `运行异常（退出码 ${lastRun.exitCode ?? '未知'}）`} · 用时{' '}
                {Math.max(1, Math.round(lastRun.durationMs / 1000))} 秒
              </strong>
              <span>{lastRun.snippet || '本次运行无终端输出，可点击右侧打开产出目录。'}</span>
            </div>
            {repository.openDirectory && (
              <Pill
                kind="soft"
                icon={<FolderOpen size={13} />}
                onClick={() => void openDir({ key: 'appOutputs', appId: detail.id })}
              >
                打开产出目录
              </Pill>
            )}
          </div>
        )}

        <div className="detailMetrics">
          <div className="detailMetricBox">
            <span className="detailMetricLabel">
              <Cpu size={13} aria-hidden="true" />
              内存占用
            </span>
            <strong>{formatMemory(detail.memMB)}</strong>
          </div>
          <div className="detailMetricBox">
            <span className="detailMetricLabel">
              <HardDrive size={13} aria-hidden="true" />
              磁盘总占用
            </span>
            <strong>{formatBytes(detail.disk.totalBytes)}</strong>
          </div>
          <div className="detailMetricBox">
            <span className="detailMetricLabel">
              <Clock size={13} aria-hidden="true" />
              上次使用
            </span>
            <strong>
              {idleLabel(detail.daysIdle, detail.lastUsedAt)}
              {detail.idle && <Status tone="warning">久未使用</Status>}
            </strong>
          </div>
        </div>

        {detail.type === 'web_service' && (
          <div className="cageRow">
            <span>服务端口</span>
            <strong>
              {detail.ports.length > 0
                ? `${detail.ports[0]}（本机 http://127.0.0.1:${detail.ports[0]}）`
                : '未分配，启动时自动挑选空闲端口'}
            </strong>
          </div>
        )}

        {detail.processes.length > 0 && (
          <div className="cageRow">
            <span>运行中程序</span>
            <strong>
              {detail.processes.map((item) => `${item.name}（运行编号 ${item.pid}，${item.memMB} MB）`).join('、')}
            </strong>
          </div>
        )}
        {rowError !== null && <RowError error={rowError} />}
      </section>

      <section className="detailSection">
        <h3>占用明细</h3>
        <div className="diskBar large" role="img" aria-label={diskLabel}>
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
        <ul className="diskList">
          {segments.map((segment) => (
            <li key={segment.key}>
              <i className={segment.key} />
              <span>{segment.label}</span>
              <strong>{formatBytes(segment.bytes)}</strong>
              <em>{((segment.bytes / total) * 100).toFixed(0)}%</em>
            </li>
          ))}
        </ul>
      </section>

      <ParamsPanel
        appId={appId}
        type={detail.type}
        repository={repository}
        writable={writable}
        running={detail.status === 'running'}
        onSaved={() => void load(true)}
        onChanged={onChanged}
      />

      <section className="detailSection">
        <h3>文件放在哪里</h3>
        <div className="detailFileCard">
          <div className="cageRow">
            <span>所在文件夹</span>
            <strong className="mono">{detail.cage}</strong>
            <Pill kind="outline" icon={<FolderOpen size={13} />} onClick={() => void openDir({ key: 'app', appId })}>
              打开
            </Pill>
          </div>
          {detail.dataDir?.custom === true && (
            <div className="cageRow">
              <span>数据目录</span>
              <strong className="mono">
                {detail.dataDir.path}（{formatBytes(detail.dataDir.bytes)}，默认保留不动）
              </strong>
            </div>
          )}
          <details className="detailSubFolders">
            <summary>查看内部目录结构（程序 / 数据 / 日志）</summary>
            <ul className="isolationList">
              <li>
                <span className="fileLabel">
                  <i className="fileDot" data-seg="program" aria-hidden="true" />
                  <strong>程序与依赖</strong>
                </span>
                <span className="mono">app/ · env/</span>
              </li>
              <li>
                <span className="fileLabel">
                  <i className="fileDot" data-seg="data" aria-hidden="true" />
                  <strong>我的数据与产出</strong>
                </span>
                <span className="mono">data/ · outputs/</span>
              </li>
              <li>
                <span className="fileLabel">
                  <i className="fileDot" data-seg="logs" aria-hidden="true" />
                  <strong>日志</strong>
                </span>
                <span className="mono">logs/</span>
              </li>
            </ul>
          </details>
          {(detail.dataPaths.length > 0 ||
            detail.outputPaths.length > 0 ||
            detail.externalPaths.length > 0 ||
            detail.envKeyNames.length > 0) && (
            <div className="detailFileMeta">
              {(detail.dataPaths.length > 0 || detail.outputPaths.length > 0) && (
                <div className="detailFileMetaRow">
                  <span>数据与产出</span>
                  <ul className="pathChips">
                    {detail.dataPaths.map((path) => (
                      <li key={'data-' + path} className="mono">
                        {path}
                      </li>
                    ))}
                    {detail.outputPaths.map((path) => (
                      <li key={'output-' + path} className="mono">
                        {path}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {detail.externalPaths.length > 0 && (
                <div className="detailFileMetaRow">
                  <span>范围外路径</span>
                  <ul className="pathChips">
                    {detail.externalPaths.map((path) => (
                      <li key={'external-' + path} className="mono outside">
                        {path}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {detail.envKeyNames.length > 0 && (
                <div className="detailFileMetaRow">
                  <span>环境变量名</span>
                  <ul className="pathChips">
                    {detail.envKeyNames.map((name) => (
                      <li key={'env-' + name} className="mono">
                        {name}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      <section className="detailSection">
        <div className="sectionHead">
          <h3>最近的运行情况</h3>
          <Segmented
            value={span}
            onChange={(value) => setSpan(value as 60 | 1440)}
            options={[
              { value: 60, label: '最近 1 小时' },
              { value: 1440, label: '最近 24 小时' },
            ]}
          />
        </div>
        <div className="trendGrid">
          <TrendChart title="内存占用（MB）" axis={MEMORY_AXIS} series={MEMORY_SERIES} samples={memorySamples} />
          <TrendChart title="进程 I/O 读写速率（MB/min）" axis={DISK_AXIS} series={DISK_SERIES} samples={diskSamples} />
        </div>
        <p className="networkNote">对外连接 {detail.network.establishedExternal} 个</p>
      </section>

      <section className="detailSection">
        <details className="detailLogs" open={prominent}>
          <summary>
            <span>运行日志（共 {lines.length} 行）</span>
            <em>{prominent ? '异常时自动展开' : '点击展开查看'}</em>
          </summary>
          <div className="detailLogsBody">
            <div className="detailLogsTools">
              <Pill kind="outline" onClick={() => load(false)}>
                刷新
              </Pill>
              <Pill kind={prominent ? 'soft' : 'outline'} icon={<Copy size={13} />} onClick={copyPrompt}>
                复制 AI 排障指令
              </Pill>
            </div>
            <pre className="logView" tabIndex={0} aria-label={detail.name + ' 的运行日志'}>
              {lines.length ? lines.join('\n') : '还没有日志'}
            </pre>
            {logs?.rotatedExists && <p className="paths">另有 {logs.archives.length} 个历史日志文件</p>}
          </div>
        </details>
      </section>

      {uninstallOpen && (
        <UninstallWizard
          open
          app={detail}
          cage={detail.cage}
          repository={repository}
          onClose={() => {
            setUninstallOpen(false)
            if (removed) onClose()
          }}
          onUninstalled={() => {
            setRemoved(true)
            onChanged()
          }}
        />
      )}
    </div>
  )
}
