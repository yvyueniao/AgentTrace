# AgentTrace v2 文件级开发施工图（Phase A / Phase B）

- 基线：`origin/main = 536dee4`（feat/ui-polish 已合并）。本图所有行号、签名、类名均按该提交核对。
- 输入：`/trae/shared/agv2_571f280797b79c4e7639d8d49875f7ca81cfbdf2/ui-plan/v2-plan.md`（441 行）+ 仓库 `web/AI_CONTRACT.md`、`docs/DESIGN_REFERENCE.md`、`web/src/theme/*`、`web/src/components/*`、`web/src/layouts/*`、`daemon/*`、`skill/agenttrace-install/SKILL.md`。
- 拍板：第 1～7、9～14 条按推荐项 A；第 8 条选 B（路径参数给「选择目录」）。主导航保持 4 项（我的软件 / 一键体检 / 系统日志 / 设置），不新增审批菜单；3D 门口审批机器人点击跳「系统日志」页顶部待审批区。three 仅限 `web/src/features/office/` 内 `React.lazy` 按需加载，并登记进依赖边界配置，保留 MIT 署名。
- 分支建议：Phase A 用 `feat/v2-phase-a`（按 A1→A5 五个提交），Phase B 用 `feat/v2-phase-b-office`（从合并后的 main 拉）。严禁强推 main。
- 本图只出图纸，不含业务实现；研发按图落地，偏离需回架构师确认。

---

## 0. 红线复核（每条改动都要过一遍）

| 红线 | 落地约束 |
|---|---|
| 后端零原生依赖 | 新增 `daemon/core/params.mjs` 只用 `node:fs` / `node:path` / `./errors.mjs` / `./fsx.mjs` |
| 前端依赖白名单 | Phase A **不新增任何依赖**；Phase B 只加 `three@0.187.0`（dependencies）与 `@types/three@0.187.0`（devDependencies） |
| 不写死色值 | CSS 颜色只能用 theme 变量或 `color-mix(in srgb, var(--x) N%, transparent)`；`.tsx` 里禁止字面 `#hex`（`verify-boundaries` 会拦），3D 场景色板必须放 `.ts` |
| 不写死像素 | `margin/padding/gap/font/font-size/font-weight/line-height` 禁止字面 `px/rem/em` 与裸数字（`generate-measures.mjs --check` 会拦）；`width/height/min-height/grid-template-columns` 允许写 `rem/px` |
| 圆角 | 只能 `0 / 50% / inherit / var(--radius-sm|md|lg|pill|control|card|icon)` |
| 不改生成产物 | `web/src/theme/*.generated.*`、`measures.json` 不手改；本轮不需要新增尺寸档位，**不要动 `docs/DESIGN_REFERENCE.md` 的 5.1/6.2/7.1/8.1 表** |
| 不动地基 | `daemon/core/paths.mjs`、`daemon/core/policyGuard.mjs` 逻辑不改；`web/src/components/*` 与 `web/src/layouts/*` 只允许「新增可选 prop / 新增 preset」，不改既有默认行为 |
| 零假数据 / 零假按钮 | Phase A 指标条**不渲染**「3D 办公室」选项（Phase B 再加）；演示模式下不可用的能力一律 `inactive` + 一句温和提示，不假装成功 |
| 密钥永不回显 | 密钥只写笼内 `app/.env`；任何接口响应、审计 `detail`、运行日志、前端状态都不得含明文；不提供「显示明文」 |

---

## 1. 拍板项 → 工程结论（14 条）

| # | 拍板 | 工程结论 | 落点 |
|---|---|---|---|
| 1 | A 磁盘卡点击=按占用降序 + 标出久未使用 | 点击「磁盘总占用」→ `sort='disk'`（`disk.totalBytes` 降序），卡片已有「久未使用」胶囊即标记；再点一次取消 | `features/apps/overview-bar.tsx`、`apps.tsx` |
| 2 | A 全代码拼装 | three 基础几何体 + 画布贴图，零外部模型文件 | `features/office/*` |
| 3 | A 每次打开都是卡片视图 | `view` 只放组件 state，**不写 URL、不写 localStorage** | `apps.tsx` |
| 4 | A 场景色板限定 features/office | 放 `features/office/scene-palette.ts`（`.ts`，避开 `.tsx` 字面 hex 检查），不进全站 token | `features/office/scene-palette.ts` |
| 5 | A 浮标=状态点 + 软件名 + 短状态 | DOM 浮标（覆盖层），不画进 WebGL | `features/office/overlay.tsx` |
| 6 | A 保存后提示 + 重启按钮 | 保存成功按运行态给「重启 / 启动 / 无按钮」三种提示，动作完成后提示消失 | `features/apps/params-panel.tsx` |
| 7 | A 带着参数运行一次用当前表单值 | `POST /api/apps/:id/run` 带 `params`（未保存值），不落盘 | `daemon/core/lifecycle.mjs`、`params.mjs` |
| 8 | **B** 路径参数给「选择目录」 | 扩 `POST /api/fs/pick-dir` 支持 `key:'param'`，且**拒绝 mcp actor**；演示模式温和提示 | `daemon/http-server.mjs`、`services/agenttrace-local.ts` |
| 9 | A 不加显示明文 | 密钥控件只有「已配置 •••••• / 未配置」+ 重新填写 / 清空；输入框 `type="password"` | `params-panel.tsx` |
| 10 | A 3D 跟筛选联动 | 3D 接收与卡片同一份 `filter`/`sort`，不匹配的小人不画、浮标隐藏 | `apps.tsx` → `office-stage.tsx` |
| 11 | A 巡视=镜头缓慢左右摆动 | 方位角 `0.62+0.7·sin(0.24t)`、极角 `0.93+0.08·sin(0.33t)`、半径 `29+2.5·sin(0.19t)`；用户拖动/缩放立即停止 | `office-stage.tsx` |
| 12 | A 只画前 12 个 | 按当前排序取前 12，覆盖层提示「还有 N 个在卡片视图」 | `features/office/layout.ts` |
| 13 | A 第一次点「3D 办公室」才加载 | `React.lazy` + 条件挂载，**不做空闲预取** | `apps.tsx` |
| 14 | A 菜单名与 token 以仓库为准 | 菜单 4 项不变；`--p-*` 全部映射到 astra（见 §2），plan 里的窗口标题栏 38 / 侧栏 168 等尺寸**不采纳**，以仓库 `--header-height` / `--sidebar-width` 为准 | §2、§3 |

---

## 2. Token 映射表（`--p-*` → astra 语义 token）

### 2.1 直接映射（全部已存在，不需要新增）

| plan token | astra 落点 | 说明 |
|---|---|---|
| `--p-bg` | `var(--color-canvas)` | 页面底色（皮肤层由 `--skin` 叠加） |
| `--p-bg-sunken` | `var(--paper-sunken)` | = `--color-surface-subtle`，分段槽 / 代码块 / 3D 舞台底 |
| `--p-surface` | `var(--paper)`；卡片实际用 `var(--card-bg)` | 抽屉 / 菜单用 `var(--paper-raised)` |
| `--p-surface-2` | `var(--paper-raised)`（浮层）/ `var(--paper-sunken)`（次级底） | |
| `--p-text` | `var(--ink-1)` | = `--color-text` |
| `--p-text-2` | `var(--ink-2)` | = `--color-text-secondary` |
| `--p-text-3` | `var(--ink-3)` | = `--color-text-tertiary` |
| `--p-border` | `var(--line-subtle)` | = `--color-divider` |
| `--p-border-strong` | `var(--line-strong)` | = `--color-border-control` |
| `--p-accent` | `var(--accent)` | 运行时写入，随主题色切换 |
| `--p-accent-weak` | `var(--accent-soft)`（浅 12%）/ 深色改 18%（见 §2.2） | 选中态底 |
| `--p-on-accent` | `var(--color-onAccent)` | |
| `--p-success` / `-weak` | `var(--status-success)` / `var(--tone-success-soft)` | 运行中 |
| `--p-warning` / `-weak` | `var(--status-warning)` / `var(--tone-warning-soft)` | 需关注 / 久未使用 |
| `--p-danger` / `-weak` | `var(--status-error)` / `var(--tone-danger-soft)` | 启动异常 |
| `--p-info` / `-weak` | `var(--status-info)` / `var(--tone-info-soft)` | 外部启动 |
| `--p-muted` / `-weak` | `var(--status-neutral)` / `var(--tone-neutral-soft)` | 已关闭 |
| `--p-scrim` | `var(--color-mask)` | 弹窗遮罩 |
| `--p-kind-web/static/script/exe` | `var(--type-web)` / `--type-static` / `--type-script` / `--type-portable`（柔底 `-soft`） | 已在 `surfaces.css` |
| `--p-radius-sm/md/lg/pill` | `var(--radius-sm|md|lg|pill)`；语义别名 `--radius-control`(sm) / `--radius-card`(lg) / `--radius-icon`(sm) | |
| `--p-shadow-1` | `var(--shadow-control)` | 轻阴影 |
| `--p-shadow-2` | `var(--shadow-hover)` | 浮起；浮层用 `var(--shadow-popover)` |
| `--p-space-1…6` | `var(--space-1|2|3|4|6)` | 4/8/12/16/24 |
| `--p-motion-fast/base/slow` | `var(--motion-fast|base|slow)` | 仓库是 130/180/240ms，**不新增 140/220/320** |
| `--p-ease` | `var(--ease-out)` | 仓库 `cubic-bezier(.2,.6,.2,1)`，不新增 |

