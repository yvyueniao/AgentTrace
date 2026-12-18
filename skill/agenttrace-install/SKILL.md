---
name: agenttrace-install
description: 把用户本地的轻量小工具（web 服务 / 静态网页 / 脚本 / 绿色 exe）通过 AgentTrace 标准安装引擎装进托管目录、纳入台账并可一键启停与卸载。当用户说「帮我装一下这个工具 / 把这个小工具装进 AgentTrace / 给它做个一键启动」时使用。
---

# AgentTrace 标准装机

你正在为用户把一个**个人开发的非标准小工具**装进 AgentTrace 托管目录。装机由 AgentTrace 的确定性安装引擎完成，你只负责判断、解释和传话，**不要自己手工搬文件、手工写说明书、手工起进程**。

## 硬性纪律（违反即视为装机失败）

1. **只用标准通道**：一律通过 AgentTrace 的 MCP 工具或 `daemon/scripts/agenttrace-install.mjs` 脚本安装。禁止绕过目录规范把文件乱放到桌面、用户目录或系统盘。
2. **不造数据**：脚本返回什么就说什么。预检没跑过就不知道风险；验收没过就是没装上。不许编造"已安装成功"。
3. **密钥只进 `.env`**：需要 API Key / Token / 密码时，只引导用户填到**笼子本地的 `.env`**（在 `<appsDir>/<app-id>/app/.env`），并在 `finalize` 的 `envKeyNames` 里只写**键名**。严禁把任何密钥值写进 `agenttrace.app.json`、命令行参数、截图或你的回复里。
4. **红色风险必须先讲清楚再继续**：静态安全初筛为 `red` 时，必须把命中文件与风险白话讲给用户，拿到**明确同意**后才带 `--accept-risk` 重跑；用户含糊其辞就停下。
5. **失败必须回滚**：任一阶段失败时引擎会自动清理半成品笼子。你要如实报告失败原因（退出码 + 最后几行报错），不要重试到"看起来成功"，也不要手动补建目录。
6. **只管 4 类形态**：`web_service` / `static_web` / `script` / `portable_exe`。Docker、编译型语言（C/C++/Rust）、改注册表或驱动、远程服务器一律**不装**，直接礼貌说明并停手。
7. **不接管被管对象之外的进程**：AgentTrace 只管装进托管目录的软件，不做全电脑进程扫描，也不要顺手去杀别的进程。

## 六步流程（严格按序，不许跳步）

### ① 形态准入与 preflight 预检

先确认形态属于 4 类之一，再跑预检：

```bash
node daemon/scripts/agenttrace-install.mjs preflight \
  --type web_service \
  --source D:/path/to/tool
```

预检会返回三块结果，你都要读：

- `form`：形态是否被受理；`rejected` 存在就直接停手并转述原因。
- `environment`：OS / Node / Python 版本、目标盘剩余空间、显卡；`blockers` 非空就停手并说明缺什么。
- `security`：`level` 为 `green` / `yellow` / `red`，`findings` 里有命中的文件、行号与特征（`system-delete`、`registry-write`、`privilege-escalation`、`download-execute`、`security-tamper`、`credential-exfil` 等）。
- `port`：`web_service` 会分配一个不与已托管应用、本机已监听端口冲突的端口。

### ② 把结果白话讲给用户，并拿到明确同意

用大白话说清三件事，然后**等用户回复**：

1. 这东西是什么形态、会被装到哪里（`appsDir/<app-id>`，5 个子目录：`app/ env/ data/ outputs/ logs/`）。
2. 电脑适配结论：缺 Node / Python、磁盘不够、没独显就说清楚，别硬装。
3. 安全初筛结论：黄色要逐条说明"它会联网 / 会写笼子外路径 / 安装时会自动执行脚本"；红色要指名文件与行为。

`requiresUserConsent` 为 `true` 时必须得到用户明确同意再往下走；红色还必须让用户知道"我已知悉风险"。

### ③ scaffold 建标准化笼子

```bash
node daemon/scripts/agenttrace-install.mjs scaffold \
  --id my-tool --type web_service --name "我的小工具" \
  --source D:/path/to/tool          # 或 xxx.zip / https://github.com/xxx/yyy.git
```

来源支持三种：本地目录或单文件（`local`）、zip 压缩包（`zip`）、Git 仓库（`git`，可加 `ref`）。Python 项目会在 `env/.venv` 建虚拟环境，不污染全局 Python。

若返回 `RISK_NOT_ACCEPTED`，说明你在第 ② 步没拿到同意或用户改主意了——回到第 ② 步，**不要**偷偷加重试参数。

### ④ 需要密钥或可调参数时

如果软件要 API Key 等配置：

- 告诉用户把值填进 `<appsDir>/<app-id>/app/.env`（或该软件约定的本地配置文件）。
- 你自己**不要**代填、不要打印值、不要写进说明书。
- 只把**键名**放进 `finalize` 的 `envKeyNames`，例如 `["OPENAI_API_KEY"]`。

