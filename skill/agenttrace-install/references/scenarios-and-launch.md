# 脏场景应对、受控启动覆盖与止损边界

本文档供你在 Step 1（侦察）和 Step 2（组装方案）遇到非标准小工具时按需查阅。

---

## 1. 常见 6 类「脏来源」怎么处理

| 场景 | `inspect_source` 表现 | 正确做法 |
| :--- | :--- | :--- |
| **单个散装文件**（`论文改名.py`、`工具.html`、`小工具.exe`） | `sourceKind: "file"`，直接给出 `suggestedType` 与 `suggestedLaunch`/`suggestedStatic` | **直接装**，原样传该文件路径即可，不要让用户新建文件夹或改名为 `main.py` |
| **Mac/网盘套壳压缩包**（含 `__MACOSX`、`.DS_Store`、外层 `README.md`） | 引擎已自动穿透外层包装，`contentRootRel` 指向内层项目目录 | 直接提交该 `.zip` 即可，不用让用户重打包 |
| **`.7z` / `.rar` / `.tar.gz` 压缩包** | `suggestedType: "unsupported"`，命中 `UNSUPPORTED_ARCHIVE` | **先提示用户解压为文件夹或转成 `.zip`** 再继续，不要强行传给 `prepare_install_wizard` |
| **自带 `dist/` 或 `build/` 的前端项目**（即使外层还有 `package.json` 和 `src/`） | `prebuiltStatic: { dir: "dist", index: "index.html" }`，命中 `PREBUILT_STATIC_FOUND` | 优先按 **`static_web`** 托管并指向 `app/dist`，免去 `npm install` 和构建失败风险 |
| **单文件 exe 或纯二进制包** | `securityPreview.level: "unknown"`，`scannedFiles: 0` | 向用户如实说明「未发现可静态扫描的文本源码，静态初筛覆盖有限」，由用户决定是否安装 |
| **Git 仓库** | `needsClone: true`，`securityPreview.level: "unknown"` | 提醒用户「Git 仓库将在点击确认安装后克隆并补扫；若扫出红灯会拦截并要求确认或回滚」 |

---

## 2. 受控结构化 `plan.manifest.launch` 与 `${PORT}`

当软件入口文件名非标准（如 `rename.mjs`）、或需要特定命令（如 `FastAPI/uvicorn`、`streamlit`、`--port` 参数）时，在 `plan.manifest` 中显式声明。

### 允许使用的命令白名单
- **解释器/包管理器**：`node`、`node.exe`、`python`、`python.exe`、`py`、`powershell.exe`、`npm`、`npm.cmd`、`npx`、`npx.cmd`、`env/.venv/Scripts/python.exe`
- **笼内相对路径可执行文件**：必须以 `app/` 或 `env/` 开头（例如 `app/mytool.exe`），不得包含 `..`

### 严格禁止项（在提草稿阶段即被 `400 INVALID_LAUNCH_OVERRIDE` 拦截）
- 禁止使用 `cmd`、`cmd.exe`、`wscript`、`cscript`、`mshta`、`rundll32`；
- 禁止使用任意绝对路径（如 `C:\...`）；
- 禁止在 `launch.env` 覆盖 `AGENTTRACE_*`、`PATH`、`PATHEXT`、`COMSPEC`；
- 禁止包含高危删除/提权/编码执行参数（如 `Remove-Item -Recurse`、`reg add`、`Invoke-Expression`、`-EncodedCommand`）。

### 常用框架写法参考
- **FastAPI / Uvicorn**：
  `{ "command": "env/.venv/Scripts/python.exe", "args": ["-m", "uvicorn", "app:app", "--host", "127.0.0.1", "--port", "${PORT}"], "cwd": "app" }`
- **Node.js 自定义端口参数**：
  `{ "command": "node", "args": ["rename-server.mjs", "--port", "${PORT}"], "cwd": "app" }`
- **静态产物子目录**：
  `plan.type = "static_web"` 时使用 `plan.manifest.static = { "dir": "app/dist", "index": "index.html" }`

> 注意：`cwd` 与 `static.dir` 相对**笼子根目录**（通常为 `app` 或 `app/子目录`）；`args` 里的脚本路径相对 `cwd`（通常直接写 `rename.mjs`）。

---

## 3. Windows Python 与交互输入常见坑

1. **UTF-16 编码的 `requirements.txt`**：Windows PowerShell 用 `pip freeze > requirements.txt` 默认生成 UTF-16 LE，`inspect_source` 会标记 `utf16-encoding`。无需手动处理，引擎会在 `install_deps` 时自动把笼内副本转码为 UTF-8。
2. **大型 AI 依赖（`torch` / `transformers` / `diffusers`）**：命中 `large-ml-deps` 时，务必把 `plan.requirements.diskMB` 设大（如 `3000` 或 `5000`），并提前告知用户安装耗时会较长。
3. **指定 Python 版本**：若 `README` 或 `pyproject.toml` 要求特定版本（如 Python 3.11），填进 `plan.requirements.python: "3.11"`，引擎会优先尝试 `py -3.11`。
4. **Conda 本地路径污染（`@ file:///`）**：`inspect_source` 命中 `CONDA_FILE_REF` 时，提前提醒用户该项目依赖清单含本机 conda 导出路径，直接 `pip install` 可能失败，建议先清理该行或提供纯 PyPI 依赖。
5. **交互式 `input()` 脚本**：命中 `INTERACTIVE_STDIN_DETECTED` 时，后台托管运行没有交互终端会直接报 `EOFError`。提前告诉用户，建议将 `input()` 改成命令行参数（接入 `plan.params`）或环境变量。

---

## 4. 数据目录外迁判断矩阵（`dataDir`）

| 软件行为 | `dataDir.support` 写法 | `dataDir.wiring` |
| :--- | :--- | :--- |
| 读取环境变量（如 `PAPER_DATA_DIR`） | `{ "supported": true, "via": "env", "evidence": "源码 server.js 第 12 行读取 process.env.PAPER_DATA_DIR" }` | `{ "envKey": "PAPER_DATA_DIR" }` |
| 接受命令行目录参数（如 `--data-dir`） | `{ "supported": true, "via": "arg", "evidence": "main.py 使用 argparse 接收 --data-dir" }` | `{ "arg": ["--data-dir", "${DATA}"] }` |
| 写死在 `./data` 或不支持指定目录 | `{ "supported": false, "via": "none", "evidence": "源码写死相对路径 ./data，未读取环境变量或参数" }` | 省略 |

> 严禁把自定义 `dataDir.path` 设在系统目录、笼子目录内，或与 `plan.externalPaths` 重叠。

---

## 5. L3 诚实止损清单（明确不装）

遇到以下情况时**不要硬装**，直接向用户说明原因并建议交由专业开发工具手工处理：
1. 必须依赖 **Docker / docker-compose**、数据库服务（MySQL/Postgres/Redis 安装部署）才能跑；
2. 需要现场编译 **C / C++ / Rust / Go** 源码且无现成 `.exe` 产物；
3. 需要修改系统注册表、安装系统驱动、开机自启服务或管理员提权；
4. 明确缺少核心启动文件或损坏（对照 README 发现入口文件缺失）。