### 2.2 缺、必须在 theme 层补的（只有 4 项）

文件：`web/src/theme/surfaces.css`

1. 根块 `:where([data-astra-document])` 内，`--type-portable-soft` 之后新增：
   - `--accent-soft-strong: color-mix(in srgb, var(--accent) 18%, transparent);` —— 指标卡选中态 / 3D 视角胶囊选中底（浅色也用 18% 以便与描边同时成立）
   - `--spot: #ffd166;` —— 3D 视角选中高亮（plan `--p-spot`，两模式同值）
   - `--inverse-bg: color-mix(in srgb, var(--ink-1) 86%, transparent);` —— 3D 头顶浮标底（替代 plan 的 `rgba(19,32,58,.86)`，不写裸色）
   - `--inverse-fg: var(--paper);` —— 3D 浮标文字
2. 同文件 `&[data-dark='true']` 块内新增一行：`--accent-soft: color-mix(in srgb, var(--accent) 18%, transparent);`（满足 `DESIGN_REFERENCE §3.2` 深色选中底 alpha 0.18）
3. `web/verify-styles.mjs` 第 52–55 行的裸色值白名单正则，在末尾追加 `|spot`：
   `^--(?:tile-(?:blue|purple|teal|orange)|status-(?:success|info|neutral|warning|error)(?:-bg)?|shadow-(?:card|drag|popup|sidebar)-ink|chart-check-dark|spot)$`
   （`--inverse-bg` 是 `color-mix`，不含裸色值，不需要登记）

### 2.3 尺寸落地（plan §6.1 → 仓库写法）

| 元素 | plan | 落地写法 | 备注 |
|---|---|---|---|
| 窗口标题栏 38 / 侧栏 168 | — | **不采纳**，保持 `.bar`（`--header-height` 3.5rem）与 `--sidebar-width` 13.75rem | 以仓库为准 |
| 指标卡高 58 | 58 | `min-height: 3.625rem` | width/height 不受 measures 检查 |
| 指标卡间距 8 / 内边距 10 | — | `gap: var(--space-2)`；`padding: var(--space-2) var(--space-3)` | |
| 指标数值 22/800 | — | `font: var(--font-number-metric)`（32/40/600）；窄屏降级 `var(--font-title-section)` | **禁止为 22px/800 新增 token** |
| 分段切换高 36 | — | antd `Segmented` + `min-height: var(--control-compact)`（34） | |
| 卡片最小宽 200 / 间距 12 / 内边距 16 | — | `grid-template-columns: repeat(auto-fill, minmax(12.5rem, 1fr))`；`gap: var(--space-3)`；`padding: var(--space-4)` | |
| 主动作按钮高 30 | — | 现有 `Pill`（`--control-inline` 1.875rem） | 直接复用 |
| 抽屉宽 460 | 460 | `size="min(100vw, 460px)"`（现 420） | |
| 参数控件列宽 200 / 文本路径 240 | — | `width: 12.5rem` / `15rem` | |
| 参数行内边距 10 | — | `padding: var(--space-3) 0` | |
| 输入 / 下拉 / 步进器高 34 | — | `--control-compact`（2.125rem） | 现成 |
| 开关 40×22 圆点 18 | — | `.paramSwitch.ant-switch{width:2.5rem;height:1.375rem}` + `.ant-switch-handle{width:1.125rem;height:1.125rem;inset-block-start:0.125rem}` | 只在 `/apps` page scope 覆写 |
| 3D 舞台最小高 600 | — | `min-height: 37.5rem` | |
| 3D 浮标高 24 / 快捷卡宽 232 | — | `height: 1.5rem` / `width: 14.5rem` | |
| 抽屉滑入 320ms | — | 用 antd Drawer 默认动效，不自定义 | |
| 3D 视角切换 700ms | — | JS 补间（`1-(1-k)^3`），非 CSS | |

---

## 3. 全局口径（卡片 / 指标条 / 3D 共用）

### 3.1 状态判定唯一实现

新文件 `web/src/features/apps/status.ts`（**唯一实现**，卡片、指标条、3D、抽屉头部都调它）：

```ts
import type { AppSummary, AppType } from '../../domain/agenttrace'

export type AppStateKind = 'failed' | 'write-alert' | 'external' | 'running' | 'idle' | 'stopped'
export type AppStateView = {
  kind: AppStateKind
  tone: 'danger' | 'warning' | 'info' | 'success' | 'neutral'
  label: string          // 人话状态文案
  detail: string         // 副信息：'96.4 MB' / '46.5 MB/min' / ''
  running: boolean       // 含外部启动
  needsAttention: boolean
  idle: boolean          // 久未使用（只在未运行时成立）
}
export function resolveAppState(app: AppSummary): AppStateView
export function summarizeApps(apps: readonly AppSummary[]): {
  total: number
  byType: Record<AppType, number>
  running: number          // 含外部启动
  runningMemMB: number     // 合计内存，含外部启动
  attention: number        // 启动异常 + 写盘异常
  failed: number
  writeAlert: number
  diskBytes: number
  idle: number             // 只统计当前没在运行的
}
```

判定顺序（命中即停）：

1. `app.status === 'error'` → `failed`（启动异常，needsAttention）
2. `app.status === 'running' && app.writeAlert` → `write-alert`（写盘异常，needsAttention）
3. `app.status === 'running' && app.mode === 'external'` → `external`
4. `app.status === 'running'` → `running`
5. `app.idle` → `idle`
6. 其余 → `stopped`

阈值口径（**不在前端硬编码**）：
- 久未使用：直接用后端 `app.idle`（daemon 按 `config.idleDays`，默认 14）。
- 写盘异常：直接用后端新增的 `app.writeAlert`（daemon 按 `config.writeRateWarnMBPerMin`，默认 30 MB/min）；前端不比较数值。
- 「运行中」与合计内存**含外部启动**；「需关注」= 启动异常 + 写盘异常；「久未使用」只统计未运行的。

替换：`web/src/features/apps/format.ts` 删除 `statusView()`（唯一引用点 `apps.tsx`、`app-detail.tsx`），两处改用 `resolveAppState`。

### 3.2 现有守护进程能力的真实语义（核对结论）

| 界面动作 | 现有接口 | 语义 | 结论 |
|---|---|---|---|
| 接管并停止（外部启动） | `POST /api/apps/:id/stop` | `stopApp` 会杀掉笼子内所有进程树（含用户手动启动的）并标记为用户停止 | **复用，不新增后端**；Windows 真机验证 |
| 打开所在目录 | `POST /api/fs/open-dir` `{key:'app',appId}` | 资源管理器打开笼子目录 | 复用；演示模式温和提示 |
| 桌面快捷方式 | `POST /api/apps/:id/shortcut` / `DELETE` | 生成 / 移除指向 CLI 的 `.lnk` | 菜单文案定为「生成桌面快捷方式」；**不做**「打开快捷方式」（无对应能力） |
| 查看日志 | `GET /api/apps/:id/logs?tail=` | 返回脱敏后的日志行 | 复用；卡片菜单点击 → 打开抽屉并 `focus=logs` |
| 卸载 | `POST /api/apps/:id/uninstall` | 停进程 → 可选备份 → 移除快捷方式 → 笼子进回收站 → 外部路径 | 复用；先弹 plan 的确认框，再进现有 `UninstallWizard` |
| 审批 | `GET /api/approvals` / `POST /api/approvals/:id/decision` | 待审批列表 + 同意/拒绝 | 仍在「系统日志」页顶部 `approvalsArea` |

### 3.3 菜单回填清单

`web/src/main.tsx` 的 `routes` 保持 4 项不动（我的软件 / 一键体检 / 系统日志 / 设置），图标 `AppWindow / Stethoscope / ScrollText / Settings` 不变；`pages.logs` 的待审批红点（`badge: trace.approvals.length || undefined`）保留。

---

## 4. Phase A

### 4.1 改动文件总表

