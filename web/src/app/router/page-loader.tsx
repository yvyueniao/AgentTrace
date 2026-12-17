import { useEffect, useState, type ComponentType } from 'react'
import { Button, Card } from '../../components/primitives/base'

// Cache successful imports and share a pending read. A failed read may be retried
// without remounting the shell or losing the in-memory workspace.
export function loadPage<P extends object>(name: string, load: () => Promise<ComponentType<P>>) {
  let loaded: ComponentType<P> | undefined
  let pending: Promise<ComponentType<P>> | undefined
  function read() {
    pending ??= load()
      .then((page) => {
        loaded = page
        return page
      })
      .finally(() => {
        pending = undefined
      })
    return pending
  }
  return function PageLoader(props: P) {
    const [Page, show] = useState(() => loaded)
    const [failed, setFailed] = useState(false)
    useEffect(() => {
      if (Page || failed) return
      let current = true
      read().then(
        (page) => {
          if (current) show(() => page)
        },
        () => {
          if (current) setFailed(true)
        },
      )
      return () => {
        current = false
      }
    }, [Page, failed])
    if (Page) return <Page {...props} />
    if (!failed) return <p role="status">正在加载{name}…</p>
    return (
      <Card title={name + '加载失败'} className="stack">
        <p role="alert">页面资源暂时无法载入。请重试，或从导航切换到其他页面。</p>
        <div>
          <Button onClick={() => setFailed(false)}>重新加载{name}</Button>
        </div>
      </Card>
    )
  }
}
