import fs from 'node:fs'
import path from 'node:path'
import { AppError } from './errors.mjs'
import { isInside, readJson, writeJsonAtomic } from './fsx.mjs'
import { runShellCommand, tailLines } from './proc.mjs'
import { redact, summarize } from './redact.mjs'

export const POLICY_MODES = ['deny', 'ask', 'allow']
export const ACTION_TYPES = ['run_command', 'read_path', 'list_path']
const DEFAULTS = { mode: 'ask', approvalTimeoutMs: 120000 }
const MIN_TIMEOUT = 10000
const MAX_TIMEOUT = 600000
const MAX_OUTPUT_LINES = 200
const MAX_READ_BYTES = 256 * 1024
const APP_ID = /^[a-z0-9][a-z0-9._-]{1,63}$/

// Hard red lines: they apply in every mode, including allow.
const HARD_RED_LINES = [
  {
    id: 'privilege',
    title: '禁止提权或新增管理员',
    pattern: /(runas\b|start-process[^;\n]*-verb\s+runas|net\s+user\s+\S+\s+\/add|net\s+localgroup\s+administrators|set-executionpolicy\s+(bypass|unrestricted)|sudo\s)/i,
  },
  {
    id: 'system-path',
    title: '禁止删改笼子外的系统路径',
    pattern: /(rmdir\s+\/s\s+\/q\s+[a-z]:\\(windows|program files|users)|remove-item[^;\n]*-recurse[^;\n]*[a-z]:\\(windows|users)|del\s+\/[fsq]{1,3}\s+[a-z]:\\|rm\s+-rf\s+(\/|~)|format\s+[a-z]:|vssadmin|bcdedit)/i,
  },
  {
    id: 'registry',
    title: '禁止修改注册表',
    pattern: /(reg\s+(add|delete|import)\b|hkey_local_machine|new-itemproperty[^;\n]*hk(lm|cu)|set-itemproperty[^;\n]*hk(lm|cu))/i,
  },
  {
    id: 'download-execute',
    title: '禁止下载后直接执行',
    pattern: /(invoke-expression|iex\s*\(|invoke-webrequest[^;\n]*\|\s*invoke-expression|downloadstring|curl[^|\n]*\|\s*(sh|bash|cmd)|powershell[^;\n]*-enc\b|certutil[^;\n]*(-urlcache|-decode)|mshta\s+https?:)/i,
  },
  {
    id: 'security-tamper',
    title: '禁止关闭系统防护',
    pattern: /(set-mppreference[^;\n]*-disablerealtimemonitoring|netsh\s+advfirewall\s+set[^;\n]*state\s+off)/i,
  },
]

// Credential locations an AI may never read, inside or outside the cage.
const SENSITIVE_READ = /(\.ssh|\.aws|\.gnupg|id_rsa|id_ed25519|\.netrc|\.npmrc|login\s+data|credentials\.json)/i

function clampTimeout(value) {
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < MIN_TIMEOUT || parsed > MAX_TIMEOUT) return DEFAULTS.approvalTimeoutMs
  return parsed
}

// Arbitrates everything an AI asks for beyond the standard flows, and executes it under hard limits.
export class PolicyGuard {
  constructor({ file, systemLog, events, config }) {
    this.file = file
    this.systemLog = systemLog
    this.events = events
    this.getConfig = typeof config === 'function' ? config : () => config
    this.pending = new Map()
    const stored = readJson(file) ?? {}
    this.state = {
      mode: POLICY_MODES.includes(stored.mode) ? stored.mode : DEFAULTS.mode,
      approvalTimeoutMs: clampTimeout(stored.approvalTimeoutMs),
      updatedAt: stored.updatedAt ?? null,
    }
  }

  describe() {
    return {
      mode: this.state.mode,
      modes: POLICY_MODES,
      approvalTimeoutMs: this.state.approvalTimeoutMs,
      pending: this.pending.size,
      file: this.file,
      updatedAt: this.state.updatedAt,
      actionTypes: ACTION_TYPES,
      hardRedLines: HARD_RED_LINES.map((rule) => ({ id: rule.id, title: rule.title })),
      note: '硬红线在任何模式下都生效；AI 通过 MCP 申请卸载时强制进入待审批队列。',
    }
  }

