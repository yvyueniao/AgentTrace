import type {
  AppIconSpec,
  AppStatus,
  AppType,
  ApprovalRequest,
  InstallDraft,
  LogCategory,
  LogStatus,
  MetricPoint,
  ProcessInfo,
  RunMode,
  SystemLogEntry,
} from '../domain/agenttrace'

// 公网演示数据：完全虚构、脱敏，不含任何真实用户名、真实路径或凭据。
const MB = 1024 * 1024
export const DEMO_ROOT = 'C:\\AgentTraceDemo'
export const DEMO_APPS_DIR = DEMO_ROOT + '\\apps'
export const DEMO_BACKUPS_DIR = DEMO_ROOT + '\\backups'
export const DEMO_DESKTOP_DIR = 'C:\\Users\\DemoUser\\Desktop'
export const DEMO_DRAFT_ID = 'demo-sample'

export type DemoApp = {
  id: string
  name: string
  type: AppType
  version: string
  description: string
  cage: string
  status: AppStatus
  mode: RunMode | null
  errorReason: string | null
  note: string | null
  static: boolean
  pids: number[]
  ports: number[]
  port: number | null
  portOwner: { pid: number; name: string } | null
  url: string | null
  memMB: number | null
  establishedExternal: number
  runningSince: string | null
  lastUsedAt: string | null
  lastExitCode: number | null
  dataPaths: string[]
  outputPaths: string[]
  externalPaths: { path: string; bytes: number }[]
  envKeyNames: string[]
  disk: { programBytes: number; dataBytes: number; logBytes: number }
  processes: ProcessInfo[]
  metrics: MetricPoint[]
  logs: string[]
  shortcut: boolean
  removed: boolean
  createdAt: string
  updatedAt: string
  icon: AppIconSpec | null
  customDataDir: { path: string; bytes: number } | null
}

type MetricSpec = {
  seed: number
  fromMinutes: number
  toMinutes: number
  memBase: number
  memSwing: number
  memNoise: number
  readBase: number
  writeBase: number
  writeSpikes?: { minute: number; value: number }[]
  gaps?: number[]
}

const round1 = (value: number) => Math.round(value * 10) / 10
const round2 = (value: number) => Math.round(value * 100) / 100

function lcg(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 4294967296
  }
}

// 最近一小时每分钟一个点，更早的每 10 分钟一个点，时间严格递增，方便前端按窗口切分。
function buildMetrics(now: number, spec: MetricSpec, mode: RunMode): MetricPoint[] {
  const random = lcg(spec.seed)
  const offsets: number[] = []
  for (let minute = Math.min(60, spec.fromMinutes); minute >= spec.toMinutes; minute -= 1) offsets.push(minute)
  for (let minute = 1440; minute > Math.max(60, spec.fromMinutes); minute -= 10) offsets.push(minute)
  return offsets
    .filter((minute) => minute <= spec.fromMinutes && minute >= spec.toMinutes)
    .sort((a, b) => b - a)
    .map((minute) => {
      const phase = (now / 60000 + minute) / 37
      const mem = round1(spec.memBase + spec.memSwing * Math.sin(phase) + (random() - 0.5) * spec.memNoise)
      const spike = spec.writeSpikes?.find((item) => item.minute === minute)
      const write = spike ? spike.value : round2(Math.max(0, spec.writeBase * (0.4 + random())))
      const read = round2(Math.max(0, spec.readBase * (0.4 + random())))
      const missing = spec.gaps?.includes(minute) ?? false
      return {
        t: new Date(now - minute * 60000).toISOString(),
        mode,
        kind: 'process',
        pids: [],
        memMB: missing ? null : mem,
        readMB: round1(read * 20),
        writeMB: round1(write * 20),
        readMBpm: missing ? null : read,
        writeMBpm: missing ? null : write,
        listenPorts: [],
        establishedExternal: 0,
      }
    })
}

function stamp(now: number, minutesAgo: number) {
  return new Date(now - minutesAgo * 60000).toISOString()
}

function log(now: number, minutesAgo: number, level: string, text: string) {
  return `${stamp(now, minutesAgo).slice(0, 19).replace('T', ' ')} [${level}] ${text}`
}

function process(pid: number, name: string, exe: string, cmd: string, memMB: number): ProcessInfo {
  return { pid, ppid: 4120, name, exe, cmd, memMB }
}

