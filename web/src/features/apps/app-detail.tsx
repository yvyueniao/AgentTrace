import { useCallback, useEffect, useMemo, useState } from 'react'
import { Copy, ExternalLink, Link2, RefreshCw, Trash2, Unlink } from 'lucide-react'
import { Button, Segmented, Status } from '../../components/primitives/ui'
import { InlineError, useToast } from '../../components/overlays/feedback-controls'
import { copyText } from '../../lib/clipboard'
import { failureText } from '../../services/agenttrace-api'
import { aiPrompt, formatBytes, formatMemory, idleLabel, metricSamples, statusView, typeLabel } from './format'
import { TrendChart } from './trend-chart'
import { UninstallWizard } from './uninstall-wizard'
import type { Axis } from '../../components/charts/chart-model'
import type { AgentTraceRepository, AppDetail as AppDetailData, AppLogs } from '../../domain/agenttrace'

const MB = 1024 * 1024
const MEMORY_AXIS: Axis = { name: '内存占用', unit: ' MB', precision: 1, domain: [0, 1024] }
const DISK_AXIS: Axis = { name: '磁盘读写速率', unit: ' MB/min', precision: 2, domain: [0, 60] }
const MEMORY_SERIES = [{ id: 'mem', name: '内存占用', color: 0 }]
const DISK_SERIES = [
  { id: 'read', name: '读取速率', color: 2 },
  { id: 'write', name: '写入速率', color: 3 },
]

