import './style.css'
import { Suspense, lazy, useEffect, useState, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import { createHashRouter, Navigate, Outlet, RouterProvider, useMatches, useOutletContext } from 'react-router'
import { AppWindow, Layers3, PackagePlus, ScrollText, Settings, Stethoscope } from 'lucide-react'
import { usePreferences, Controls } from './theme/appearance'
import { loadPage } from './app/router/page-loader'
import { Shell } from './layouts/shell'
import { Mark } from './layouts/sidebar'
import { createScope } from './app/bootstrap/scope'
import { pages } from './app/page-map'
import { PageBoundary, WorkspaceFailure } from './app/router/errors'
import { readConfig } from './app/config'
import { createAccess, type Capability } from './domain/access'
import { agentTrace, ApprovalBanner, InstallDraftBanner } from './app/bootstrap/agenttrace'
import { ModeEntry } from './features/mode/mode-console'

const config = readConfig({ name: import.meta.env.VITE_APP_NAME, role: import.meta.env.VITE_DEMO_ROLE })
const can = createAccess(config.role)
const AppsPage = loadPage('我的软件', async () => (await import('./app/bootstrap/apps')).AppsPage)
const CheckupPage = loadPage('一键体检', async () => (await import('./app/bootstrap/checkup')).CheckupPage)
const LogsPage = loadPage('系统日志', async () => (await import('./app/bootstrap/logs')).LogsPage)
const SettingsPage = loadPage('设置', async () => (await import('./features/settings/settings')).SettingsPage)
const InstallPage = loadPage('装机确认', async () => (await import('./features/install/install')).InstallPage)
// 全站软件详情抽屉按需加载：第一次点「查看详情」才下载，不进首屏。
const AppDetailHost = lazy(() =>
  import('./features/apps/app-detail-host').then((module) => ({ default: module.AppDetailHost })),
)
const settings = { path: pages.settings.path, title: '设置', icon: Settings }
// 装机确认是深链页：只在被 AI 拉起或从演示控制台点进来时出现，不进侧栏。
const installPage = { path: '/install', title: '装机确认', icon: PackagePlus }
// The navigation is deliberately limited to four pages: 我的软件 / 一键体检 / 系统日志 / 设置.
const routes = [
  {
    path: pages.apps.path,
    title: '我的软件',
    icon: AppWindow,
    Component: AppsPage,
    capability: pages.apps.capability,
  },
  {
    path: pages.checkup.path,
    title: '一键体检',
    icon: Stethoscope,
    Component: CheckupPage,
    capability: pages.checkup.capability,
  },
  {
    path: pages.logs.path,
    title: '系统日志',
    icon: ScrollText,
    Component: LogsPage,
    capability: pages.logs.capability,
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
// Probe the local daemon once at startup: connected means the real repository, otherwise the demo one.
void agentTrace.init()
function StartPage() {
  const { state } = useOutletContext<{ state: ReturnType<typeof usePreferences> }>()
  return <Navigate replace to={state.startPath ?? app.pages[0].path} />
}
function Workspace() {
  const pageId = useMatches().at(-1)?.id
  const state = usePreferences(startPages, pageId)
  const [context] = useState(() => createScope(can))
  const trace = useSyncExternalStore(agentTrace.subscribe, agentTrace.getSnapshot)
  // 抽屉第一次打开后才挂载；之后保留挂载，让收起动画播完。
  const [detailHost, setDetailHost] = useState(false)
  useEffect(() => {
    if (trace.appDetail) setDetailHost(true)
  }, [trace.appDetail])
  const view = {
    ...app,
    // 页头只留标题：模式入口收进侧边栏「设置」上方。
    badge: '',
    pages: app.pages.map((page) =>
      page.path === pages.logs.path ? { ...page, badge: trace.approvals.length || undefined } : page,
    ),
  }
  const page = [...view.pages, settings, installPage].find((p) => p.path === pageId) ?? view.pages[0]
  useEffect(() => {
    document.title = page.title + ' · ' + app.name
  }, [page])
  return (
    <Controls state={state}>
      <Shell app={view} state={state} page={page} footerExtra={<ModeEntry />}>
        <ApprovalBanner />
        <InstallDraftBanner />
        {detailHost && (
          <Suspense fallback={null}>
            <AppDetailHost writable={can('apps.write')} />
          </Suspense>
        )}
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
      { id: '/install', path: '/install/:draftId', Component: InstallPage },
      { path: '*', element: <Navigate replace to={app.pages[0].path} /> },
    ],
  },
])
createRoot(document.getElementById('root')!).render(<RouterProvider router={router} />)
