import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router'
import { ArrowLeftRight, PackagePlus, RotateCcw, ShieldAlert, Trash2 } from 'lucide-react'
import { Tooltip } from '../../components/primitives/base'
import { Pill, PillStatus } from '../../components/patterns/kit'
import { agentTrace, modeLabel, useTrace } from '../../app/bootstrap/agenttrace'
import './mode-console.css'

// 演示模式说明（最终口径，不得改写）。
export const DEMO_MODE_TEXT =
  '当前为公网体验版，所有软件与操作均为虚拟沙盒，可随意点击体验启停、体检与模拟审批，不会动你本机文件'

const EDGE = 8

// 侧边栏入口：状态点 + 文案，折叠态只留点（文案进 aria-label 与 Tooltip）。
export function ModeEntry() {
  const trace = useTrace()
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLSpanElement>(null)
  const [spot, setSpot] = useState<{ left: number; bottom: number } | null>(null)
  const label = modeLabel(trace.mode)

  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const box = anchor.current?.getBoundingClientRect()
      if (!box) return
      setSpot({
        left: Math.max(EDGE, Math.min(box.left, window.innerWidth - 344)),
        bottom: Math.max(EDGE, window.innerHeight - box.top + EDGE),
      })
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [open])

  return (
    <span className="modeEntryAnchor" ref={anchor}>
      <Tooltip title={label} placement="right" trigger={['hover', 'focus']}>
        <button
          type="button"
          className="modeEntry"
          aria-label={label}
          aria-expanded={open}
          aria-controls="mode-console"
          onClick={() => setOpen((value) => !value)}
        >
          <span className="modeDot" data-mode={trace.mode} aria-hidden="true" />
          <span className="modeEntryText">{label}</span>
        </button>
      </Tooltip>
      {open && <ModeConsole anchor={anchor.current} spot={spot} onClose={() => setOpen(false)} />}
    </span>
  )
}

// 浮窗本体：自建轻量 popover（不复用 hint 的 Floating，避免键盘焦点一进面板就被收起）。
export function ModeConsole({
  anchor,
  spot,
  onClose,
}: {
  anchor: HTMLElement | null
  spot: { left: number; bottom: number } | null
  onClose: () => void
}) {
  const trace = useTrace()
  const navigate = useNavigate()
  const panel = useRef<HTMLDivElement>(null)
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState('')
  const target = trace.mode === 'local' ? 'demo' : 'local'
  const demo = trace.mode === 'demo'

  useEffect(() => {
    panel.current?.focus()
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    const onDown = (event: PointerEvent) => {
      const node = event.target
      if (!(node instanceof Node)) return
      if (anchor?.contains(node) || panel.current?.contains(node)) return
      onClose()
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown)
    }
  }, [anchor, onClose])

  async function run(key: string, action: () => Promise<void>) {
    setBusy(key)
    setMessage('')
    try {
      await action()
    } catch (error) {
      setMessage((error as Error)?.message ?? '操作没有完成，请稍后再试')
    } finally {
      setBusy('')
    }
  }

  async function switchMode() {
    setBusy('switch')
    setMessage('')
    try {
      await agentTrace.select(target)
    } finally {
      setBusy('')
    }
  }

  return createPortal(
    <div data-astra-ui="">
      <div
        id="mode-console"
        ref={panel}
        role="dialog"
        aria-label="模式与演示控制台"
        tabIndex={-1}
        className="atPop modeConsole"
        style={spot ? { left: spot.left, bottom: spot.bottom } : { visibility: 'hidden', left: 0, bottom: 0 }}
      >
        <div className="modeConsoleBody">
          <header className="modeHead">
            <strong>模式与演示控制台</strong>
            <PillStatus tone={demo ? 'warning' : 'success'}>{demo ? '虚拟沙盒' : '本机真实'}</PillStatus>
          </header>

          <div className="modeSwitchCard">
            <div className="modeCurrent">
              <span className="modeDot" data-mode={trace.mode} aria-hidden="true" />
              <span>{modeLabel(trace.mode)}</span>
            </div>
            <Pill
              kind="soft"
              icon={<ArrowLeftRight size={13} />}
              loading={busy === 'switch'}
              onClick={() => void switchMode()}
            >
              {target === 'demo' ? '切到演示' : '切到本机'}
            </Pill>
          </div>

          {trace.reason && (
            <p className="modeHint" role="status">
              {trace.reason}
            </p>
          )}

          {demo ? (
            <section className="modeDemo" aria-label="演示控制台">
              <span className="modeDemoTitle">快捷体验操作</span>
              <p className="modeNote">{DEMO_MODE_TEXT}</p>
              <div className="modeActions">
                <Pill
                  kind="outline"
                  icon={<ShieldAlert size={14} />}
                  loading={busy === 'escalation'}
                  onClick={() => void run('escalation', () => agentTrace.simulate())}
                >
                  模拟 AI 申请越界执行
                </Pill>
                <Pill
                  kind="outline"
                  icon={<Trash2 size={14} />}
                  loading={busy === 'uninstall'}
                  onClick={() =>
                    void run('uninstall', async () => {
                      const repo = agentTrace.getSnapshot().repository
                      if (!repo?.simulateUninstall) throw new Error('当前没有可模拟的卸载申请')
                      await repo.simulateUninstall()
                    })
                  }
                >
                  模拟 AI 申请卸载
                </Pill>
                <Pill
                  kind="outline"
                  icon={<PackagePlus size={14} />}
                  onClick={() => {
                    onClose()
                    void navigate('/install/demo-sample')
                  }}
                >
                  体验 AI 装机全流程
                </Pill>
              </div>
              <div className="modeResetRow">
                <Pill
                  kind="ghost"
                  icon={<RotateCcw size={13} />}
                  loading={busy === 'reset'}
                  onClick={() => void run('reset', () => agentTrace.resetDemo())}
                >
                  重置演示数据
                </Pill>
              </div>
              {message && (
                <p className="modeError" role="alert">
                  {message}
                </p>
              )}
            </section>
          ) : (
            <p className="modeNote">本机模式下的数据与操作都是真实的，模拟按钮已隐藏。</p>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}