| 提交 | 文件 | 动作 |
|---|---|---|
| A1 | `daemon/core/params.mjs` | 新增 |
| A1 | `daemon/core/systemLog.mjs` | 改（offset / status 多值 / truncated） |
| A1 | `daemon/core/monitor.mjs` | 改（`writeMBpm` / `writeAlert` + 采样缓存 + 体检文案去英文） |
| A1 | `daemon/core/registry.mjs` | 改（`params` 规范化入白名单） |
| A1 | `daemon/core/lifecycle.mjs` | 改（`resolveLaunch` 支持 params、`runOnce` 支持覆写、`.env` 注入） |
| A1 | `daemon/core/installer.mjs` | 改（`finalize` 透传 `params`） |
| A1 | `daemon/http-server.mjs` | 改（6 条路由 + `sensitive` 标记 + pick-dir 扩 key 与 mcp 限制 + logs offset） |
| A1 | `daemon/scripts/agenttrace-install.mjs` | 改（finalize/run 透传 `params`） |
| A1 | `mcp/server.mjs` | 改（`finalize_install` schema 加 `params`） |
| A1 | `daemon/selftest.mjs` / `daemon/selftest-collab.mjs` | 改（新增用例） |
| A1 | `skill/agenttrace-install/SKILL.md` | 改（装机抽离可调参数） |
| A2 | `web/src/theme/surfaces.css` | 改（§2.2 四项） |
| A2 | `web/verify-styles.mjs` | 改（白名单加 `spot`） |
| A2 | `web/src/features/mode/mode-console.tsx` / `.css` | 新增 |
| A2 | `web/src/layouts/shell.tsx` / `sidebar.tsx` / `sidebar.css` | 改（`footerExtra` 透传与入口样式） |
| A2 | `web/src/app/bootstrap/agenttrace.tsx` | 改（删 `ModeControl` / `modeBadge`，加 `modeLabel` / `resetDemo`） |
| A2 | `web/src/domain/agenttrace.ts` | 改（`simulateUninstall` / `resetDemo` 可选方法） |
| A2 | `web/src/mocks/agenttrace-demo.ts` / `agenttrace-demo-data.ts` | 改（三个模拟/重置能力 + 体检文案） |
| A2 | `web/src/main.tsx` | 改（去 `headerExtra` 与页头 badge，挂侧栏入口） |
| A2 | `web/src/features/apps/apps.tsx` / `web/src/features/logs/logs.tsx` | 改（删页头/正文模式控件） |
| A3 | `web/src/features/apps/status.ts` | 新增 |
| A3 | `web/src/features/apps/overview-bar.tsx` | 新增 |
| A3 | `web/src/features/apps/params-panel.tsx` | 新增 |
| A3 | `web/src/features/apps/overlays.css` | 新增（portal 样式，`[data-astra-ui]` scope） |
| A3 | `web/src/features/apps/apps.tsx` / `app-detail.tsx` / `format.ts` / `apps.css` | 改 |
| A3 | `web/src/components/overlays/drawer.tsx` | 改（新增 `preset="inspect"`） |
| A3 | `web/src/domain/agenttrace.ts` / `web/src/services/agenttrace-local.ts` / `web/src/mocks/agenttrace-demo.ts` | 改（params 契约、runOnce 签名、pickDirectory 签名） |
| A3 | `web/tests/agenttrace.test.mjs` | 改（新增用例） |
| A4 | `web/src/features/checkup/checkup.tsx` / `checkup.css` | 改 |
| A4 | `web/src/features/plain.ts` | 改（port / logs/ 词条） |
| A5 | `web/src/features/logs/logs.tsx` / `logs.css` | 改 |
| A5 | `web/src/domain/agenttrace.ts` / `web/src/services/agenttrace-local.ts` / `web/src/mocks/agenttrace-demo.ts` | 改（`SystemLogQuery.status` 多值、`offset`、`truncated`） |

### 4.2 A1 · 后端

#### 4.2.1 `daemon/core/params.mjs`（新增）

```js
import fs from 'node:fs'
import path from 'node:path'
import { AppError } from './errors.mjs'
import { writeTextAtomic } from './fsx.mjs'

export const PARAM_TYPES = ['text', 'path', 'number', 'switch', 'select', 'secret']
const PARAM_KEY = /^[a-z][a-z0-9._-]{1,63}$/
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
const MAX_PARAMS = 32
const MAX_TEXT = 500
const MAX_SECRET = 4096

export function normalizeParams(input, appType)          // → AppParam[]，非法抛 AppError
export function validateParamValues(params, values)      // → Map<key, value>，非法抛 AppError
export function buildParamArgs(params, values)           // → { args: string[], displayArgs: string[], env: Record<string,string> }
export function envFileFor(cageDir)                      // → path.join(cageDir, 'app', '.env')
export function readEnvFile(file)                        // → Map<string,string>（只解析 KEY=VALUE，保留注释不动）
export function writeEnvKey(file, key, value)            // 原子写，保留其他行与注释
export function removeEnvKey(file, key)
export function secretConfigured(file, envKey)           // → boolean（值存在且非空）
export function describeParams(manifest, cageDir)        // → { params, secrets }（secret 只带 configured）
export function previewCommand(manifest, context, values)// → { command, args, program, cwd }
```

`params` 最终 schema（**说明书可选字段**，落盘在 `agenttrace.app.json`）：

```json
"params": [
  { "key": "outDir",  "label": "输出文件夹", "desc": "改名后的文件放这里", "type": "path",   "value": "D:\\论文\\已改名", "arg": "--out", "quote": true },
  { "key": "batch",   "label": "每批处理数量", "type": "number", "value": 200, "min": 1, "max": 5000, "step": 50, "unit": "个", "arg": "--batch" },
  { "key": "dryRun",  "label": "只预览不落盘", "type": "switch", "value": false, "flag": "--dry-run" },
  { "key": "rule",    "label": "命名规则", "type": "select", "value": "学号-姓名-题目", "options": [["学号-姓名-题目", "学号-姓名-题目"], ["姓名-题目", "姓名-题目"]], "arg": "--rule", "quote": true },
  { "key": "openaiKey", "label": "转写服务密钥", "type": "secret", "envKey": "OPENAI_API_KEY" }
]
```

规范化与校验规则（全部抛 `AppError`，中文人话）：

| 规则 | 错误码 |
|---|---|
| 非数组 / 超过 32 项 | `INVALID_PARAMS` |
| `key` 不合法或重复 | `INVALID_PARAM_KEY` |
| `type` 不在 5 类内 | `INVALID_PARAM_TYPE` |
| `label` 缺失或超过 40 字 | `INVALID_PARAM_LABEL` |
| `desc` 超过 120 字 | `INVALID_PARAM_DESC` |
| `secret` 项带 `value` | `SECRET_VALUE_IN_MANIFEST` |
| `secret` 项带 `arg` / `flag` / `quote`（密钥只能走环境变量） | `SECRET_NOT_CLI_PARAM` |
| `secret` 缺 `envKey` 且无法由 `key` 推导 | `INVALID_PARAM_ENV_KEY` |
| `number` 缺 `min`/`max` 或 `min > max`、值越界、非有限数 | `INVALID_PARAM_VALUE` |
| `select` 缺 `options`（1–20 项）或值不在选项内 | `INVALID_PARAM_VALUE` |
| `text` / `path` 值超过 500 字 | `INVALID_PARAM_VALUE` |
| `switch` 值不是布尔 | `INVALID_PARAM_VALUE` |
| `static_web` 声明任何 params | `PARAMS_NOT_SUPPORTED`（静态网页没有进程，参数会是假功能） |
| `envKey` 不匹配 `ENV_NAME` | `INVALID_PARAM_ENV_KEY` |

`envKey` 缺省推导：`key.toUpperCase().replace(/[.\-]/g, '_')`。

生效通道（**参数必须真实生效**，否则是假功能）：
- 命令行通道：`arg`（前缀 token，允许空串表示位置参数）+ 值；`flag`（switch 为真时单独出现）；`quote`。
- 环境变量通道：`envKey`（非 secret → 运行时注入 `env[envKey] = String(value)`；secret → 从笼内 `.env` 读）。
- 展开顺序：`launch.args` 之后，按 `params` 数组顺序追加。

**`quote` 关键避坑**：`buildParamArgs` 返回两份——`args`（原始值，spawn 用，**不加引号**，否则子进程会收到字面引号）与 `displayArgs`（加引号并转义内部 `"`，只用于预览/复制）。

`.env` 规则：
- 路径固定 `<cage>/app/.env`（与 `SKILL.md` 第 ④ 步一致）。
- 读写一律 `utf8`、行尾 `\n`；`writeEnvKey` / `removeEnvKey` 只改目标键所在行，保留其余行、注释与空行；用 `writeTextAtomic`。
- 值禁止含换行（`\r` / `\n`），超过 4096 字符拒绝；值写原样（不做变量展开、不去首尾空格以外的处理）。
- 读取只解析 `^([A-Za-z_][A-Za-z0-9_]*)=(.*)$`，值两侧的成对单/双引号去掉。
- 启动注入：只注入 `params` 里 `type:'secret'` 声明的 `envKey`，不把整个 `.env` 灌给子进程。

#### 4.2.2 `daemon/core/registry.mjs`

`normalizeManifest(input)` 增加：
- `if (input.params !== undefined) manifest.params = normalizeParams(input.params, type)`
- **必须把 `params` 放进白名单对象**（现在 `normalizeManifest` 是白名单重建，未列字段会在 `update` 时被丢弃）。
- 不放宽 `scanSensitive`：`params` 里的值若像凭据（`sk-…`、`token=…` 等）照旧 400 `SENSITIVE_CONTENT`，这是期望行为。
- 字段名安全确认：schema 字段名 `key/label/desc/type/value/min/max/step/unit/options/arg/quote/flag/envKey` 都不命中 `SENSITIVE_NAME`（`api[_-]?key|secret|token|password|…`），不会被误杀；param 的 `key` **值**（如 `api_key`）不是字段名，不受影响。

#### 4.2.3 `daemon/core/lifecycle.mjs`

```js
export function resolveLaunch(manifest, context, options = {})
// options.params: Record<key, string|number|boolean>  —— 仅 runOnce 临时覆写，不落盘
// 返回 { program, args, cwd, env }（args 用原始值；env 含 params.envKey 与 secret 注入）

export async function runOnce(ctx, id, { timeoutMs = 120000, params } = {})
// params 存在时：validateParamValues(manifest.params, params) → resolveLaunch(app, context, { params })
// startApp 签名不变（持久化参数已在 manifest 里，启动时自然生效）
```