export function buildDemoApps(now: number): DemoApp[] {
  const notesCage = DEMO_APPS_DIR + '\\course-notes'
  const chartsCage = DEMO_APPS_DIR + '\\lab-charts'
  const renamerCage = DEMO_APPS_DIR + '\\thesis-renamer'
  const dictCage = DEMO_APPS_DIR + '\\offline-dict'
  return [
    {
      id: 'course-notes',
      name: '课程笔记整理器',
      type: 'web_service',
      version: '1.4.2',
      description: '把课堂录音转成文字并按课程归档的本地小工具，带一个网页界面。',
      cage: notesCage,
      status: 'error',
      mode: null,
      errorReason: '启动失败：端口 4521 已被本机其他程序占用（EADDRINUSE）',
      note: null,
      static: false,
      pids: [],
      ports: [],
      port: 4521,
      portOwner: { pid: 8123, name: 'python.exe' },
      url: null,
      memMB: null,
      establishedExternal: 0,
      runningSince: null,
      lastUsedAt: stamp(now, 55),
      lastExitCode: 1,
      dataPaths: ['data/notes.db'],
      outputPaths: ['outputs/exports'],
      externalPaths: [{ path: 'C:\\Users\\DemoUser\\Documents\\课程笔记导出', bytes: Math.round(12.4 * MB) }],
      envKeyNames: ['NOTES_API_KEY'],
      disk: { programBytes: Math.round(148 * MB), dataBytes: Math.round(42 * MB), logBytes: Math.round(3.1 * MB) },
      processes: [],
      metrics: buildMetrics(
        now,
        {
          seed: 20261,
          fromMinutes: 1440,
          toMinutes: 41,
          memBase: 182,
          memSwing: 18,
          memNoise: 9,
          readBase: 0.6,
          writeBase: 1.4,
        },
        'managed',
      ),
      logs: [
        log(now, 60, 'info', '服务启动，监听 127.0.0.1:4521'),
        log(now, 58, 'info', '已加载 12 门课程、418 条笔记'),
        log(now, 47, 'warn', '转写队列积压 3 条，已自动降速'),
        log(now, 41, 'error', 'listen EADDRINUSE: address already in use 127.0.0.1:4521'),
        log(now, 41, 'error', '服务退出，退出码 1'),
        log(now, 41, 'info', '上游接口返回 401，已忽略（Authorization: Bearer ***）'),
      ],
      shortcut: true,
      removed: false,
      createdAt: stamp(now, 60 * 24 * 46),
      updatedAt: stamp(now, 41),
      icon: null,
      customDataDir: null,
    },
    {
      id: 'lab-charts',
      name: '实验数据可视化页',
      type: 'static_web',
      version: '1.0.0',
      description: '课程实验结果的交互图表静态页。',
      cage: chartsCage,
      status: 'stopped',
      mode: null,
      errorReason: null,
      note: null,
      static: false,
      pids: [],
      ports: [],
      port: null,
      portOwner: null,
      url: null,
      memMB: null,
      establishedExternal: 0,
      runningSince: null,
      lastUsedAt: stamp(now, 60 * 24 * 23),
      lastExitCode: 0,
      dataPaths: ['data/results.json'],
      outputPaths: [],
      externalPaths: [],
      envKeyNames: [],
      disk: { programBytes: Math.round(6.2 * MB), dataBytes: Math.round(0.8 * MB), logBytes: Math.round(0.2 * MB) },
      processes: [],
      metrics: [],
      logs: [
        log(now, 60 * 24 * 23, 'info', '静态服务由守护进程内置提供，端口 4533'),
        log(now, 60 * 24 * 23, 'info', '已载入 3 组实验结果，写入 data/results.json'),
        log(now, 60 * 24 * 23, 'info', '用户主动关闭服务'),
      ],
      shortcut: false,
      removed: false,
      createdAt: stamp(now, 60 * 24 * 120),
      updatedAt: stamp(now, 60 * 24 * 23),
      icon: null,
      customDataDir: null,
    },
    {
      id: 'thesis-renamer',
      name: '论文文件改名脚本',
      type: 'script',
      version: '0.3.1',
      description: '按「学号-姓名-题目」批量改名的命令行小脚本，跑完即退出。',
      cage: renamerCage,
      status: 'running',
      mode: 'managed',
      errorReason: null,
      note: null,
      static: false,
      pids: [9412],
      ports: [],
      port: null,
      portOwner: null,
      url: null,
      memMB: 42.6,
      establishedExternal: 0,
      runningSince: stamp(now, 25),
      lastUsedAt: stamp(now, 25),
      lastExitCode: null,
      dataPaths: [],
      outputPaths: ['outputs/renamed'],
      externalPaths: [],
      envKeyNames: [],
      disk: { programBytes: Math.round(2.1 * MB), dataBytes: 0, logBytes: Math.round(9.8 * MB) },
      processes: [process(9412, 'node.exe', renamerCage + '\\env\\node.exe', 'node app/rename.mjs --batch', 42.6)],
      metrics: buildMetrics(
        now,
        {
          seed: 20262,
          fromMinutes: 25,
          toMinutes: 0,
          memBase: 42,
          memSwing: 4,
          memNoise: 3,
          readBase: 0.4,
          writeBase: 0.9,
        },
        'managed',
      ),
      logs: [
        log(now, 25, 'info', '开始批量改名，共 1280 个文件'),
        log(now, 20, 'info', '已处理 400 个文件'),
        log(now, 12, 'warn', '发现 2 个重名文件，已追加序号'),
        log(now, 6, 'info', '已处理 1000 个文件'),
        log(now, 1, 'info', '已处理 1240 个文件'),
      ],
      shortcut: false,
      removed: false,
      createdAt: stamp(now, 60 * 24 * 9),
      updatedAt: stamp(now, 25),
      icon: null,
      customDataDir: null,
    },
    {
      id: 'offline-dict',
      name: '离线学术词典',
      type: 'portable_exe',
      version: '2.1.0',
      description: '免安装的绿色学术词典，断网也能查词，词库放在笼子外。',
      cage: dictCage,
      status: 'running',
      mode: 'external',
      errorReason: null,
      note: '外部启动：未接管终端输出，仅可监控与关闭',
      static: false,
      pids: [6210],
      ports: [4590],
      port: null,
      portOwner: null,
      url: null,
      memMB: 96.4,
      establishedExternal: 2,
      runningSince: stamp(now, 60 * 31),
      lastUsedAt: stamp(now, 60 * 31),
      lastExitCode: null,
      dataPaths: ['data/history.db'],
      outputPaths: [],
      externalPaths: [{ path: 'C:\\Users\\DemoUser\\Documents\\词典词库', bytes: Math.round(88 * MB) }],
      envKeyNames: [],
      disk: { programBytes: Math.round(612 * MB), dataBytes: Math.round(96 * MB), logBytes: Math.round(5.4 * MB) },
      processes: [
        process(6210, 'dict.exe', dictCage + '\\app\\dict.exe', 'dict.exe --minimized', 96.4),
        process(6211, 'dict-helper.exe', dictCage + '\\app\\dict-helper.exe', 'dict-helper.exe', 21.8),
      ],
      metrics: buildMetrics(
        now,
        {
          seed: 20263,
          fromMinutes: 1440,
          toMinutes: 0,
          memBase: 96,
          memSwing: 9,
          memNoise: 6,
          readBase: 0.8,
          writeBase: 2.2,
          writeSpikes: [
            { minute: 0, value: 46.5 },
            { minute: 12, value: 38.2 },
          ],
          gaps: [3, 4, 17],
        },
        'external',
      ),
      logs: [
        log(now, 60 * 31, 'info', '检测到外部启动，未接管终端输出'),
        log(now, 60 * 12, 'info', '词库索引校验完成'),
        log(now, 60 * 3, 'warn', '进程 I/O 写入速率异常升高，疑似正在重建索引'),
        log(now, 12, 'warn', '索引重建写入 38.2 MB/min'),
        log(now, 2, 'warn', '索引重建写入 46.5 MB/min'),
      ],
      shortcut: false,
      removed: false,
      createdAt: stamp(now, 60 * 24 * 200),
      updatedAt: stamp(now, 60 * 31),
      icon: null,
      customDataDir: null,
    },
  ]
}

