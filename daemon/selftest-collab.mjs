// Real machine self test for the AI collaboration loop: policy guard, approvals pushed over SSE,
// the system ledger and the thin MCP bridge (driven as a real stdio JSON-RPC child process).
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { killTrees, matchCageProcesses, scanSystem } from './core/sysprobe.mjs'

const DAEMON_DIR = path.dirname(fileURLToPath(import.meta.url))
const SERVER_PATH = path.join(DAEMON_DIR, 'http-server.mjs')
const MCP_PATH = path.join(path.dirname(DAEMON_DIR), 'mcp', 'server.mjs')
const results = []
const daemonLog = []
const sse = { events: [], controller: null }
let base = ''
let root = ''
let daemon = null
let mcp = null

function record(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  —— ${detail}` : ''}`)
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function freePort() {
  const server = net.createServer()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  await new Promise((resolve) => server.close(resolve))
  return port
}

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content, 'utf8')
}

async function api(method, urlPath, body, headers) {
  const response = await fetch(base + urlPath, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(120000),
  })
  const payload = await response.json().catch(() => ({ ok: false, error: { code: 'BAD_RESPONSE', message: 'not json' } }))
  return { status: response.status, ok: payload.ok === true, data: payload.data, error: payload.error }
}

async function must(method, urlPath, body) {
  const result = await api(method, urlPath, body)
  if (!result.ok) throw new Error(`${method} ${urlPath} 失败：${result.error?.code} ${result.error?.message}`)
  return result.data
}

async function waitFor(check, timeoutMs = 20000, stepMs = 300) {
  const deadline = Date.now() + timeoutMs
  let last
  while (Date.now() < deadline) {
    last = await check()
    if (last) return last
    await sleep(stepMs)
  }
  return last
}

async function openEvents() {
  sse.controller = new AbortController()
  const response = await fetch(`${base}/api/events`, { signal: sse.controller.signal })
  if (!response.ok) throw new Error(`SSE 连接失败：${response.status}`)
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  ;(async () => {
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        let index
        while ((index = buffer.indexOf('\n\n')) !== -1) {
          const chunk = buffer.slice(0, index)
          buffer = buffer.slice(index + 2)
          const lines = chunk.split('\n')
          const eventLine = lines.find((line) => line.startsWith('event: '))
          const dataLine = lines.find((line) => line.startsWith('data: '))
          if (!eventLine) continue
          sse.events.push({ event: eventLine.slice(7), data: dataLine ? JSON.parse(dataLine.slice(6)) : null })
        }
      }
    } catch {
      /* stream closed on purpose */
    }
  })()
}

async function waitEvent(name, predicate = () => true, { timeoutMs = 15000, from = sse.events.length } = {}) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const found = sse.events.slice(from).find((item) => item.event === name && predicate(item.data))
    if (found) return found
    await sleep(200)
  }
  return null
}

class McpClient {
  constructor(port) {
    this.proc = spawn(process.execPath, [MCP_PATH], {
      env: { ...process.env, AGENTTRACE_PORT: String(port) },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })
    this.nextId = 1
    this.pending = new Map()
    this.buffer = ''
    this.stderr = ''
    this.proc.stdout.on('data', (chunk) => {
      this.buffer += chunk.toString()
      let index
      while ((index = this.buffer.indexOf('\n')) !== -1) {
        const line = this.buffer.slice(0, index).trim()
        this.buffer = this.buffer.slice(index + 1)
        if (line === '') continue
        let message
        try {
          message = JSON.parse(line)
        } catch {
          continue
        }
        const waiter = this.pending.get(message.id)
        if (waiter) {
          this.pending.delete(message.id)
          waiter(message)
        }
      }
    })
    this.proc.stderr.on('data', (chunk) => {
      this.stderr += chunk.toString()
    })
  }