  update(patch = {}) {
    if (patch.mode !== undefined) {
      if (!POLICY_MODES.includes(patch.mode)) {
        throw new AppError('INVALID_POLICY', `mode 只能是 ${POLICY_MODES.join(' / ')}`, 400)
      }
      this.state.mode = patch.mode
    }
    if (patch.approvalTimeoutMs !== undefined) {
      const value = Number(patch.approvalTimeoutMs)
      if (!Number.isInteger(value) || value < MIN_TIMEOUT || value > MAX_TIMEOUT) {
        throw new AppError('INVALID_POLICY', `approvalTimeoutMs 必须是 ${MIN_TIMEOUT}-${MAX_TIMEOUT} 的整数`, 400)
      }
      this.state.approvalTimeoutMs = value
    }
    this.state.updatedAt = new Date().toISOString()
    writeJsonAtomic(this.file, this.state)
    this.systemLog?.append({
      category: 'system',
      action: 'policy.update',
      status: 'ok',
      actor: 'user',
      summary: `越界执行策略更新为 ${this.state.mode}`,
      detail: this.state,
    })
    return this.describe()
  }

  listApprovals() {
    return [...this.pending.values()].map((item) => ({
      id: item.id,
      kind: item.kind,
      appId: item.appId,
      title: item.title,
      request: item.request,
      actor: item.actor,
      createdAt: item.createdAt,
      expiresAt: item.expiresAt,
    }))
  }

  decide(id, { decision, note, by = 'user' } = {}) {
    const item = this.pending.get(id)
    if (!item) throw new AppError('APPROVAL_NOT_FOUND', '审批项不存在、已处理或已超时', 404)
    if (!['approve', 'reject'].includes(decision)) {
      throw new AppError('INVALID_DECISION', 'decision 只能是 approve / reject', 400)
    }
    clearTimeout(item.timer)
    this.pending.delete(id)
    const resolved = {
      id,
      kind: item.kind,
      appId: item.appId,
      decision,
      by,
      note: note ? summarize(note, 200) : null,
      reason: decision === 'approve' ? 'approved' : 'rejected',
      at: new Date().toISOString(),
    }
    this.events?.emit('approval_resolved', resolved)
    this.systemLog?.append({
      category: 'escalation',
      action: `approval.${decision}`,
      appId: item.appId,
      status: decision === 'approve' ? 'ok' : 'denied',
      actor: by,
      summary: `${item.title} → ${decision === 'approve' ? '同意' : '拒绝'}`,
      detail: { id, note: resolved.note, request: item.request },
    })
    item.resolve(resolved)
    return resolved
  }

