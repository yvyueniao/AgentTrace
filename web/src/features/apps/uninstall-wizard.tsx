import { useState } from 'react'
import { Checkbox, Modal } from '../../components/primitives/ui'
import { InlineError } from '../../components/overlays/feedback-controls'
import { failureText } from '../../services/agenttrace-api'
import { formatBytes } from './format'
import type { AgentTraceRepository, AppDetail, UninstallReceipt } from '../../domain/agenttrace'

function ReceiptView({ receipt }: { receipt: UninstallReceipt }) {
  const stop = receipt.steps.find((step) => step.step === 'stop')
  const backup = receipt.steps.find((step) => step.step === 'backup')
  const shortcut = receipt.steps.find((step) => step.step === 'shortcut')
  const recycle = receipt.steps.find((step) => step.step === 'recycle')
  return (
    <ol className="wizardSteps done">
      <li>
        <strong>第一步：停掉相关进程</strong>
        <p>
          {stop?.stoppedPids?.length
            ? `已停止 ${stop.stoppedPids.length} 个进程（pid ${stop.stoppedPids.join('、')}），剩余关联进程 ${stop.remaining?.length ?? 0} 个。`
            : '没有需要停止的进程。'}
        </p>
      </li>
      <li>
        <strong>第二步：备份我的数据与产出</strong>
        <p>
          {backup?.skipped
            ? '按你的选择跳过了备份。'
            : `已备份到 ${backup?.target ?? 'backups/'}（${formatBytes(backup?.totalBytes ?? 0)}，共 ${backup?.entries?.length ?? 0} 项）。`}
          {backup?.failures?.length ? `有 ${backup.failures.length} 项备份失败，请到备份目录核对。` : ''}
        </p>
      </li>
      <li>
        <strong>第三步：移入回收站</strong>
        <p>
          {recycle?.recycled
            ? `笼子 ${recycle.cage} 已移入 Windows 回收站，需要时可以在回收站还原。`
            : '笼子移入回收站失败，请手动处理。'}
          桌面托管快捷方式{shortcut?.removed ? '已一并移除。' : '本来就不存在。'}
        </p>
      </li>
      {receipt.externalPaths.length > 0 && (
        <li>
          <strong>笼子外登记的路径</strong>
          <p>
            {receipt.externalPaths
              .map(
                (item) => `${item.path}：${item.requested ? (item.removed ? '已移入回收站' : '删除失败') : '保留未动'}`,
              )
              .join('；')}
          </p>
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

  async function confirm() {
    setRunning(true)
    setError('')
    try {
      const result = await repository.uninstall(app.id, { keepData, deleteExternalPaths: external })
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
      okText={receipt ? '完成' : '确认卸载'}
      cancelText="取消"
      okButtonProps={{ danger: !receipt, loading: running }}
      cancelButtonProps={{ disabled: running, hidden: !!receipt }}
      onOk={receipt ? close : confirm}
      onCancel={close}
    >
      <div className="uninstallWizard" data-astra-page="/apps">
        {receipt ? (
          <ReceiptView receipt={receipt} />
        ) : (
          <>
            <ol className="wizardSteps">
              <li>
                <strong>第一步：停掉相关进程</strong>
                <p>
                  {app.processes.length
                    ? `${app.processes.map((item) => `${item.name}（pid ${item.pid}）`).join('、')} 会被停止。`
                    : '当前没有正在运行的进程，无需停止。'}
                </p>
              </li>
              <li>
                <strong>第二步：备份我的数据与产出</strong>
                <Checkbox checked={keepData} onChange={(event) => setKeepData(event.target.checked)}>
                  先备份我的数据与产出到 backups/（推荐，默认勾选）
                </Checkbox>
              </li>
              <li>
                <strong>第三步：移入回收站</strong>
                <p>整个笼子目录 {cage} 会移入 Windows 回收站，需要时可以在回收站还原；桌面托管快捷方式一并移除。</p>
              </li>
            </ol>
            {app.externalPaths.length > 0 && (
              <fieldset className="externalPaths">
                <legend>笼子外登记的路径（默认不动，只有你勾选才会一起移入回收站）</legend>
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
