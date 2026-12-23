import { useEffect, useState } from 'react'
import { CheckCircle2, CircleDashed, CircleSlash, Loader2, Power, ShieldCheck, Trash2, XCircle } from 'lucide-react'
import { Checkbox, Modal } from '../../components/primitives/ui'
import { InlineError } from '../../components/overlays/feedback-controls'
import { failureText } from '../../services/agenttrace-api'
import { formatBytes } from './format'
import type { AgentTraceRepository, AppDetail, UninstallProgressEvent, UninstallReceipt } from '../../domain/agenttrace'

const PROGRESS_STEPS: { step: UninstallProgressEvent['step']; label: string }[] = [
  { step: 'stop', label: '停掉进程' },
  { step: 'backup', label: '备份数据' },
  { step: 'shortcut', label: '移除快捷方式' },
  { step: 'recycle', label: '移入回收站' },
  { step: 'externalPaths', label: '处理管理范围之外的路径' },
]

// 卸载进行中的实时进度：每步显示最新一条事件，进行中转圈、已完成绿勾、跳过灰标。
function ProgressView({ events, elapsedSec }: { events: UninstallProgressEvent[]; elapsedSec: number }) {
  const latest = new Map<UninstallProgressEvent['step'], UninstallProgressEvent>()
  for (const event of events) latest.set(event.step, event)
  const finished = PROGRESS_STEPS.filter((item) => {
    const status = latest.get(item.step)?.status
    return status === 'done' || status === 'skipped' || status === 'failed'
  }).length
  const percent = Math.round((finished / PROGRESS_STEPS.length) * 100)
  const lastEvent = events[events.length - 1]
  return (
    <div className="uninstallProgress">
      <div className="uninstallProgressHead" role="status">
        <Loader2 size={16} className="uninstallSpin" aria-hidden="true" />
        <strong>正在安全卸载中，请勿关闭窗口</strong>
        <span className="uninstallElapsed">已耗时 {elapsedSec} 秒</span>
      </div>
      <div className="uninstallProgressBar" aria-hidden="true">
        <i style={{ width: `${Math.max(8, percent)}%` }} />
      </div>
      <ol className="wizardSteps uninstallProgressSteps">
        {PROGRESS_STEPS.map((item) => {
          const event = latest.get(item.step)
          const status = event?.status ?? 'pending'
          return (
            <li key={item.step} data-status={status} aria-current={status === 'running' ? 'step' : undefined}>
              <span className="wizardStepIcon" aria-hidden="true">
                {status === 'running' ? (
                  <Loader2 size={16} className="uninstallSpin" />
                ) : status === 'done' ? (
                  <CheckCircle2 size={16} />
                ) : status === 'skipped' ? (
                  <CircleSlash size={16} />
                ) : status === 'failed' ? (
                  <XCircle size={16} />
                ) : (
                  <CircleDashed size={16} />
                )}
              </span>
              <div className="wizardStepBody">
                <strong>{item.label}</strong>
                <p>{event?.message ?? '等待执行'}</p>
              </div>
            </li>
          )
        })}
      </ol>
      <p className="uninstallProgressFoot">{lastEvent?.message ?? '正在准备卸载…'}</p>
      <p className="uninstallProgressWarn">正在安全卸载中，请勿关闭窗口</p>
    </div>
  )
}

