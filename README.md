# AgentTrace — 让 AI 帮你装的软件，双击能用、用完能删

AgentTrace 是一个本机轻量软件托管台：把 AI 帮你做出来或从网上找来的网页工具、静态网页、小脚本和便携软件放进规范目录，提供桌面一键启动、状态监控、一键体检、AI 权限审批与保数据安全卸载。

## 小白 10 秒上手

### 方式一：绿色免编译包（推荐普通用户）
1. 下载并解压 `AgentTrace-win.zip`（无需 `npm install`）。
2. 双击根目录下的 **`一键安装并启动.cmd`**：
   - 自动检查 Node.js（没有时会引导用 Windows 自带 `winget` 安装）；
   - 自动启动后台服务并在桌面生成 **`AgentTrace`** 启动图标；
   - 自动检测并一键把装机技能装进你的 TRAE / AI 工具；
   - 自动把 MCP 接入配置复制到剪贴板，并打开管理界面。
3. 打开 **TRAE → 设置 → MCP**，直接粘贴保存，就可以让 AI 帮你装管科研和学习小工具了。

### 方式二：让 TRAE 一句话帮你装好
把项目目录拉到本地后，直接把下面这句话发给 TRAE：

> 请帮我运行 `node scripts/setup.mjs --yes`，启动 AgentTrace 后台服务、生成桌面快捷方式并安装装机技能，然后把 MCP 配置告诉我。

以后你在桌面双击 **AgentTrace** 图标就能打开管理台；如果想再补装技能或重新复制 MCP 配置，进入界面里的 **设置 → 连接 AI 助手** 即可一键完成。

## 开发者常用命令

- 构建前端界面：`npm run web:build`
- 一键安装并启动：`npm run setup`
- 打 Windows 绿色免编译包：`npm run pack:win`（输出 `release/AgentTrace-win.zip`）
- 三套 Windows 真机自测：
  - 核心引擎：`npm run selftest`
  - 确定性装机：`npm run selftest:install`
  - AI 协作与审批：`npm run selftest:collab`