`resolveLaunch` 内部顺序：`process.env` → `launch.env`（占位符展开）→ params 的 `envKey`（非 secret）→ `.env` 中声明的 secret 键 → `options.params` 覆写。`AGENTTRACE_APP_ID` / `AGENTTRACE_CAGE` 保持最后写入，不可被参数覆盖。

#### 4.2.4 `daemon/core/monitor.mjs`

`describeApp(ctx, scan, app)` 返回值新增两个字段：

```js
writeMBpm: number | null   // 最近 1 小时内最后一个采样点的 writeMBpm
writeAlert: boolean        // writeMBpm !== null && writeMBpm > ctx.config.writeRateWarnMBPerMin
```

实现要点（**性能避坑**）：`listApps` 是高频快照调用，不能每次为每个应用读整个 metrics 文件。加模块级缓存：

```js
const lastPointCache = new Map()   // key: `${appsDir}|${appId}` → { at, point }
const POINT_TTL_MS = 5000          // 与 snapshotIntervalMs 同量级
function latestPoint(ctx, app) { /* 命中缓存直接返回，否则 readMetrics(ctx, app, { hours: 1 }).at(-1) */ }
```

`runCheckup` 保持现有读取逻辑不变（避免体检口径漂移）。同时清理体检文案里的英文：
- `logs/ 已达 ${x} MB` → `运行日志已占 ${x} MB`
- hint `把说明书中的 port 改成空闲端口后重启` → `把说明书里的端口改成空闲端口后重启`
- detail 里的 `pid` 统一改「运行编号」

#### 4.2.5 `daemon/core/systemLog.mjs`

```js
query({ category, appId, status, limit = 100, offset = 0 } = {})
// status 支持 'denied,failed' 逗号分隔多值（解析为 Set）
// 过滤 → 倒序 → total = 过滤后条数 → entries = slice(offset, offset + max)
// 返回 { file, total, offset, truncated, entries }
// truncated = 文件总大小 > MAX_READ_BYTES（只读了尾部 8MB 窗口），让前端如实提示
// offset 非整数 / 负数 → 0；limit 仍夹取 1..1000
```

#### 4.2.6 `daemon/http-server.mjs`

新增/修改路由（签名即最终契约）：

```
GET    /api/apps/:id/params
  → { id, params: AppParam[], secrets: Record<key, boolean> }        // secret 项无 value，只有 configured

PUT    /api/apps/:id/params            body { params: AppParamInput[] }
  → 同 GET 形状；整体替换；actor==='mcp' → 403 PARAMS_USER_ONLY

PUT    /api/apps/:id/params/:key/secret  body { value: string }
  → { key, configured: true }；空值 / 含换行 / 超长 → 400；actor==='mcp' → 403

DELETE /api/apps/:id/params/:key/secret
  → { key, configured: false }；actor==='mcp' → 403

POST   /api/apps/:id/params/preview     body { values?: Record<key, ParamValue> }
  → { command, args, program, cwd }      // 纯计算，不执行；command 按「声明命令 + displayArgs」拼，适合复制

POST   /api/apps/:id/run                body { timeoutMs?: number, params?: Record<key, ParamValue> }
  → RunResult（现有形状不变）；actor==='mcp' 且带 params → 403 PARAMS_USER_ONLY
  → params 里出现 secret 键 → 400 SECRET_NOT_OVERRIDABLE

POST   /api/fs/pick-dir                 body { key: 'appsDir'|'desktopDir'|'param', appId?, paramKey?, initialDir? }
  → { ok:true, path } | { ok:false, message }（形状不变）
  → key==='param'：必须给 appId + paramKey，且该参数 type 必须是 'path'；初始目录取当前值（存在且是目录）否则笼子目录；标题「选择「{label}」的文件夹」
  → actor==='mcp' → 403 PICK_USER_ONLY（AI 不能弹系统文件夹选择框）

GET    /api/system/logs                 query { category, appId, status, limit, offset }
  → { file, total, offset, truncated, entries }
```

**审计红线（必须照做）**：
- 现有 `logged(action, handler)` 会把 `detail: { request: args.body }` 原样写进审计。**密钥三条路由与 params 写路由禁止用 `logged()`**，改为手写 handler + `systemLog.append`，`detail` 只含 `{ keys: [...] }` / `{ key, envKey }`，绝不含值。
- `route(method, pattern, handler, options)` 增加 `options.sensitive === true` 标记（存进 route 对象）；在 `http.createServer` 的 try 与 catch 两条 `logMcpCall(...)` 路径上，`match.sensitive` 为真时传 `body: undefined`（`match` 需在 try 外用 `let sensitive = false` 提前声明），防止 AI 误调时把请求体写进 MCP 审计。
- `POST /api/apps/:id/run` 可继续用 `logged('app.run', …)`：secret 键在进入 handler 前就被 `SECRET_NOT_OVERRIDABLE` 拒绝，审计里的 `request.params` 只可能含普通参数值。
- 不要依赖 `redact()` 兜底：它只识别固定形态（`sk-…`、`token=…` 等），任意密钥值不会被遮蔽。

#### 4.2.7 安装链路与 Skill

- `daemon/core/installer.mjs` · `finalize(ctx, input)`：把 `input.params` 透传进 `ctx.registry.create({...})`（放在 `...merged` 之后、`id/name/type` 之前，确保身份不被覆盖）。
- `mcp/server.mjs` · `finalize_install`：`inputSchema.properties.params` 增加 `{ type: 'array', description: '可选：装机时抽离的可调参数声明；secret 只写 envKey，严禁写值' }`，并在转发 body 里带上 `params: args.params`。
- `daemon/scripts/agenttrace-install.mjs`：`runAll()` 的 finalize 请求体与 `finalize` 子命令 payload 都带上 `params`（走 `--payload` / `--json`，`applyFlags` 不动）。
- `skill/agenttrace-install/SKILL.md`：
  - 第 ④ 步标题改为「需要密钥或可调参数时」，新增一段「按需抽离可调参数」：说明 `finalize` 可选 `params` 数组、5 类类型、`arg/flag/quote/envKey` 含义、**只在软件确实暴露可调项时声明**、secret 只给 `envKey`、不要把默认值写成密钥。
  - 第 ⑤ 步 `finalize` 示例补 `params` 字段示例。
  - 结尾「装机前后对照清单」加一条：`- [ ] 需要可调参数时已在 finalize 的 params 里声明，密钥只留 .env`。

#### 4.2.8 selftest 增补

`daemon/selftest.mjs`（在 manifest safety 段之后新增，命名沿用现有「中文断言句」风格）：

1. 创建带 5 类 params 的 `script` 应用 → `GET /api/apps/:id/params` 返回 5 项、secret 无 `value`、`secrets[key] === false`。
2. `PUT params` 非法：secret 带 value → 400 `SECRET_VALUE_IN_MANIFEST`；`min > max` → 400；select 值不在 options → 400；重复 key → 400；`static_web` 带 params → 400 `PARAMS_NOT_SUPPORTED`。
3. `PUT .../secret` → `app/.env` 出现该键；`GET params` 显示 `configured: true`；断言**响应体与 `/api/system/logs` 全文都不含密钥明文**。
4. `DELETE .../secret` → `.env` 不含该键；`configured: false`；`.env` 里其他键与注释保留。
5. `POST .../params/preview` → `args` 含 `arg`/`flag`/`quote` 展开；`POST /api/apps/:id/run` 带 `params` → 脚本输出含覆写值，且 `agenttrace.app.json` 内容前后一致（未落盘）。
6. `GET /api/system/logs?limit=5&offset=5` → 返回第 6–10 条、`total` 不变、`offset === 5`、存在 `truncated` 字段。
7. `POST /api/fs/pick-dir { key: 'param' }` 缺 appId → 400；带 mcp 头 → 403 `PICK_USER_ONLY`。

`daemon/selftest-collab.mjs`：加「mcp actor 写 params / 写密钥 / run 带 params 一律 403」与「系统日志 `status=denied,failed` 多值筛选 + offset 分页」两条。

需要新增一个打印 `process.argv` 的内联脚本 fixture（参照现有 `MAIN_JS` 写法）。

### 4.3 A2 · 模式与演示控制台 + 页面去控件

#### 4.3.1 侧边栏入口（底座只加可选 prop）

`web/src/layouts/sidebar.tsx`：
```ts
type SidebarProps = { ...; footerExtra?: ReactNode }   // 新增，渲染在 .bottom 内、settings 入口「正上方」
```
`web/src/layouts/shell.tsx`：`Shell` 新增 `footerExtra?: ReactNode`，同时传给桌面侧栏与手机 Drawer 里的 `Sidebar`（否则移动端没有入口）。

`web/src/layouts/sidebar.css`（scope 仍是 `:where([data-astra-document])`）新增 `.modeEntry`：
- 与 `nav a` 同高（`min-height: max(var(--control), var(--control-height))`）、同内边距与圆角；`color: var(--ink)`；hover 用 `color-mix(in srgb, var(--color-text) 5%, transparent)`。
- 状态点 `--dot`（6px）+ 文案；折叠态（`.folded`）只显示点，文案进 `aria-label` 与 `Tooltip`。
- `aria-expanded` / `aria-controls` 指向浮窗 id。

⚠️ 底座不得 import 业务：`footerExtra` 只能是 `ReactNode`，由 `web/src/main.tsx`（不在 shared 白名单内）传入。

