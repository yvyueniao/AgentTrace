# MCP 12 工具契约与装机草稿模板

## 1. MCP 工具全览（共 12 个）

| 工具名 | 权限 | 用途 |
| :--- | :--- | :--- |
| `inspect_source` | 只读 | **首选第一步**：侦察本地文件/目录/`.zip`/Git，返回目录结构、README 摘要、依赖问题、推荐形态与候选启动命令 |
| `preflight_install` | 只读 | 安装前预检：形态准入、本机环境（Node/Python/磁盘/GPU）、静态安全初筛与端口分配 |
| `prepare_install_wizard` | 写入草稿 | **唯一装机写入入口**：提交 `plan`/`dataDir`/`icon` 生成待确认草稿并拉起图形化确认页 |
| `get_install_draft` | 只读 | 读取草稿状态（`pending`/`installing`/`installed`/`failed`/`expired`/`cancelled`）、进度与交付信息 |
| `list_apps` | 只读 | 列出已托管应用台账 |
| `get_app_detail` | 只读 | 查看单个应用进程树、端口、三段磁盘占用与采样指标 |
| `get_app_logs` | 只读 | 读取应用运行日志末尾行（自动脱敏密钥） |
| `run_checkup` | 只读 | 一键体检：闲置、I/O 异常写盘、端口冲突、磁盘占用 |
| `control_app` | 受控操作 | 对已托管应用执行 `start` / `stop` / `restart` / `run_once` / `create_shortcut` |
| `uninstall_app` | 强制人工审批 | 申请卸载应用，AI 调用一律挂起等用户在面板审批 |
| `get_policy` | 只读 | 查看越界执行策略（`deny`/`ask`/`allow`）与待审批数量 |
| `request_custom_action` | 越界受控通道 | 在**已存在**笼子内申请执行自定义动作，需写明 `reason`，命中硬红线必拒 |

> **返回格式说明**：MCP 工具调用成功时，直接返回业务 JSON 对象（**没有外层 `ok / data` 包装**）；失败时 `isError: true`，返回 `{ error: { code, message, details }, data }`。

---

## 2. 四类形态标准草稿模板

### 2.1 `web_service`（含自定义入口 + `${PORT}` + 小白常用参数）
```json
{
  "open": true,
  "plan": {
    "id": "paper-helper",
    "type": "web_service",
    "name": "论文整理小助手",
    "description": "本地网页端批量整理与重命名 PDF 论文",
    "source": { "kind": "local", "path": "D:\\MyTools\\paper-helper" },
    "requirements": { "node": ">=18", "diskMB": 300 },
    "shortcut": true,
    "envKeyNames": ["TRANSLATE_API_KEY"],
    "manifest": {
      "launch": {
        "command": "node",
        "args": ["rename-server.mjs", "--port", "${PORT}"],
        "cwd": "app"
      },
      "openPath": "/"
    },
    "params": [
      { "key": "outDir", "label": "输出文件夹", "desc": "处理后的论文放到这里", "type": "path", "arg": "--out" },
      { "key": "batch", "label": "每批处理数量", "desc": "一次最多处理多少篇，电脑慢可调小", "type": "number", "arg": "--batch", "min": 10, "max": 500, "value": 100 },
      { "key": "dryRun", "label": "只预览不改名", "desc": "开启后先看改名结果，不真正修改文件", "type": "switch", "flag": "--dry-run", "value": false },
      { "key": "apiKey", "label": "翻译服务密钥", "desc": "用于自动翻译英文标题，不填也可离线按原名整理", "type": "secret", "envKey": "TRANSLATE_API_KEY" }
    ]
  },
  "dataDir": {
    "mode": "default",
    "support": { "supported": true, "via": "env", "evidence": "源码读取 process.env.PAPER_DATA_DIR" },
    "wiring": { "envKey": "PAPER_DATA_DIR" }
  },
  "icon": { "kind": "builtin", "name": "notebook", "base": "teal" }
}
```

> **启动前必填提醒**：如果软件在启动自检阶段就强依赖某项参数或密钥（例如源码缺少 `OPENAI_API_KEY` / `ZHIPU_API_KEY` 就会直接报错退出），务必在该项 `param` 上标记 `"required": true`，并在 `desc` 中写清“启动前必填，不填会导致安装验收/启动失败”。

### 2.2 `static_web`（纯静态网页 / 已构建 `dist` 产物）
```json
{
  "open": true,
  "plan": {
    "id": "course-schedule",
    "type": "static_web",
    "name": "我的课程表看板",
    "description": "本地打开即可查看与编辑个人课表",
    "source": { "kind": "local", "path": "D:\\MyTools\\course-schedule" },
    "shortcut": true,
    "manifest": {
      "static": { "dir": "app/dist", "index": "index.html" }
    }
  },
  "dataDir": { "mode": "default", "support": { "supported": false, "via": "none", "evidence": "纯前端静态网页无后台进程" } },
  "icon": { "kind": "builtin", "name": "globe", "base": "blue" }
}
```