type LedgerSeed = {
  minutesAgo: number
  category: LogCategory
  action: string
  appId?: string | null
  status: LogStatus
  actor: string
  summary: string
  detail?: unknown
  durationMs?: number | null
}

const LEDGER: LedgerSeed[] = [
  {
    minutesAgo: 41,
    category: 'system',
    action: 'app.start',
    appId: 'course-notes',
    status: 'failed',
    actor: 'user',
    summary: '启动失败：端口 4521 已被本机其他程序占用',
    detail: { code: 'EADDRINUSE', port: 4521 },
    durationMs: 320,
  },
  {
    minutesAgo: 38,
    category: 'mcp',
    action: 'list_apps',
    status: 'ok',
    actor: 'mcp',
    summary: 'list_apps 成功',
    detail: { tool: 'list_apps', args: { query: {}, body: null } },
    durationMs: 48,
  },
  {
    minutesAgo: 36,
    category: 'mcp',
    action: 'get_app_logs',
    appId: 'course-notes',
    status: 'ok',
    actor: 'mcp',
    summary: 'get_app_logs 成功',
    detail: { tool: 'get_app_logs', args: { query: { tail: 80 }, body: null } },
    durationMs: 22,
  },
  {
    minutesAgo: 30,
    category: 'escalation',
    action: 'custom_action.blocked',
    appId: 'course-notes',
    status: 'denied',
    actor: 'mcp',
    summary: '命中硬红线：禁止提权或新增管理员',
    detail: { actionType: 'run_command', command: 'runas /user:Administrator cmd', reason: '想以管理员身份重启服务' },
  },
  {
    minutesAgo: 26,
    category: 'system',
    action: 'checkup',
    status: 'ok',
    actor: 'user',
    summary: '一键体检完成，发现 6 个问题',
    detail: { counts: { runaway: 2, port: 1, disk: 2, idle: 1 } },
    durationMs: 410,
  },
  {
    minutesAgo: 24,
    category: 'mcp',
    action: 'uninstall_app',
    appId: 'lab-charts',
    status: 'denied',
    actor: 'mcp',
    summary: 'uninstall_app 失败（POLICY_DENIED）',
    detail: { tool: 'uninstall_app', args: { body: { keepData: true, deleteExternalPaths: [] } } },
    durationMs: 120000,
  },
  {
    minutesAgo: 24,
    category: 'escalation',
    action: 'approval.reject',
    appId: 'lab-charts',
    status: 'denied',
    actor: 'user',
    summary: 'AI 申请卸载应用 lab-charts → 拒绝',
    detail: { note: '这个实验图表页还要用，先别删' },
  },
  {
    minutesAgo: 18,
    category: 'system',
    action: 'policy.update',
    status: 'ok',
    actor: 'user',
    summary: '越界执行策略更新为 ask',
    detail: { mode: 'ask', approvalTimeoutMs: 120000 },
  },
  {
    minutesAgo: 9,
    category: 'mcp',
    action: 'run_checkup',
    status: 'ok',
    actor: 'mcp',
    summary: 'run_checkup 成功',
    detail: { tool: 'run_checkup', args: { body: {} } },
    durationMs: 380,
  },
  {
    minutesAgo: 4,
    category: 'system',
    action: 'app.shortcut.create',
    appId: 'course-notes',
    status: 'ok',
    actor: 'user',
    summary: '已生成桌面托管快捷方式',
    detail: { file: DEMO_DESKTOP_DIR + '\\AgentTrace - 课程笔记整理器.lnk' },
  },
  // 更早的日常操作：让系统日志在演示沙盒里也能翻到第二页。
  {
    minutesAgo: 150,
    category: 'system',
    action: 'app.stop',
    appId: 'thesis-renamer',
    status: 'ok',
    actor: 'user',
    summary: '已停止 论文文件改名脚本',
    detail: { exitCode: 0 },
    durationMs: 240,
  },
  {
    minutesAgo: 210,
    category: 'system',
    action: 'app.run',
    appId: 'thesis-renamer',
    status: 'ok',
    actor: 'user',
    summary: '运行一次 论文文件改名脚本，退出码 0',
    detail: { exitCode: 0 },
    durationMs: 1180,
  },
  {
    minutesAgo: 1620,
    category: 'mcp',
    action: 'get_app_detail',
    appId: 'offline-dict',
    status: 'ok',
    actor: 'mcp',
    summary: 'get_app_detail 成功',
    detail: { tool: 'get_app_detail', args: { path: { id: 'offline-dict' } } },
    durationMs: 36,
  },
  {
    minutesAgo: 2880,
    category: 'system',
    action: 'app.start',
    appId: 'lab-charts',
    status: 'ok',
    actor: 'user',
    summary: '已启动 实验数据可视化页',
    detail: { port: 4310 },
    durationMs: 520,
  },
  {
    minutesAgo: 4800,
    category: 'escalation',
    action: 'approval.reject',
    appId: 'lab-charts',
    status: 'denied',
    actor: 'user',
    summary: '你拒绝了 AI 的越界申请',
    detail: { reason: 'user' },
    durationMs: 210,
  },
  {
    minutesAgo: 11520,
    category: 'system',
    action: 'app.install',
    appId: 'offline-dict',
    status: 'ok',
    actor: 'mcp',
    summary: '安装完成 离线学术词典',
    detail: { type: 'portable_exe' },
    durationMs: 4200,
  },
]