#### 4.3.2 控制台浮窗

新文件 `web/src/features/mode/mode-console.tsx` + `mode-console.css`（scope `:where([data-astra-ui])`，因为浮窗 portal 到 `document.body`）。

- **不复用 `hint.tsx` 的 `Floating`**：它 `onBlur={close}` + portal，键盘焦点进面板会被关掉，且同一时刻只允许一个浮层。改为自建轻量 popover：点击切换、`Escape` 关闭、点空白收起、打开时 `panel.focus()`、`role="dialog"` + `aria-label="模式与演示控制台"`；视觉复用 `hint.css` 的 `.atPop` / `.atPopBody` / `.atPopAction` 类。
- 导出两个组件：
  ```ts
  export function ModeEntry(): JSX.Element      // 侧边栏入口按钮（状态点 + 文案 + Tooltip）
  export function ModeConsole(): JSX.Element     // 浮窗本体，由 ModeEntry 内部渲染
  ```
- 文案（固定，不得改写）：
  - 入口：`本机已连接` / `演示模式 · 虚拟沙盒` / `正在连接本机…`
  - 浮窗标题：`模式与演示控制台`
  - 主按钮：本机 → `切换到演示模式`；演示 → `切换到本机模式`
  - 演示区（仅 `mode === 'demo'` 可用，本机模式整区隐藏——本机模式下这些是假功能）：
    - `模拟 AI 申请越界执行`
    - `模拟 AI 申请卸载`
    - `重置演示数据`
  - 失败原因行：`trace.reason`，`--status-error` + `font-text-meta`
  - 演示说明沿用现有 `DEMO_MODE_TEXT`（从 `apps.tsx` 移过来，`apps.tsx` 不再导出）。

#### 4.3.3 store 与仓库扩展

`web/src/app/bootstrap/agenttrace.tsx`：
- **删除** `ModeControl` 与 `modeBadge`（唯一引用点 `main.tsx`）。
- 新增 `export function modeLabel(mode: ConnectionMode): string`（返回上面的三句入口文案）。
- `AgentTraceStore` 新增 `resetDemo: () => Promise<void>`：调 `snapshot.repository?.resetDemo?.()` 后 `publish({ approvals: [], notice: null, revision: snapshot.revision + 1 })`。

`web/src/domain/agenttrace.ts` · `AgentTraceRepository` 新增可选方法：
```ts
simulateUninstall?(): Promise<void>   // 仅演示仓库
resetDemo?(): Promise<void>           // 仅演示仓库
```

`web/src/mocks/agenttrace-demo.ts`：
- 把现有 `simulateEscalation` 抽成 `raise(template)`；`simulateUninstall` 只取 `DEMO_ESCALATIONS` 里 `kind === 'uninstall'` 的模板（应用已卸载时抛现有 `NO_DEMO_APP`）。
- `resetDemo()`：清空 `pending`（逐个 `clearTimeout`）、重建 `apps = buildDemoApps(Date.now())`、`ledger = buildDemoLedger(Date.now())`、`sequence = 0`、`escalation = 0`、`nextPid = 9400`、`mode = 'ask'`、`config` 复位，然后 `emit('app_state', { action: 'reset', at })`。
- 体检文案同步去英文（`logs/ 已达` → `运行日志已占`；`port` → 端口）。

`web/src/main.tsx`：
- 删 `headerExtra={<ModeControl />}`；`view.badge` 改为空（页头只留标题），删 `modeBadge` 引用。
- `<Shell ... footerExtra={<ModeEntry />}>`。
- `<ApprovalBanner />` **保留**（它是待审批提醒，不是模式控件），但「去审批」链接改为 `/logs?focus=approvals`。

#### 4.3.4 四个业务页面去控件（布局 100% 纯净一致）

| 页面 | 删除 |
|---|---|
| `features/apps/apps.tsx` | `pageHeadEnd` 里的「演示模式」`PillStatus` + `Hint`、以及「模拟越界审批」`Pill`（保留「刷新」）；`simulate()` / `simulating` / `ShieldAlert` import；`DEMO_MODE_TEXT` 导出 |
| `features/logs/logs.tsx` | `<PageActions>` 整块（含「模拟越界审批」）、`simulate()` / `simulating` / `ShieldAlert` import |
| `features/checkup/checkup.tsx` | 无（确认无模式控件） |
| `features/settings/business-settings.tsx` | 无（`checkPill` 的「演示模式」是「检查连接」的真实结果指示，保留） |

### 4.4 A3 · 我的软件：总览条 + 卡片 + 抽屉参数区

#### 4.4.1 `web/src/features/apps/overview-bar.tsx`（新增）

```ts
export type AppsFilter = 'all' | 'running' | 'attention'
export function OverviewBar({
  summary, filter, sort, onFilter, onSort, view, onView, showViewSwitch
}: {
  summary: ReturnType<typeof summarizeApps>
  filter: AppsFilter
  sort: 'disk' | null
  onFilter: (next: AppsFilter) => void
  onSort: (next: 'disk' | null) => void
  view: 'cards' | 'office'
  onView: (next: 'cards' | 'office') => void
  showViewSwitch: boolean     // Phase A 传 false（不渲染 3D 选项）
}): JSX.Element
```

- 4 张指标卡等分（`flex: 1 1 0`，`gap: var(--space-2)`，`min-height: 3.625rem`），每张是 `<button>`（可点击、可聚焦）。
- 指标内容（数字全部来自 `summarizeApps`，**不新增接口**）：

| 指标 | 主数字 | 副信息 | 状态点 | 点击 |
|---|---|---|---|---|
| 全部托管 | `total` | 4 个 8px 小方块（`--type-*`）+ 各形态数量；悬浮给明细 | `--status-neutral` | `filter='all'` + `sort=null` |
| 运行中 | `running`（含外部） | `合计 {formatMemory(runningMemMB)}` | `--status-success` | `filter='running'` |
| 需关注 | `attention` | `失败 N · 写盘 N`；为 0 显示 `全部正常` | 有则 `--status-warning`，否则 `--status-success` | `filter='attention'` |
| 磁盘总占用 | `formatBytes(diskBytes)`（拆值/单位） | `久未使用 N` | `--status-neutral` | `sort='disk'`（再点取消） |

- 体积格式沿用 `formatBytes`（<1024 MB 显示 `N MB`，否则 `X.XX GB`）。
- 选中态：`border-color: var(--accent)` + `background: var(--accent-soft-strong)` + `box-shadow: inset 0 0 0 1px var(--accent)`，过渡 `var(--motion-fast)`。
- 悬浮浮窗文案直接用 plan §4.9 原文（`Hint` / `HoverCard`）。
- 分段切换（`Segmented`）只在 `showViewSwitch` 为真时渲染；Phase A 不渲染。
- 筛选态提示行（页面标题行右侧）：`正在看：{指标名} · {N}` + 「显示全部」`Pill`。
- 空筛选结果：`EmptyState`「这里现在没有软件」+「换个指标看看，或者点『显示全部』。」

#### 4.4.2 `apps.tsx` / `apps.css` 改造

- 删除现有 `filters` 里的 `Segmented`（全部/运行中/出错了/久未使用）与 `counts` memo，全部改由 `summarizeApps` + `OverviewBar` 承担。
- `visible` 计算：`filter==='all'` 全部；`'running'` → `resolveAppState(app).running`；`'attention'` → `.needsAttention`；`sort==='disk'` → 按 `disk.totalBytes` 降序（稳定排序）。
- 卡片网格：`grid-template-columns: repeat(auto-fill, minmax(12.5rem, 1fr))`；`gap: var(--space-3)`；卡片 `padding: var(--space-4)`；悬浮上浮改为 `translate: 0 calc(var(--space-1) / 2)`（2px，原为 4px）；抽屉打开的那张卡 `data-selected` → `border-color: var(--accent)`。
- 卡片结构（自上而下）：
  1. 顶行：`TypeIcon` + 形态名（`--text-tiny`）+ 右侧「···」（`appMore`，28×28 → 现有 `--space-6` 24px，改为 `width/height: 1.75rem`）。
  2. 名称：`--font-title-card` 级别（现有 `--font-text-control`，改为 `var(--font-text-control)` 保持，避免新增字重）。
  3. 状态行：状态点 + `resolveAppState(app).label` + `detail` + 「久未使用」胶囊（不换行）。
  4. 元信息行：`磁盘 {formatBytes} · {idleLabel}`（`--ink-3`、`--font-text-meta`）。
  5. 动作行：仅 1 个 `Pill`（高 30）。
- 主动作文案：运行中 →「停止」（`kind="danger"`）；外部启动 →「接管并停止」（`kind="danger"`）；已关闭 / 启动异常：非脚本 →「启动」（`kind="soft"`），脚本 →「运行一次」（`kind="soft"`）。
- 「···」菜单项：`打开所在目录` / `生成桌面快捷方式` / `查看日志` / 分隔线 / `卸载…`（danger）。
  - 演示模式下 `打开所在目录` 仍显示，点击走 `dirOpener`（已有温和提示 `DEMO_OPEN_HINT`）。
  - `查看日志` → `open(id, { focus: 'logs' })`（URL 加 `&focus=logs`）。
  - `卸载…` → 先弹确认框（标题「卸载『X』？」、正文「会把这个软件从托管目录里移除。移除后需要重新安装才能再使用。」、按钮「取消」「卸载」），确认后再开 `UninstallWizard`（保留完整向导，不做假的一键删除）。
