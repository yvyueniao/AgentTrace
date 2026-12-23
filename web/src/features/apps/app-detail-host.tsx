import { agentTrace, useTrace } from '../../app/bootstrap/agenttrace'
import { Drawer } from '../../components/overlays/drawer'
import { AppDetail } from './app-detail'
import './apps.css'

// 全站软件详情抽屉：任何页面点「查看详情」都原地滑出，关掉后仍停在原来的页面。
// 详情样式沿用 /apps 页面作用域，所以抽屉内容自带一个页面作用域容器。
export function AppDetailHost({ writable }: { writable: boolean }) {
  const trace = useTrace()
  const request = trace.appDetail
  const repository = trace.repository
  return (
    <Drawer
      open={!!request}
      title={request?.title ?? '软件详情'}
      preset="inspect"
      size="min(100vw, 620px)"
      rootClassName="appDetailDrawer"
      destroyOnHidden
      onClose={agentTrace.closeAppDetail}
    >
      {request && repository && (
        <div data-astra-page="/apps">
          <AppDetail
            key={request.seq}
            appId={request.appId}
            repository={repository}
            writable={writable}
            autoUninstall={request.autoUninstall}
            onClose={agentTrace.closeAppDetail}
            onChanged={agentTrace.notifyAppsChanged}
          />
        </div>
      )}
    </Drawer>
  )
}