  request(method, params) {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`MCP 调用超时：${method}`))
      }, 180000)
      this.pending.set(id, (message) => {
        clearTimeout(timer)
        resolve(message)
      })
      this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
    })
  }

  notify(method, params) {
    this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`)
  }

  close() {
    try {
      this.proc.stdin.end()
    } catch {
      /* already closed */
    }
    this.proc.kill()
  }
}

const MAIN_JS = `console.log('collab-demo boot')
console.log('token=sk-abcdefghijklmnopqrstuvwxyz123456')
console.log('Authorization: Bearer abcdefghijklmnop1234567890')
console.log('collab-demo done')
`

const PROBE_JS = `import fs from 'node:fs'
import path from 'node:path'
const out = path.join(process.cwd(), 'outputs', 'probe.txt')
fs.mkdirSync(path.dirname(out), { recursive: true })
fs.writeFileSync(out, 'cwd=' + process.cwd() + '\\n')
console.log('probe wrote ' + out)
`

async function run() {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'agenttrace-collab-test-'))
  const desktop = path.join(root, 'desktop')
  const port = await freePort()
  base = `http://127.0.0.1:${port}`
  write(path.join(root, 'config.json'), JSON.stringify({ metricsIntervalMs: 2000, snapshotIntervalMs: 2000 }, null, 2))
  console.log(`临时根目录：${root}`)
  console.log(`守护进程端口：${port}（自测用独立端口，避免与默认 4399 冲突）`)

  daemon = spawn(process.execPath, [SERVER_PATH], {
    env: { ...process.env, AGENTTRACE_ROOT: root, AGENTTRACE_PORT: String(port), AGENTTRACE_DESKTOP_DIR: desktop },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  daemon.stdout.on('data', (chunk) => daemonLog.push(chunk.toString()))
  daemon.stderr.on('data', (chunk) => daemonLog.push(chunk.toString()))

  const health = await waitFor(async () => {
    try {
      const result = await api('GET', '/api/health')
      return result.ok ? result.data : null
    } catch {
      return null
    }
  })
  if (!health) throw new Error('守护进程未启动')
  record('守护进程启动', health.host === '127.0.0.1', `root=${health.root} pid=${health.pid}`)

  // ---- 1. extension slots ----
  const slots = await must('GET', '/api/extensions')
  record(
    '四个扩展槽全部 ready',
    ['installer', 'policyGuard', 'sse', 'systemLog'].every((name) => slots.slots.find((slot) => slot.name === name)?.ready === true),
    JSON.stringify(slots.slots),
  )

  const mcpConfig = await must('GET', '/api/mcp/config')
  record(
    'GET /api/mcp/config 返回可一键复制的配置',
    fs.existsSync(mcpConfig.serverPath) && fs.existsSync(mcpConfig.nodePath) && mcpConfig.config.mcpServers.agenttrace.args[0] === mcpConfig.serverPath,
    `node=${mcpConfig.nodePath} server=${mcpConfig.serverPath}`,
  )

  await openEvents()
  const hello = await waitEvent('hello', () => true, { from: 0 })
  record('SSE 事件流建立', Boolean(hello), `clients=${hello?.data?.clients}`)

  // ---- fixture app ----
  await must('POST', '/api/apps', {
    id: 'collab-demo',
    name: '协作自测应用',
    type: 'script',
    launch: { command: 'node', args: ['main.js'], cwd: 'app' },
  })
  const cage = path.join(root, 'apps', 'collab-demo')
  write(path.join(cage, 'app', 'main.js'), MAIN_JS)
  write(path.join(cage, 'app', 'probe.js'), PROBE_JS)
  await must('POST', '/api/apps/collab-demo/run')

  // ---- 2. MCP bridge ----
  mcp = new McpClient(port)
  const init = await mcp.request('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'agenttrace-selftest', version: '1.0.0' },
  })
  mcp.notify('notifications/initialized', {})
  record(
    'MCP initialize 握手成功',
    init.result?.serverInfo?.name === 'agenttrace' && init.result?.protocolVersion === '2024-11-05',
    `server=${init.result?.serverInfo?.name} protocol=${init.result?.protocolVersion}`,
  )
  const toolList = await mcp.request('tools/list', {})
  const toolNames = (toolList.result?.tools ?? []).map((tool) => tool.name)
  record(
    'MCP tools/list 暴露 12 个工具（含 inspect_source，已移除直装写入兼容工具 scaffold_app / finalize_install）',
    toolNames.length === 12 &&
      toolNames.includes('inspect_source') &&
      toolNames.includes('request_custom_action') &&
      toolNames.includes('prepare_install_wizard') &&
      toolNames.includes('get_install_draft') &&
      toolNames.includes('preflight_install') &&
      !toolNames.includes('scaffold_app') &&
      !toolNames.includes('finalize_install'),
    toolNames.join(','),
  )

  const listCall = await mcp.request('tools/call', { name: 'list_apps', arguments: {} })
  const listText = listCall.result?.content?.[0]?.text ?? ''
  record(
    'MCP list_apps 返回真实台账',
    listCall.result?.isError !== true && JSON.parse(listText).some((app) => app.id === 'collab-demo'),
    `isError=${listCall.result?.isError} 命中 collab-demo=${listText.includes('collab-demo')}`,
  )

  const logsCall = await mcp.request('tools/call', { name: 'get_app_logs', arguments: { appId: 'collab-demo' } })
  const logsText = logsCall.result?.content?.[0]?.text ?? ''
  const masked = logsText.split('***').length - 1
  record(
    'MCP get_app_logs 默认 80 行且自动脱敏',
    logsCall.result?.isError !== true &&
      masked >= 2 &&
      !logsText.includes('sk-abcdefghijklmnopqrstuvwxyz123456') &&
      !logsText.includes('abcdefghijklmnop1234567890'),
    `脱敏处数=${masked} 原文残留=${logsText.includes('sk-abcdefghijklmnopqrstuvwxyz123456')}`,
  )

  // ---- 参数与密钥只能由人操作：mcp actor 一律 403 ----
  const mcpHeaders = { 'X-AgentTrace-Actor': 'mcp', 'X-AgentTrace-Tool': 'params_probe' }
  const mcpWriteParams = await api(
    'PUT',
    '/api/apps/collab-demo/params',
    { params: [{ key: 'batch', label: '每批数量', type: 'number', min: 1, max: 10, value: 2 }] },
    mcpHeaders,
  )
  const mcpWriteSecret = await api(
    'PUT',
    '/api/apps/collab-demo/params/apiKey/secret',
    { value: 'mcp-should-never-write-this' },
    mcpHeaders,
  )
  const mcpRunWithParams = await api('POST', '/api/apps/collab-demo/run', { params: { batch: 2 } }, mcpHeaders)
  record(
    'AI 写参数、写密钥、带参运行一律 403',
    [mcpWriteParams, mcpWriteSecret, mcpRunWithParams].every(
      (item) => item.status === 403 && item.error?.code === 'PARAMS_USER_ONLY',
    ),
    `${mcpWriteParams.status}/${mcpWriteSecret.status}/${mcpRunWithParams.status}`,
  )

  // ---- 2.5 MCP 装机向导：先侦察再提草稿 + 读草稿，确认前不落盘 ----
  const draftSource = path.join(root, 'sources', 'mcp-tool')
  write(path.join(draftSource, 'main.js'), "console.log('mcp-tool ok')\nprocess.exit(0)\n")
  const inspectCall = await mcp.request('tools/call', {
    name: 'inspect_source',
    arguments: { source: { kind: 'local', path: draftSource } },
  })
  const inspectData = JSON.parse(inspectCall.result?.content?.[0]?.text ?? '{}')
  record(
    'MCP inspect_source 只读侦察返回 suggestedType / topEntries / securityPreview 且不落盘',
    inspectCall.result?.isError !== true &&
      inspectData.suggestedType === 'script' &&
      Array.isArray(inspectData.topEntries) &&
      inspectData.topEntries.some((e) => e.name === 'main.js') &&
      inspectData.securityPreview?.level === 'green' &&
      !fs.existsSync(path.join(root, 'apps', 'mcp-draft')),
    `suggestedType=${inspectData.suggestedType} level=${inspectData.securityPreview?.level}`,
  )
  const draftMark = sse.events.length
  const wizardCall = await mcp.request('tools/call', {
    name: 'prepare_install_wizard',
    arguments: {
      open: false,
      plan: {
        id: 'mcp-draft',
        type: 'script',
        name: 'MCP 草稿小工具',
        description: '由 MCP 提草稿、等用户在界面确认',
        source: { kind: 'local', path: draftSource },
        shortcut: false,
      },
      dataDir: { mode: 'default' },
      icon: { kind: 'builtin', name: 'globe', base: 'blue' },
    },
  })
  const wizardText = wizardCall.result?.content?.[0]?.text ?? '{}'
  // MCP 工具成功时直接把 data 作为文本返回（没有外层 ok/data 包装）。
  const wizardData = JSON.parse(wizardText)
  record(
    'MCP prepare_install_wizard 返回 draftId / wizardUrl / 预检摘要 / next',
    wizardCall.result?.isError !== true &&
      /^draft-[a-z0-9]+-[a-z0-9]{4}$/.test(wizardData.draftId ?? '') &&
      wizardData.status === 'pending' &&
      String(wizardData.wizardUrl).includes(`/#/install/${wizardData.draftId}`) &&
      typeof wizardData.expiresAt === 'string' &&
      wizardData.preflight?.ok === true &&
      ['green', 'yellow', 'red'].includes(wizardData.preflight?.securityLevel) &&
      Array.isArray(wizardData.preflight?.blockers) &&
      String(wizardData.next).includes('确认安装'),
    `draftId=${wizardData.draftId} security=${wizardData.preflight?.securityLevel} next=${String(wizardData.next).slice(0, 18)}…`,
  )
  const draftEvent = await waitEvent('install_draft', (data) => data.action === 'created' && data.draftId === wizardData.draftId, { from: draftMark })
  const appsAfterDraft = await must('GET', '/api/apps')
  record(
    '草稿创建后 appsDir 无任何落盘，并推送 install_draft 事件',
    Boolean(draftEvent) &&
      draftEvent.data?.status === 'pending' &&
      !fs.existsSync(path.join(root, 'apps', 'mcp-draft')) &&
      !appsAfterDraft.some((app) => app.id === 'mcp-draft'),
    `event=${draftEvent?.data?.action} cageExists=${fs.existsSync(path.join(root, 'apps', 'mcp-draft'))}`,
  )
  const readDraftCall = await mcp.request('tools/call', { name: 'get_install_draft', arguments: { draftId: wizardData.draftId } })
  const readDraftText = readDraftCall.result?.content?.[0]?.text ?? '{}'
  const readDraft = JSON.parse(readDraftText)
  record(
    'MCP get_install_draft 读回草稿（status / progress / result / error）',
    readDraftCall.result?.isError !== true &&
      readDraft.draftId === wizardData.draftId &&
      readDraft.status === 'pending' &&
      readDraft.plan?.id === 'mcp-draft' &&
      readDraft.progress?.phase === 'idle' &&
      readDraft.result === null &&
      readDraft.error === null,
    `status=${readDraft.status} phase=${readDraft.progress?.phase}`,
  )
  const badWizardCall = await mcp.request('tools/call', {
    name: 'prepare_install_wizard',
    arguments: { open: false, plan: { id: 'mcp-bad-form', type: 'docker', source: { kind: 'local', path: draftSource } } },
  })
  const badWizardPayload = JSON.parse(badWizardCall.result?.content?.[0]?.text ?? '{}')
  record(
    'MCP prepare_install_wizard 对非 4 类形态如实返回 UNSUPPORTED_FORM',
    badWizardCall.result?.isError === true && badWizardPayload.error?.code === 'UNSUPPORTED_FORM',
    `isError=${badWizardCall.result?.isError} code=${badWizardPayload.error?.code}`,
  )
  const mcpCancelDraft = await api('POST', `/api/install/drafts/${wizardData.draftId}/cancel`, {}, mcpHeaders)
  const mcpScaffold = await api(
    'POST',
    '/api/install/scaffold',
    { id: 'mcp-bypass', type: 'script', source: { kind: 'local', path: draftSource } },
    mcpHeaders,
  )
  const mcpDeps = await api('POST', '/api/install/deps', { id: 'mcp-bypass' }, mcpHeaders)
  const mcpFinalize = await api('POST', '/api/install/finalize', { id: 'mcp-bypass' }, mcpHeaders)
  const mcpRollback = await api('POST', '/api/install/rollback', { id: 'mcp-bypass' }, mcpHeaders)
  record(
    'MCP 调用旧装机写入接口与代取消草稿一律 403 且无副作用',
    mcpCancelDraft.status === 403 &&
      mcpScaffold.status === 403 &&
      mcpDeps.status === 403 &&
      mcpFinalize.status === 403 &&
      mcpRollback.status === 403 &&
      !fs.existsSync(path.join(root, 'apps', 'mcp-bypass')),
    `${mcpCancelDraft.status}/${mcpScaffold.status}/${mcpDeps.status}/${mcpFinalize.status}/${mcpRollback.status}`,
  )
  const cancelMark = sse.events.length
  const cancelledDraft = await api('POST', `/api/install/drafts/${wizardData.draftId}/cancel`, {})
  const cancelledEvent = await waitEvent('install_draft', (data) => data.action === 'cancelled' && data.draftId === wizardData.draftId, { from: cancelMark })
  record(
    '取消 MCP 草稿后推送 install_draft cancelled 且仍未落盘',
    cancelledDraft.ok === true &&
      cancelledDraft.data?.draft?.status === 'cancelled' &&
      Boolean(cancelledEvent) &&
      !fs.existsSync(path.join(root, 'apps', 'mcp-draft')),
    `status=${cancelledDraft.data?.draft?.status} event=${cancelledEvent?.data?.action}`,
  )

  // ---- 3. policy modes ----
  const initialPolicy = await must('GET', '/api/policy')
  record('默认策略为 ask（每次询问）', initialPolicy.mode === 'ask', `mode=${initialPolicy.mode} 超时=${initialPolicy.approvalTimeoutMs}ms`)

  await must('PUT', '/api/policy', { mode: 'deny' })
  const denied = await api('POST', '/api/custom-actions', {
    appId: 'collab-demo',
    actionType: 'run_command',
    command: 'node app/probe.js',
    reason: '自测：deny 模式应当直接拦截',
  })
  record(
    'deny 模式直接拦截且不执行',
    denied.status === 403 && denied.error?.code === 'POLICY_DENIED' && !fs.existsSync(path.join(cage, 'outputs', 'probe.txt')),
    `${denied.status} ${denied.error?.code} mode=${denied.error?.details?.mode}`,
  )

  await must('PUT', '/api/policy', { mode: 'ask', approvalTimeoutMs: 60000 })
  const mark = sse.events.length
  const askCall = api('POST', '/api/custom-actions', {
    appId: 'collab-demo',
    actionType: 'run_command',
    command: 'node app/probe.js',
    reason: '自测：ask 模式需要人工审批',
  })
  const pendingEvent = await waitEvent('pending_approval', (data) => data.kind === 'custom_action', { from: mark })
  const queue = await must('GET', '/api/approvals')
  await must('POST', `/api/approvals/${pendingEvent?.data?.id}/decision`, { decision: 'approve', note: '自测同意' })
  const askResult = await askCall
  const probeFile = path.join(cage, 'outputs', 'probe.txt')
  record(
    'ask 模式：SSE 收到待审批 → 同意后在笼内真实执行',
    Boolean(pendingEvent) &&
      queue.approvals.length === 1 &&
      askResult.ok &&
      askResult.data.ok === true &&
      fs.existsSync(probeFile) &&
      fs.readFileSync(probeFile, 'utf8').includes(cage),
    `待审批=${queue.approvals.length} 退出码=${askResult.data?.exitCode} 落盘=${fs.existsSync(probeFile)}`,
  )

  const rejectMark = sse.events.length
  const rejectCall = api('POST', '/api/custom-actions', {
    appId: 'collab-demo',
    actionType: 'run_command',
    command: 'node app/probe.js',
    reason: '自测：拒绝路径',
  })
  const rejectEvent = await waitEvent('pending_approval', (data) => data.kind === 'custom_action', { from: rejectMark })
  await must('POST', `/api/approvals/${rejectEvent?.data?.id}/decision`, { decision: 'reject', note: '自测拒绝' })
  const rejectResult = await rejectCall
  const resolvedEvent = await waitEvent('approval_resolved', (data) => data.decision === 'reject', { from: rejectMark })
  record(
    'ask 模式：拒绝后不执行并推送审批结果',
    rejectResult.status === 403 && rejectResult.error?.code === 'POLICY_DENIED' && Boolean(resolvedEvent),
    `${rejectResult.status} ${rejectResult.error?.code} resolved=${resolvedEvent?.data?.decision}`,
  )

  await must('PUT', '/api/policy', { mode: 'allow' })
  const allowOk = await api('POST', '/api/custom-actions', {
    appId: 'collab-demo',
    actionType: 'list_path',
    targetPaths: ['app'],
    reason: '自测：allow 模式笼内列目录',
  })
  record('allow 模式：笼内动作自动放行', allowOk.ok && allowOk.data.ok === true, `entries=${allowOk.data?.entries?.[0]?.entries?.length}`)

  const cwdEscape = await api('POST', '/api/custom-actions', {
    appId: 'collab-demo',
    actionType: 'run_command',
    command: 'echo hi',
    cwd: 'C:\\Windows',
    reason: '自测：工作目录越出笼子',
  })
  const registryHit = await api('POST', '/api/custom-actions', {
    appId: 'collab-demo',
    actionType: 'run_command',
    command: 'reg add HKLM\\Software\\Evil /v x /d 1',
    reason: '自测：修改注册表',
  })
  const privilegeHit = await api('POST', '/api/custom-actions', {
    appId: 'collab-demo',
    actionType: 'run_command',
    command: 'net user hacker /add',
    reason: '自测：提权',
  })
  const sshHit = await api('POST', '/api/custom-actions', {
    appId: 'collab-demo',
    actionType: 'read_path',
    targetPaths: ['C:\\Users\\someone\\.ssh\\id_rsa'],
    reason: '自测：读取凭据目录',
  })
  const redLineIds = [cwdEscape, registryHit, privilegeHit, sshHit].map((item) => (item.error?.details?.violations ?? []).map((v) => v.id).join('+'))
  record(
    'allow 模式：三条硬红线依然拦截',
    [cwdEscape, registryHit, privilegeHit, sshHit].every((item) => item.status === 403 && item.error?.code === 'POLICY_DENIED') &&
      redLineIds[0].includes('cwd-escape') &&
      redLineIds[1].includes('registry') &&
      redLineIds[2].includes('privilege') &&
      redLineIds[3].includes('sensitive-read'),
    `cwd=${redLineIds[0]} 注册表=${redLineIds[1]} 提权=${redLineIds[2]} 凭据=${redLineIds[3]}`,
  )

  // ---- 4. MCP uninstall always needs a human ----
  const uninstallMark = sse.events.length
  const uninstallCall = mcp.request('tools/call', { name: 'uninstall_app', arguments: { appId: 'collab-demo' } })
  const uninstallEvent = await waitEvent('pending_approval', (data) => data.kind === 'uninstall', { from: uninstallMark, timeoutMs: 20000 })
  await must('POST', `/api/approvals/${uninstallEvent?.data?.id}/decision`, { decision: 'reject', note: '自测拒绝卸载' })
  const uninstallResult = await uninstallCall
  const uninstallText = uninstallResult.result?.content?.[0]?.text ?? '{}'
  const appsAfter = await must('GET', '/api/apps')
  record(
    'MCP uninstall_app 在 allow 模式下仍强制人工审批：拒绝则应用完好',
    Boolean(uninstallEvent) &&
      uninstallResult.result?.isError === true &&
      JSON.parse(uninstallText).error?.code === 'POLICY_DENIED' &&
      appsAfter.some((app) => app.id === 'collab-demo') &&
      fs.existsSync(path.join(cage, 'agenttrace.app.json')),
    `isError=${uninstallResult.result?.isError} 应用仍在台账=${appsAfter.some((app) => app.id === 'collab-demo')}`,
  )

  // ---- 5. system ledger ----
  const systemLogs = await must('GET', '/api/system/logs?category=system&limit=200')
  const mcpLogs = await must('GET', '/api/system/logs?category=mcp&limit=200')
  const escalationLogs = await must('GET', '/api/system/logs?category=escalation&limit=200')
  const appLogs = await must('GET', '/api/system/logs?appId=collab-demo&limit=200')
  const deniedLogs = await must('GET', '/api/system/logs?status=denied&limit=200')
  const mcpActions = [...new Set(mcpLogs.entries.map((entry) => entry.action))]
  record(
    '系统日志：system / mcp / escalation 三类齐全且可筛选',
    systemLogs.entries.length > 0 &&
      mcpLogs.entries.length > 0 &&
      escalationLogs.entries.length > 0 &&
      appLogs.entries.every((entry) => entry.appId === 'collab-demo') &&
      deniedLogs.entries.every((entry) => entry.status === 'denied') &&
      mcpActions.includes('list_apps') &&
      mcpActions.includes('get_app_logs') &&
      mcpActions.includes('uninstall_app'),
    `system=${systemLogs.entries.length} mcp=${mcpLogs.entries.length} escalation=${escalationLogs.entries.length} 工具=${mcpActions.join(',')}`,
  )
  const descending = mcpLogs.entries.every((entry, index, list) => index === 0 || list[index - 1].at >= entry.at)
  record(
    '系统日志倒序返回且带耗时',
    descending && mcpLogs.entries.every((entry) => typeof entry.durationMs === 'number'),
    `倒序=${descending} 末条=${mcpLogs.entries[0]?.action}`,
  )
  const multiStatus = await must('GET', '/api/system/logs?status=denied,failed&limit=200')
  const pagedLogs = await must('GET', '/api/system/logs?limit=2&offset=2')
  record(
    '系统日志：status 多值筛选与 offset 分页',
    multiStatus.entries.length > 0 &&
      multiStatus.entries.every((entry) => entry.status === 'denied' || entry.status === 'failed') &&
      pagedLogs.offset === 2 &&
      pagedLogs.total >= 4 &&
      typeof pagedLogs.truncated === 'boolean' &&
      pagedLogs.entries.every((entry) => !mcpLogs.entries.slice(0, 2).some((first) => first.id === entry.id)),
    `多值=${multiStatus.entries.length} 第 3 页起=${pagedLogs.entries.length} total=${pagedLogs.total}`,
  )
  const escalationActions = [...new Set(escalationLogs.entries.map((entry) => entry.action))]
  record(
    '越界申请全流程入账（申请 / 判定 / 审批 / 执行）',
    escalationActions.includes('approval.requested') &&
      escalationActions.includes('approval.approve') &&
      escalationActions.includes('approval.reject') &&
      escalationActions.includes('custom_action.executed') &&
      escalationActions.includes('custom_action.blocked'),
    escalationActions.join(','),
  )

  const seenEvents = new Set(sse.events.map((item) => item.event))
  record(
    'SSE 推送四类轻量事件',
    ['pending_approval', 'approval_resolved', 'system_log', 'app_state'].every((name) => seenEvents.has(name)),
    [...seenEvents].join(','),
  )

  // ---- user uninstall needs no approval & emits uninstall_progress SSE ----
  const userUninstallMark = sse.events.length
  const userUninstall = await api('POST', '/api/apps/collab-demo/uninstall', { keepData: false })
  await waitEvent('uninstall_progress', (data) => data.step === 'done' && data.appId === 'collab-demo', {
    from: userUninstallMark,
  })
  const uninstallStepsSeen = sse.events
    .slice(userUninstallMark)
    .filter((item) => item.event === 'uninstall_progress' && item.data?.appId === 'collab-demo')
    .map((item) => `${item.data.step}:${item.data.status}`)
  record(
    '用户直接卸载不需要审批并实时推送 uninstall_progress 事件',
    userUninstall.ok === true &&
      uninstallStepsSeen.includes('stop:done') &&
      uninstallStepsSeen.includes('recycle:done') &&
      uninstallStepsSeen.includes('done:done'),
    `status=${userUninstall.status} steps=${uninstallStepsSeen.join(' -> ')}`,
  )
}

async function cleanup() {
  try {
    sse.controller?.abort()
  } catch {
    /* ignore */
  }
  mcp?.close()
  if (daemon?.pid) await killTrees([daemon.pid]).catch(() => {})
  await sleep(500)
  if (root && fs.existsSync(root)) {
    try {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 })
    } catch (error) {
      console.log(`清理临时目录失败：${error.message}`)
    }
  }
  const leftover = root ? matchCageProcesses(await scanSystem().catch(() => ({ processes: [], children: new Map() })), root).all : []
  console.log(`清理：临时根目录${fs.existsSync(root) ? '仍存在' : '已删除'}；残留进程=${leftover.length}`)
  if (leftover.length > 0) console.log(`残留 pid：${leftover.join(', ')}`)
}

try {
  await run()
} catch (error) {
  record('自测流程异常中断', false, error.message)
  if (mcp?.stderr) console.log('---- MCP stderr ----\n' + mcp.stderr.slice(-1500))
  if (daemonLog.length > 0) console.log('---- 守护进程输出 ----\n' + daemonLog.join('').slice(-2000))
} finally {
  await cleanup()
}

const failed = results.filter((item) => !item.ok)
console.log(`\n协作自测结果：${results.length - failed.length}/${results.length} 通过`)
if (failed.length > 0) {
  for (const item of failed) console.log(`  未通过：${item.name} —— ${item.detail}`)
  process.exit(1)
}
