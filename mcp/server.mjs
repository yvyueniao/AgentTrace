#!/usr/bin/env node
// Extremely thin MCP bridge over stdio JSON-RPC.
// It keeps no business state: every tool call is forwarded to the local AgentTrace daemon
// (127.0.0.1:4399, override with AGENTTRACE_PORT) with an mcp actor header, so the daemon
// owns the policy, the audit ledger and the real work.
import readline from 'node:readline'

const PORT = Number(process.env.AGENTTRACE_PORT ?? 4399)
const BASE = `http://127.0.0.1:${PORT}`
const SERVER_NAME = 'agenttrace'
const SERVER_VERSION = '0.3.0'
const SUPPORTED_PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05']
const DEFAULT_PROTOCOL = '2024-11-05'
const DAEMON_DOWN =
  'AgentTrace 主服务未启动。请先运行 `npm run daemon`（或双击 AgentTrace 启动），确认 http://127.0.0.1:' +
  PORT +
  ' 可访问后再调用本工具。'

const INSTRUCTIONS =
  'AgentTrace 管理用户本机通过它安装的小工具。标准流程：先侦察来源并如实判断形态与数据目录外迁能力 → 调用 prepare_install_wizard 提交装机草稿并拉起图形化确认页 → ' +
  '等待用户在界面核对并点击「确认安装」→ 用 get_install_draft 读取结果。' +
  'AI 不能代替用户确认、不能代选文件夹、不能代上传图标；卸载必须由用户人工审批；越界动作只能走 request_custom_action，并如实转述风险。' +
  'preflight_install / scaffold_app / finalize_install 为兼容路径，优先走向导。'

