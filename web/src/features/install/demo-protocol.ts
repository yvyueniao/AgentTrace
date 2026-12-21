declare const __AGENTTRACE_SKILL_MD__: string | undefined

// 构建时直接读取仓库真实的 skill/agenttrace-install/SKILL.md，不手写假文案。
export const REAL_SKILL_MD =
  typeof __AGENTTRACE_SKILL_MD__ === 'string' && __AGENTTRACE_SKILL_MD__.trim() !== ''
    ? __AGENTTRACE_SKILL_MD__
    : '（当前测试环境未注入 SKILL.md，完整原文位于仓库 skill/agenttrace-install/SKILL.md）'

export const DEMO_AI_PROMPT =
  '帮我把这个本地论文批量改名小脚本装进 AgentTrace，方便以后一键启动，卸载时别删我的论文数据。'

export const DEMO_RECON_STEPS = [
  {
    key: 'scan',
    title: '扫描来源目录',
    detail: '识别为单文件 Node.js 小脚本（script），检测到 package.json，未发现 C++/Docker 等超范围依赖。',
  },
  {
    key: 'datadir',
    title: '探测数据目录外迁能力',
    detail: '发现程序读取环境变量 PAPER_DATA_DIR 决定论文输出目录，可安全支持用户自选笼外数据目录。',
  },
  {
    key: 'params',
    title: '筛选日常常用设置',
    detail:
      '只挑出命名规则、批处理数量、试跑预览与可选识别密钥 4 项高频设置，屏蔽 debug/log 等底层参数，并现场生成白话解释。',
  },
  {
    key: 'security',
    title: '静态安全初筛与依赖预览',
    detail: '已扫描 12 个文件，命中 3 条常规提醒（联网下载词库、读取外部 PDF 目录、.env 键名），无红色高危特征。',
  },
  {
    key: 'draft',
    title: '提交装机草稿并拉起向导',
    detail: '调用 MCP 工具 prepare_install_wizard，在确认前绝不触碰托管软件目录，交由你核对后点「确认安装」。',
  },
] as const

export const DEMO_MCP_PAYLOAD = {
  request: {
    tool: 'prepare_install_wizard',
    actor: 'mcp',
    arguments: {
      plan: {
        id: 'paper-renamer',
        type: 'script',
        name: '论文批量改名器',
        source: { kind: 'local', path: 'C:\\DemoTools\\paper-renamer' },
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
      },
      dataDir: {
        mode: 'default',
        support: {
          supported: true,
          via: 'env',
          evidence: '软件读取环境变量 PAPER_DATA_DIR 来决定数据存放位置',
        },
        wiring: { envKey: 'PAPER_DATA_DIR' },
      },
      icon: { kind: 'builtin', name: 'notebook', base: 'teal' },
      open: true,
    },
  },
  response: {
    ok: true,
    data: {
      draftId: 'demo-sample',
      status: 'pending',
      wizardUrl: 'http://127.0.0.1:4399/#/install/demo-sample',
      next: '已为用户拉起图形化装机确认页，请等待用户在界面点击「确认安装」；确认后用 get_install_draft 读取结果。',
    },
  },
}

export const INSTALL_PIPELINE_STAGES = [
  {
    step: '1 · scaffold',
    title: '准备标准笼子（5 个子目录）',
    desc: '仅在用户点击确认后创建 app / env / data / outputs / logs。',
  },
  { step: '2 · installDeps', title: '笼内安装依赖', desc: '在隔离目录运行 npm / pip 安装依赖，失败立即自动回滚。' },
  {
    step: '3 · finalize',
    title: '真机验收与写入台账',
    desc: '试跑验收并写入 agenttrace.app.json 说明书与桌面快捷方式。',
  },
  {
    step: '403 · 人机边界',
    title: 'MCP 越权硬拦截',
    desc: '确认安装、修改草稿、上传图标、打开文件夹选择器一律拒绝 AI 代劳（403）。',
  },
] as const