// 应用详情抽屉：档案与操作、三档隔离、磁盘三段、运行趋势、运行日志，最后是安全卸载向导。
export function AppDetail({
  appId,
  cage,
  repository,
  writable,
  autoUninstall,
  onClose,
  onChanged,
}: {
  appId: string
  cage: string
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
  const [span, setSpan] = useState<60 | 1440>(60)
  const [uninstallOpen, setUninstallOpen] = useState(autoUninstall)
  const [removed, setRemoved] = useState(false)
  const [toast, holder] = useToast()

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
          result.exitCode === 0 ? 'success' : 'warning',
          result.exitCode === 0 ? '运行完成，退出码 0' : `运行结束，退出码 ${result.exitCode ?? '未知'}`,
        )
      } else if (action === 'shortcut') {
        await repository.createShortcut(appId)
        toast('success', '已生成桌面快捷方式')
      } else {
        const result = await repository.removeShortcut(appId)
        toast('info', result.removed ? '已移除桌面快捷方式' : '桌面没有快捷方式')
      }
    } catch (error) {
      toast('error', failureText(error))
    }
    await load(true)
    onChanged()
  }

  async function copyPrompt() {
    if (!detail) return
    const copied = await copyText(aiPrompt({ id: detail.id, name: detail.name }))
    toast(copied ? 'success' : 'error', copied ? '已复制排障指令' : '复制失败，请手动选中复制')
  }

  // 资源管理器只有本机守护进程能打开；演示模式只给一句提示，不造假。
  async function openDir(target: string) {
    if (repository.mode !== 'local' || !repository.openDirectory) {
      toast('info', '演示模式：连接本机守护进程后可打开资源管理器')
      return
    }
    try {
      await repository.openDirectory(target)
    } catch (error) {
      toast('error', failureText(error))
    }
  }

  if (!detail) {
    return (
      <div className="appDetail">
        {holder}
        {phase === 'failed' ? <InlineError>{message}</InlineError> : <p role="status">正在读取应用详情…</p>}
      </div>
    )
  }
  const view = statusView(detail)
  const total = Math.max(1, detail.disk.totalBytes)
  const segments = [
    { key: 'program', label: '程序与依赖', bytes: detail.disk.programBytes },
    { key: 'data', label: '我的数据与产出', bytes: detail.disk.dataBytes },
    { key: 'logs', label: '日志', bytes: detail.disk.logBytes },
  ]
  const diskLabel =
    `磁盘总占用 ${formatBytes(detail.disk.totalBytes)}：` +
    segments.map((s) => `${s.label} ${formatBytes(s.bytes)}`).join('，')
  const lines = logs?.lines ?? []
  const prominent =
    detail.status === 'error' || lines.length >= 200 || detail.disk.logBytes > 2 * MB || Boolean(logs?.rotatedExists)
  const primary =
    detail.type === 'script' && detail.status !== 'running' ? (
      <Button type="primary" disabled={!writable} onClick={() => act('run')}>
        运行一次
      </Button>
    ) : detail.status === 'running' ? (
      <Button danger disabled={!writable} onClick={() => act('stop')}>
        停止
      </Button>
    ) : (
      <Button type="primary" disabled={!writable} onClick={() => act('start')}>
        启动
      </Button>
    )

  return (
    <div className="appDetail">
      {holder}
      {phase === 'failed' && <InlineError>{message}</InlineError>}
      <section className="detailSection">
        <h3>档案与操作</h3>
        <p className="detailDesc">{detail.description || '暂无说明'}</p>
        <div className="detailFacts">
          <div>
            <span>形态</span>
            <strong>{typeLabel(detail.type)}</strong>
          </div>
          <div>
            <span>运行状态</span>
            <strong>
              <Status tone={view.tone}>{view.label}</Status>
              {detail.note ? ` ${detail.note}` : ''}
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
          <div className="wide">
            <span>笼子路径</span>
            <strong className="mono">{cage}</strong>
          </div>
          {detail.errorReason && (
            <div className="wide">
              <span>异常原因</span>
              <strong className="reason">{detail.errorReason}</strong>
            </div>
          )}
          {detail.processes.length > 0 && (
            <div className="wide">
              <span>相关进程</span>
              <strong>
                {detail.processes.map((item) => `${item.name}（pid ${item.pid}，${item.memMB} MB）`).join('、')}
              </strong>
            </div>
          )}
        </div>
        <div className="detailActions">
          {primary}
          {detail.url && (
            <a className="link" href={detail.url} target="_blank" rel="noreferrer">
              打开链接
            </a>
          )}
          <Button icon={<Link2 size={15} />} disabled={!writable} onClick={() => act('shortcut')}>
            生成快捷方式
          </Button>
          <Button icon={<Unlink size={15} />} disabled={!writable} onClick={() => act('unlink')}>
            移除快捷方式
          </Button>
          <Button danger icon={<Trash2 size={15} />} disabled={!writable} onClick={() => setUninstallOpen(true)}>
            安全卸载
          </Button>
        </div>
      </section>

      <section className="detailSection">
        <h3>三档隔离</h3>
        <div className="cageRow">
          <span>笼子目录</span>
          <strong className="mono">{detail.cage}</strong>
          <Button size="small" icon={<ExternalLink size={14} />} onClick={() => void openDir(detail.cage)}>
            打开目录
          </Button>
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
                笼子外 · {path}
              </li>
            ))}
          </ul>
        )}
        {detail.envKeyNames.length > 0 && <p className="paths">.env 变量名：{detail.envKeyNames.join('、')}</p>}
      </section>

      <section className="detailSection">
        <h3>磁盘占用</h3>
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
              <em>{((segment.bytes / total) * 100).toFixed(1)}%</em>
            </li>
          ))}
        </ul>
      </section>

      <section className="detailSection">
        <div className="sectionHead">
          <h3>运行趋势</h3>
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
          <TrendChart title="磁盘读写速率（MB/min）" axis={DISK_AXIS} series={DISK_SERIES} samples={diskSamples} />
        </div>
        <p className="networkNote">对外连接 {detail.network.establishedExternal} · Windows 非管理员不提供单进程网速</p>
      </section>

      <section className="detailSection">
        <div className="sectionHead">
          <h3>运行日志</h3>
          <div className="tools">
            <Button icon={<RefreshCw size={15} />} onClick={() => load(false)}>
              刷新
            </Button>
            <Button type={prominent ? 'primary' : 'default'} icon={<Copy size={15} />} onClick={copyPrompt}>
              复制排障指令
            </Button>
          </div>
        </div>
        <pre className="logView" tabIndex={0} aria-label={detail.name + ' 的运行日志'}>
          {lines.length ? lines.join('\n') : '暂无日志'}
        </pre>
        {logs?.rotatedExists && <p className="paths">另有 {logs.archives.length} 个历史日志文件</p>}
      </section>

      {uninstallOpen && (
        <UninstallWizard
          open
          app={detail}
          cage={cage}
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