const TOOLS = [
  {
    name: 'list_apps',
    description: '列出 AgentTrace 托管的全部应用：形态、运行状态、端口、磁盘占用与备注。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_app_detail',
    description: '查看单个应用的详情：进程树、端口、磁盘三段占用、最近采样点与活跃外部连接数。',
    inputSchema: {
      type: 'object',
      properties: { appId: { type: 'string', description: '应用 id' }, hours: { type: 'number', description: '指标回溯小时数' } },
      required: ['appId'],
    },
  },
  {
    name: 'get_app_logs',
    description: '读取应用运行日志末尾若干行（默认 80 行），常见 Key / Token / Bearer 自动脱敏。',
    inputSchema: {
      type: 'object',
      properties: { appId: { type: 'string' }, lines: { type: 'number', description: '末尾行数，默认 80' } },
      required: ['appId'],
    },
  },
  {
    name: 'run_checkup',
    description: '一键体检：久未使用、偷跑或异常写盘、端口冲突、磁盘占用。',
    inputSchema: { type: 'object', properties: { appId: { type: 'string', description: '只查某个应用，留空则全量' } } },
  },
  {
    name: 'preflight_install',
    description: '【兼容路径，优先走向导】安装前预检：形态准入、电脑适配、静态安全初筛（红/黄/绿）与端口分配。',
    inputSchema: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['web_service', 'static_web', 'script', 'portable_exe'] },
        source: {
          type: 'object',
          properties: { kind: { type: 'string', enum: ['local', 'zip', 'git'] }, path: { type: 'string' }, url: { type: 'string' }, ref: { type: 'string' } },
          required: ['kind'],
        },
        port: { type: 'number' },
        requirements: { type: 'object', properties: { node: { type: 'string' }, python: { type: 'string' }, diskMB: { type: 'number' }, gpu: { type: 'boolean' } } },
      },
      required: ['type', 'source'],
    },
  },
  {
    name: 'scaffold_app',
    description: '【兼容路径，优先走向导】建标准化笼子并把程序放进 app/。安全初筛为红色时，必须先向用户说明并取得明确同意，才能传 acceptRisk。',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '小写字母、数字与 . _ -' },
        type: { type: 'string', enum: ['web_service', 'static_web', 'script', 'portable_exe'] },
        name: { type: 'string' },
        source: { type: 'object', properties: { kind: { type: 'string', enum: ['local', 'zip', 'git'] }, path: { type: 'string' }, url: { type: 'string' }, ref: { type: 'string' } }, required: ['kind'] },
        port: { type: 'number' },
        acceptRisk: { type: 'boolean', description: '仅在用户明确同意红色风险后使用' },
      },
      required: ['id', 'type', 'source'],
    },
  },
  {
    name: 'prepare_install_wizard',
    description:
      '首选装机入口：提交装机草稿（plan / dataDir / icon），守护进程会真实执行预检并拉起图形化装机确认页；用户确认前不会写入托管目录。返回 draftId 与 wizardUrl 后请等待用户操作，再用 get_install_draft 读取结果。',
    inputSchema: {
      type: 'object',
      properties: {
        plan: {
          type: 'object',
          properties: {
            id: { type: 'string', description: '小写字母、数字与 . _ -' },
            type: { type: 'string', enum: ['web_service', 'static_web', 'script', 'portable_exe'] },
            name: { type: 'string' },
            description: { type: 'string' },
            source: {
              type: 'object',
              properties: { kind: { type: 'string', enum: ['local', 'zip', 'git'] }, path: { type: 'string' }, url: { type: 'string' }, ref: { type: 'string' } },
              required: ['kind'],
            },
            port: { type: 'number' },
            requirements: { type: 'object', properties: { node: { type: 'string' }, python: { type: 'string' }, diskMB: { type: 'number' }, gpu: { type: 'boolean' } } },
            shortcut: { type: 'boolean' },
            envKeyNames: { type: 'array', items: { type: 'string' }, description: '只写键名，严禁写值' },
            params: {
          type: 'array',
          description: '可选：只挑 3～6 个小白日常高频参数并现场写清白话 label 与 desc（过滤 debug/port/log-level 等底层开关）；secret 只写 envKey，严禁写值',
        },
            manifest: { type: 'object' },
            dataPaths: { type: 'array', items: { type: 'string' } },
            outputPaths: { type: 'array', items: { type: 'string' } },
            externalPaths: { type: 'array', items: { type: 'string' } },
            verifyTimeoutMs: { type: 'number' },
          },
          required: ['id', 'type', 'source'],
        },
        dataDir: {
          type: 'object',
          properties: {
            mode: { type: 'string', enum: ['default', 'custom'] },
            path: { type: 'string', description: '仅 custom 时使用：笼外绝对路径' },
            support: {
              type: 'object',
              properties: {
                supported: { type: 'boolean' },
                via: { type: 'string', enum: ['env', 'arg', 'none'] },
                evidence: { type: 'string', description: '判断依据，例如软件读取了哪个环境变量或参数' },
              },
            },
            wiring: {
              type: 'object',
              properties: {
                envKey: { type: 'string', description: 'via=env 时必填' },
                arg: {
                  description: 'via=arg 时必填，值必须含 ${DATA}；可为字符串（按空白拆分）或字符串数组',
                  oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
                },
              },
            },
          },
        },
        icon: {
          type: 'object',
          properties: { kind: { type: 'string', enum: ['builtin'] }, name: { type: 'string' }, base: { type: 'string' } },
          description: '预填内置图标；自定义图标只能由用户在界面里上传',
        },
        open: { type: 'boolean', description: '是否自动打开浏览器向导，默认 true' },
      },
      required: ['plan'],
    },
  },
  {
    name: 'get_install_draft',
    description: '读取装机草稿的当前状态、进度（progress）、安装结果（result）或失败原因（error）。只读，不会替用户确认安装。',
    inputSchema: {
      type: 'object',
      properties: { draftId: { type: 'string', description: 'prepare_install_wizard 返回的 draftId' } },
      required: ['draftId'],
    },
  },
  {
    name: 'finalize_install',
    description: '【兼容路径，优先走向导】安装依赖并真机验收、写说明书（失败自动回滚）。step 可选 deps / finalize / all（默认 all）。密钥只写键名到 envKeyNames。',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        step: { type: 'string', enum: ['deps', 'finalize', 'all'] },
        shortcut: { type: 'boolean', description: '验收通过后生成桌面托管快捷方式' },
        manifest: { type: 'object', description: '对自动识别结果的字段级覆盖，例如 launch.args' },
        envKeyNames: { type: 'array', items: { type: 'string' }, description: '只写键名，严禁写值' },
        dataPaths: { type: 'array', items: { type: 'string' } },
        outputPaths: { type: 'array', items: { type: 'string' } },
        externalPaths: { type: 'array', items: { type: 'string' } },
        params: {
          type: 'array',
          description: '可选：装机时抽离的可调参数声明；secret 只写 envKey，严禁写值',
        },
        verifyTimeoutMs: { type: 'number' },
      },
      required: ['id'],
    },
  },
  {
    name: 'control_app',
    description: '控制已托管应用：start / stop / restart / run_once / create_shortcut。',
    inputSchema: {
      type: 'object',
      properties: { appId: { type: 'string' }, action: { type: 'string', enum: ['start', 'stop', 'restart', 'run_once', 'create_shortcut'] } },
      required: ['appId', 'action'],
    },
  },
  {
    name: 'uninstall_app',
    description: '卸载应用。AI 调用一律强制进入人工审批队列：用户同意前不会删除任何东西，被拒绝或超时则应用保持原样。',
    inputSchema: {
      type: 'object',
      properties: {
        appId: { type: 'string' },
        keepData: { type: 'boolean', description: '是否先备份 data/ 与 outputs/' },
        deleteExternalPaths: { type: 'array', items: { type: 'string' }, description: '说明书中登记过的笼外路径' },
      },
      required: ['appId'],
    },
  },
  {
    name: 'get_policy',
    description: '查看当前越界执行策略（deny / ask / allow）、审批超时与待审批数量。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'request_custom_action',
    description: '越界受控通道：在指定笼子内执行自定义动作。必须写明 reason，由策略守卫仲裁；命中硬红线在任何模式下都会被拦截。',
    inputSchema: {
      type: 'object',
      properties: {
        appId: { type: 'string' },
        actionType: { type: 'string', enum: ['run_command', 'read_path', 'list_path'] },
        command: { type: 'string', description: 'run_command 时必填，工作目录锁在笼子内' },
        targetPaths: { type: 'array', items: { type: 'string' }, description: 'read_path / list_path 时必填，必须在笼子内' },
        cwd: { type: 'string', description: '可选，必须位于笼子内' },
        reason: { type: 'string', description: '为什么要越界执行' },
      },
      required: ['appId', 'actionType', 'reason'],
    },
  },
]