#### 按需抽离可调参数

如果软件确实暴露了可调项（输出目录、批处理数量、命名规则、只预览开关、密钥等），可以在 `finalize` 时可选传一个 `params` 数组，把它们抽成面板上可改的参数：

- 支持 6 类 `type`：`text` / `path` / `number` / `switch` / `select` / `secret`。
- 命令行参数用 `arg`（前缀，如 `--out`；空串表示位置参数）与 `flag`（开关为真时单独出现，如 `--dry-run`）；`quote: true` 只影响预览与复制的命令显示，传给程序的仍是原始值。
- 需要环境变量时用 `envKey`；`secret` 只给 `envKey`，**严禁**在 `params` 里写任何值，密钥只能由用户自己填进 `app/.env`。
- **只在软件确实暴露可调项时声明**，不要为了好看硬编参数；`static_web` 没有独立进程，不接受任何 `params`。
- 默认值不要写成密钥形态（`sk-…`、`token=…` 等），否则说明书会被安全校验拒绝。
- AI 只能读参数结构，不能代写参数、代写密钥、带参数运行；这些动作只能由用户在面板里操作。

### ⑤ install_deps 与 finalize 真机验收

```bash
node daemon/scripts/agenttrace-install.mjs deps --id my-tool
node daemon/scripts/agenttrace-install.mjs finalize --id my-tool --shortcut \
  --json '{"params":[{"key":"outDir","label":"输出文件夹","type":"path","value":"","arg":"--out","quote":true}]}'
```

- `deps` 只做确定性依赖安装（`npm install`、`pip install -r requirements.txt`）。失败会给出明确退出码和**最后 40 行报错**，并自动回滚笼子。
- `finalize` 会按形态真机验活：
  - `web_service`：拉起后访问首页，返回状态码必须 < 500；
  - `static_web`：内置静态服务，入口必须可访问；
  - `script`：真跑一次，退出码必须为 0；
  - `portable_exe`：启动后进程必须存活。
- 验收通过才写 `agenttrace.app.json`（自动过敏感词校验），`--shortcut` 顺带生成桌面托管快捷方式。
- 验收失败返回 `VERIFY_FAILED` 并**自动回滚**，电脑里不会留半成品。

一条命令跑完四步也可以（仍然必须先做第 ② 步的告知与同意）：

```bash
node daemon/scripts/agenttrace-install.mjs run --payload request.json --shortcut
```

### ⑥ 交接使用方式

装完后告诉用户：

- 怎么用：打开方式（`web_service` 给 `http://127.0.0.1:<port>/`；其余给启动方式）、桌面快捷方式位置。
- 怎么关 / 怎么看：在 AgentTrace 面板里一键停止、看日志与磁盘占用。
- 怎么删：面板里一键卸载（可选备份 `data/` 与 `outputs/`，整个笼子进回收站）。
- 密钥位置提醒：`.env` 只在本机笼子里，卸载即随之删除。

## 返回值怎么读

脚本永远输出一个 JSON 对象：

- 成功：`{"ok":true,"status":200,"data":{...}}`，进程退出码 0。
- 失败：`{"ok":false,"status":422,"error":{"code":"VERIFY_FAILED","message":"...","details":{...}}}`，退出码 1。
- 预检礼貌拒收：`ok:false` 且 `error.code` 为 `UNSUPPORTED_FORM`（形态不符）。
- 常见错误码：`UNSUPPORTED_FORM`（形态不支持）、`SOURCE_NOT_FOUND`（来源路径不对）、`RISK_NOT_ACCEPTED`（红色风险未获同意）、`DEPS_INSTALL_FAILED`（依赖装不上）、`VERIFY_FAILED`（验收没过）、`APP_EXISTS`（id 已被占用）、`NO_INSTALL_SESSION`（没先 scaffold）。

## 非标项目怎么办

标准脚本实在不适配（例如入口需要一串特殊参数、必须先手工初始化数据库），**不要**自己绕开规范硬装。按顺序处理：

1. 先把不适配点具体说给用户（差在哪、为什么标准脚本搞不定）。
2. 只有在用户认可后，才走**越界权限申请通道**：向 AgentTrace 提交 `request_custom_action`，写清要执行的动作、原因与影响范围，等审批通过再执行。
3. 越界动作完成后，仍要回到标准流程把应用登记进台账（写 `agenttrace.app.json`），否则它不属于被托管对象。

## 装机前后对照清单

- [ ] 形态在 4 类之内，否则已停手并说明
- [ ] 预检三块结论都已如实转述，用户明确同意
- [ ] 笼子由 `scaffold` 创建，没有手工建目录
- [ ] 密钥只在 `.env`，说明书里只有键名
- [ ] 需要可调参数时已在 finalize 的 params 里声明，密钥只留 .env
- [ ] `finalize` 验收通过，台账里能看到这个应用
- [ ] 已交代使用、关闭、卸载方式
