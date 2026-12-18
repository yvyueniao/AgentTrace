import { resolveAppState, summarizeApps } from '../apps/status'
import type { AppStateView } from '../apps/status'
import type { AppSummary } from '../../domain/agenttrace'

// 3D 与卡片共用同一套状态判定与汇总，不在这里重复实现。
export { resolveAppState, summarizeApps }
export type { AppStateView } from '../apps/status'

// 头顶浮标上的状态短句：数字全部来自真实数据。
export function labelText(app: AppSummary, state: AppStateView) {
  if (state.kind === 'idle') return `Zzz ${app.daysIdle} 天未用`
  if (state.kind === 'failed') return '启动异常'
  if (state.kind === 'write-alert') return `写入活动异常 ${app.writeMBpm ?? 0} MB/min`
  if (state.kind === 'external') return `外部启动 · ${Math.round(app.memMB ?? 0)} MB`
  if (state.kind === 'running') return `运行中 · ${Math.round(app.memMB ?? 0)} MB`
  return '已关闭'
}

export function legendCounts(apps: readonly AppSummary[]) {
  const summary = summarizeApps(apps)
  let external = 0
  let failed = 0
  let writeAlert = 0
  for (const app of apps) {
    const state = resolveAppState(app)
    if (state.kind === 'external') external += 1
    if (state.kind === 'failed') failed += 1
    if (state.kind === 'write-alert') writeAlert += 1
  }
  const running = apps.filter((app) => resolveAppState(app).kind === 'running').length
  return {
    total: summary.total,
    running,
    external,
    attention: summary.attention,
    failed,
    writeAlert,
    stopped: apps.filter((app) => resolveAppState(app).kind === 'stopped').length,
    idle: summary.idle,
    diskBytes: summary.diskBytes,
  }
}