function requireString(value, field) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`缺少必填参数 ${field}`)
  }
  return value.trim()
}

async function callDaemon(method, urlPath, body, tool) {
  let response
  try {
    response = await fetch(BASE + urlPath, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-AgentTrace-Actor': 'mcp', 'X-AgentTrace-Tool': tool },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(600000),
    })
  } catch {
    return { ok: false, error: { code: 'DAEMON_NOT_RUNNING', message: DAEMON_DOWN } }
  }
  const payload = await response.json().catch(() => null)
  if (!payload) {
    return { ok: false, error: { code: 'BAD_RESPONSE', message: `守护进程返回了非 JSON 响应（HTTP ${response.status}）` } }
  }
  return payload
}

const HANDLERS = {
  list_apps: () => callDaemon('GET', '/api/apps?fresh=1', undefined, 'list_apps'),
  get_app_detail: (args) => {
    const id = encodeURIComponent(requireString(args.appId, 'appId'))
    const hours = args.hours ? `&hours=${Number(args.hours)}` : ''
    return callDaemon('GET', `/api/apps/${id}?fresh=1${hours}`, undefined, 'get_app_detail')
  },
  get_app_logs: (args) => {
    const id = encodeURIComponent(requireString(args.appId, 'appId'))
    const lines = Math.min(2000, Math.max(1, Number(args.lines ?? 80) || 80))
    return callDaemon('GET', `/api/apps/${id}/logs?tail=${lines}`, undefined, 'get_app_logs')
  },
  run_checkup: (args) => callDaemon('POST', '/api/checkup', args.appId ? { id: args.appId } : {}, 'run_checkup'),
  preflight_install: (args) =>
    callDaemon('POST', '/api/install/preflight', { type: args.type, source: args.source, port: args.port, requirements: args.requirements }, 'preflight_install'),
  prepare_install_wizard: async (args) => {
    const body = { plan: args.plan }
    if (args.dataDir !== undefined) body.dataDir = args.dataDir
    if (args.icon !== undefined) body.icon = args.icon
    if (args.open !== undefined) body.open = args.open
    const payload = await callDaemon('POST', '/api/install/drafts', body, 'prepare_install_wizard')
    if (payload.ok === true && payload.data?.draft) {
      const draft = payload.data.draft
      return {
        ok: true,
        data: {
          draftId: draft.draftId,
          status: draft.status,
          wizardUrl: draft.wizardUrl,
          expiresAt: draft.expiresAt,
          preflight: {
            ok: draft.preflight?.ok === true,
            securityLevel: draft.preflight?.security?.level ?? 'unknown',
            requiresUserConsent: draft.preflight?.requiresUserConsent === true,
            blockers: draft.preflight?.blockers ?? [],
          },
          next: '已为用户拉起图形化装机确认页，请等待用户在界面点击「确认安装」；在用户确认前不要调用任何安装工具。确认后用 get_install_draft 读取结果。',
        },
      }
    }
    return payload
  },
  get_install_draft: async (args) => {
    const draftId = requireString(args.draftId, 'draftId')
    const payload = await callDaemon('GET', `/api/install/drafts/${encodeURIComponent(draftId)}`, undefined, 'get_install_draft')
    if (payload.ok === true && payload.data?.draft) return { ok: true, data: payload.data.draft }
    return payload
  },
  scaffold_app: (args) =>
    callDaemon(
      'POST',
      '/api/install/scaffold',
      { id: args.id, type: args.type, name: args.name, source: args.source, port: args.port, acceptRisk: args.acceptRisk === true },
      'scaffold_app',
    ),
  finalize_install: async (args) => {
    const id = requireString(args.id, 'id')
    const step = args.step ?? 'all'
    const steps = []
    if (step === 'all' || step === 'deps') {
      const deps = await callDaemon('POST', '/api/install/deps', { id, rollbackOnFailure: true }, 'finalize_install')
      steps.push({ step: 'deps', ...deps })
      if (!deps.ok) {
        return { ok: false, error: { code: deps.error?.code ?? 'DEPS_INSTALL_FAILED', message: deps.error?.message ?? '依赖安装失败', details: { steps, ...deps.error?.details } } }
      }
    }
    if (step === 'all' || step === 'finalize') {
      const finalize = await callDaemon(
        'POST',
        '/api/install/finalize',
        {
          id,
          shortcut: args.shortcut === true,
          manifest: args.manifest,
          envKeyNames: args.envKeyNames,
          dataPaths: args.dataPaths,
          outputPaths: args.outputPaths,
          externalPaths: args.externalPaths,
          params: args.params,
          verifyTimeoutMs: args.verifyTimeoutMs,
        },
        'finalize_install',
      )
      steps.push({ step: 'finalize', ...finalize })
      if (!finalize.ok) {
        return { ok: false, error: { code: finalize.error?.code ?? 'VERIFY_FAILED', message: finalize.error?.message ?? '真机验收未通过', details: { steps, ...finalize.error?.details } } }
      }
    }
    return { ok: true, data: { steps } }
  },
  control_app: async (args) => {
    const id = encodeURIComponent(requireString(args.appId, 'appId'))
    switch (args.action) {
      case 'start':
        return callDaemon('POST', `/api/apps/${id}/start`, { source: 'mcp' }, 'control_app')
      case 'stop':
        return callDaemon('POST', `/api/apps/${id}/stop`, undefined, 'control_app')
      case 'restart': {
        const stopped = await callDaemon('POST', `/api/apps/${id}/stop`, undefined, 'control_app')
        if (!stopped.ok) return stopped
        return callDaemon('POST', `/api/apps/${id}/start`, { source: 'mcp' }, 'control_app')
      }
      case 'run_once':
        return callDaemon('POST', `/api/apps/${id}/run`, {}, 'control_app')
      case 'create_shortcut':
        return callDaemon('POST', `/api/apps/${id}/shortcut`, {}, 'control_app')
      default:
        return { ok: false, error: { code: 'INVALID_ACTION', message: 'action 只能是 start / stop / restart / run_once / create_shortcut' } }
    }
  },
  uninstall_app: (args) => {
    const id = encodeURIComponent(requireString(args.appId, 'appId'))
    return callDaemon(
      'POST',
      `/api/apps/${id}/uninstall`,
      { keepData: args.keepData === true, deleteExternalPaths: args.deleteExternalPaths ?? [] },
      'uninstall_app',
    )
  },
  get_policy: () => callDaemon('GET', '/api/policy', undefined, 'get_policy'),
  request_custom_action: (args) =>
    callDaemon(
      'POST',
      '/api/custom-actions',
      { appId: args.appId, actionType: args.actionType, command: args.command, targetPaths: args.targetPaths, cwd: args.cwd, reason: args.reason },
      'request_custom_action',
    ),
}