function ReceiptView({ receipt }: { receipt: UninstallReceipt }) {
  const stop = receipt.steps.find((step) => step.step === 'stop')
  const backup = receipt.steps.find((step) => step.step === 'backup')
  const shortcut = receipt.steps.find((step) => step.step === 'shortcut')
  const recycle = receipt.steps.find((step) => step.step === 'recycle')
  const customDataDir = receipt.steps.find((step) => step.step === 'customDataDir')
  return (
    <ol className="wizardSteps done">
      <li>
        <span className="wizardStepIcon" aria-hidden="true">
          <CheckCircle2 size={16} />
        </span>
        <div className="wizardStepBody">
          <strong>停掉进程</strong>
          <p>
            {stop?.stoppedPids?.length
              ? `已停止 ${stop.stoppedPids.length} 个进程（运行编号 ${stop.stoppedPids.join('、')}），还剩 ${stop.remaining?.length ?? 0} 个`
              : '没有进程需要停止'}
          </p>
        </div>
      </li>
      <li>
        <span className="wizardStepIcon" aria-hidden="true">
          <CheckCircle2 size={16} />
        </span>
        <div className="wizardStepBody">
          <strong>备份数据</strong>
          <p>
            {backup?.skipped
              ? '已跳过备份'
              : `已备份到 ${backup?.target ?? '备份目录'}（${formatBytes(backup?.totalBytes ?? 0)}）`}
            {backup?.failures?.length ? `，有 ${backup.failures.length} 项没有备份成功，请核对` : ''}
          </p>
        </div>
      </li>
      <li>
        <span className="wizardStepIcon" aria-hidden="true">
          <CheckCircle2 size={16} />
        </span>
        <div className="wizardStepBody">
          <strong>移入回收站</strong>
          <p>
            {recycle?.recycled ? '软件文件夹已移入回收站，需要时可以还原' : '没能移入回收站，请手动处理'}
            {shortcut?.removed ? '；快捷方式已移除' : '；桌面上没有它的快捷方式'}
          </p>
        </div>
      </li>
      {customDataDir && (
        <li>
          <span className="wizardStepIcon" aria-hidden="true">
            <CheckCircle2 size={16} />
          </span>
          <div className="wizardStepBody">
            <strong>保留笼外数据</strong>
            <p>你的数据位于 {customDataDir.path}，默认完整保留不动</p>
          </div>
        </li>
      )}
      {receipt.externalPaths.length > 0 && (
        <li>
          <span className="wizardStepIcon" aria-hidden="true">
            <CheckCircle2 size={16} />
          </span>
          <div className="wizardStepBody">
            <strong>管理范围之外的路径</strong>
            <p>
              {receipt.externalPaths
                .map(
                  (item) =>
                    `${item.path}：${item.requested ? (item.removed ? '已移入回收站' : '删除失败') : '保留未动'}`,
                )
                .join('；')}
            </p>
          </div>
        </li>
      )}
    </ol>
  )
}

