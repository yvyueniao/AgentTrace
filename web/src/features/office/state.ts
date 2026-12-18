import { resolveAppState, summarizeApps } from '../apps/status'
import type { AppSummary } from '../../domain/agenttrace'

// 3D 与卡片共用同一套状态判定与汇总，不在这里重复实现。
export { resolveAppState, summarizeApps }
export type { AppStateView } from '../apps/status'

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
