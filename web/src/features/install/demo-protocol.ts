declare const __AGENTTRACE_SKILL_MD__: string | undefined

// 构建时直接读取仓库真实的 skill/agenttrace-install/SKILL.md，不手写假文案。
export const REAL_SKILL_MD =
  typeof __AGENTTRACE_SKILL_MD__ === 'string' && __AGENTTRACE_SKILL_MD__.trim() !== ''
    ? __AGENTTRACE_SKILL_MD__
    : '（当前测试环境未注入 SKILL.md，完整原文位于仓库 skill/agenttrace-install/SKILL.md）'

export type SkillInlineToken =
  | { kind: 'text'; text: string }
  | { kind: 'bold'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'link'; label: string; href: string }

export type SkillMdBlock =
  | { kind: 'h1' | 'h2' | 'h3'; text: string }
  | { kind: 'p'; text: string }
  | { kind: 'ul' | 'ol'; items: string[] }
  | { kind: 'checklist'; items: { checked: boolean; text: string }[] }
  | { kind: 'table'; headers: string[]; rows: string[][] }
  | { kind: 'hr' }

export function parseInlineMarkdown(input: string): SkillInlineToken[] {
  const tokens: SkillInlineToken[] = []
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g
  let last = 0
  for (const match of input.matchAll(pattern)) {
    const idx = match.index ?? 0
    if (idx > last) tokens.push({ kind: 'text', text: input.slice(last, idx) })
    const raw = match[0]
    if (raw.startsWith('**') && raw.endsWith('**')) {
      tokens.push({ kind: 'bold', text: raw.slice(2, -2).replaceAll('`', '') })
    } else if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push({ kind: 'code', text: raw.slice(1, -1) })
    } else {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(raw)
      if (linkMatch) tokens.push({ kind: 'link', label: linkMatch[1], href: linkMatch[2] })
      else tokens.push({ kind: 'text', text: raw })
    }
    last = idx + raw.length
  }
  if (last < input.length) tokens.push({ kind: 'text', text: input.slice(last) })
  return tokens
}

export function parseSkillMarkdown(raw: string): {
  meta: { name?: string; description?: string } | null
  blocks: SkillMdBlock[]
} {
  let body = raw.replace(/\r\n/g, '\n')
  let meta: { name?: string; description?: string } | null = null
  const fm = /^---\n([\s\S]*?)\n---\n*/.exec(body)
  if (fm) {
    meta = {}
    for (const line of fm[1].split('\n')) {
      const sep = line.indexOf(':')
      if (sep <= 0) continue
      const k = line.slice(0, sep).trim()
      const v = line.slice(sep + 1).trim()
      if (k === 'name') meta.name = v
      if (k === 'description') meta.description = v
    }
    body = body.slice(fm[0].length)
  }

  const lines = body.split('\n')
  const blocks: SkillMdBlock[] = []
  let i = 0
  const splitCells = (line: string) =>
    line
      .trim()
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((cell) => cell.trim())

  while (i < lines.length) {
    const line = lines[i].trim()
    if (!line) {
      i += 1
      continue
    }
    if (/^---+$/.test(line)) {
      blocks.push({ kind: 'hr' })
      i += 1
      continue
    }
    if (line.startsWith('### ')) {
      blocks.push({ kind: 'h3', text: line.slice(4).trim() })
      i += 1
      continue
    }
    if (line.startsWith('## ')) {
      blocks.push({ kind: 'h2', text: line.slice(3).trim() })
      i += 1
      continue
    }
    if (line.startsWith('# ')) {
      blocks.push({ kind: 'h1', text: line.slice(2).trim() })
      i += 1
      continue
    }
    if (line.startsWith('|') && i + 1 < lines.length && /^\|[\s:|-]+\|?$/.test(lines[i + 1].trim())) {
      const headers = splitCells(line)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(splitCells(lines[i]))
        i += 1
      }
      blocks.push({ kind: 'table', headers, rows })
      continue
    }
    if (/^- \[[ xX]\] /.test(line)) {
      const items: { checked: boolean; text: string }[] = []
      while (i < lines.length) {
        const cur = lines[i].trim()
        const m = /^- \[([ xX])\] (.*)$/.exec(cur)
        if (!m) break
        items.push({ checked: m[1].toLowerCase() === 'x', text: m[2].trim() })
        i += 1
      }
      blocks.push({ kind: 'checklist', items })
      continue
    }
    if (line.startsWith('- ')) {
      const items: string[] = []
      while (i < lines.length && lines[i].trim().startsWith('- ')) {
        items.push(lines[i].trim().slice(2).trim())
        i += 1
      }
      blocks.push({ kind: 'ul', items })
      continue
    }
    if (/^\d+\.\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''))
        i += 1
      }
      blocks.push({ kind: 'ol', items })
      continue
    }
    const para: string[] = [line]
    i += 1
    while (i < lines.length) {
      const cur = lines[i].trim()
      if (
        !cur ||
        cur.startsWith('#') ||
        cur.startsWith('- ') ||
        cur.startsWith('|') ||
        /^---+$/.test(cur) ||
        /^\d+\.\s+/.test(cur)
      ) {
        break
      }
      para.push(cur)
      i += 1
    }
    blocks.push({ kind: 'p', text: para.join(' ') })
  }
  return { meta, blocks }
}

