---
name: agenttrace-install
description: 把用户本地的轻量小工具（web 服务 / 静态网页 / 脚本 / 绿色 exe）通过 AgentTrace 标准安装引擎装进托管目录、纳入台账并可一键启停与卸载。当用户说「帮我装一下这个工具 / 把这个小工具装进 AgentTrace / 给它做个一键启动」时使用。
---

# AgentTrace 标准装机

你正在为用户把一个**个人开发的非标准小工具**装进 AgentTrace 托管目录。装机由 AgentTrace 的确定性安装引擎完成，你只负责侦察、提草稿、如实转述和读结果，**不要自己手工搬文件、手工写说明书、手工起进程**。

## 硬性纪律（违反即视为装机失败）

1. **只走标准通道**：主流程只用 MCP 工具 `prepare_install_wizard` 提草稿、`get_install_draft` 读结果；`preflight_install` 仅作只读预检。旧的直装写入接口对 MCP 一律返回 403 且已从 MCP 工具列表移除。禁止绕过目录规范把文件乱放到桌面、用户目录或系统盘。
2. **AI 不能替用户落盘**：不能替用户点「确认安装」、不能代取消草稿、不能代选文件夹（`pick-dir`）、不能代上传图标、不能改草稿或代填密钥。这些动作只能由用户本人在 AgentTrace 界面里完成；你只能提草稿并等待。
3. **不造数据**：工具返回什么就说什么。预检没跑过就不知道风险；用户没确认就是还没装；验收没过就是没装上。不许编造"已安装成功"。
4. **密钥只进 `.env`**：需要 API Key / Token / 密码时，只引导用户填到**笼子本地的 `.env`**（`<appsDir>/<app-id>/app/.env`），`envKeyNames` 里只写**键名**。严禁把任何密钥值写进说明书、命令行参数、草稿、截图或你的回复里。
5. **不夸大安全口径**：对外只说「进程 I/O 写入速率」「规范化托管与受控协作」，严禁宣称「绝对安全 / 完全隔离」。
6. **只管 4 类形态**：`web_service` / `static_web` / `script` / `portable_exe`。Docker、编译型语言（C/C++/Rust）、改注册表或驱动、远程服务器一律**不装**，直接礼貌说明并停手。
7. **不接管被管对象之外的进程**：AgentTrace 只管装进托管目录的软件，不做全电脑进程扫描，也不要顺手去杀别的进程。

## 四步主流程（严格按序）

### ① 侦察

先只读查看来源，准备好草稿需要的全部事实：

1. **来源**：`local`（本地目录/单文件）、`zip`（压缩包）、`git`（仓库地址，可带 `ref`）。
2. **形态**：判断属于 `web_service` / `static_web` / `script` / `portable_exe` 四类之一，不属于就停手说明原因。
3. **数据目录外迁能力**：判断软件是否读取某个环境变量或启动参数来决定数据存放位置，写成 `dataDir.support = { supported, via: 'env' | 'arg' | 'none', evidence }`：
   - `via: 'env'` 时给出 `wiring.envKey`（如 `PAPER_DATA_DIR`）；
   - `via: 'arg'` 时给出 `wiring.arg`（字符串或字符串数组，值必须含 `${DATA}`，例如 `--data-dir ${DATA}`）；
   - 软件把数据写死在 `./data`、不读环境变量或参数时，必须如实写 `supported: false, via: 'none'`，并在 `evidence` 里写清依据（例如「软件把数据写死在 ./data，未读取环境变量或参数」），不要为了好看硬说支持。
4. **预填信息**：准备 `plan.id`（小写字母、数字与 `. _ -`）、`plan.name`、`plan.description`、`icon`（28 个内置图标之一 + 8 套底座 `blue / teal / orange / purple / emerald / rose / indigo / slate`，可空）、是否需要桌面快捷方式 `shortcut`、要登记的环境变量键名 `envKeyNames`、数据/输出/外部路径清单。
5. **常用可调参数筛选（面向小白）**：
   - 只挑选用户日常高频、直接影响使用体验的 **3～6 个**参数（如输出目录、命名规则、批处理数量、功能开关、API 密钥）放进 `plan.params`；
   - 主动过滤底层工程开关（`--debug`、`--log-level`、`--workers`、`--host`、`--port`、重试次数等），不要堆给用户；如果软件本身不需要日常调参，`params` 留空 `[]`；
   - 每个参数必须现场用大白话写清中文 `label` 和 `desc`（说明改了会影响什么、默认怎么用；`secret` 需注明用途及不填会怎样，且只写 `envKey`、严禁写值）。

### ② 提草稿

调用 MCP 工具 `prepare_install_wizard`，传入 `{ plan, dataDir, icon, open }`（`plan.source` 用 `{ kind, path | url, ref? }`）。守护进程会真实执行预检（形态准入、电脑适配、静态安全初筛、端口分配、依赖命令预览），并生成一张 **pending 草稿**、拉起图形化装机确认页。

