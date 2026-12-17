import './style.css'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createHashRouter, Navigate, Outlet, RouterProvider, useMatches, useOutletContext } from 'react-router'
import { Layers3, LayoutGrid, Settings } from 'lucide-react'
import { usePreferences, Controls } from './theme/appearance'
import { loadPage } from './app/router/page-loader'
import { Shell } from './layouts/shell'
import { Mark } from './layouts/sidebar'
import { createScope } from './app/bootstrap/scope'
import { pages } from './app/page-map'
import { PageBoundary, WorkspaceFailure } from './app/router/errors'

import { readConfig } from './app/config'
import { createAccess, type Capability } from './domain/access'
const config = readConfig({ name: import.meta.env.VITE_APP_NAME, role: import.meta.env.VITE_DEMO_ROLE })
const can = createAccess(config.role)
const WorkspacePage = loadPage('工作台', async () => (await import('./app/bootstrap/workspace')).WorkspacePage)
const SettingsPage = loadPage('外观与配置', async () => (await import('./features/settings/settings')).SettingsPage)
const settings = { path: pages.settings.path, title: '外观与配置', icon: Settings }
const routes = [
  {
    path: pages.workspace.path,
    title: '工作台',
    icon: LayoutGrid,
    Component: WorkspacePage,
    capability: pages.workspace.capability,
  },
] satisfies (import('./layouts/sidebar').AppConfig['pages'][number] & {
  Component: React.ComponentType
  capability: Capability
})[]
const app = {
  settings,
  name: config.name,
  logo: Layers3,
  mark: Mark,
  badge: config.badge,
  pages: routes.filter((page) => can(page.capability)),
}
const startPages = app.pages.filter((page) => !('development' in page && page.development))
function StartPage() {
  const { state } = useOutletContext<{ state: ReturnType<typeof usePreferences> }>()
  return <Navigate replace to={state.startPath ?? app.pages[0].path} />
}
function Workspace() {
  const pageId = useMatches().at(-1)?.id
  const state = usePreferences(startPages, pageId)
  const [context] = useState(() => createScope(can))
  const page = [...app.pages, settings].find((p) => p.path === pageId) ?? app.pages[0]
  useEffect(() => {
    document.title = page.title + ' · ' + app.name
  }, [page])
  return (
    <Controls state={state}>
      <Shell app={app} state={state} page={page}>
        <PageBoundary key={page.path} name={page.title}>
          <Outlet context={{ ...context, state }} />
        </PageBoundary>
      </Shell>
    </Controls>
  )
}
const router = createHashRouter([
  {
    path: '/',
    Component: Workspace,
    ErrorBoundary: WorkspaceFailure,
    children: [
      { index: true, Component: StartPage },
      // Only allowed routes are registered. Unknown or denied deep links go to the first allowed page.
      ...app.pages.map(({ path, Component }) => ({ id: path, path, Component })),
      { id: settings.path, path: settings.path, Component: SettingsPage },
      { path: '*', element: <Navigate replace to={app.pages[0].path} /> },
    ],
  },
])
createRoot(document.getElementById('root')!).render(<RouterProvider router={router} />)
