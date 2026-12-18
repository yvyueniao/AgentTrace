import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import './hint.css'

type Side = 'top' | 'bottom'

// 同一时刻只允许一个浮层：新开一个会先收起上一个。
let closeCurrent: (() => void) | null = null
const ENTER_DELAY = 180
const LEAVE_DELAY = 80
const GAP = 10
const EDGE = 8

// 轻量浮层：悬停 180ms 后出现、离开即淡出，键盘聚焦同样展开，Esc 与点空白收起，贴边自动翻转。
function Floating({
  trigger,
  content,
  label,
  placement = 'top',
}: {
  trigger: ReactNode
  content: (close: () => void) => ReactNode
  label: string
  placement?: Side
}) {
  const [open, setOpen] = useState(false)
  const [side, setSide] = useState<Side>(placement)
  const [spot, setSpot] = useState<{ left: number; top: number } | null>(null)
  const anchor = useRef<HTMLSpanElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const timer = useRef<number | undefined>(undefined)
  const id = useId()

  const close = useCallback(() => {
    window.clearTimeout(timer.current)
    setOpen(false)
    if (closeCurrent === close) closeCurrent = null
  }, [])
  const openNow = useCallback(() => {
    window.clearTimeout(timer.current)
    closeCurrent?.()
    closeCurrent = close
    setOpen(true)
  }, [close])
  const schedule = (run: () => void, delay: number) => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(run, delay)
  }

  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const box = anchor.current?.getBoundingClientRect()
      const node = panel.current
      if (!box || !node) return
      const below = placement === 'bottom' || box.top - GAP - node.offsetHeight < EDGE
      const next: Side = below ? 'bottom' : 'top'
      const left = Math.min(
        Math.max(EDGE, box.left + box.width / 2 - node.offsetWidth / 2),
        window.innerWidth - node.offsetWidth - EDGE,
      )
      setSide(next)
      setSpot({ left, top: next === 'top' ? box.top - GAP - node.offsetHeight : box.bottom + GAP })
    }
    place()
    window.addEventListener('resize', place)
    document.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      document.removeEventListener('scroll', place, true)
    }
  }, [open, placement])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }
    const onDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (anchor.current?.contains(target) || panel.current?.contains(target)) return
      close()
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown)
    }
  }, [open, close])

  useEffect(() => () => window.clearTimeout(timer.current), [])

  return (
    <>
      <span
        ref={anchor}
        className="atAnchor"
        aria-label={label}
        aria-describedby={open ? id : undefined}
        aria-expanded={open}
        onMouseEnter={() => schedule(openNow, ENTER_DELAY)}
        onMouseLeave={() => schedule(close, LEAVE_DELAY)}
        onFocus={openNow}
        onBlur={close}
        // 点按只负责展开（触屏没有悬停）；收起交给移开、Esc 与点空白。
        onClick={() => {
          window.clearTimeout(timer.current)
          if (!open) openNow()
        }}
      >
        {trigger}
      </span>
      {open &&
        createPortal(
          <div data-astra-ui="">
            <div
              ref={panel}
              id={id}
              role="tooltip"
              className={'atPop atPop--' + side}
              style={spot ? { left: spot.left, top: spot.top } : { visibility: 'hidden', left: 0, top: 0 }}
              onMouseEnter={() => window.clearTimeout(timer.current)}
              onMouseLeave={() => schedule(close, LEAVE_DELAY)}
            >
              {content(close)}
            </div>
          </div>,
          document.body,
        )}
    </>
  )
}

// 「?」问号浮层：一句标题 + 2–4 条要点 + 至多 1 个动作。
export function Hint({
  title,
  points,
  action,
  label = '查看说明',
}: {
  title: string
  points?: string[]
  action?: (close: () => void) => ReactNode
  label?: string
}) {
  return (
    <Floating
      label={label}
      trigger={
        <button type="button" className="atHint">
          ?
        </button>
      }
      content={(close) => (
        <div className="atPopBody">
          <strong>{title}</strong>
          {points && points.length > 0 && (
            <ul>
              {points.map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ul>
          )}
          {action && <div className="atPopAction">{action(close)}</div>}
        </div>
      )}
    />
  )
}

// 数据悬浮卡：挂在触发元素上，不跟随光标。
export function HoverCard({
  children,
  content,
  label,
}: {
  children: ReactNode
  content: ReactNode | ((close: () => void) => ReactNode)
  label: string
}) {
  return (
    <Floating
      label={label}
      trigger={
        <span className="atHover" tabIndex={0}>
          {children}
        </span>
      }
      content={(close) => (typeof content === 'function' ? content(close) : content)}
    />
  )
}

// 「详情」浮层：表面只留人话，技术原码与时间收在这里，可一键复制。
export function ErrorDetail({ text, code, onCopy }: { text: string; code?: string; onCopy?: () => void }) {
  return (
    <Floating
      placement="bottom"
      label="查看详情"
      trigger={
        <button type="button" className="atLink">
          详情
        </button>
      }
      content={(close) => (
        <div className="atPopBody">
          <strong>技术细节</strong>
          <p>{text}</p>
          {code && (
            <dl className="atPopFacts">
              <dt>原码</dt>
              <dd className="atMono">{code}</dd>
              <dt>时间</dt>
              <dd>{new Date().toLocaleTimeString()}</dd>
            </dl>
          )}
          {onCopy && (
            <div className="atPopAction">
              <button
                type="button"
                className="atLink"
                onClick={() => {
                  onCopy()
                  close()
                }}
              >
                复制
              </button>
            </div>
          )}
        </div>
      )}
    />
  )
}

// 把接口错误拆成「表面一句人话 + 详情里的原码」。
export function errorParts(error: unknown): { text: string; code?: string } {
  const value = error as { message?: string; code?: string } | null
  return { text: value?.message ?? '操作没有完成，请稍后再试', code: value?.code }
}

// 就地展开的一句人话错误 + 可选「详情」。
export function RowError({ error, onCopy }: { error: unknown; onCopy?: () => void }) {
  const { text, code } = errorParts(error)
  return (
    <span className="atRowError" role="alert">
      <span>{text}</span>
      {code && <ErrorDetail text={text} code={code} onCopy={onCopy} />}
    </span>
  )
}