export function buildDemoLedger(now: number): SystemLogEntry[] {
  return LEDGER.map((seed, index) => ({
    id: 'demo-seed-' + (index + 1),
    at: stamp(now, seed.minutesAgo),
    category: seed.category,
    action: seed.action,
    appId: seed.appId ?? null,
    status: seed.status,
    actor: seed.actor,
    summary: seed.summary,
    detail: seed.detail ?? null,
    durationMs: seed.durationMs ?? null,
  }))
}

// 「模拟 AI 发起越界审批」按钮使用的两套申请模板，轮流出现。
export const DEMO_ESCALATIONS: { kind: string; appId: string; title: string; request: ApprovalRequest }[] = [
  {
    kind: 'custom_action',
    appId: 'offline-dict',
    title: 'AI 申请在 offline-dict 内执行 run_command',
    request: {
      actionType: 'run_command',
      command: 'npm run rebuild-index',
      targetPaths: [],
      cwd: 'app',
      reason: '词库索引损坏导致查询报错，标准流程无法修复，需要在笼子内重建索引',
    },
  },
  {
    kind: 'uninstall',
    appId: 'lab-charts',
    title: 'AI 申请卸载应用 lab-charts',
    request: { keepData: true, deleteExternalPaths: [] },
  },
]

// 示例装机方案：全部虚构，来源目录、笼子、桌面快捷方式都用演示根目录，不含真实路径与凭据。
export function buildDemoDraft(now: number): InstallDraft {
  const cage = DEMO_APPS_DIR + '\\paper-renamer'
  const created = stamp(now, 3)
  return {
    draftId: DEMO_DRAFT_ID,
    status: 'pending',
    createdAt: created,
    updatedAt: created,
    expiresAt: stamp(now, -27),
    createdBy: 'mcp',
    wizardUrl: 'http://127.0.0.1:4399/#/install/' + DEMO_DRAFT_ID,
    plan: {
      id: 'paper-renamer',
      type: 'script',
      name: '论文批量改名器',
      description: '按「学号-姓名-题目」规则批量重命名 PDF 论文，跑完即退出。',
      source: { kind: 'local', path: 'C:\\Users\\DemoUser\\Downloads\\paper-renamer' },
      port: null,
      requirements: { node: '>=20', diskMB: 120 },
      shortcut: true,
      envKeyNames: ['RENAMER_API_KEY'],
      params: [
        {
          key: 'rule',
          label: '命名规则',
          desc: '决定重命名后的 PDF 文件名格式，按课程或导师要求选一项即可。',
          type: 'select',
          value: '学号-姓名-题目',
          options: [
            ['学号-姓名-题目', '学号-姓名-题目'],
            ['姓名-题目', '姓名-题目'],
            ['年份-作者-题目', '年份-作者-题目'],
          ],
          arg: '--rule',
          quote: true,
        },
        {
          key: 'batch',
          label: '每批处理数量',
          desc: '一次连续处理的论文篇数；电脑内存偏小时调小可避免卡顿。',
          type: 'number',
          value: 200,
          min: 10,
          max: 2000,
          step: 50,
          unit: '篇',
          arg: '--batch',
        },
        {
          key: 'dryRun',
          label: '先预览不真改名',
          desc: '开启后只输出改名清单给你核对，不会真的改动原文件，首次使用建议先开着试跑。',
          type: 'switch',
          value: true,
          flag: '--dry-run',
        },
        {
          key: 'apiKey',
          label: '标题识别密钥',
          desc: '可选：用于识别扫描版 PDF 的论文题目；不填也能按原文件名批量重命名。',
          type: 'secret',
          envKey: 'RENAMER_API_KEY',
        },
      ],
      manifest: {},
      dataPaths: [],
      outputPaths: [],
      externalPaths: [],
      verifyTimeoutMs: 30000,
    },
    dataDir: {
      mode: 'default',
      path: cage + '\\data',
      support: {
        supported: true,
        via: 'env',
        evidence: '软件读取环境变量 PAPER_DATA_DIR 来决定数据存放位置',
      },
      wiring: { envKey: 'PAPER_DATA_DIR', arg: null },
    },
    icon: { kind: 'builtin', name: 'notebook', base: 'teal' },
    acceptRisk: false,
    preflight: {
      ok: true,
      environment: { node: 'v22.20.0', platform: 'win32' },
      security: {
        level: 'yellow',
        findings: [
          {
            severity: 'yellow',
            rule: 'network-call',
            title: '存在联网调用',
            message: '首次运行会联网下载词库文件',
            file: 'app/rename.mjs',
            line: 18,
          },
          {
            severity: 'yellow',
            rule: 'outside-write',
            title: '可能写到笼子之外的路径',
            message: '会读取指定论文文件夹里的 PDF 文件名',
            file: 'app/rename.mjs',
            line: 42,
          },
          {
            severity: 'yellow',
            rule: 'env-file',
            title: '存在 .env 配置文件',
            message: '声明了一个外部接口变量名，值不会写进说明书',
            file: '.env.example',
            line: 1,
          },
        ],
        findingCount: 3,
        scannedFiles: 12,
        truncated: false,
        blocked: false,
      },
      port: null,
      requiresUserConsent: false,
      blockers: [],
      warnings: ['这个软件会在自己的文件夹里联网下载词库，请确认来源可靠'],
    },
    dependencyPreview: {
      available: true,
      plans: [{ kind: 'npm', command: 'npm install --no-audit --no-fund', cwd: cage + '\\app' }],
    },
    targets: {
      cage,
      appDir: cage + '\\app',
      dataDir: cage + '\\data',
      outputsDir: cage + '\\outputs',
      logsDir: cage + '\\logs',
      manifest: cage + '\\agenttrace.app.json',
      shortcut: DEMO_DESKTOP_DIR + '\\AgentTrace - 论文批量改名器.lnk',
    },
    progress: { phase: 'idle', message: '', at: created },
    result: null,
    error: null,
  }
}

