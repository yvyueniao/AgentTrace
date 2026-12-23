# 常见错误码、回滚与排障手册

当 `inspect_source`、`prepare_install_wizard` 或 `get_install_draft` 返回错误或安装失败时，按本表向用户解释并决定下一步。

---

## 1. 错误码速查表

| 错误码 | 真实原因 | 给用户的大白话 + AI 下一步 |
| :--- | :--- | :--- |
| `DAEMON_NOT_RUNNING` | AgentTrace 后台服务（默认 4399）未启动 | 提示用户双击桌面「AgentTrace」快捷方式或运行 `npm run daemon` 后重试 |
| `UNSUPPORTED_ARCHIVE` | 来源是 `.7z` / `.rar` / `.tar.gz` 等非 `.zip` 压缩包 | 告诉用户目前只支持文件夹或 `.zip`，请先本地解压成文件夹再交给你 |
| `UNSUPPORTED_FORM` | 形态不在 `web_service` / `static_web` / `script` / `portable_exe` 四类内 | 说明不支持 Docker/编译型工程/系统驱动等重型项目，诚实止损 |
| `SOURCE_NOT_FOUND` | 给的路径不存在或拼写有误 | 请用户核对路径或直接把文件夹/文件拖进来 |
| `PREFLIGHT_BLOCKED` | 本机环境不满足（缺 Python、Node 版本过低、磁盘剩余不足、无独显） | 如实念出 `blockers` 列表（例如缺 Python 或磁盘不足），让用户补齐环境后再装 |
| `INVALID_LAUNCH_OVERRIDE` | `plan.manifest.launch` 使用了禁止命令（如 `cmd.exe`）、绝对路径或命中高危红线 | 按 `scenarios-and-launch.md` 第 2 节修正为白名单解释器或 `app/` 相对路径后重提 |
| `APP_EXISTS` / `DRAFT_EXISTS` | 相同 `id` 的软件已安装、笼子目录被占用，或已有未确认的待处理草稿 | 换一个新的 `plan.id`，或请用户先在向导里确认/取消旧草稿 |
| `DRAFT_EXPIRED` | 草稿超过 30 分钟未确认已自动过期 | 说明已过期，请用户同意后重新调用 `prepare_install_wizard` 生成新草稿 |
| `RISK_NOT_ACCEPTED` | 静态初筛为红色高危，用户未在向导第 1 步勾选确认风险 | 提醒用户在装机向导第 1 步「安全体检」核对风险并勾选同意后再点安装 |
| `DATA_DIR_*` | 自定义数据目录接线不完整（无 `evidence`、缺 `envKey` 或 `${DATA}`、路径在笼内/系统盘） | 切回 `mode: "default"`，或补齐真实的 `support` / `wiring` 后重提 |
| `EXTERNAL_PATH_CONFLICTS_DATA_DIR` | 外部清理路径与受保护的数据目录重叠 | 移除重叠的 `externalPaths`，确保卸载时不会误删用户数据目录 |
| `SECRET_VALUE_IN_MANIFEST` | 草稿或 `params` 中误填了密钥明文或敏感字段带值 | 立即清除明文，只在 `envKeyNames` / `secret.envKey` 保留键名，密钥让用户装好后去界面填 |
| `VENV_REQUIRED` | 检测到 `requirements.txt` 但未创建隔离虚拟环境 | 不要强装到全局 Python，排查前面 `PYTHON_MISSING` 或 `VENV_FAILED` 原因 |
| `DEPS_INSTALL_FAILED` | `npm install` 或 `pip install` 失败（常见于缺编译环境、网络超时或 conda 本地引用） | 读取 `details.tail` 末尾报错日志给用户看，若含 `@ file:///` 或缺失 MSVC 编译链，建议精简依赖后重装 |
| `CANNOT_DETECT_ENTRY` | 自动探测不到入口文件（非默认文件名或缺少 `index.html`） | 先用 `inspect_source` 看清实际入口，再通过 `plan.manifest.launch` 或 `static` 显式指定后重提 |
| `VERIFY_FAILED` | 进程拉起后闪退、端口未就绪或仅监听了 IPv6 `[::1]` | 如实说明 `reason`（若提示「仅监听了 IPv6（[::1]）」，指导用户或修改启动参数绑定 `127.0.0.1`），并确认笼子已自动回滚 |
| `INSTALL_INTERRUPTED` | 安装过程中后台服务重启或异常中断 | 告知用户未完成托管且**已有目录未被自动删除**，核对后重新提交装机即可 |

---

## 2. 回滚与数据保护口径

- 装机阶段（`scaffold` / `deps` / `finalize`）失败时，引擎只回收**本次新建的临时笼子**（进入系统回收站），**绝不会删除**本来就存在的外部目录或笼外 `dataDir`。
- 回滚成功后，电脑里不留半成品应用；若 `rollback.rolledBack === false`，必须如实告知用户路径并请其手工核对。

---

## 3. 越界受控通道 `request_custom_action` 的使用边界

只有在**应用已存在笼子**且标准流程确实无法覆盖（例如装好后需要在笼内跑一条初始化脚本）时，才可向用户说明原因后申请 `request_custom_action`：
1. 必须传合法的已托管 `appId` 与清晰的中文 `reason`；
2. 动作类型仅限 `run_command` / `read_path` / `list_path`，且工作目录与目标路径必须锁在目标笼子内；
3. **不要**在安装前试图用 `request_custom_action` 初始化——安装前应用笼子尚未建立，会直接找不到应用。