// 安全卸载向导：先说清要停什么、备什么，再把笼子移入回收站，最后给三步回执。
export function UninstallWizard({
  open,
  app,
  cage,
  repository,
  onClose,
  onUninstalled,
}: {
  open: boolean
  app: AppDetail
  cage: string
  repository: AgentTraceRepository
  onClose: () => void
  onUninstalled: () => void
}) {
  const [keepData, setKeepData] = useState(true)
  const [external, setExternal] = useState<string[]>([])
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')
  const [receipt, setReceipt] = useState<UninstallReceipt | null>(null)
  const [progress, setProgress] = useState<UninstallProgressEvent[]>([])
  const [elapsedSec, setElapsedSec] = useState(0)

  // 弹窗打开期间就建好订阅：连接提前就绪，避免漏掉首条 stop:running 事件；只收当前软件的事件，关闭后释放。
  useEffect(() => {
    if (!open) return
    return repository.subscribe((event) => {
      if (event.type !== 'uninstall_progress') return
      const payload = event.payload as UninstallProgressEvent | null
      if (!payload || payload.appId !== app.id) return
      setProgress((current) => [...current, payload])
    })
  }, [repository, app.id, open])

  useEffect(() => {
    if (!running) return
    const startedAt = Date.now()
    setElapsedSec(0)
    const timer = window.setInterval(() => setElapsedSec(Math.floor((Date.now() - startedAt) / 1000)), 1000)
    return () => window.clearInterval(timer)
  }, [running])

  async function confirm() {
    setRunning(true)
    setError('')
    setProgress([])
    try {
      const result = await repository.uninstall(app.id, { keepData, deleteExternalPaths: external })
      // 切到回执视图：临时进度状态不再需要，直接清掉。
      setProgress([])
      setElapsedSec(0)
      setReceipt(result)
      onUninstalled()
    } catch (failure) {
      setError(failureText(failure, '卸载失败，软件保持原样'))
    } finally {
      setRunning(false)
    }
  }
  function close() {
    if (running) return
    setReceipt(null)
    setError('')
    setProgress([])
    setElapsedSec(0)
    onClose()
  }
  function toggle(path: string, checked: boolean) {
    setExternal((current) => (checked ? [...current, path] : current.filter((item) => item !== path)))
  }
  return (
    <Modal
      open={open}
      centered
      destroyOnHidden
      interaction={running ? 'busy' : 'edit'}
      width="min(640px, 100vw - 24px)"
      title={receipt ? `「${app.name}」已卸载` : `安全卸载「${app.name}」`}
      okText={receipt ? '完成' : '移入回收站并卸载'}
      cancelText="取消"
      okButtonProps={{ danger: !receipt, loading: running }}
      cancelButtonProps={{ disabled: running, hidden: !!receipt }}
      onOk={receipt ? close : confirm}
      onCancel={close}
    >
      <div className="uninstallWizard" data-astra-page="/apps">
        {receipt ? (
          <ReceiptView receipt={receipt} />
        ) : running ? (
          <ProgressView events={progress} elapsedSec={elapsedSec} />
        ) : (
          <>
            <ol className="wizardSteps">
              <li data-step="stop">
                <span className="wizardStepIcon" aria-hidden="true">
                  <Power size={16} />
                </span>
                <div className="wizardStepBody">
                  <strong>① 关闭运行中的程序</strong>
                  <p>
                    {app.processes.length
                      ? `${app.processes.map((item) => `${item.name}（运行编号 ${item.pid}）`).join('、')} 会被停止`
                      : '现在没有程序在运行，文件不会被改动'}
                  </p>
                </div>
              </li>
              <li data-step="backup">
                <span className="wizardStepIcon" aria-hidden="true">
                  <ShieldCheck size={16} />
                </span>
                <div className="wizardStepBody">
                  <strong>② 保留我的数据与产出（共 {formatBytes(app.disk.dataBytes)}）</strong>
                  <Checkbox checked={keepData} onChange={(event) => setKeepData(event.target.checked)}>
                    先把我的数据与产出额外备份到备份目录（推荐）
                  </Checkbox>
                  <p>整个软件文件夹都会进回收站，勾选后会在备份目录额外多留一份。</p>
                  {app.dataDir?.custom === true && (
                    <p>
                      自定义数据目录 {app.dataDir.path}（{formatBytes(app.dataDir.bytes)}
                      ）位于软件文件夹之外，卸载时不会触碰，完整保留不动。
                    </p>
                  )}
                </div>
              </li>
              <li data-step="recycle">
                <span className="wizardStepIcon" aria-hidden="true">
                  <Trash2 size={16} />
                </span>
                <div className="wizardStepBody">
                  <strong>③ 移入 Windows 回收站</strong>
                  <p>软件文件夹 {cage} 会移入回收站，需要时可以还原；桌面快捷方式一并移除。</p>
                </div>
              </li>
            </ol>
            {app.externalPaths.length > 0 && (
              <fieldset className="externalPaths">
                <legend>管理范围之外的路径（默认不动）</legend>
                {app.externalPaths.map((path) => {
                  const info = app.disk.externalPaths.find((item) => item.path === path)
                  return (
                    <Checkbox
                      key={path}
                      checked={external.includes(path)}
                      onChange={(event) => toggle(path, event.target.checked)}
                    >
                      {path}
                      {info ? `（${formatBytes(info.bytes)}）` : ''}
                    </Checkbox>
                  )
                })}
              </fieldset>
            )}
            {error && <InlineError>{error}</InlineError>}
          </>
        )}
      </div>
    </Modal>
  )
}