// 演示沙盒里「确认安装」后出现的虚拟软件：只存在于内存，不会碰用户电脑。
export function buildDemoAppFromDraft(draft: InstallDraft, now: number): DemoApp {
  const at = stamp(now, 0)
  return {
    id: draft.plan.id,
    name: draft.plan.name,
    type: draft.plan.type,
    version: '1.0.0',
    description: draft.plan.description,
    cage: draft.targets.cage,
    status: 'stopped',
    mode: null,
    errorReason: null,
    note: null,
    static: false,
    pids: [],
    ports: [],
    port: draft.plan.port,
    portOwner: null,
    url: null,
    memMB: null,
    establishedExternal: 0,
    runningSince: null,
    lastUsedAt: at,
    lastExitCode: null,
    dataPaths: [...draft.plan.dataPaths],
    outputPaths: [...draft.plan.outputPaths],
    externalPaths: [],
    envKeyNames: [...draft.plan.envKeyNames],
    disk: { programBytes: Math.round(18 * MB), dataBytes: 0, logBytes: Math.round(0.2 * MB) },
    processes: [],
    metrics: [],
    logs: [log(now, 0, 'info', '演示模式：虚拟沙盒里的安装记录，未在你电脑安装任何东西')],
    shortcut: draft.plan.shortcut,
    removed: false,
    createdAt: at,
    updatedAt: at,
    icon: draft.icon,
    customDataDir: draft.dataDir.mode === 'custom' ? { path: draft.dataDir.path, bytes: Math.round(12 * MB) } : null,
  }
}
