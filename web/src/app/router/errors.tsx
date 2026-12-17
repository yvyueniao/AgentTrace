import { Component, type ReactNode } from 'react'
import { Button, Card } from '../../components/primitives/base'

// Render errors must not discard the shell or its in-memory stores.
export class PageBoundary extends Component<{ name: string; children: ReactNode }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <Card title={this.props.name + '暂时无法显示'} className="stack">
        <p role="alert">页面显示出现异常。可以重试，或从导航切换到其他页面。</p>
        <div>
          <Button onClick={() => this.setState({ failed: false })}>重试当前页面</Button>
        </div>
      </Card>
    )
  }
}

export function WorkspaceFailure() {
  return (
    <main role="alert">
      <h1>工作台暂时无法显示</h1>
      <p>重新加载会重置本次会话状态。</p>
      <button onClick={() => location.reload()}>重新加载工作台</button>
    </main>
  )
}
