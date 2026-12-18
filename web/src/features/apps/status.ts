import { formatMemory } from './format'
import type { AppSummary, AppType } from '../../domain/agenttrace'

// 状态判定的唯一实现：卡片、指标条、抽屉与 3D 办公室都调这里。
export type AppStateKind = 'failed' | 'write-alert' | 'external' | 'running' | 'idle' | 'stopped'
export type AppStateView = {
  kind: AppStateKind
  tone: 'error' | 'warning' | 'info' | 'success' | 'neutral'
  label: string
  detail: string
  running: boolean
  needsAttention: boolean
  idle: boolean
}

export function resolveAppState(app: AppSummary): AppStateView {
  const running = app.status === 'running'
  if (app.status === 'error') {
    return {
      kind: 'failed',
      tone: 'error',
      label: '启动异常',
      detail: '',
      running: false,
      needsAttention: true,
      idle: false,
    }
  }
  if (running && app.writeAlert) {
    const rate = typeof app.writeMBpm === 'number' ? `${app.writeMBpm} MB/min` : ''
    return {
      kind: 'write-alert',
      tone: 'warning',
      label: '写入活动异常',
      detail: rate,
      running: true,
      needsAttention: true,
      idle: false,
    }
  }
  if (running && app.mode === 'external') {
    return {
      kind: 'external',
      tone: 'info',
      label: '外部启动',
      detail: formatMemory(app.memMB),
      running: true,
      needsAttention: false,
      idle: false,
    }
  }
  if (running) {
    return {
      kind: 'running',
      tone: 'success',
      label: '运行中',
      detail: formatMemory(app.memMB),
      running: true,
      needsAttention: false,
      idle: false,
    }
  }
  if (app.idle) {
    return {
      kind: 'idle',
      tone: 'neutral',
      label: '久未使用',
      detail: app.daysIdle > 0 ? `${app.daysIdle} 天未使用` : '',
      running: false,
      needsAttention: false,
      idle: true,
    }
  }
  return {
    kind: 'stopped',
    tone: 'neutral',
    label: '已关闭',
    detail: '',
    running: false,
    needsAttention: false,
    idle: false,
  }
}

export function summarizeApps(apps: readonly AppSummary[]) {
  const byType: Record<AppType, number> = { web_service: 0, static_web: 0, script: 0, portable_exe: 0 }
  let running = 0
  let runningMemMB = 0
  let attention = 0
  let failed = 0
  let writeAlert = 0
  let diskBytes = 0
  let diskProgramBytes = 0
  let diskDataBytes = 0
  let diskLogBytes = 0
  let idle = 0
  for (const app of apps) {
    byType[app.type] += 1
    diskBytes += app.disk.totalBytes
    diskProgramBytes += app.disk.programBytes
    diskDataBytes += app.disk.dataBytes
    diskLogBytes += app.disk.logBytes
    const view = resolveAppState(app)
    if (view.running) {
      running += 1
      if (typeof app.memMB === 'number') runningMemMB += app.memMB
    }
    if (view.needsAttention) attention += 1
    if (view.kind === 'failed') failed += 1
    if (view.kind === 'write-alert') writeAlert += 1
    if (view.idle) idle += 1
  }
  return {
    total: apps.length,
    byType,
    running,
    runningMemMB,
    attention,
    failed,
    writeAlert,
    diskBytes,
    diskProgramBytes,
    diskDataBytes,
    diskLogBytes,
    idle,
  }
}