// 演示剧场与「AgentTrace 三层协作架构与协议演示」弹窗的结构化数据（零 Markdown 原始符号，直接对应真实 SKILL.md 与 12 个 MCP 接口）。
export const DEMO_AI_PROMPT =
  '帮我把这个本地论文精读工作台（知迹）装进 AgentTrace，方便以后一键启动和看运行日志，卸载时保留我的论文库。'

export const DEMO_RECON_STEPS = [
  {
    key: 'scan',
    title: '只读扫描源码目录',
    detail: '识别为 Python FastAPI + React 全栈网页工具（web_service），入口清楚，未发现 Docker/内核驱动等超范围依赖。',
  },
  {
    key: 'datadir',
    title: '探测数据目录外迁能力',
    detail: '检测到程序读取环境变量 STUDIO_DATA_DIR，支持你在安装时自选笼外数据目录，卸载默认完整保留。',
  },
  {
    key: 'params',
    title: '筛选常用配置与必填密钥',
    detail: '挑出 1 项启动前必填模型密钥与 3 项高频设置，屏蔽 host/reload/debug 等底层开关并附带白话解释。',
  },
  {
    key: 'security',
    title: '三档静态安全体检',
    detail: '扫描全部 38 个源码文件：0 高危红线、2 处中风险需留意（外部模型接口、PDF 子进程）、4 处低风险常规操作。',
  },
  {
    key: 'draft',
    title: '提交装机草稿并拉起向导',
    detail: '调用 MCP 工具 prepare_install_wizard，确认前绝不触碰托管软件目录，交由你核对后点「确认并安装」。',
  },
] as const

export const SKILL_PROTOCOL_SUMMARY = {
  lead: '安装技能（SKILL.md）约定 AI 助手在装机时的分工边界：AI 只做只读侦察、白话转述风险与参数起草，真正落盘、写密钥与启动验活全权交由确定性守护进程和用户本人完成。',
  supportedTypes: [
    { key: 'web_service', label: '网页工具（Node / Python 服务）' },
    { key: 'static_web', label: '静态网页（单文件 .html / 构建产物）' },
    { key: 'script', label: '小脚本（跑完即退 / 命令行工具）' },
    { key: 'portable_exe', label: '绿色便携软件（免安装 .exe）' },
  ],
  honestScope: '诚实止损边界：Docker 镜像、C/C++/Rust 源码编译、需要改系统驱动或注册表的软件一律如实告知不硬装。',
  redLines: [
    {
      no: '01',
      title: '唯一装机通道',
      desc: '先只读侦察（inspect_source / preflight_install），再提交草稿（prepare_install_wizard），严禁跳过目录规范私自搬文件或起进程。',
    },
    {
      no: '02',
      title: 'AI 绝不代确认',
      desc: '不可替用户点「确认安装」、修改草稿、上传图标、选择目录或填写密钥，越权接口服务端直接返回 403。',
    },
    {
      no: '03',
      title: '严禁虚构状态',
      desc: '预检未跑过就不知道风险；用户未点确认就是还没装；真机验活未通过就是没装上。',
    },
    {
      no: '04',
      title: '密钥只进笼内 .env',
      desc: '草稿阶段仅声明环境变量键名（envKey），绝不把任何真实密钥写进说明书、日志或对话回复。',
    },
    {
      no: '05',
      title: '不夸大安全口径',
      desc: '对外只称「规范化托管与受控协作」「进程 I/O 写入速率」，绝不宣称「绝对安全或系统级沙箱隔离」。',
    },
    {
      no: '06',
      title: '只管 4 类轻量形态',
      desc: '聚焦本地 web_service / static_web / script / portable_exe，超范围项目诚实止损。',
    },
    {
      no: '07',
      title: '不碰被管外进程',
      desc: '只监控与管理装进托管笼子的软件，不做全电脑进程扫描，不越权结束其他软件。',
    },
  ],
  workflow: [
    '1. 只读侦察（inspect_source）识别软件形态、入口、依赖与数据目录接线方式',
    '2. 预检评估（preflight_install）分配空闲端口并执行静态安全初筛',
    '3. 提炼参数并起草方案（prepare_install_wizard），自动拉起图形化确认向导',
    '4. 交由用户本人核对风险、选图标、填必填密钥后点击「确认并安装」',
    '5. 用 get_install_draft 轮询结果，如实转述访问地址、使用方式或失败日志',
  ],
} as const