- 菜单与弹窗是 portal → 样式写进新文件 `web/src/features/apps/overlays.css`，scope `:where([data-astra-ui])`；菜单最小宽 `10.75rem`、项高 `min-height: 2rem`。
- 抽屉：`size="min(100vw, 460px)"`，`preset="inspect"`（非模态，见 4.4.4），`destroyOnHidden` 保留；内容外层 `<div data-astra-page="/apps">` 保留（抽屉内样式靠它命中 page scope）。

#### 4.4.3 `web/src/features/apps/params-panel.tsx`（新增）

```ts
export function ParamsPanel(props: {
  appId: string
  type: AppType
  repository: AgentTraceRepository
  writable: boolean
  running: boolean
  onSaved: () => void        // 保存成功后刷新 detail
  onChanged: () => void      // 重启 / 启动 / 运行一次之后
}): JSX.Element
```

- 数据：`repository.appParams(appId)` → `{ params, secrets }`；`draft` 为 `Record<key, ParamValue>`（secret 不进 draft）。
- 行式布局：左侧标签（`--font-text-control`）+ 可选说明（`--ink-3`、`--font-text-meta`）；右侧控件列 `width: 12.5rem`（text/path `15rem`）；行 `padding: var(--space-3) 0`，行间 `1px solid var(--line-subtle)`；改过的行在标签旁亮 `--dot` 小黄点（`--status-warning`）。
- 五类控件：

| type | 控件 | 细节 |
|---|---|---|
| `text` / `path` | 胶囊输入框（`--control-compact`） | path 带 16px 文件夹图标 + **「选择目录」**按钮（`repository.pickDirectory?.('param', { appId, paramKey, initialDir })`；演示仓库无此方法 → `toast('info', DEMO_PICK_HINT)`） |
| `number` | `InputNumber` + `stepLabels` | 越界/非数字 → 输入框 `--status-error` 描边 + 行下红字「请输入 {min}～{max} 之间的数字」，保存禁用 |
| `switch` | 胶囊开关 40×22 | 右侧「已开启 / 已关闭」 |
| `select` | 现有 `PillSelect` | 直接复用 |
| `secret` | 状态胶囊 + 按钮 | 「已配置 •••••●」/「未配置」+「重新填写 / 填写」+「清空」；填写展开 `Input type="password"`（占位「粘贴新的密钥」）+「取消」「保存密钥」；空值提示「密钥不能为空」；清空二次确认（标题「清空『{参数名}』？」正文「清空后，这个软件将无法使用该密钥，需要重新填写。」） |

- 局部更新：每行拆成 `React.memo` 子组件 `ParamRow`，draft 变更只重渲染该行与其依赖（脏标记、错误、命令预览、保存可用态），输入框不丢焦点。
- 保存：`repository.updateAppParams(appId, params)`；仅在「有改动且无错误」时可点。
  - 成功后底部提示：运行中 →「已保存。重启后生效。」+「重启」（stop → start）；未运行 →「已保存。启动后生效。」+「启动」；脚本 →「已保存。下次运行时生效。」（无按钮）。动作完成后提示消失。
- 脚本专属（`type === 'script'`）：
  - 启动命令预览：`repository.previewLaunch(appId, draft)`，表单变化 **debounce 200ms** 调用（口径唯一在后端，前端不自己拼），渲染 `<pre class="mono">`；悬浮浮窗用 plan §4.9「启动命令」文案。
  - 「复制启动命令」：`copyText(command)`；失败提示「复制失败，请手动选中命令复制」。
  - 「带着参数运行一次」：`repository.runOnce(appId, { params: draft })`（用当前表单值，不影响已保存设置），toast 用现有 `runResultText`。
- 没有可调参数：整区收敛成一行「这个软件没有可调参数」+「?」浮窗（plan §4.9 文案），底部提示「安装时没有声明可调参数」。
- 悬浮浮窗文案（plan §4.9）：参数与配置、密钥（三行）、启动命令、没有可调参数——原文照抄。

#### 4.4.4 抽屉结构与底座改动

`web/src/components/overlays/drawer.tsx`（adapter 文件，允许改）新增 `preset?: 'navigation' | 'inspect'`：
- `inspect`：`mask={false}`、`styles={{ mask }}` 不传、`destroyOnHidden` 由调用方给；其余行为（`useReturnFocus`）不变。
- **不改** `navigation` preset 与默认（`interaction` 逻辑）行为，避免影响其他调用方。

`web/src/features/apps/app-detail.tsx`：
- 头部：名称 + 关闭（antd 自带）+ 状态行（状态点 + `resolveAppState` 文案 · 形态 +「久未使用」胶囊）+ 动作行（主动作 +「打开所在目录」+「查看日志」）。
- 主体：① 状态键值（所在目录、磁盘占用、最后使用）② `<ParamsPanel />`；原有「文件放在哪里 / 占用明细 / 最近的运行情况 / 运行日志」四区保留在参数区之后。
- 底部：「保存修改」+ 提示文字 +（保存后）「重启 / 启动」+「卸载…」。
- 新增 `focus?: 'logs' | 'params'` prop：挂载后 `ref.scrollIntoView({ block: 'start' })`。

#### 4.4.5 前端契约（`web/src/domain/agenttrace.ts`）

```ts
export type ParamValue = string | number | boolean
export type AppParamType = 'text' | 'path' | 'number' | 'switch' | 'select' | 'secret'
export type AppParam = {
  key: string; label: string; desc?: string; type: AppParamType
  value?: ParamValue
  min?: number; max?: number; step?: number; unit?: string
  options?: [string, string][]
  arg?: string; quote?: boolean; flag?: string; envKey?: string; required?: boolean
  configured?: boolean            // 仅 secret，由后端计算
}
export type AppParamsPayload = { id: string; params: AppParam[]; secrets: Record<string, boolean> }
export type LaunchPreview = { command: string; args: string[]; program: string; cwd: string }
export type PickDirKey = 'appsDir' | 'desktopDir' | 'param'
export type PickDirTarget = { appId: string; paramKey: string; initialDir?: string }

// AppSummary 增加
writeMBpm: number | null
writeAlert: boolean

// SystemLogQuery / SystemLogPage
export type SystemLogQuery = { category?: LogCategory | ''; appId?: string; status?: LogStatus | LogStatus[] | ''; limit?: number; offset?: number }
export type SystemLogPage = { file: string; total: number; offset: number; truncated: boolean; entries: SystemLogEntry[] }

// AgentTraceRepository 方法
appParams(id: string, signal?: AbortSignal): Promise<AppParamsPayload>
updateAppParams(id: string, params: AppParam[]): Promise<AppParamsPayload>
setParamSecret(id: string, key: string, value: string): Promise<{ key: string; configured: boolean }>
clearParamSecret(id: string, key: string): Promise<{ key: string; configured: boolean }>
previewLaunch(id: string, values?: Record<string, ParamValue>): Promise<LaunchPreview>
runOnce(id: string, options?: { params?: Record<string, ParamValue>; timeoutMs?: number }): Promise<RunResult>
pickDirectory?(key: PickDirKey, target?: PickDirTarget): Promise<PickDirResult>
simulateUninstall?(): Promise<void>
resetDemo?(): Promise<void>
```

`web/src/services/agenttrace-local.ts` 对应实现（路径与 body 见 §4.2.6；`runOnce` body `{ params, timeoutMs }`；`pickDirectory` body `{ key, ...target }`）。
`web/src/mocks/agenttrace-demo.ts` 同步实现：params 存在内存（secret 存 Map，**永不返回**），`previewLaunch` 用与后端同口径的简化拼接（`arg`/`flag`/`quote`），`runOnce` 把参数写进输出与日志，`summary()` 补 `writeMBpm` / `writeAlert`。

#### 4.4.6 测试（`web/tests/agenttrace.test.mjs`）

- `resolveAppState` 六种状态与优先级（含 external + writeAlert 同时成立时取 write-alert）。
- `summarizeApps`：运行中含外部、内存合计含外部、久未使用只算未运行、需关注 = 失败 + 写盘。
- 演示仓库：`appParams` 的 secret 不含 `value`；`runOnce` 带 params 后 `appParams` 的值不变；`systemLogs` 的 `offset` / `status` 多值 / `truncated`。
- `resetDemo` 后应用与账本回到初始、待审批清空。

### 4.5 A4 · 一键体检

`web/src/features/checkup/checkup.tsx` + `checkup.css`：

- 顶部一行紧凑摘要（4 项可点击 + 右侧「重新检查」）：

| 摘要 | 口径（全部来自 `CheckupResult.items`） |
|---|---|
| 待处理总数 | `items.length` |
| 严重 | `severity === 'high'` |
| 需关注 | `severity === 'medium'` |
| 空间与久未用 | `category === 'disk' \|\| category === 'idle'` |

  - 点击 = 过滤下方分组（只保留含该类问题的软件），再点取消；`summaryFilter: 'all' | 'high' | 'medium' | 'space'`。
  - 样式与首页指标卡同构（复用同一套类名/变量，`min-height` 用 `var(--control-compact)` 即可，不新增 token）。
