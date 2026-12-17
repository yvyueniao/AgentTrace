import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { CloudOff, Inbox, SearchX, X } from 'lucide-react'
import { message } from '../primitives/ui'
import './feedback-controls.css'

export type ToastKind = 'success' | 'info' | 'warning' | 'error' | 'loading'
type Toast = { kind: ToastKind; content: ReactNode }

// The message holder owns the portal. The countdown also pauses for keyboard focus and hidden tabs.
function ToastContent({ kind, close, content }: Toast & { close: () => void }) {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const notice = ref.current?.closest('.astraToast') ?? ref.current
    if (!notice || kind === 'error' || kind === 'loading') return
    let left = kind === 'warning' ? 6000 : 3000
    let start = 0
    let timeout: number | undefined
    function sync() {
      if (timeout !== undefined) {
        window.clearTimeout(timeout)
        left -= performance.now() - start
        timeout = undefined
      }
      if (document.hidden || notice?.matches(':hover, :focus-within')) return
      start = performance.now()
      timeout = window.setTimeout(close, Math.max(0, left))
    }
    const events = ['mouseenter', 'mouseleave', 'focusin', 'focusout']
    events.forEach((event) => notice.addEventListener(event, sync))
    document.addEventListener('visibilitychange', sync)
    sync()
    return () => {
      window.clearTimeout(timeout)
      events.forEach((event) => notice.removeEventListener(event, sync))
      document.removeEventListener('visibilitychange', sync)
    }
  }, [kind, close])
  return (
    <span ref={ref} className="toastContent">
      <span role={kind === 'error' ? 'alert' : 'status'}>{content}</span>
      <button type="button" aria-label="关闭消息" onClick={close}>
        <X size={15} />
      </button>
    </span>
  )
}

// Each holder owns one notice. A late async result must not replace a newer notice.
export function useToast() {
  const [api, holder] = message.useMessage({ maxCount: 1 })
  const sequence = useRef(0)
  useEffect(
    () => () => {
      sequence.current++
    },
    [],
  )
  const toast = useMemo(() => {
    function show(kind: ToastKind, content: ReactNode) {
      const id = ++sequence.current
      function close() {
        if (sequence.current !== id) return
        sequence.current++
        api.destroy('notice')
      }
      api.open({
        key: 'notice',
        className: 'astraToast',
        duration: 0,
        type: kind,
        content: <ToastContent key={id} kind={kind} content={content} close={close} />,
      })
      return {
        close,
        finish(result: Exclude<ToastKind, 'loading'>, text: ReactNode) {
          if (sequence.current !== id) return false
          show(result, text)
          return true
        },
      }
    }
    return show
  }, [api])
  return [toast, holder] as const
}

export function InlineError({ children }: { children: ReactNode }) {
  return (
    <div className="inlineError" role="alert">
      {children}
    </div>
  )
}

const icons = { empty: Inbox, filtered: SearchX, error: CloudOff }
export function EmptyState({
  kind = 'empty',
  title,
  description,
  action,
  className = '',
}: {
  kind?: keyof typeof icons
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  className?: string
}) {
  const Icon = icons[kind]
  return (
    <div className={'emptyState ' + className} role={kind === 'error' ? 'alert' : 'status'}>
      <Icon size={30} strokeWidth={1.5} aria-hidden />
      <strong>{title}</strong>
      {description && <p>{description}</p>}
      {action}
    </div>
  )
}