function toolResult(payload) {
  const failed = payload.ok !== true || payload.data?.ok === false
  const body = failed ? { error: payload.error ?? payload.data?.rejected ?? { code: 'REJECTED', message: '未通过' }, data: payload.data } : payload.data
  return { content: [{ type: 'text', text: JSON.stringify(body, null, 2) }], isError: failed }
}

function write(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}

function respond(id, result) {
  write({ jsonrpc: '2.0', id, result })
}

function fail(id, code, message) {
  write({ jsonrpc: '2.0', id, error: { code, message } })
}

function pickProtocol(requested) {
  return SUPPORTED_PROTOCOLS.includes(requested) ? requested : DEFAULT_PROTOCOL
}

async function handle(message) {
  const { id, method, params } = message
  // Notifications carry no id and must not be answered.
  if (id === undefined || id === null) return
  try {
    switch (method) {
      case 'initialize':
        return respond(id, {
          protocolVersion: pickProtocol(params?.protocolVersion),
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
          instructions: INSTRUCTIONS,
        })
      case 'ping':
        return respond(id, {})
      case 'tools/list':
        return respond(id, { tools: TOOLS })
      case 'tools/call': {
        const name = params?.name
        const handler = HANDLERS[name]
        if (!handler) return fail(id, -32602, `未知工具：${name}`)
        let args = params?.arguments ?? {}
        if (typeof args === 'string') {
          try {
            args = JSON.parse(args)
          } catch {
            args = {}
          }
        }
        const payload = await handler(args)
        return respond(id, toolResult(payload))
      }
      case 'resources/list':
        return respond(id, { resources: [] })
      case 'prompts/list':
        return respond(id, { prompts: [] })
      default:
        return fail(id, -32601, `不支持的方法：${method}`)
    }
  } catch (error) {
    return respond(id, { content: [{ type: 'text', text: `AgentTrace MCP 调用失败：${error.message}` }], isError: true })
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
rl.on('line', (line) => {
  const trimmed = line.trim()
  if (trimmed === '') return
  let message
  try {
    message = JSON.parse(trimmed)
  } catch {
    fail(null, -32700, 'Parse error')
    return
  }
  handle(message).catch((error) => {
    process.stderr.write(`[agenttrace-mcp] ${error?.stack ?? error}\n`)
  })
})
rl.on('close', () => process.exit(0))

process.stderr.write(`[agenttrace-mcp] ready, forwarding to ${BASE}\n`)