- 按软件可折叠卡片：
  - 标题行：`TypeIcon small` + 名称 + 问题数徽章（含 high 时 `PillStatus tone="danger"`，否则 `warning`）+ 展开箭头。
  - **默认只展开含「严重」问题的软件**；右上提供「全部展开 / 全部收起」切换（`Pill kind="ghost"`）。
  - 受控 state `expanded: Set<appId>`（不用 `<details>`，因为要「全部展开/收起」并保留行淡出动画）；`result` 变化时按新结果重算默认值。
  - 现有 `CheckRow`（含 `data-done` 淡出、`stop()` 后重跑体检）逻辑保持不变。
- 文案清理（前端兜底）：`web/src/features/plain.ts` 的 `JARGON` 新增
  - `[/(?<![A-Za-z])ports?\b/gi, '端口']`（负向前查，避免误伤 support / report / export / import）
  - `[/\blogs\/\s*已达/g, '运行日志已占']`
  后端与演示仓库文案同步修改（见 §4.2.4、§4.3.3），保证两层口径一致。

### 4.6 A5 · 系统日志：真分页 + 双视图

`web/src/features/logs/logs.tsx` + `logs.css`：

- 查询参数：`{ category, appId, status, limit, offset }`
  - `limit` 取 `pageSizes`（`components/patterns/list-query.ts` = `[20, 50, 100]`），初始值用 `useDefaultPageSize()`；**不改用户全局偏好**。
  - `offset = (page - 1) * limit`；底部用 `Pagination`（`components/primitives/ui` 已导出），`total` 用后端返回的 `total`。
  - 「只看拦截或失败」**改为后端过滤**：`status: 'denied,failed'`（不再前端过滤已取回的 200 条，否则分页总数会假）。
  - 实时事件（`trace.revision`）触发重载时**保持当前页**，不跳回第一页。
  - `truncated === true` 时列表顶部显示「只显示最近 N 条记录，更早的记录在数据根目录的 audit.jsonl 里」+「打开所在文件夹」（`openDir({key:'root'})`，演示给温和提示）。
- 筛选栏右侧加「时间线 | 表格」`Segmented`（`view: 'timeline' | 'table'`）。
- 表格视图 7 列：时间 / 类别 / 关联软件 / 操作摘要 / 结果 / 耗时 / 详情。
  - **不复用 `DataTable`**（它带排序、选择、列偏好存储与自带分页语义，且要求 `list-model` 的 `id/name/status/updated` 字段）；手写语义化 `<table>`，外层套 `.dtScroll`（复用 `style.css` 的表格基线与窄屏卡片化），`td` 带 `data-label`。
  - 列渲染：时间 `dayjs(at).format('MM-DD HH:mm:ss')`；类别 `CATEGORY_LABEL`；关联软件 `apps.find(...)?.name ?? '—'`；操作摘要 `plainText(summary)`（自动摘要时用 `actionLabel(action)`）；结果 `PillStatus tone`；耗时 `durationMs === null ? '未记录' : durationMs + ' 毫秒'`；详情列是「查看」按钮 → 在该行下方插入 `<tr><td colSpan={7}>` 展开 `JSON.stringify(detail, null, 2)` 与操作原码。
- `approvalsArea` 加 `id="approvals"`；页面读 `useSearchParams().get('focus') === 'approvals'` 时 `scrollIntoView`（供 3D 机器人与审批提示条跳转）。

### 4.7 Phase A 提交顺序 / 验收 / 风险

**提交顺序**（每个可独立 review，后一个依赖前一个的接口）：

1. `A1 feat(daemon): 系统日志 offset 分页、列表写盘异常字段、说明书 params 读写与脚本临时参数`
2. `A2 feat(web): 模式与演示控制台收进侧边栏，四个页面去模式控件`
3. `A3 feat(web): 我的软件状态总览条、卡片改造与详情抽屉参数与配置`
4. `A4 feat(web): 一键体检顶部紧凑摘要与按软件可折叠`
5. `A5 feat(web): 系统日志真分页与时间线/表格双视图`

**验收要点**

- `npm --prefix web run check`、`npm run lint`、`npm test`、`npm run build` 全绿；`npm run selftest` / `selftest:install` / `selftest:collab` 全绿（云端 Linux 可跑）。
- 四个页面在本机模式与演示模式下页头/正文**无任何模式控件**，布局完全一致；侧边栏「设置」正上方有状态入口，点击弹「模式与演示控制台」，演示区只在本机模式下隐藏。
- 首页：4 项指标数字与列表一致；点击筛选/排序正确；**不出现「3D 办公室」选项**；空筛选有引导。
- 抽屉参数区：5 类控件可用；密钥永不回显（响应体、日志、审计都不含明文）；路径「选择目录」在 Windows 真机可用；保存后提示与重启/启动按钮正确；脚本命令预览随表单变化、「带着参数运行一次」不落盘。
- 体检：默认只展开含「严重」的软件；全部展开/收起可用；页面无 `port` / `logs/` 英文残留。
- 日志：20/50/100 分页真实走 `offset`；表格 7 列齐全；筛选 + 分页的 `total` 与实际一致；`truncated` 提示如实。
- `dist/` 核查：首屏 chunk 不含 three（Phase A 本就不引入）。

**风险**

| 风险 | 缓解 |
|---|---|
| `describeApp` 每次读 metrics 拖慢列表 | §4.2.4 的 5 秒采样缓存；selftest 里加一条「连续两次 `GET /api/apps` 第二次不重复读文件」的断言可选 |
| `scanSensitive` 误杀 params 值 | 不放宽红线；错误信息说人话；装机 Skill 明确「默认值不要写成密钥形态」 |
| 审计把密钥写进 `audit.jsonl` | 密钥/params 路由禁用 `logged()`；`sensitive` 路由标记；selftest 断言日志全文不含明文 |
| `.env` 在 Windows 上的换行/编码 | 统一 utf8 + `\n`、原子写、只改目标键行；真机验证 |
| 非模态抽屉的焦点与 Esc 行为 | 新增 `inspect` preset，不改默认；真机验证焦点返回 |
| 「只看拦截或失败」改后端过滤后行为变化 | 需在验收里明确：原来是对 200 条前端过滤，现在是全量后端过滤 + 真分页 |
| 移除页头控件后 `app.badge`（`底座基线`）残留 | `main.tsx` 里 `badge` 置空并复查 `.bar` 渲染 |
| 演示模式重置后旧审批定时器触发 | `resetDemo` 必须逐个 `clearTimeout` |

---

## 5. Phase B · Three.js 3D 软件办公室

### 5.1 依赖与边界登记

| 文件 | 改动 |
|---|---|
| `web/package.json` | `dependencies` 加 `"three": "0.187.0"`；`devDependencies` 加 `"@types/three": "0.187.0"` |
| `web/verify-boundaries.mjs` | 新增三条规则（见下） |
| `web/verify-styles.mjs` | `pages` map 增加 `['features/office/office.css', '/apps']` |
| `web/vite.config.mjs` | `build.rolldownOptions.output.codeSplitting.groups` 增加 `{ name: 'three-vendor', test: /[/\\]node_modules[/\\]three[/\\]/ }`；若 dist 里 three 的 `@license` 头被剥离，加 `output.legalComments: 'inline'` 并复验 |

`verify-boundaries.mjs` 新增规则（写在现有 `check(node, spec)` 与 `walk()` 之后，风格与现有报错一致）：

1. **重型库边界**：`const heavy = new Set(['three'])`；`spec` 解析出的包名（现有 `name` 计算逻辑已能覆盖 `three/examples/jsm/...` 与 `three/addons/...`）命中 `heavy` 且当前文件路径不以 `features/office/` 开头 → 报 `Heavy dependency outside features/office: <spec>`。
2. **office 静态导入边界**：任何不在 `features/office/` 内的文件，静态 `import`（含 `export ... from`）指向 `features/office/**` → 报 `Office must be loaded with React.lazy: <spec>`；只有 `import('...')` 动态调用（现有 `ts.isCallExpression` + `ImportKeyword` 分支）放行。
3. **依赖声明**：保持现有「未在 `package.json` dependencies 声明即报错」逻辑，three 必须在 dependencies 里。

MIT 署名：`three.js r187（MIT）` 及其同协议 `OrbitControls` / `RoundedBoxGeometry` / `mergeGeometries`；在 `features/office/office-stage.tsx` 顶部写一行版权与许可注释，并确认打包产物保留 three 的许可头（验收项）。

### 5.2 文件清单（全部在 `web/src/features/office/`）

| 文件 | 职责 |
|---|---|
| `office-stage.tsx` | 默认导出（`React.lazy` 目标）：WebGL 探测、renderer/场景/相机搭建、渲染循环、事件、清理 |
| `scene-palette.ts` | 昼夜两套场景色常量（**必须是 `.ts`**，避开 `.tsx` 字面 hex 检查） |
| `layout.ts` | 弹性排布（1–12）、前 12 截取规则、纯函数（可单测） |
| `state.ts` | 复用 `../apps/status` 的 `resolveAppState` / `summarizeApps`，不重复实现 |
| `build.ts` | 房间、家具、工位、小人几何拼装（顶点色合并少量网格） |
| `wall-screen.ts` | 后墙监控大屏画布贴图（1600×544，状态变化重绘） |
| `robot.ts` | 门口审批机器人 + 举牌 + 光环 |
| `overlay.tsx` | DOM 覆盖层：图例、昼夜三态、最近动态、视角胶囊、操作提示、悬浮快捷卡、头顶浮标 |
| `office.css` | 样式，scope `:where([data-astra-page="/apps"])`（已在 verify-styles 登记） |
| `index.ts` | 只导出 lazy 包装与类型，供 `apps.tsx` 使用 |
| `web/tests/office-layout.test.mjs` | `layout.ts` 纯函数用例（列数、行数、居中、>12 截取） |

