import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import './sections.css'
import { ActionHost, ContentHost } from './actions'
import type { ReactNode } from 'react'
import { Drawer } from '../components/overlays/drawer'
import { Menu } from 'lucide-react'
import { Sidebar, defaultVariant } from './sidebar'
import type { AppConfig } from './sidebar'
import { useMedia } from '../theme/appearance'
import type { PreferencesState } from '../theme/appearance'

export function Shell({
  app,
  page,
  state,
  headerExtra,
  footerExtra,
  children,
}: {
  app: AppConfig
  page: AppConfig['pages'][number]
  state: PreferencesState
  headerExtra?: ReactNode
  footerExtra?: ReactNode
  children: ReactNode
}) {
  const desktop = useMedia('(min-width:1200px)')
  const phone = useMedia('(max-width:767px)')
  const [menu, showMenu] = useState(false)
  const [actions, setActions] = useState<HTMLDivElement | null>(null)
  const content = useRef<HTMLElement>(null)
  const rail = !desktop || state.value.folded
  const pathname = page.path
  useLayoutEffect(() => {
    content.current?.scrollTo(0, 0)
  }, [pathname])
  useEffect(() => {
    showMenu(false)
  }, [desktop, phone, pathname])
  return (
    <div className={'shell' + (rail ? ' folded' : '')} data-sidebar={defaultVariant} data-astra-page={pathname}>
      <button className="skip" onClick={() => content.current?.focus()}>
        跳到内容
      </button>
      {!phone && (
        <Sidebar
          app={app}
          variant={defaultVariant}
          active={pathname}
          compact={rail}
          expanded={desktop ? !rail : menu}
          toggle={() => (desktop ? state.change({ folded: !rail }) : showMenu(true))}
          footerExtra={footerExtra}
        />
      )}
      <div className="workspace">
        <header className="bar">
          {phone && (
            <button aria-label="打开导航" className="icon" onClick={() => showMenu(true)}>
              <Menu size={20} />
            </button>
          )}
          <h1>{page.title}</h1>
          {app.badge && <span className="badge">{app.badge}</span>}
          {headerExtra}
          <div className="pageActions" ref={setActions} />
        </header>
        <main tabIndex={-1} ref={content}>
          <ContentHost.Provider value={content}>
            <ActionHost.Provider value={actions}>{children}</ActionHost.Provider>
          </ContentHost.Provider>
        </main>
      </div>
      <Drawer
        open={menu}
        title={app.name}
        placement="left"
        size="min(280px, 100vw - 48px)"
        onClose={() => showMenu(false)}
        destroyOnHidden
        preset="navigation"
      >
        <Sidebar
          app={app}
          variant={defaultVariant}
          active={pathname}
          compact={false}
          drawer
          toggle={() => showMenu(false)}
          onNavigate={() => showMenu(false)}
          footerExtra={footerExtra}
        />
      </Drawer>
    </div>
  )
}
