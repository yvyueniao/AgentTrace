import type { Approval } from '../../domain/agenttrace'

// 审批卡片与全局提示条共用的白话说明。
export function approvalKindLabel(kind: string) {
  return kind === 'uninstall' ? 'AI 申请卸载' : '越界执行'
}

export function actorLabel(actor: string) {
  if (actor === 'mcp') return '外部 AI（通过 AgentTrace MCP）'
  if (actor === 'user') return '你本人'
  if (actor === 'timeout' || actor === 'system') return '系统自动处理'
  return actor
}

export function approvalFacts(approval: Approval): { label: string; value: string }[] {
  const { request } = approval
  const facts: { label: string; value: string }[] = []
  if (request.actionType) facts.push({ label: '操作类型', value: request.actionType })
  if (request.command) facts.push({ label: '完整命令', value: request.command })
  if (request.targetPaths?.length) facts.push({ label: '目标路径', value: request.targetPaths.join('、') })
  if (request.cwd) facts.push({ label: '工作目录', value: request.cwd })
  if (request.reason) facts.push({ label: '申请原因', value: request.reason })
  if (request.keepData !== undefined) {
    facts.push({ label: '我的数据', value: request.keepData ? '先备份再卸载' : '不备份直接卸载' })
  }
  if (request.deleteExternalPaths?.length) {
    facts.push({ label: '管理范围之外的路径', value: request.deleteExternalPaths.join('、') })
  }
  return facts
}

export function approvalSummary(approval: Approval) {
  const facts = approvalFacts(approval)
  return facts.length ? facts.map((fact) => fact.label + '：' + fact.value).join('；') : '该申请没有更多细节'
}

export function countdown(expiresAt: string, now: number) {
  const left = Math.max(0, Math.floor((new Date(expiresAt).getTime() - now) / 1000))
  if (left <= 0) return '已超时'
  return String(Math.floor(left / 60)).padStart(2, '0') + ':' + String(left % 60).padStart(2, '0')
}