### 2.3 `script`（单文件或目录脚本，跑完即退）
```json
{
  "open": true,
  "plan": {
    "id": "grade-summary",
    "type": "script",
    "name": "成绩汇总脚本",
    "description": "读取表格并生成汇总结果到输出目录",
    "usageHint": "无常驻界面，点击「运行一次」后会将汇总表格保存到 outputs 目录",
    "source": { "kind": "local", "path": "D:\\MyTools\\成绩统计.py" },
    "requirements": { "python": ">=3.10", "diskMB": 500 },
    "shortcut": false,
    "manifest": {
      "launch": { "command": "python", "args": ["成绩统计.py"], "cwd": "app" }
    },
    "params": [
      { "key": "format", "label": "导出格式", "desc": "决定汇总表的输出文件类型", "type": "select", "arg": "--format", "options": [["csv", "CSV 表格"], ["xlsx", "Excel 表格"]], "value": "xlsx" }
    ]
  },
  "dataDir": { "mode": "default", "support": { "supported": false, "via": "none", "evidence": "单文件脚本默认写 outputs/" } },
  "icon": { "kind": "builtin", "name": "terminal", "base": "orange" }
}
```

### 2.4 `portable_exe`（绿色免安装可执行程序）
```json
{
  "open": true,
  "plan": {
    "id": "local-viewer",
    "type": "portable_exe",
    "name": "绿色本地看图器",
    "description": "单文件免安装看图工具",
    "usageHint": "无网页界面，启动后请查看桌面窗口或右下角系统托盘图标",
    "source": { "kind": "local", "path": "D:\\MyTools\\viewer.exe" },
    "shortcut": true
  },
  "dataDir": { "mode": "default", "support": { "supported": false, "via": "none", "evidence": "绿色 exe 未声明外部数据目录参数" } },
  "icon": { "kind": "builtin", "name": "wrench", "base": "indigo" }
}
```

---

## 3. 内置图标与配色底座白名单

- **底座颜色（`base`）**：支持 8 套预设色（`blue`、`teal`、`orange`、`purple`、`emerald`、`rose`、`indigo`、`slate`）或 `#RRGGBB` 十六进制色值（如 `#3b82f6`）。
- **常用内置图标（`name`）**：`notebook`、`book`、`pen`、`chart`、`sync`、`search`、`translate`、`graduation`、`microscope`、`calculator`、`image`、`sheet`、`terminal`、`globe`、`bot`、`sparkles`、`brain`、`code`、`database`、`file-text`、`folder`、`music`、`video`、`camera`、`clock`、`calendar`、`wrench`、`rocket`、`cpu`、`server`、`cloud`、`wifi`、`shield`、`lock`、`key`、`bug`、`flame`、`compass`、`map-pin`、`lightbulb`、`palette`、`pen-tool`、`layers`、`scissors`、`headphones`、`mic`、`film`、`gamepad`、`trophy`、`heart`、`star`、`bookmark`、`tag`、`mail`、`message`、`bell`、`link`、`download`、`archive`、`clipboard`、`check-square`、`timer`、`trending-up`、`pie-chart`、`receipt`、`wallet`、`briefcase`、`leaf`、`sun`、`moon`、`coffee`、`flask`（共 72 个，白名单外的名字会被 400 拒绝；不确定时可省略 `icon` 字段使用形态默认图标）。
- **自定义图标**：只能由用户在图形化向导界面亲自上传 PNG / JPG / SVG / ICO（<= 512KB），AI 不可代传。

---

## 4. `params` 面向小白的筛选原则

- **类型只允许**：`text` / `path` / `number` / `switch` / `select` / `secret`（没有 `dir`、`boolean`）。
- **`select` 的 `options` 必须是 `[值, 名称]` 二元组数组**，例如 `[["csv", "CSV 表格"], ["xlsx", "Excel 表格"]]`；直接写 `["csv", "xlsx"]` 会被引擎 400 拒绝。
- **保留**：输出目录（`path`）、批处理数量/并发度（`number`）、预览开关（`switch`）、导出格式/命名规则（`select`）、API 密钥（`secret`，只写 `envKey` 绝不写值）。
- **过滤**：`--debug`、`--verbose`、`--log-level`、`--host`、`--port`、`--workers`、`--reload` 等工程调试开关不要放进 `params`。