  requestApproval({ kind, appId, title, request, actor = 'mcp' }) {
    const id = `apr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    const timeoutMs = this.state.approvalTimeoutMs
    const record = {
      id,
      kind,
      appId: appId ?? null,
      title,
      request,
      actor,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + timeoutMs).toISOString(),
    }
    const promise = new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (!this.pending.delete(id)) return
        const resolved = {
          id,
          kind,
          appId: record.appId,
          decision: 'reject',
          by: 'timeout',
          note: '审批超时，自动拒绝',
          reason: 'timeout',
          at: new Date().toISOString(),
        }
        this.events?.emit('approval_resolved', resolved)
        this.systemLog?.append({
          category: 'escalation',
          action: 'approval.timeout',
          appId: record.appId,
          status: 'denied',
          actor: 'system',
          summary: `${title} 超时自动拒绝`,
          detail: { id },
        })
        resolve(resolved)
      }, timeoutMs)
      timer.unref?.()
      this.pending.set(id, { ...record, timer, resolve })
    })
    this.events?.emit('pending_approval', record)
    this.systemLog?.append({
      category: 'escalation',
      action: 'approval.requested',
      appId: record.appId,
      status: 'pending',
      actor,
      summary: title,
      detail: { id, request },
    })
    return { record, promise }
  }

  // Used by the daemon's policy hook. Standard flows pass; only the sensitive ones are arbitrated.
  async arbitrate({ action, payload, actor = 'user' }) {
    if (action === 'app.uninstall' && actor === 'mcp') {
      const appId = payload?.appId ?? payload?.id ?? null
      // Hard rule: an AI can never silently delete a user's app, not even in allow mode.
      const { promise } = this.requestApproval({
        kind: 'uninstall',
        appId,
        actor,
        title: `AI 申请卸载应用 ${appId}`,
        request: { keepData: Boolean(payload?.keepData), deleteExternalPaths: payload?.deleteExternalPaths ?? [] },
      })
      const resolved = await promise
      if (resolved.decision !== 'approve') {
        return {
          allow: false,
          reason: resolved.reason === 'timeout' ? '审批超时，已自动拒绝卸载' : '用户拒绝了卸载申请，应用保持原样',
          details: { approval: resolved },
        }
      }
      return { allow: true, approval: resolved }
    }
    if ((action === 'config.update' || action === 'policy.update') && actor === 'mcp') {
      return { allow: false, reason: '配置与策略只能由用户在前端修改' }
    }
    if (
      actor === 'mcp' &&
      ['install.scaffold', 'install.deps', 'install.finalize', 'install.rollback'].includes(action)
    ) {
      return {
        allow: false,
        reason: '标准装机写入阶段只能由用户在图形化装机向导中确认触发，请调用 prepare_install_wizard 提交装机草稿',
      }
    }
    return { allow: true }
  }

  checkRedLines({ command, targetPaths, requestedCwd, cage }) {
    const violations = []
    const text = [command ?? '', ...targetPaths, requestedCwd ?? ''].join('\n')
    for (const rule of HARD_RED_LINES) {
      if (rule.pattern.test(text)) violations.push({ id: rule.id, title: rule.title })
    }
    if (requestedCwd) {
      const resolved = path.isAbsolute(requestedCwd) ? path.normalize(requestedCwd) : path.resolve(cage, requestedCwd)
      if (!isInside(cage, resolved)) violations.push({ id: 'cwd-escape', title: '工作目录必须锁在目标笼子内' })
    }
    for (const target of targetPaths) {
      const resolved = path.isAbsolute(target) ? path.normalize(target) : path.resolve(cage, target)
      if (!isInside(cage, resolved)) violations.push({ id: 'path-escape', title: `目标路径越出笼子：${target}` })
      // A credential path is refused even when it is outside the cage, so the reason stays explicit.
      if (SENSITIVE_READ.test(target) || SENSITIVE_READ.test(resolved)) {
        violations.push({ id: 'sensitive-read', title: `禁止读取敏感凭据路径：${target}` })
      }
    }
    if (command && SENSITIVE_READ.test(command)) {
      violations.push({ id: 'sensitive-read', title: '命令涉及敏感凭据路径' })
    }
    return violations
  }

  async execute({ actionType, command, targetPaths, cage, requestedCwd }) {
    const cwd = requestedCwd
      ? path.isAbsolute(requestedCwd)
        ? path.normalize(requestedCwd)
        : path.resolve(cage, requestedCwd)
      : cage
    if (actionType === 'list_path') {
      const entries = []
      for (const target of targetPaths) {
        const resolved = path.isAbsolute(target) ? path.normalize(target) : path.resolve(cage, target)
        const stat = fs.statSync(resolved)
        entries.push(
          stat.isDirectory()
            ? { path: target, type: 'dir', entries: fs.readdirSync(resolved).slice(0, 200) }
            : { path: target, type: 'file', bytes: stat.size },
        )
      }
      return { ok: true, actionType, cwd, entries }
    }
    if (actionType === 'read_path') {
      const files = []
      for (const target of targetPaths) {
        const resolved = path.isAbsolute(target) ? path.normalize(target) : path.resolve(cage, target)
        const stat = fs.statSync(resolved)
        if (stat.size > MAX_READ_BYTES) {
          files.push({ path: target, skipped: `文件超过 ${MAX_READ_BYTES / 1024}KB，未读取` })
          continue
        }
        files.push({ path: target, content: redact(fs.readFileSync(resolved, 'utf8')) })
      }
      return { ok: true, actionType, cwd, files }
    }
    const result = await runShellCommand(command, { cwd, timeoutMs: 120000 })
    return {
      ok: result.code === 0,
      actionType,
      cwd,
      exitCode: result.code,
      timedOut: result.timedOut,
      durationMs: result.durationMs,
      output: tailLines(redact(`${result.stdout}\n${result.stderr}`), MAX_OUTPUT_LINES),
    }
  }

  // The single entry point for an AI asking to act beyond the standard flows.
  async requestCustomAction(input = {}) {
    const actor = input.actor ?? 'mcp'
    const appId = input.appId
    const actionType = input.actionType
    const reason = typeof input.reason === 'string' ? input.reason.trim() : ''
    const command = typeof input.command === 'string' ? input.command.trim() : null
    const targetPaths = Array.isArray(input.targetPaths) ? input.targetPaths.map(String) : []
    const requestedCwd = typeof input.cwd === 'string' && input.cwd.trim() !== '' ? input.cwd.trim() : null
    const base = { appId, actionType, command, targetPaths, cwd: requestedCwd, reason }

    const fail = (code, message, status, details) => {
      this.systemLog?.append({
        category: 'escalation',
        action: 'custom_action.blocked',
        appId: appId ?? null,
        status: 'denied',
        actor,
        summary: message,
        detail: { ...base, ...details },
      })
      throw new AppError(code, message, status, details)
    }

    if (typeof appId !== 'string' || !APP_ID.test(appId)) fail('INVALID_CUSTOM_ACTION', '必须写明合法的 appId', 400, {})
    if (!ACTION_TYPES.includes(actionType)) {
      fail('INVALID_CUSTOM_ACTION', `actionType 只能是 ${ACTION_TYPES.join(' / ')}`, 400, {})
    }
    if (reason === '') fail('INVALID_CUSTOM_ACTION', '必须写明 reason：为什么要越界执行', 400, {})
    if (actionType === 'run_command' && !command) fail('INVALID_CUSTOM_ACTION', 'run_command 必须给 command', 400, {})
    if (actionType !== 'run_command' && targetPaths.length === 0) {
      fail('INVALID_CUSTOM_ACTION', `${actionType} 必须给 targetPaths`, 400, {})
    }

    const cage = path.join(this.getConfig().appsDir, appId)
    if (!fs.existsSync(cage)) fail('APP_NOT_FOUND', `未找到笼子：${appId}`, 404, {})

    const violations = this.checkRedLines({ command, targetPaths, requestedCwd, cage })
    if (violations.length > 0) {
      fail('POLICY_DENIED', `命中硬红线：${violations.map((item) => item.title).join('；')}`, 403, {
        violations,
        mode: this.state.mode,
      })
    }
    if (this.state.mode === 'deny') {
      fail('POLICY_DENIED', '当前策略为拒绝（deny）：AI 越界执行申请一律拦截', 403, { mode: 'deny' })
    }

    let approval = null
    if (this.state.mode === 'ask') {
      const { promise } = this.requestApproval({
        kind: 'custom_action',
        appId,
        actor,
        title: `AI 申请在 ${appId} 内执行 ${actionType}`,
        request: { actionType, command, targetPaths, cwd: requestedCwd, reason },
      })
      approval = await promise
      if (approval.decision !== 'approve') {
        fail('POLICY_DENIED', approval.reason === 'timeout' ? '审批超时，已自动拒绝' : '用户拒绝了该越界申请', 403, {
          approval,
          mode: 'ask',
        })
      }
    }

    const result = await this.execute({ actionType, command, targetPaths, cage, requestedCwd })
    this.systemLog?.append({
      category: 'escalation',
      action: 'custom_action.executed',
      appId,
      status: result.ok ? 'ok' : 'failed',
      actor,
      summary: `${actionType} 执行${result.ok ? '成功' : '失败'}${result.exitCode === undefined ? '' : `（退出码 ${result.exitCode}）`}`,
      detail: { ...base, approvalId: approval?.id ?? null, cwd: result.cwd, exitCode: result.exitCode ?? null },
      durationMs: result.durationMs ?? null,
    })
    return { ok: result.ok, mode: this.state.mode, approval, ...result }
  }
}