export const MCP_TOOLS_GROUPS = [
  {
    group: '只读侦察与查询（8 个工具）',
    badge: '只读安全',
    tone: 'success',
    tools: [
      { name: 'list_apps', role: '查看所有已托管软件的运行状态、内存与磁盘占用' },
      { name: 'get_app_detail', role: '读取单个软件的进程树、端口监听与近 24 小时指标' },
      { name: 'get_app_logs', role: '读取受管软件的运行日志尾部，辅助排查报错' },
      { name: 'run_checkup', role: '执行四维一键体检（偷跑/写入异常、端口冲突、空间、久未用）' },
      { name: 'inspect_source', role: '只读分析本地目录、压缩包或仓库的软件形态与入口' },
      { name: 'preflight_install', role: '执行电脑环境适配、空闲端口分配与三档静态安全初筛' },
      { name: 'get_install_draft', role: '读取装机草稿当前进度、验活结果或失败日志' },
      { name: 'get_policy', role: '读取当前 AI 越界协作策略与硬红线拦截规则' },
    ],
  },
  {
    group: '装机起草（1 个工具）',
    badge: '仅写草稿，不落盘',
    tone: 'info',
    tools: [{ name: 'prepare_install_wizard', role: '提交结构化装机草稿并在浏览器拉起人工确认向导（绝不直接安装）' }],
  },
  {
    group: '受控运维与越界审批（3 个工具）',
    badge: '受策略与人工审批约束',
    tone: 'warning',
    tools: [
      { name: 'control_app', role: '按指令启动、停止托管软件或运行一次脚本' },
      { name: 'uninstall_app', role: '发起卸载申请，按策略强制触发人工审批，绝不私自删用户数据' },
      { name: 'request_custom_action', role: '遇到标准流程无法修复的问题时，申请在笼内执行额外命令并等待人工点同意' },
    ],
  },
] as const

export const MCP_FORBIDDEN_ACTIONS = [
  '禁止直接安装或写软件目录（旧直装接口已下架，MCP 调用一律 403）',
  '禁止代点「确认安装」或重试失败草稿（403）',
  '禁止修改已提交草稿的名称、图标或参数（403）',
  '禁止代用户填写或读取密钥值（403 SECRET_USER_ONLY）',
  '禁止替用户上传本地图标或取消草稿（403）',
  '禁止替用户打开本机文件夹选择框（403）',
] as const

export const DAEMON_CLOSED_LOOP = [
  {
    step: '1 · 独立托管笼子（5 个子目录）',
    desc: '仅在用户点击确认后创建 app / env / data / outputs / logs，彻底告别文件散落 C 盘或桌面。',
  },
  {
    step: '2 · 三档静态体检与人话转述',
    desc: '扫描源码并按高危红线 / 中风险需留意 / 低风险常规操作分级，用大白话讲清风险原因，不搞恐吓。',
  },
  {
    step: '3 · 笼内依赖隔离与密钥独立暂存',
    desc: 'Python venv 与 npm 缓存均隔离在软件自己的 env 目录内，密钥单独写入笼内 .env，不进说明书和审计日志。',
  },
  {
    step: '4 · 真机启动验活与自动回滚',
    desc: '实际拉起进程并探测端口/HTTP 响应与存活复核；任一步失败立即收集日志尾部并整包进回收站回滚。',
  },
  {
    step: '5 · 保数据卸载与受控审计台账',
    desc: '卸载先停进程、备份 data/outputs、清快捷方式再整包进回收站，笼外自选数据目录原样保留；全操作留痕可审计。',
  },
] as const

export const DEMO_MCP_PAYLOAD = {
  request: {
    tool: 'prepare_install_wizard',
    actor: 'mcp',
    arguments: {
      plan: {
        id: 'paper-studio',
        type: 'web_service',
        name: '知迹 · 论文 AI 精读工作台',
        source: { kind: 'local', path: 'C:\\Users\\DemoUser\\Downloads\\paper-studio' },
        port: 8742,
        shortcut: true,
        envKeyNames: ['STUDIO_LLM_API_KEY'],
        params: [
          {
            key: 'llmKey',
            label: '大模型对话密钥',
            type: 'secret',
            envKey: 'STUDIO_LLM_API_KEY',
            required: true,
          },
          {
            key: 'model',
            label: '默认辅读模型',
            type: 'select',
            value: 'glm-4.5-flash',
            options: [
              ['glm-4.5-flash', 'glm-4.5-flash（速度快）'],
              ['qwen2.5-14b-local', '本地 Ollama（离线）'],
            ],
            envKey: 'STUDIO_DEFAULT_MODEL',
          },
        ],
      },
      dataDir: {
        mode: 'default',
        support: { supported: true, via: 'env', evidence: '读取 STUDIO_DATA_DIR' },
        wiring: { envKey: 'STUDIO_DATA_DIR' },
      },
      icon: { kind: 'builtin', name: 'flask', base: '#2563eb' },
      open: true,
    },
  },
  response: {
    ok: true,
    data: {
      draftId: 'demo-sample',
      status: 'pending',
      wizardUrl: 'http://127.0.0.1:4399/#/install/demo-sample',
      next: '已为用户拉起图形化装机确认页，请等待用户核对风险与必填密钥后点「确认并安装」。',
    },
  },
}