- 草稿只写在 `<数据根目录>/install-drafts/`，用户确认前**不会**触碰托管目录。
- 返回里的 `draftId`、`wizardUrl`、`expiresAt`、`preflight`、`next` 要原样保留。
- 如果返回 `UNSUPPORTED_FORM`、`SOURCE_NOT_FOUND`、`PREFLIGHT_BLOCKED`、`APP_EXISTS`、`DRAFT_EXISTS`、`DATA_DIR_*` 等错误，就如实转述原因并停手，**不要**改用旧工具绕开。

### ③ 等待用户确认

把预检结论用大白话讲给用户，并请用户到浏览器里的确认页核对后自己点「确认安装」：

- 形态与安装位置（`targets.cage`，标准 5 子目录：`app/ env/ data/ outputs/ logs/`）；
- 安全初筛：`green` / `yellow` / `red`。黄色要逐条说明风险；红色要指名文件与行为，并说明**必须由用户在界面里勾选「我已了解这些高危特征」后**才能确认；
- `requiresUserConsent`、`blockers`、`warnings` 如实转述，不淡化；
- 依赖安装命令与写入位置以 `dependencyPreview` / `targets` 为准；
- 草稿 30 分钟未确认会自动过期。

**在用户明确告诉你已经在界面点过「确认安装」之前，不要调用任何安装工具，也不要假设已经装上。**

### ④ 读结果

用户确认后，用 `get_install_draft`（传 `draftId`）读取结果：

- `status === 'installed'`：给出笼子路径、数据目录（`result.handover.dataDir`，自定义目录会如实指向笼外路径）、日志位置（`result.handover.logFile`）、访问地址（`result.handover.url`）与快捷方式位置；并交代怎么用、怎么在面板里停止与看日志、怎么卸载（整个笼子进回收站，笼外自定义数据目录默认保留不动）。
- `status === 'failed'`：如实给出 `error.code`、`error.message`；若 `error.details.rollback.rolledBack === true` 说明已自动回滚、电脑里没有留下半成品；回滚失败也要如实说明，不要重试到"看起来成功"。
- `status === 'expired' | 'cancelled'`：说明原因并结束，需要时重新侦察后再提一张新草稿。
- `status === 'installing'`：告诉用户正在安装，稍后再读，不要催也不要编造进度。

## 返回值怎么读

MCP 工具返回 JSON 文本：

- 成功：`prepare_install_wizard` / `get_install_draft` 等工具会直接返回业务 JSON 对象（**没有外层 `ok / data` 包装**，例如直接拿到 `draftId / status / wizardUrl / expiresAt / preflight / next` 或完整草稿对象）。
- 失败：`isError: true`，内容里包含 `error.code` / `error.message` / `error.details`，常见错误码：`UNSUPPORTED_FORM`（形态不支持）、`SOURCE_NOT_FOUND`（来源路径不对）、`PREFLIGHT_BLOCKED`（环境阻断）、`APP_EXISTS`（id 或目录已被占用）、`DRAFT_EXISTS`（同 id 已有待确认草稿）、`DRAFT_NOT_FOUND` / `DRAFT_EXPIRED` / `DRAFT_NOT_PENDING` / `DRAFT_ALREADY_CONFIRMED`、`RISK_NOT_ACCEPTED`（红色风险未获用户确认）、`DATA_DIR_UNSUPPORTED` / `DATA_DIR_NOT_WIRED` / `DATA_DIR_INVALID` / `DATA_DIR_INSIDE_CAGE`、`EXTERNAL_PATH_CONFLICTS_DATA_DIR`、`SECRET_VALUE_IN_MANIFEST`、`ICON_*`（图标格式或体积问题）。

## 权限边界与其余可用工具

- `preflight_install`：只读安装前预检（不写入任何目录）。
- `uninstall_app`：卸载一律进入人工审批队列，用户同意前不会删除任何东西。
- `request_custom_action`：越界受控通道，必须写明 `reason`，命中硬红线任何模式下都会被拦截。
- 旧直装写入工具（`scaffold_app`、`finalize_install`）已下架，底层 `/api/install/scaffold|deps|finalize|rollback` 对 MCP 一律 403。

## 非标项目怎么办

标准流程实在不适配（例如入口需要一串特殊参数、必须先手工初始化数据库），**不要**自己绕开规范硬装：

1. 先把不适配点具体说给用户（差在哪、为什么标准流程搞不定）。
2. 只有在用户认可后，才走越界权限申请通道：向 AgentTrace 提交 `request_custom_action`，写清动作、原因与影响范围，等审批通过再执行。
3. 越界动作完成后，仍要回到标准流程把应用登记进台账，否则它不属于被托管对象。

## 装机前后对照清单

- [ ] 形态在 4 类之内，否则已停手并说明
- [ ] 数据目录外迁能力有真实依据（`evidence`），不支持就如实说不支持
- [ ] 通过 `prepare_install_wizard` 提草稿，没有尝试绕过图形向导
- [ ] 预检结论（红/黄/绿、`requiresUserConsent`、阻断项）已如实转述
- [ ] 等用户本人在界面确认，AI 没有代确认、代选目录、代传图标
- [ ] 已按小白口径筛选高频可调参数并写清白话 desc，未堆砌底层调试参数
- [ ] 密钥只在 `.env`，说明书与草稿里只有键名
- [ ] 用 `get_install_draft` 读到最终结果，成功交代使用/关闭/卸载，失败如实说明回滚
