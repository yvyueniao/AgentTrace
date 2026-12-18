import { useCallback, useEffect, useMemo, useState } from 'react'
import { Copy, FolderOpen, Link2, Trash2, Unlink } from 'lucide-react'
import { Segmented, Status } from '../../components/primitives/ui'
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
} from './format'
import { ParamsPanel } from './params-panel'
import { resolveAppState } from './status'
import { TrendChart } from './trend-chart'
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

// 软件详情抽屉：名称与形态、状态与内存、占用明细、所在目录、快捷方式、运行记录，最后是安全卸载向导。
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
        toast('success', '已启动')
      } else if (action === 'stop') {
        await repository.stopApp(appId)
        toast('success', '已停止')
      } else if (action === 'run') {
        const result = await repository.runOnce(appId)
        toast(
          result.exitCode === 0 && !result.timedOut ? 'success' : 'warning',
          runResultText(detail?.name ?? '软件', result),
        )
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
  const total = Math.max(1, detail.disk.totalBytes)
  const segments = diskSegments(detail.disk)
  const diskLabel =
    `占用空间 ${formatBytes(detail.disk.totalBytes)}：` +
    segments.map((s) => `${s.label} ${formatBytes(s.bytes)}`).join('，')
  const lines = logs?.lines ?? []
  const prominent =
    detail.status === 'error' || lines.length >= 200 || detail.disk.logBytes > 2 * MB || Boolean(logs?.rotatedExists)
  const primary =
    detail.type === 'script' && detail.status !== 'running' ? (
      <Pill kind="soft" disabled={!writable || busy} loading={busy} onClick={() => act('run')}>
        运行一次
      </Pill>
    ) : detail.status === 'running' ? (
      <Pill kind="danger" disabled={!writable || busy} loading={busy} onClick={() => act('stop')}>
        停止
      </Pill>
    ) : (
      <Pill kind="soft" disabled={!writable || busy} loading={busy} onClick={() => act('start')}>
        启动
      </Pill>
    )

  return (
    <div className="appDetail">
      {holder}
      {phase === 'failed' && <InlineError>{plainText(message)}</InlineError>}
      <section className="detailSection">
        <h3>基本信息</h3>
        {detail.description && <p className="detailDesc">{plainText(detail.description)}</p>}
        <div className="detailFacts">
          <div>
            <span>形态</span>
            <strong>{typeLabel(detail.type)}</strong>
          </div>
          <div>
            <span>运行状态</span>
            <strong>
              <Status tone={view.tone}>{view.label}</Status>
              {detail.note ? ` ${plainText(detail.note)}` : ''}
            </strong>
          </div>
          <div>
            <span>内存占用</span>
            <strong>{formatMemory(detail.memMB)}</strong>
          </div>
          <div>
            <span>上次使用</span>
            <strong>
              {idleLabel(detail.daysIdle, detail.lastUsedAt)}
              {detail.idle && <Status tone="warning">久未使用</Status>}
            </strong>
          </div>
          {detail.version && (
            <div>
              <span>版本</span>
              <strong>{detail.version}</strong>
            </div>
          )}
          {detail.errorReason && (
            <div className="wide">
              <span>出了什么问题</span>
              <strong className="reason">{plainText(detail.errorReason)}</strong>
            </div>
          )}
          {detail.processes.length > 0 && (
            <div className="wide">
              <span>正在运行的相关程序</span>
              <strong>
                {detail.processes.map((item) => `${item.name}（运行编号 ${item.pid}，${item.memMB} MB）`).join('、')}
              </strong>
            </div>
          )}
        </div>
        <div className="detailActions">
          {primary}
          {detail.url && (
            <a className="link" href={detail.url} target="_blank" rel="noreferrer">
              打开网页
            </a>
          )}
          <Pill kind="outline" icon={<Link2 size={13} />} disabled={!writable || busy} onClick={() => act('shortcut')}>
            生成快捷方式
          </Pill>
          <Pill kind="ghost" icon={<Unlink size={13} />} disabled={!writable || busy} onClick={() => act('unlink')}>
            移除快捷方式
          </Pill>
          <Pill
            kind="danger"
            icon={<Trash2 size={13} />}
            disabled={!writable || busy}
            onClick={() => setUninstallOpen(true)}
          >
            安全卸载
          </Pill>
        </div>
        {rowError !== null && <RowError error={rowError} />}
      </section>

      <section className="detailSection">
        <h3>文件放在哪里</h3>
        <div className="cageRow">
          <span>所在文件夹</span>
          <strong className="mono">{detail.cage}</strong>
          <Pill kind="outline" icon={<FolderOpen size={13} />} onClick={() => void openDir({ key: 'app', appId })}>
            打开
          </Pill>
        </div>
        <ul className="isolationList">
          <li>
            <strong>程序与依赖</strong>
            <span className="mono">app/ · env/</span>
          </li>
          <li>
            <strong>我的数据与产出</strong>
            <span className="mono">data/ · outputs/</span>
          </li>
          <li>
            <strong>日志</strong>
            <span className="mono">logs/</span>
          </li>
        </ul>
        {(detail.dataPaths.length > 0 || detail.outputPaths.length > 0 || detail.externalPaths.length > 0) && (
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
            {detail.externalPaths.map((path) => (
              <li key={'external-' + path} className="mono outside">
                管理范围之外 · {path}
              </li>
            ))}
          </ul>
        )}
        {detail.envKeyNames.length > 0 && (
          <p className="paths">用到的环境变量（只显示名称）：{detail.envKeyNames.join('、')}</p>
        )}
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
        <div className="sectionHead">
          <h3>运行日志</h3>
          <div className="tools">
            <Pill kind="outline" onClick={() => load(false)}>
              刷新
            </Pill>
            <Pill kind={prominent ? 'soft' : 'outline'} icon={<Copy size={13} />} onClick={copyPrompt}>
              复制 AI 排障指令
            </Pill>
          </div>
        </div>
        <pre className="logView" tabIndex={0} aria-label={detail.name + ' 的运行日志'}>
          {lines.length ? lines.join('\n') : '还没有日志'}
        </pre>
        {logs?.rotatedExists && <p className="paths">另有 {logs.archives.length} 个历史日志文件</p>}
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
