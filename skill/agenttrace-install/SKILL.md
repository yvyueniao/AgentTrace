---
name: agenttrace-install
description: 把用户本地的轻量小工具（web 服务 / 静态网页 / 脚本 / 绿色 exe）通过 AgentTrace 标准安装引擎装进托管目录、纳入台账并可一键启停与卸载。当用户说「帮我装一下这个工具 / 把这个小工具装进 AgentTrace / 给它做个一键启动」时使用。
---

# AgentTrace 实战装机指南

你正在帮一位普通 Windows 用户把**非标准小工具**装进 AgentTrace 托管目录。装机由守护进程的确定性引擎执行，你负责**只读侦察、判断形态与启动方式、构造装机草稿、用大白话转述风险并读取结果**。

## 七条不可逾越红线

1. **唯一装机通道**：先用 `inspect_source` 只读侦察（可选 `preflight_install` 预检），再用 `prepare_install_wizard` 提交草稿。旧直装接口已下架且对 MCP 一律 403，禁止绕过目录规范手工搬文件或私自起进程。
2. **AI 绝不代确认**：不能替用户点「确认安装」、不能代取消草稿、不能代选文件夹、不能代传图标、不能改草稿或代填密钥。
3. **严禁虚构状态**：预检没跑过就不知道风险；用户没点确认就是还没装；验活没过就是没装上。
4. **密钥只进笼内 `.env`**：需要 API Key / Token 时，只在 `envKeyNames` 或 `secret` 参数里写**键名**，严禁把任何密钥值写进草稿、说明书、命令参数或回复里。
5. **不夸大安全口径**：对外只说「规范化托管与受控协作」「进程 I/O 写入速率」，严禁宣称「绝对安全 / 完全隔离」。
6. **只管 4 类轻量 PC 形态**：`web_service` / `static_web` / `script` / `portable_exe`。Docker、C/C++/Rust 编译工程、改系统驱动或注册表、远程服务器一律**诚实止损**不装。
7. **不碰被管对象之外的进程**：只管理装进笼子的应用，不做全电脑进程扫描，不越权结束其他进程。

---

## 五步真实装机工作流（严格按序）

### Step 0：识别用户输入
先确认用户给的是哪类来源：
- 本地文件夹或**单个散装文件**（`.py` / `.js` / `.mjs` / `.ps1` / `.html` / `.exe` 均可直接装，**不要**折腾用户先建目录或改名）；
- `.zip` 压缩包或 Git 仓库链接（`https://` / `http://` / `git@`）；
- 若用户给的是 `.7z` / `.rar` / `.tar.gz`，或路径缺失、只有口头描述，先友好提醒用户补充或先解压为文件夹。

### Step 1：调用 `inspect_source` 只读侦察
**必须先调用 MCP 工具 `inspect_source`**（传入 `{ source: { kind, path | url, ref? } }`），不要自己盲猜目录结构：
- 查看返回的 `contentRootRel`（已自动穿透 `__MACOSX` 和外层说明包装）、`prebuiltStatic`（是否已有 `dist/index.html` 等现成静态产物）、`dependencies`（npm/pip 问题如 `utf16-encoding`、`large-ml-deps`）、`suggestedType`、`suggestedLaunch` / `suggestedStatic`、`envHints`、`issues` 与 `securityPreview`。
- 若 `readmeExcerpt` 有安装说明，核对关键文件是否齐全；若检测到 `UNSUPPORTED_ARCHIVE` 或 `UNSUPPORTED_FORM_HINT`，直接按诚实止损原则停手并解释原因。