### 5.3 加载边界与兜底

- `apps.tsx` 模块顶层：`const OfficeStage = lazy(() => import('../office/office-stage'))`；仅当 `view === 'office'` 时挂 `<Suspense fallback>`。
- 加载态文案：「正在加载 3D 办公室…」+「第一次进入才加载，不影响卡片视图」。**不加评审稿的 60ms 演示延时**。
- 兜底（三种原因，逐条对应）：
  1. 浏览器画不出 3D 画面（`canvas.getContext('webgl2'|'webgl')` 为空）
  2. 3D 代码没能加载成功（`lazy` 失败 → 新增 `OfficeBoundary` 错误边界捕获）
  3. 3D 画面没能启动（`new WebGLRenderer` 抛错）
  → 回到卡片视图 + 横幅「已回到卡片视图：{原因}软件状态不受影响。」+「知道了」按钮。
- 切回卡片视图必须释放资源：cleanup 里 `cancelAnimationFrame`、移除事件监听、断开 `ResizeObserver`、`renderer.dispose()`、遍历 `scene.traverse` 释放 geometry / material / texture；监听 `webglcontextlost` 事件并回退。
- 「减少动态效果」：`document.documentElement.dataset.reduceMotion === 'true'`（主题层已写入）或 `useMedia('(prefers-reduced-motion: reduce)')` → 停掉巡视与所有循环动效（机器人浮动、屏幕闪烁、Zzz）。
- 拍板 13 A：**不做空闲预取**。

### 5.4 数据、联动与截取

- 3D 与卡片共用同一份 `apps` 与 `resolveAppState`；不新增接口。
- 拍板 10 A：接收与卡片相同的 `filter` / `sort`，不匹配的小人不画、浮标隐藏。
- 拍板 12 A：按当前排序取前 12 个；覆盖层提示「还有 N 个在卡片视图」（N = 总数 − 12），并给悬浮浮窗说明。
- 状态矩阵、浮标文案、快捷卡、监控大屏内容严格按 plan §3.4–3.6，数字全部来自真实数据；浮标圆点色用 `--status-success/info/warning/error/neutral` 与 `--accent`。
- 审批机器人：数据来自 `trace.approvals`；点击机器人或其浮标 → `navigate('/logs?focus=approvals')`。
- 昼夜：默认「自动」跟随 `document.documentElement.dataset.dark`；右上「自动 / 白天 / 深夜」三态；色板来自 `scene-palette.ts`，不进全站 token。

### 5.5 样式与动效避坑（Phase B 特有）

- 浮标底色**不得**写 `rgba(19,32,58,.86)` → 用 `var(--inverse-bg)`（§2.2）+ 文字 `var(--inverse-fg)`。
- 3D 舞台 `min-height: 37.5rem`；浮标 `height: 1.5rem`；快捷卡 `width: 14.5rem`；遮挡上移最多 8 次、被挤高时用 2px 细线连回头顶（`border-top: 2px solid var(--line-strong)`）。
- 视角切换 700ms 缓出是 JS 补间；巡视约 26 秒一个来回；机器人浮动 1.6s、屏幕闪烁 0.9s 循环——循环动效在减少动态效果下必须停。
- `office.css` 里 `margin/padding/gap/font*` 只能用 token；圆角只能用 radius token；`font-weight` 禁止裸数字。
- `.tsx` 里禁止字面 hex、禁止 `styles` / `getContainer` / `theme` / `rootStyle` JSX 属性、禁止内联 style 的 `font*/gap/padding*/margin*` 数字。
- 覆盖层与浮标是普通 DOM（不用 antd `Popover` 的 `styles`），点击/悬浮事件自己处理，Esc 与点空白收起。

### 5.6 提交顺序 / 验收 / 风险

**提交顺序**

1. `B1 chore(web): 登记 three 依赖与 office 加载边界（verify-boundaries / verify-styles / vite）`
2. `B2 feat(web): office 场景骨架（房间、工位、小人、相机、视角胶囊、兜底与释放）`
3. `B3 feat(web): 状态矩阵、头顶浮标、悬浮快捷卡、监控大屏、昼夜`
4. `B4 feat(web): 审批机器人、筛选联动、超过 12 个的提示、减少动态效果`

**验收要点**

- `npm run check` 能拦住越界引用（临时在 office 外 `import 'three'` 必须报错）。
- 构建产物：three 只出现在 office 相关 chunk；`dist/index.html` 内联的首屏预载清单不含 office / three（`vite.config.mjs` 的 `firstPage()` 只遍历静态 `imports`，`React.lazy` 的动态 chunk 不会被预载，需实测确认）；无头浏览器首屏 network 无 three 请求。
- 三种兜底路径各验证一次（模拟 WebGL 不可用 / 断网加载失败 / renderer 抛错）。
- 筛选联动、12 个截取提示、昼夜三态、减少动态效果下循环动效停止。
- 机器人点击跳到「系统日志」顶部待审批区。
- MIT 署名保留（源码注释 + dist chunk 许可头）。

**风险**

| 风险 | 缓解 |
|---|---|
| 真机 3D 性能未知（现有数字来自软件渲染） | 像素比 `min(devicePixelRatio, 2)`、阴影贴图 2048、家具合并网格；真机复测并按需降面数 |
| WebGL 上下文丢失 / 显存泄漏 | 监听 `webglcontextlost` 回退；切回卡片视图强制 dispose |
| rolldown 剥离许可注释 | `legalComments: 'inline'` 兜底并复验 |
| 场景色板写进 `.tsx` 触发边界检查 | 色板固定放 `scene-palette.ts` |
| 3D 抢走首屏 | 只在点击后加载、不预取、Phase A 不渲染入口选项 |

---

## 6. 对 v2-plan 第 10 章「请架构师明确」逐条回答

1. **`--p-*` → astra 映射**：见 §2.1；需在 theme 层补的只有 §2.2 的 4 项（含 `verify-styles` 白名单一行）。
2. **状态判定唯一实现与阈值**：唯一实现在 `web/src/features/apps/status.ts`；14 天与写盘阈值都由后端判定（`app.idle` / `app.writeAlert`），前端不硬编码；「运行中」与内存合计含外部启动；「需关注」= 启动异常 + 写盘异常；「久未使用」只统计未运行的。
3. **params schema / 普通值落盘 / 密钥写入**：schema 见 §4.2.1；普通参数值落盘在 `agenttrace.app.json` 的 `params[].value`（文件即真相源）；密钥只写 `<cage>/app/.env`（`writeEnvKey` / `removeEnvKey`，原子写、只改目标键行），接口只返回 `configured`。
4. **复制启动命令 / 带着参数运行一次**：`POST /api/apps/:id/params/preview`（body `{ values }` → `{ command, args, program, cwd }`，纯计算）与 `POST /api/apps/:id/run`（body `{ params, timeoutMs }`，临时覆写不落盘）；参数来源是**当前表单值**（拍板 7 A）；前端不自己拼命令，口径唯一在后端。
5. **three 依赖边界与加载**：见 §5.1（`verify-boundaries` 三条规则）与 §5.3（`React.lazy` + 条件挂载）；**不做空闲预取**。
6. **超过 12 个**：按当前排序取前 12，覆盖层提示「还有 N 个在卡片视图」+ 悬浮说明；规则实现在 `features/office/layout.ts`（可单测）。
7. **桌面快捷方式 / 接管并停止 / 查看日志**：见 §3.2——分别为 `POST|DELETE /api/apps/:id/shortcut`（生成/移除）、`POST /api/apps/:id/stop`（含外部启动进程树）、`GET /api/apps/:id/logs`；均复用，不新增后端。
8. **3D 场景常量**：放 `web/src/features/office/scene-palette.ts`，命名 `day` / `night` 两组常量（`wall` / `floor` / `desk` / `shirt` 等），不进全站 token（拍板 4 A）。
9. **菜单回填**：保持仓库 4 项与现有图标，不新增「审批」菜单（用户拍板）；`--p-*` 与尺寸的回填见 §2。

---

## 7. 待本机 Windows 真机验证清单（云端 Linux 无法自测）

1. 路径参数的「选择目录」系统弹窗：初始目录、取消、非 Windows 的 501 行为。
2. 「接管并停止」对外部启动进程树的真实效果。
3. 桌面快捷方式生成 / 移除（`.lnk`）。
4. 密钥写入 `app/.env` 后的换行、编码与其余行保留；软件能读到该环境变量。
5. `runOnce` 带临时参数的真实进程行为（参数不被 shell 二次解析）。
6. 3D 办公室的真机性能、加载耗时、WebGL 上下文丢失回退。
7. 非模态抽屉在 Windows 下的焦点返回与 Esc 行为。

---

## 8. 依赖白名单（最终）

**Phase A**：不新增任何依赖。

**Phase B**：
- `three@0.187.0`（MIT，dependencies）
- `@types/three@0.187.0`（devDependencies）

**禁止**：任何其它 3D / 动画 / 图表重型库；`web/src/features/office/` 之外不得出现 three；不得引入外部模型文件（拍板 2 A，全代码拼装）。
