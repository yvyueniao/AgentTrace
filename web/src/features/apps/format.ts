import type { Samples } from '../../components/charts/chart-model'
import type { AppType, MetricPoint } from '../../domain/agenttrace'

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB']

export function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const index = Math.min(UNITS.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  const value = bytes / 1024 ** index
  const rounded = index === 0 || value >= 100 ? Math.round(value) : Math.round(value * 10) / 10
  return rounded + ' ' + UNITS[index]
}

export function formatMemory(memMB: number | null) {
  return memMB === null || !Number.isFinite(memMB) ? '未运行' : memMB.toFixed(1) + ' MB'
}

const TYPE_LABELS: Record<AppType, string> = {
  web_service: '网页工具',
  static_web: '静态网页',
  script: '小脚本',
  portable_exe: '便携软件',
}

export type DiskSegment = { key: 'program' | 'data' | 'logs'; label: string; bytes: number }

// 磁盘占用的三段：卡片比例条、悬浮明细卡与详情抽屉共用同一份口径。
export function diskSegments(disk: { programBytes: number; dataBytes: number; logBytes: number }): DiskSegment[] {
  return [
    { key: 'program', label: '程序与依赖', bytes: disk.programBytes },
    { key: 'data', label: '我的数据', bytes: disk.dataBytes },
    { key: 'logs', label: '日志', bytes: disk.logBytes },
  ]
}

export function splitSize(text: string): { value: string; unit: string } {
  const index = text.lastIndexOf(' ')
  return index < 0 ? { value: text, unit: '' } : { value: text.slice(0, index), unit: text.slice(index + 1) }
}

export function typeLabel(type: AppType) {
  return TYPE_LABELS[type] ?? '未知形态'
}

export function idleLabel(days: number, lastUsedAt: string | null) {
  if (!lastUsedAt) return '从未使用'
  if (days <= 0) return '今天用过'
  if (days === 1) return '昨天用过'
  return days + ' 天前'
}

export function joinPath(dir: string, id: string) {
  if (!dir) return id
  if (/[\\/]$/.test(dir)) return dir + id
  return dir + (dir.includes('\\') ? '\\' : '/') + id
}

// 只复制两行精简提示词：让外部 AI 自己调 MCP 拿详情和日志，不把大段日志塞进剪贴板。
export function aiPrompt(app: { id: string; name: string }) {
  return [
    `请用 AgentTrace MCP 排查应用「${app.name}」（appId: ${app.id}）：先调用 get_app_detail 看运行状态，再调用 get_app_logs 看最近日志。`,
    '如果标准流程无法修复，再调用 request_custom_action 申请越界修复权限；不要绕过 AgentTrace 直接改我的电脑。',
  ].join('\n')
}

// 把守护进程的历史采样切成图表窗口：时间严格递增，缺失写 null。
export function metricSamples(
  points: readonly MetricPoint[],
  hours: number,
  picks: Record<string, (point: MetricPoint) => number | null>,
): Samples {
  const cutoff = Date.now() - hours * 3600000
  const times: number[] = []
  const values: Record<string, (number | null)[]> = {}
  for (const key of Object.keys(picks)) values[key] = []
  let previous = Number.NEGATIVE_INFINITY
  for (const point of points) {
    const time = new Date(point.t).getTime()
    if (!Number.isSafeInteger(time) || time < cutoff || time <= previous) continue
    previous = time
    times.push(time)
    for (const [key, pick] of Object.entries(picks)) {
      const value = pick(point)
      values[key].push(value === null || !Number.isFinite(value) ? null : value)
    }
  }
  return { times, values }
}

// 面向无界面脚本、托盘软件或悬浮窗工具的人话使用指引（优先用 AI 填写的 usageHint，老软件按形态兜底）。
export function usageGuideFor(app: { type: AppType; usageHint?: string | null; url?: string | null }): string {
  const hint = typeof app.usageHint === 'string' ? app.usageHint.trim() : ''
  if (hint) return hint
  if (app.type === 'portable_exe' && !app.url) {
    return '无网页界面 · 启动后请查看桌面窗口、任务栏或右下角系统托盘'
  }
  if (app.type === 'script') {
    return '无常驻界面 · 点击「运行一次」执行，产出文件保存在 outputs 目录'
  }
  return ''
}
