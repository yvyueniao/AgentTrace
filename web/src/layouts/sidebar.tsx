import { Link } from 'react-router'
import { Tooltip } from '../components/primitives/base'
import { PanelLeftClose, PanelLeftOpen, ChevronsLeft, ChevronsRight } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import './sidebar.css'

type Item = { path: string; title: string; icon: LucideIcon; development?: boolean; badge?: number }
export type AppConfig = {
  name: string
  logo: LucideIcon
  badge: string
  mark?: LucideIcon | typeof Mark
  settings: Item
  pages: readonly Item[]
}

export type Variant = 'original' | 'A' | 'B' | 'C'
export const defaultVariant: Variant = 'C'

export function Mark() {
  return (
    <svg className="cloudMark" viewBox="0 0 32 32" width="28" height="28" fill="currentColor" aria-hidden="true">
      <path d="M1 21.8 12.4 4a2 2 0 0 1 3.4 0l2.6 4.2L7.2 25.8H3.1A2.6 2.6 0 0 1 1 21.8Z" />
      <path d="M10.2 25.8 20.9 9.2a1.7 1.7 0 0 1 2.9 0l2.9 4.7-7.5 11.9Z" opacity=".78" />
      <path d="m22.1 25.8 6-9.4 3.1 5.9a2.4 2.4 0 0 1-2.1 3.5Z" opacity=".48" />
    </svg>
  )
}

type SidebarProps = {
  app: AppConfig
  variant: Variant
  active: string
  compact: boolean
  toggle: () => void
  expanded?: boolean
  onNavigate?: () => void
  drawer?: boolean
  // 底座只接收一个 ReactNode，业务入口由 main.tsx 传入。
  footerExtra?: ReactNode
}
export function Sidebar({
  app,
  variant,
  active,
  compact,
  toggle,
  expanded,
  onNavigate,
  drawer,
  footerExtra,
}: SidebarProps) {
  const Brand = app.mark ?? app.logo
  const Fold = variant === 'A' ? (compact ? ChevronsRight : ChevronsLeft) : compact ? PanelLeftOpen : PanelLeftClose
  function entry(item: Item) {
    const selected = item.path === active
    const pending = item.badge ? item.badge + ' 条待审批' : ''
    return (
      <Tooltip key={item.path} title={compact ? item.title : null} placement="right" trigger={['hover', 'focus']}>
        <Link
          to={item.path}
          data-development={item.development || undefined}
          aria-label={pending ? item.title + '（' + pending + '）' : item.title}
          aria-current={selected ? 'page' : undefined}
          className={selected ? 'active' : undefined}
          onClick={() => onNavigate?.()}
        >
          <item.icon size={18} />
          {!compact && item.title}
          {item.badge ? (
            <span className="navDot" aria-hidden="true">
              {item.badge}
            </span>
          ) : null}
        </Link>
      </Tooltip>
    )
  }
  return (
    <aside
      aria-label="工作台侧栏"
      className={'sidebar' + (drawer ? ' drawerSidebar' : '')}
      data-variant={variant}
      data-compact={compact || undefined}
    >
      {!drawer && (
        <div className="brand">
          {!compact && (
            <>
              <span>{variant === 'original' ? <app.logo size={21} /> : <Brand />}</span>
              {app.name}
            </>
          )}
          <button
            className="icon"
            aria-label={compact ? '展开导航' : '收起导航'}
            aria-expanded={expanded ?? !compact}
            onClick={toggle}
          >
            <Fold size={18} />
          </button>
        </div>
      )}
      <nav aria-label="主要导航">{app.pages.map(entry)}</nav>
      <div className="bottom">
        {footerExtra}
        {entry(app.settings)}
      </div>
    </aside>
  )
}
