import type { ComponentPropsWithoutRef, ReactNode } from 'react'
export { Button, Tooltip } from 'antd'

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'error'
export function Status({ tone, children }: { tone: Tone; children: string }) {
  return <span className={'status ' + tone}>{children}</span>
}

type CardProps = Omit<ComponentPropsWithoutRef<'section'>, 'title'> & {
  title?: string
  actions?: ReactNode
}
export function Card({ title, actions, children, className = '', ...props }: CardProps) {
  return (
    <section {...props} className={'card ' + className}>
      {(title || actions) && (
        <div className="cardHeading">
          {title && <h2>{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  )
}
