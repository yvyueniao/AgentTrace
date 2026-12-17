import { useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { ChevronRight, Ellipsis } from 'lucide-react'
import { Dropdown } from '../primitives/ui'
import './navigation.css'

type Destination = { title: string; to: string; short?: string }

export function SectionLinks({
  items,
  current,
  label,
  className = 'routeLinks',
}: {
  items: Destination[]
  current: string
  label: string
  className?: string
}) {
  return (
    <nav className={className} aria-label={label}>
      {items.map(({ to, title, short }) => (
        <Link key={to} to={to} aria-label={title} aria-current={current === to ? 'page' : undefined}>
          <span>{title}</span>
          {short && (
            <span className="shortLabel" aria-hidden="true">
              {short}
            </span>
          )}
        </Link>
      ))}
    </nav>
  )
}

export function BreadcrumbTrail({
  items,
  label = '当前位置',
  compact = true,
}: {
  items: Destination[]
  label?: string
  compact?: boolean
}) {
  const collapse = compact && items.length > 3
  const middle = items.slice(1, -1)
  return (
    <nav className="crumbTrail" aria-label={label}>
      <ol>
        {items.map(({ title, to }, index) => {
          const last = index === items.length - 1
          if (collapse && index > 1 && !last) return null
          return (
            <li key={to}>
              {index > 0 && <ChevronRight size={14} aria-hidden />}
              {last ? (
                <span aria-current="page" title={title}>
                  {title}
                </span>
              ) : collapse && index === 1 ? (
                <Dropdown
                  trigger={['click']}
                  menu={{
                    items: middle.map((item) => ({
                      key: item.to,
                      label: <Link to={item.to}>{item.title}</Link>,
                    })),
                  }}
                >
                  <button type="button" aria-label="展开中间层级" aria-haspopup="menu">
                    <Ellipsis size={17} />
                  </button>
                </Dropdown>
              ) : (
                <Link to={to} title={title}>
                  {title}
                </Link>
              )}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

export function SectionNavigator({
  sections,
  label,
}: {
  sections: { title: string; content: ReactNode }[]
  label: string
}) {
  const viewport = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState(0)
  function sync() {
    const el = viewport.current
    if (!el) return
    const index =
      Array.from(el.children).filter((item) => (item as HTMLElement).offsetTop <= el.scrollTop + 8).length - 1
    setActive(Math.max(0, index))
  }
  return (
    <div className="localSections">
      <nav aria-label={label}>
        {sections.map(({ title }, i) => (
          <button
            type="button"
            key={title}
            aria-current={i === active ? 'location' : undefined}
            onClick={() => {
              const el = viewport.current
              if (el) el.scrollTo({ top: (el.children[i] as HTMLElement).offsetTop })
            }}
          >
            {title}
          </button>
        ))}
      </nav>
      <div
        className="localViewport"
        aria-label={label + '正文'}
        role="region"
        ref={viewport}
        tabIndex={0}
        onScroll={sync}
      >
        {sections.map((s) => (
          <section key={s.title}>
            <h4>{s.title}</h4>
            {s.content}
          </section>
        ))}
      </div>
    </div>
  )
}
