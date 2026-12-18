import { useEffect, useState, type ComponentProps, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { Button } from '../primitives/ui'
import './kit.css'

export type PillVariant = 'solid' | 'soft' | 'outline' | 'ghost' | 'danger' | 'danger-outline'
type PillProps = ComponentProps<typeof Button> & {
  kind?: PillVariant
  // 演示模式等场景：外观置灰但仍可点击，点击后由调用方给一句温和提示。
  inactive?: boolean
}

// 胶囊按钮三档：柔底主操作 / 描边次操作 / 幽灵；danger 是「停止」用的柔底红。
export function Pill({ kind = 'outline', inactive = false, className = '', ...props }: PillProps) {
  const { disabled } = props
  return (
    <Button
      {...props}
      disabled={disabled}
      aria-disabled={inactive || undefined}
      className={'atPill atPill--' + kind + (inactive ? ' atPill--inactive' : '') + (className ? ' ' + className : '')}
    />
  )
}

export type PillOption = { value: string; label: string }
export type PillGroup = { label: string; options: PillOption[] }

// 自适应宽度的胶囊下拉：原生 select 自绘箭头，宽度贴内容。
export function PillSelect({
  value,
  onChange,
  options = [],
  groups = [],
  ariaLabel,
  id,
  disabled = false,
}: {
  value: string
  onChange: (value: string) => void
  options?: PillOption[]
  groups?: PillGroup[]
  ariaLabel: string
  id?: string
  disabled?: boolean
}) {
  return (
    <span className={'atSelect' + (disabled ? ' isDisabled' : '')}>
      <select
        id={id}
        aria-label={ariaLabel}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
        {groups.map((group) => (
          <optgroup key={group.label} label={group.label}>
            {group.options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <span className="atSelectArrow" aria-hidden="true">
        <ChevronDown size={11} strokeWidth={1.6} />
      </span>
    </span>
  )
}

// 行尾微反馈徽标：出现后停留片刻再淡出。
export function Flash({ token, children, ms = 1600 }: { token: number; children: string; ms?: number }) {
  const [stage, setStage] = useState<'hidden' | 'shown' | 'fading'>('hidden')
  useEffect(() => {
    if (token === 0) {
      setStage('hidden')
      return
    }
    setStage('shown')
    const fade = window.setTimeout(() => setStage('fading'), ms)
    const hide = window.setTimeout(() => setStage('hidden'), ms + 200)
    return () => {
      window.clearTimeout(fade)
      window.clearTimeout(hide)
    }
  }, [token, ms])
  if (stage === 'hidden') return null
  return (
    <span className={'atFlash' + (stage === 'fading' ? ' isFading' : '')} role="status">
      {children}
    </span>
  )
}

export function useFlash() {
  const [token, setToken] = useState(0)
  return [token, () => setToken((current) => current + 1)] as const
}

export type PillTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'accent'

// 状态胶囊：柔底 + 6px 圆点。
export function PillStatus({ tone = 'neutral', children }: { tone?: PillTone; children: ReactNode }) {
  return (
    <span className="atStatus" data-tone={tone}>
      {children}
    </span>
  )
}