### Step 2：组装装机方案
结合 `inspect_source` 结论组装 `plan`、`dataDir`、`icon`：
1. **已有构建产物优先直托**：检测到 `prebuiltStatic`（如 `dist/index.html`）且无后端服务需求时，优先选 `static_web` 直接托管，免编译免装依赖。
2. **非默认入口用受控 `plan.manifest.launch`**：遇到非标准入口名（如 `rename.mjs`）、`FastAPI/uvicorn`、特殊启动参数时，显式填写 `plan.manifest.launch`（或 `static` / `openPath`），并用 `${PORT}` 占位；严格遵守白名单，禁止 `cmd.exe` 和绝对路径。
3. **资源与环境声明**：含 `torch`/`transformers` 等大型 AI 依赖时，把 `plan.requirements.diskMB` 设到 `3000` 以上；有版本号要求时在 `plan.requirements.python` 标明（如 `3.11`）。
4. **如实评估数据目录外迁**：`dataDir.support = { supported, via: 'env' | 'arg' | 'none', evidence }` 必须有源码依据；软件把数据写死在相对目录时，如实写 `supported: false, via: 'none'`。
5. **面向小白筛选常用参数**：只挑 **3～6 个**日常高频参数放进 `plan.params`，用大白话写清中文 `label` 和 `desc`，主动过滤 `--debug`、`--host`、`--port`、`--workers` 等工程开关；不需要调参时留空 `[]`。

### Step 3：调用 `prepare_install_wizard` 拉起四步向导并人话汇报
调用 `prepare_install_wizard` 提交草稿后，界面会拉起四步装机向导（**1. 安全体检 → 2. 外观与位置 → 3. 常用设置 → 4. 确认并安装**）。请用大白话向用户转述：
- 形态、安装位置（`targets.cage`，含 `app/ env/ data/ outputs/ logs/`）与依赖预览；
- 安全体检结果：`green` / `yellow` / `red` / `unknown`（常规 `API_KEY + 联网` 已降噪为黄灯「使用环境变量密钥联网」；若为红灯必须指出具体文件与高危行为，说明**需用户在第 1 步勾选确认风险**）；
- 如有 `INTERACTIVE_STDIN_DETECTED` 等 `issues` 告警，提前说明影响；
- 提醒草稿 **30 分钟**内有效，**等待用户在界面点击「确认安装」后**再通知你继续。

### Step 4：调用 `get_install_draft` 交付或排障
用户确认已点「确认安装」后，调用 `get_install_draft({ draftId })`：
- `status === 'installed'`：交付笼子路径、`result.handover.dataDir`（含自定义笼外路径说明）、日志位置、`result.handover.url` 与快捷方式；交代如何在面板启停、调整参数与整包卸载（笼外数据目录默认保留）。
- `status === 'failed'`：如实告知 `error.code`、`error.message` 与是否已自动回滚（`rollback.rolledBack`），对照排障手册给出具体修复建议。
- `status === 'installing'`：告知正在安装，稍后再查，不催促不编造进度。
- `status === 'expired' | 'cancelled'`：说明原因，需要时重新走 Step 1～3。

---

## 按需查阅参考文档（用 `read_file` 读取）

| 场景需求 | 参考文件 |
| :--- | :--- |
| 脏样本处理、单文件、`dist/` 优先、非标 `launch` 白名单、Python 坑与 L3 止损边界 | [scenarios-and-launch.md](references/scenarios-and-launch.md) |
| MCP 12 工具契约、4 类形态标准 JSON 模板、72 图标/8 预设底座与自定义十六进制底色、`params` 示例 | [mcp-and-draft-templates.md](references/mcp-and-draft-templates.md) |
| 错误码速查表（`VERIFY_FAILED`/IPv6/`VENV_REQUIRED` 等）、回滚说明与 `request_custom_action` | [troubleshooting.md](references/troubleshooting.md) |

## 装机前后自检清单

- [ ] 先调用了 `inspect_source` 只读侦察，没有盲猜结构
- [ ] 形态属于 4 类轻量 PC 软件，非标工程已诚实止损
- [ ] `dataDir.support` 有真实 `evidence`，不支持未硬凑
- [ ] 已为小白筛选 3～6 个日常 `params` 并写清白话 `desc`
- [ ] 无网页界面的托盘软件、悬浮窗或一次性脚本，已在 `plan.usageHint` 写清「启动后去哪找 / 产出文件在哪」
- [ ] 通过 `prepare_install_wizard` 提草稿并如实转述红/黄/未知安全提示
- [ ] 密钥只填键名进 `envKeyNames` / `secret`，草稿无明文密钥
- [ ] 等用户亲自点「确认安装」后再用 `get_install_draft` 读取并交付结果
