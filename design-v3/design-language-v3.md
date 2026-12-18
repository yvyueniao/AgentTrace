# AgentTrace 全站统一设计语言升级细则（v3 · 供拍板）

> 本轮只出细则与评审稿，**不改仓库任何代码、不建分支**。
> 配套可交互评审稿：`design-review-v3.html`（单文件，双击即可打开，可切皮肤 / 主色 / 明暗 / 强度 / 密度）。

---

## 0. 事实核对（先说清楚我读到了什么）

| 项 | 情况 |
|---|---|
| 本沙箱仓库 | `trae/agent-082bd3de64000a69` @ `536dee4`（= v2 施工图写的基线 `origin/main`）。交付时 HEAD 已前进到 `a3999a9`（`feat: update workspace`），该提交**只新增 `design-v3/` 下本稿两个文件**，`git diff 536dee4 a3999a9 -- web daemon mcp skill` 为空，token 映射不受影响 |
| 任务里提到的 `feat/v2-upgrade` @ `a14506e` | **本沙箱不可见**：本地无该分支/commit，远端 `git ls-remote` 需要凭据（CI 无 TTY）而失败 |
| 我实际读过的文件 | `web/AI_CONTRACT.md`、`web/src/theme/*`（`navigation.generated.ts/css`、`measures.generated.ts/css`、`measures.json`、`surfaces.css`、`appearance.tsx`）、`web/src/style.css`、`web/verify-styles.mjs`、`web/verify-boundaries.mjs`、`web/src/components/**`、`web/src/layouts/**`、`web/src/features/{apps,checkup,logs,approvals,settings,plain.ts,open-dir.ts}`、`web/src/app/bootstrap/agenttrace.tsx`、`web/src/main.tsx`、`web/src/mocks/agenttrace-demo-data.ts`、`docs/DESIGN.md`、`docs/DESIGN_REFERENCE.md` |
| v2 之后的文件 | 按共享盘 `ui-plan/v2-blueprint.md`（施工图）与 `ui-plan/v2-plan.md` 对齐：`features/apps/{status.ts,overview-bar.tsx,params-panel.tsx,overlays.css}`、`features/mode/mode-console.tsx`、`features/office/*`。**这些文件我看不到源码，细则里一律标注「待核对」** |
| 3D 办公室 / 统计卡 / 体验控制台 | 本沙箱无源码 → 本稿只给**规则 + token + 验收口径**，不给行号与类名 |

**结论**：token 层（`theme/*`）在 v2 只增加了 4 项（`--accent-soft-strong` / `--spot` / `--inverse-bg` / `--inverse-fg`）与 1 个白名单词（`spot`），所以本稿的 token 映射对 `feat/v2-upgrade` 同样成立；页面级结构需在真实分支上核对类名后再落地。

---

## 1. 设计语言一句话

**「轻拟物、柔和多彩、亲切易懂的个人桌面软件管家」**——卡片有厚度、图标有底座、状态有颜色有图标有文字、说明都收进悬浮浮窗。

三条硬规矩（所有页面共用）：

1. **颜色只来自三套体系**：动态主题（跟随外观设置）/ 软件类型色（固定四色）/ 运行状态色（固定六态）。任何 CSS 不写死色值，只写 `var(--token)` 或 `color-mix(in srgb, var(--token) N%, …)`。
2. **语义先于装饰**：任何颜色都必须同时配文字或图标，不靠颜色单独传达（`DESIGN_REFERENCE §3.3`）。
3. **动效 150–250ms、纯 CSS、尊重「减少动态效果」**；异常状态只做静态强调，**不持续闪烁**。

---

## 2. Token 映射与新增清单

### 2.1 直接消费（全部已存在，禁止为它们新增同义 token）

| 用途 | token | 出处 |
|---|---|---|
| 画布底 / 皮肤层 | `--color-canvas` + `body:before`（`--skin` × `--strength`） | `style.css` |
| 卡片底 | `--card-bg`（= 皮肤色按 `--card-weight` 混入 `--color-surface`） | `style.css` `:root` |
| 侧栏 / 页头底 | `--sidebar-bg` / `--header-bg` | `style.css` `:root` |
| 悬浮层 / 抽屉 / 菜单底 | `--paper-raised`（= `--color-surface-elevated`） | `surfaces.css` |
| 次级底（信息块、代码块、槽） | `--paper-sunken`（= `--color-surface-subtle`） | `surfaces.css` |
| 文字三级 | `--ink-1` / `--ink-2` / `--ink-3` | `surfaces.css` |
| 分隔线 / 控件描边 | `--line-subtle` / `--line-strong` | `surfaces.css` |
| 交互主色 / 选中底 / 链接 | `--accent` / `--selected`（本轮建议改用 `--accent-soft-strong`）/ `--link` | `appearance.tsx`、`style.css` |
| 主色上的文字 | `--color-onAccent` | `appearance.tsx` |
| 焦点环 | `--color-focus-ring`（2px 实线 + 2px 偏移，已全局生效） | `style.css` |
| 圆角 | `--radius-sm(8) / -md(12) / -lg(16) / -pill`；语义别名 `--radius-control(8) / --radius-card(16) / --radius-icon(8)` | `navigation.generated.css`、`surfaces.css` |
| 间距 | `--space-0/1/2/3/4/6/8/10/12/16`（4/8/12/16/24/32/40/48/64） | `navigation.generated.css` |
| 密度派生 | `--unit`（章节/卡片内边距）、`--gap`（工具栏同组）、`--control`、`--row` | `measures.generated.css` |
| 字号角色 | `--font-text-meta(12/20) / -body(14/22) / -control(14/22/500) / --font-title-card(16/24/600) / --font-title-section(20/28) / --font-title-page(24/32) / --font-number-metric(32/40/600)` | `measures.generated.css` |
| 控件高度 | `--control`（密度）/ `--control-compact`(34px) / `--control-inline`(30px) | `measures.generated.css`、`surfaces.css` |
| 图标 | Lucide 线性，**只有 16 / 20 / 24px，描边 1.5** | `DESIGN_REFERENCE §6.3` |
| 动效 | `--motion-fast(130ms) / --motion-base(180ms) / --motion-slow(240ms)`、`--ease-out: cubic-bezier(.2,.6,.2,1)` | `surfaces.css` |
| 状态色（固定） | `--status-success / -info / -warning / -error / -neutral` + `--tone-*-soft` | `surfaces.css` |
| 指标 / 图表色（固定） | `--tile-blue / -purple / -teal / -orange` | `surfaces.css` |
| 现有阴影 | `--shadow-control` / `--shadow-hover` / `--shadow-popover` | `surfaces.css` |

### 2.2 现有语义 token 的**修正**（4 项，都是本轮必改）

| # | 现状 | 问题 | 改为 |
|---|---|---|---|
| 1 | `--type-web: var(--accent)` | 类型色跟着交互主色漂移，违反「类型色独立稳定」 | `--type-web: var(--tile-blue)` |
| 2 | `--type-static: var(--status-success)` | 类型色与「运行中」绿撞车 | `--type-static: var(--tile-teal)` |
| 3 | `--type-script: var(--status-warning)` | 类型色与「需关注」橙撞车 | `--type-script: var(--tile-orange)` |
| 4 | 卡片上的类型胶囊 / 久未使用胶囊用 `--text-tiny`(11px) | `DESIGN_REFERENCE §6.2`：必要文字不小于 12px | 改用 `--font-text-meta`(12/20) |

### 2.3 本轮**新增**语义 token（全部写进 `web/src/theme/surfaces.css`，不进 `measures.json`）

```css
/* ===== v3：类型色固定化 · 状态色 · 空间构成 · 轻拟物层次 · 尺寸与动效补充 ===== */
:where([data-astra-document]) {
  /* 类型色：固定四色，不随交互主色漂移（修正 2.2 的 1–3 项） */
  --type-web: var(--tile-blue);
  --type-static: var(--tile-teal);
  --type-script: var(--tile-orange);
  --type-portable: var(--tile-purple);
  --type-web-soft: color-mix(in srgb, var(--type-web) 14%, transparent);
  --type-static-soft: color-mix(in srgb, var(--type-static) 14%, transparent);
  --type-script-soft: color-mix(in srgb, var(--type-script) 14%, transparent);
  --type-portable-soft: color-mix(in srgb, var(--type-portable) 14%, transparent);
  /* 48px 图标底座渐变 / 悬浮描边 / 卡片局部微光 */
  --type-web-grad: linear-gradient(150deg, color-mix(in srgb, var(--type-web) 26%, var(--paper)), color-mix(in srgb, var(--type-web) 8%, var(--paper)));
  --type-static-grad: linear-gradient(150deg, color-mix(in srgb, var(--type-static) 26%, var(--paper)), color-mix(in srgb, var(--type-static) 8%, var(--paper)));
  --type-script-grad: linear-gradient(150deg, color-mix(in srgb, var(--type-script) 26%, var(--paper)), color-mix(in srgb, var(--type-script) 8%, var(--paper)));
  --type-portable-grad: linear-gradient(150deg, color-mix(in srgb, var(--type-portable) 26%, var(--paper)), color-mix(in srgb, var(--type-portable) 8%, var(--paper)));
  --type-web-ring: color-mix(in srgb, var(--type-web) 36%, transparent);
  --type-static-ring: color-mix(in srgb, var(--type-static) 36%, transparent);
  --type-script-ring: color-mix(in srgb, var(--type-script) 36%, transparent);
  --type-portable-ring: color-mix(in srgb, var(--type-portable) 36%, transparent);
  --type-web-glow: color-mix(in srgb, var(--type-web) 18%, transparent);
  --type-static-glow: color-mix(in srgb, var(--type-static) 18%, transparent);
  --type-script-glow: color-mix(in srgb, var(--type-script) 18%, transparent);
  --type-portable-glow: color-mix(in srgb, var(--type-portable) 18%, transparent);

  /* 运行状态色：与类型色解耦；前四态复用固定状态语义，久未使用 / 等待确认新增固定色 */
  --state-running: var(--status-success);
  --state-running-soft: var(--tone-success-soft);
  --state-stopped: var(--status-neutral);
  --state-stopped-soft: var(--tone-neutral-soft);
  --state-failed: var(--status-error);
  --state-failed-soft: var(--tone-danger-soft);
  --state-write: var(--status-warning);
  --state-write-soft: var(--tone-warning-soft);
  --state-idle: #5F5B8C;            /* 新增固定色：灰紫（久未使用） */
  --state-idle-soft: color-mix(in srgb, var(--state-idle) 14%, transparent);
  --ai-tone: #4C46C9;               /* 新增固定色：AI 紫（等待确认 / AI 请求容器） */
  --ai-tone-soft: color-mix(in srgb, var(--ai-tone) 12%, transparent);
  --ai-tone-line: color-mix(in srgb, var(--ai-tone) 30%, transparent);

  /* 空间构成三色：程序蓝 / 数据绿 / 日志橙（实色，不再用透明度） */
  --usage-program: var(--tile-blue);
  --usage-data: var(--tile-teal);
  --usage-logs: var(--tile-orange);

  /* 轻拟物层次：1px 顶部高光 + 接触阴影 + 环境阴影（几何登记在此，替代 §7.2 单层几何） */
  --shadow-card: inset 0 1px 0 color-mix(in srgb, var(--paper) 70%, transparent), 0 1px 2px var(--shadow-card-ink), 0 8px 24px var(--shadow-card-ink);
  --shadow-card-hover: inset 0 1px 0 color-mix(in srgb, var(--paper) 70%, transparent), 0 2px 6px var(--shadow-card-ink), 0 16px 32px var(--shadow-popup-ink);
  --card-ring: color-mix(in srgb, var(--line) 70%, transparent);
  --lift: calc(var(--space-1) / 2);            /* 悬浮上浮 2px */

  /* 尺寸语义（不进 measures.json，避免动生成物） */
  --tile-lg: 3rem;                              /* 48px 图标底座 */
  --icon-lg: 1.5rem;                            /* 24px 图标字形 */
  --sev-bar: var(--space-1);                    /* 4px 严重度色条 */

  /* 动效补充 */
  --motion-breathe: 2400ms;                     /* 运行中呼吸点循环 */
  --motion-pop: var(--motion-slow);             /* 成功图标微弹 */
}
:where([data-astra-document]) &[data-dark='true'] {
  --state-idle: #A7A6C8;
  --ai-tone: #A5A0FF;
}
```

> **深浅色说明**：`--tile-*`、`--status-*` 已在 `surfaces.css` 里分浅/深两套；`--state-idle`、`--ai-tone` 是本轮**仅有的两个新色值**，浅深各一值，必须登记进 `verify-styles` 白名单（见 2.4）。其余全部由 `color-mix` 派生，不需要白名单。

### 2.4 `verify-styles.mjs` / `verify-boundaries.mjs` 登记清单

| # | 文件 | 改动 | 原因 |
|---|---|---|---|
| 1 | `web/verify-styles.mjs`（第 52–55 行裸色值白名单） | 追加 `|state-idle|ai-tone`（v2 已追加 `spot`），最终：<br>`/^--(?:tile-(?:blue\|purple\|teal\|orange)\|status-(?:success\|info\|neutral\|warning\|error)(?:-bg)?\|shadow-(?:card\|drag\|popup\|sidebar)-ink\|chart-check-dark\|spot\|state-idle\|ai-tone)$/` | 新增两个裸色值 token |
| 2 | `web/verify-styles.mjs`（`pages` map） | 若新增 `features/office/office.css` → 登记 `['features/office/office.css', '/apps']`（v2 已规划）；`features/apps/overlays.css` 走 `[data-astra-ui]` 作用域，**无需**登记 | 新页面 CSS 必须落在 document / page / ui 三种作用域之一 |
| 3 | 新增 `@keyframes` | 必须**顶层**且以 `astra` + 大写开头（现有豁免规则：`/^astra[A-Z]/`），例如 `astraBreathe` / `astraPop` / `astraSpin` | 否则 `verify-styles` 报「Place rules inside the document, UI or page scope」 |
| 4 | 圆角 | 只能 `0 / 50% / inherit / var(--radius-sm\|md\|lg\|pill\|control\|card\|icon)` | 现有检查，48px 底座用 `--radius-md` |
| 5 | `!important` | 除 `data-reduce-motion` / `prefers-reduced-motion` 上下文外一律禁止 | 现有检查 |
| 6 | `.tsx` 内禁止字面 `#hex`、禁止 `styles` / `theme` / `rootStyle` / `getContainer` JSX 属性 | 3D 色板继续放 `features/office/scene-palette.ts`（`.ts`）；类型色 / 状态色从 CSS 变量读（`getComputedStyle`） | `verify-boundaries` 现有检查 |
| 7 | 不动生成物 | `theme/*.generated.*`、`measures.json`、`docs/DESIGN_REFERENCE.md` 的 5.1/6.2/7.1/8.1 表**不改** | `generate-measures.mjs --check` |

### 2.5 与设计规范的冲突 → 走 `DESIGN.md §14.3` 例外流程

| 冲突点 | 规范条款 | 本稿做法 | 处理 |
|---|---|---|---|
| 4 张统计卡各用一种柔色 | `DESIGN.md §14.2` 禁止「每个指标一种主色 / 随机卡片色块」 | 每张卡只用**既有语义色**（类型色 / 状态色），不新增第 5 种色，且必配图标 + 文字 | **申请例外**（拍板项 3） |
| 双层阴影几何 | `§7.2` 三档固定几何（`0 2px 8px` / `0 8px 24px` / `0 16px 48px`） | `--shadow-card` 用「1px 高光 + 接触阴影 + 环境阴影」，几何写在 `surfaces.css` 注释里 | **申请例外**（拍板项 4） |
| 卡片悬浮上浮 | `§7.2` 普通展示卡片悬停不升起 | 只有**整卡可点**的卡片（软件卡）升起 2px；统计卡不可点则不升 | 符合「整卡可操作允许 shadow-2」 |
| 11px 标签 | `§6.2` 必要文字 ≥12px | 改用 `--font-text-meta` | 直接修正 |
| 48px 图标底座 | `§6.3` 图标只有 16/20/24 | 底座是**容器** 48px，字形仍 24px、描边 1.5 | 符合 |
| 130ms 反馈 | `§11` motion.fast = 120ms | 纯颜色 / 焦点反馈保留 130ms；150–250ms 区间用于**有位移或尺寸变化**的过渡 | 符合（拍板项 6） |
| 皮肤层几何 | `§4.1` 写「固定 135deg 线性渐变」 | 代码实际是 `radial-gradient`（`appearance.tsx` 的 `background()`） | 既有偏差，本轮不动，另开条目 |

---

## 3. 三套色彩体系

### 3.1 动态主题与画布层次（严禁写死颜色）

- 全部消费「设置 → 外观」写入根元素的动态变量：`--color-*`（中性色，浅/深两套）、`--skin`（5 种背景主题的渐变）、`--skin-tone` + `--sidebar-weight` / `--header-weight` / `--card-weight`（背景强度 0/25/50/75/100）、`--accent`（6 种交互主色）、`--strength`。
- **出厂默认预设**：雾蓝 `mist-blue` + 海盐蓝 `sea-salt` + 浅色 + 强度 25%（`appearance.tsx` 的 `initial` 已是此组合，**不改默认值**，只做视觉层次增强）。
- **画布 vs 悬浮卡片的层次公式**（告别素白线框感）：

| 层 | 底色 | 描边 | 阴影 |
|---|---|---|---|
| 画布 | `--color-canvas` + 皮肤层 | — | — |
| 内容卡片 | `--card-bg` | `1px --card-ring` | `--shadow-card` |
| 悬浮 / 抽屉 / 浮窗 | `--paper-raised` | `1px --line-strong` | `--shadow-popover` |
| 卡片 hover（整卡可点） | `--card-bg` | `1px --type-*-ring` 或 `--accent-line` | `--shadow-card-hover` + 上浮 `--lift` |

- **验收底线**：卡片与画布的层次在 5 皮肤 × 5 强度下都要「一眼能分开」——浅色靠阴影 + 1px 高光，深色靠更实的描边 + 底色差（`surfaces.css` 已有深色分支逻辑）。

### 3.2 软件类型色（固定四色，卡片 / 体检 / 操作记录 / 3D 100% 统一）

| 软件类型 | token | 浅 / 深实际值 | 图标（lucide-react） | 底座 |
|---|---|---|---|---|
| 网页工具 `web_service` | `--type-web` = `--tile-blue` | `#2563EB` / `#80B4FF` | `Globe`（地球 / 浏览器） | `--type-web-grad` |
| 静态网页 `static_web` | `--type-static` = `--tile-teal` | `#098474` / `#52DFC7` | `FileCode2`（网页 / 文件） | `--type-static-grad` |
| 小脚本 `script` | `--type-script` = `--tile-orange` | `#BD6306` / `#FFBD69` | `Zap`（闪电） | `--type-script-grad` |
| 便携软件 `portable_exe` | `--type-portable` = `--tile-purple` | `#7954D5` / `#B7A3FF` | `Package`（软件包 / 盒子） | `--type-portable-grad` |

**图标底座规格**：48 × 48（`--tile-lg`）、圆角 `--radius-md`(12)、底 `--type-*-grad`、字形 24px（`--icon-lg`）描边 1.5、图标色 `--type-*`。
**卡片局部微光**：卡片左上角 `radial-gradient(120% 90% at 0% 0%, var(--type-*-glow), transparent 60%)`，只染一角，不铺满。
**悬浮增强**：上浮 2px + 描边换 `--type-*-ring` + 阴影叠加同色 `0 8px 24px var(--type-*-glow)`。
**小尺寸场景**（体检行、时间线、图例）：用 `--tile`(32px) 底座 + 20px 字形 + `--type-*-soft` 纯色底。

### 3.3 运行状态色（固定六态，与类型色解耦）

| 状态 | 判定（唯一实现 `features/apps/status.ts`） | 前景 / 柔底 | 图标 | 动效 | 表面文案 |
|---|---|---|---|---|---|
| 运行中 | `status=running` 且无写入异常 | `--state-running` / `--state-running-soft` | 8px 呼吸点（按钮里用 `Play`） | 呼吸 2.4s 循环 | 运行中 · 96.4 MB |
| 已停止 | 其余 | `--state-stopped` / `--state-stopped-soft` | 灰点，无图标 | 无 | 已停止 |
| 启动失败 | `status=error` | `--state-failed` / `--state-failed-soft` | `CircleAlert`（圆形感叹号） | **静态，禁止闪烁** | 启动失败 |
| 写入活动异常 | `running` 且 `writeAlert` | `--state-write` / `--state-write-soft` | `TriangleAlert`（警示三角） | **静态** | 写入活动异常 · 46.5 MB/min |
| 久未使用 | `idle` 且未运行 | `--state-idle` / `--state-idle-soft` | `Moon`（或 `Clock`） | 无 | 久未使用 · 23 天 |
| 等待确认 | 有待审批 | `--ai-tone` / `--ai-tone-soft` | `Bot` + `Hand`（机器人举手） | 静态 | 等待你确认 · 2 条 |

**使用纪律**
- 状态色只出现在：状态胶囊、状态点、异常提示区、异常卡描边。**不得**进入图标底座与主按钮。
- 异常卡描边 = 状态色 30% + 整卡柔底 6%；同一张卡同时命中失败与写入异常时，**只描失败色**。
- 「小脚本橙」与「写入异常琥珀」色相接近 → 靠**位置 + 图标 + 文字**区分：类型色只出现在上区图标底座，状态色只出现在中区状态行。
- 呼吸点：`@keyframes astraBreathe`（opacity 1 → .45 → 1，2.4s ease-in-out）；`data-reduce-motion='true'` 下全局规则已把动画归零，自动变静态。

### 3.4 空间构成三色（程序蓝 / 数据绿 / 日志橙）

- token：`--usage-program` / `--usage-data` / `--usage-logs`（分别指向 `--tile-blue` / `--tile-teal` / `--tile-orange`）。
- 现状 `.diskBar i` 用**同色 + 透明度**（0.55 / 0.32 / 0.16）表达三段 → 改为**实色三色**，对比明显提高。
- 规格：条高 `--space-1`(4px)、圆角 `--radius-pill`、段间 1px 间隙、每段最小可见宽 2px（避免「看起来没有」）；必须带 `aria-label` 与悬浮明细。
- **不误导大小感知**：三段宽度严格按真实字节占比，不做最小宽度补偿；占比 <1% 的段不渲染但要在明细里列出。
- 图例固定三行：**📦 程序和依赖 / 📁 我的数据 / 📄 运行记录**（emoji 只在图例与卸载步骤的标题前使用，正文不使用）。

---

## 4. 全站微交互与动效

| 动作 | token / 时长 | 曲线 | 实现 | 减少动效 |
|---|---|---|---|---|
| 卡片悬浮抬起 + 描边 + 阴影 | `--motion-base` 180ms | `--ease-out` | `translate: 0 calc(var(--lift) * -1)` + 阴影换 `--shadow-card-hover` | 全局归零 |
| 统计卡选中 / 取消 | `--motion-fast` 130ms | `--ease-out` | 只改颜色与描边，不位移 | 归零 |
| 筛选切换（列表换内容） | `--motion-base` 180ms | `--ease-out` | 新内容 `opacity 0→1` + `translateY 8px→0`（`astraFadeIn`） | 归零 |
| 抽屉 / 弹窗进出 | `--motion-slow` 240ms | antd 默认 | 不自定义 | 归零 |
| 悬浮浮窗出现 | `--motion-fast` 130ms | `--ease-out` | 已有 `astraPopUp` / `astraPopDown` | 归零 |
| 运行中绿色呼吸点 | `--motion-breathe` 2400ms 循环 | ease-in-out | `astraBreathe` | 停 |
| 启动中旋转加载 | 800ms 循环 linear | — | 按钮 `loading` 态（`§11 motion.loading`） | 静态图标 + 文字 |
| 成功图标微弹 | `--motion-pop` 240ms | `--ease-out` | `astraPop`：`scale .8 → 1.08 → 1` | 归零 |
| 异常状态 | **0** | — | 静态柔底 + 描边，**不闪烁、不脉冲** | — |
| 3D 视角补间 | JS 700ms 缓出 | `1-(1-k)^3` | 非 CSS | 停 |

**纪律**：只动 `transform` / `opacity` / 小面积颜色；禁止动画 `height` / `width`；禁止整页开屏表演；所有 `@keyframes` 顶层且 `astra` 前缀；`data-reduce-motion='true'` 与 `prefers-reduced-motion` 由 `style.css` 现有全局规则统一归零（新增循环动效自动被覆盖，无需逐处写）。

---

## 5. 按页图形化重构

### 5.1 首页「我的软件」

**结构树**

```
appsPage
├─ 体验导览条（仅体验模式，可关闭）
├─ pageHead ── pageSub「4 个软件 · 2 个正在运行」
│            └─ pageHeadEnd〔视图分段「卡片视图｜3D 办公室」 + 刷新 Pill〕   ← 同一水平线，不再歪在右下角
├─ OverviewBar（4 张统计卡）
└─ appGrid（软件卡）
```

**顶部 4 张统计卡**（`grid-template-columns: repeat(4, minmax(0,1fr))`；`<980px` 两列；`<360px` 一列）

| 卡 | 主数字 | 副信息 | 图标底座（32px） | 卡底 | 点击 |
|---|---|---|---|---|---|
| 全部软件 | `total` | 4 个类型色小图标（各 20px）+「网页 1 · 静态 1 · 脚本 1 · 便携 1」 | `Layers`（中性） | `--paper-sunken` | 筛选＝全部 |
| 运行中 | `running`（含从其他地方打开） | 合计内存 | 呼吸点 + `Play` | `--state-running-soft` | 筛选＝运行中 |
| 需关注 | `attention` | 「失败 1 · 写入 1」；为 0 显示「全部正常」 | `CircleAlert` / `TriangleAlert` | 有问题 `--state-write-soft`，否则 `--state-running-soft` | 筛选＝需关注 |
| 磁盘总占用 | 数值 + 单位分排 | 迷你构成环（SVG 44px，三色 `--usage-*`） | `HardDrive` | `--paper-sunken` | 按占用降序，再点取消 |

尺寸：`min-height: 4.5rem`（72px）、`padding: var(--space-3)`、`gap: var(--space-3)`、圆角 `--radius-card`、主数字 `--font-number-metric`（窄屏降 `--font-title-section`）、标签 `--font-text-meta`、选中态 `--accent` 描边 + `--accent-soft-strong` 底。
**「?」与窄屏**：问号按钮绝对定位在卡片右上角（`--hint` 15px），副信息区 `padding-inline-end: var(--space-6)` 预留位置，**永不重叠**；`<360px` 隐藏副信息，只留图标 + 主数字；数字与单位之间用 `--space-1`，不换行。
**删除**：「正在看：全部托管 · 4 个」那一行（筛选态只靠统计卡选中态表达；空筛选结果在空态里给「显示全部」）。

**软件卡片（三段式）**

| 区 | 内容 | 规格 |
|---|---|---|
| 上区 | 48px 类型底座 + 名称 + 单行省略的简短用途 + 右上「···」 | 底座 `--tile-lg`；名称 `--font-title-card`；用途 `--font-text-meta` `--ink-3` 单行省略；「···」`1.75rem` 圆形按钮 |
| 中区 | 状态行：状态点 / 图标 + 状态文案 + 内存；异常时换成柔色提示条；久未使用 → 月亮 + 天数 | 状态点 `--dot`(6px)；文案 `--font-text-control`；异常条 = 柔底 + 左侧 4px 色条 + 图标 + 一句人话；异常卡整卡描边（状态色 30%） |
| 下区 | 左：弱化紧凑占用（`--ink-3`）+ 高对比三色微型构成条；右：状态驱动主按钮（+ 次按钮） | 占用 `--font-text-meta`；条高 `--space-1`；按钮 `Pill`（`--control-inline` 30px） |

**主按钮状态机（右侧，状态驱动）**

| 状态 | 主按钮 | 次按钮 |
|---|---|---|
| 未运行（非脚本） | ▶ 启动 | — |
| 未运行（脚本） | ▶ 运行一次 | — |
| 运行中 · 网页工具 | ↗ 打开网页 | 停止 |
| 运行中 · 脚本 / 便携软件 | 停止 | — |
| 从其他地方打开 | 停止（悬浮说明「它是你自己打开的，停止会一并关掉」） | — |
| 启动失败 | 查看原因（开抽屉并定位异常区） | 重试 |
| 写入活动异常 | 查看情况（开抽屉并定位 I/O 区） | 停止 |

**卡片网格**：`repeat(auto-fill, minmax(15rem, 1fr))`、`gap: var(--space-3)`、卡片 `padding: var(--space-4)`、圆角 `--radius-card`、阴影 `--shadow-card`；抽屉打开的那张卡 `data-selected` → `--accent` 描边。

### 5.2 详情抽屉 + 图形化三步安全卸载

**抽屉**（宽 `min(100vw, 460px)`，非模态 `inspect`）

```
抽屉
├─ 顶部：48px 类型底座 + 名称(--font-title-card) + 状态胶囊 + 一排统一质感快捷按钮
│        〔打开网页 · 打开文件夹 · 生成快捷方式 · 查看日志 · 安全卸载〕（全部 Pill outline，图标 16px）
├─ 中部①：三个紧凑信息块〔内存 / 空间 / 上次使用〕
│        每块 = --paper-sunken + --radius-sm + padding --space-4 + 20px 图标 + 标签(meta) + 数值(title-card)
├─ 中部②：三色空间构成条（高 --space-2）+ 三行图例（📦程序和依赖 / 📁我的数据 / 📄运行记录）
├─ 异常原因区（独立、柔和）：--state-failed-soft 底 + 左侧 4px 色条 + CircleAlert + 一句人话 + 「复制问题给 AI」
├─ 运行设置（原「参数与配置」，v2 `params-panel`）
├─ 最近的运行情况（趋势图，I/O 表述统一见 §7）
└─ 技术日志：默认折叠，标题「展开技术详情」
```

- **关闭抽屉恢复先前展开的侧边栏**：打开时记录 `folded` 状态，关闭时原样恢复；不写死折叠，也不改用户偏好。

**三步安全卸载弹窗**（宽 `min(640px, 100vw - 24px)`）

| 步 | 图标 | 标题 | 内容 | 视觉 |
|---|---|---|---|---|
| ① | `Power` | 关闭软件 | 会被停止的程序（人话名称 + 运行编号）；没有进程时「没有程序在运行」 | 中性卡 `--paper-sunken` |
| ② | `Folder` + `ShieldCheck` | 将保留的我的数据 | **醒目绿色卡**：列出将保留的 `data/` `outputs/` 路径 + 「先备份到备份文件夹」开关（默认开） | `--state-running-soft` 底 + 绿色描边 + 48px 盾牌底座 |
| ③ | `Trash2` | 移入回收站 | 独立文件夹会进回收站（需要时可还原）+ 桌面快捷方式一并移除；**暖色区域**勾选「其他位置的文件」（默认不勾） | `--state-write-soft` 底 + 虚线描边 |

底部：取消（`Pill outline`）/ 确认卸载（`danger-solid`，仅最终确认）。完成后给**三步回执卡**（已停止 / 已备份 / 已移入回收站），每步带 `Check` 微弹。

### 5.3 一键体检

**顶部「健康总览 Hero 卡」**

| 位置 | 内容 | 规格 |
|---|---|---|
| 左 | 圆形评分仪表环 | SVG 120px，stroke 10px，三色分段（阻断运行 `--state-failed` / 建议处理 `--state-write` / 其余 `--state-running`）；中心 `--font-number-metric` |
| 中 | 分格三格 | 阻断运行 N · 建议处理 N · 上次检查（相对时间）；每格 `--paper-sunken` + `--radius-sm` |
| 右 | 实底「重新检查」 | `Pill kind="soft"` → 实底主色按钮 |

评分算法（**真实计算，不造假**）：`score = max(0, 100 − 12×high − 6×medium − 2×low)`；文案「健康分 76 · 有 1 个问题会挡住运行」。

**下方按软件聚合卡**

- 同一软件多个问题**合并一张卡**，不再上下重复；卡左侧 4px 严重度色条（`--sev-bar`，取该卡最高严重度）。
- 默认**只展开含严重问题（high）的卡**，其余折叠成一行：`类型底座 + 软件名 + 「N 个问题」+ 展开箭头`。
- 卡内每条问题一行：严重度图标 + 人话标题 + 影响 + **真实可执行动作**（停止 / 复制问题给 AI / 查看日志 / 打开安全卸载），其余收进「···」。
- 资源超标类（写入速率 / 运行记录体积 / 占用空间）配 **水位进度条 + 阈值标记**：条高 `--space-2`、填充色＝状态色、阈值竖线 2px `--ink-2` + 标签「提醒线 30 MB/min」；数值与阈值都来自后端配置，前端不硬编码。

### 5.4 操作记录（原系统日志）与 AI 审批

**AI 请求卡（统一紫色浅底圆角容器）**

- 容器：`--ai-tone-soft` 底 + `1px --ai-tone-line` 描边 + `--radius-card`；左侧 48px 机器人底座（`Bot`，底 `--ai-tone` 渐变）。
- 结构化四行事实（每行「标签 + 值」，标签 `--ink-3`）：
  1. 谁发起：外部 AI 助手 / 你本人 / 系统自动处理
  2. 针对哪个软件：**中文名 + 彩色类型图标**（严禁英文 id）
  3. 准备做什么：人话动作（卸载软件 / 在软件文件夹内执行命令）
  4. 影响哪些文件：路径列表（超长折叠，悬浮看全）
- 按钮具象化：**允许本次卸载** / **允许本次操作** / **拒绝**；倒计时胶囊放右上角。
- 无待审批时收敛为**一行绿色提示条**：`--state-running-soft` 底 + `Check` + 「现在没有需要你确认的操作」。
- **进入本页自动隐藏顶部重复审批横幅**（`ApprovalBanner` 在 `/logs` 路由不渲染）。

**时间线**

- 时间列定宽 `5.5rem` + `tabular-nums`；左侧类型图标（20px）+ 1px 细轴线（`--line-subtle`）贯穿；行 hover `--paper-sunken`。
- 展开区标题统一「展开技术详情」，里面才放操作原码、JSON、耗时。
- 保留**表格视图**切换（分段：时间线｜表格）与**真分页**（后端 `offset` / `limit` / `total`，v2 A5）。

### 5.5 设置 + 左下「体验控制台」

**4 个 Tab 顶栏对齐**：外观 / AI 权限边界 / 文件与存储 / 连接 AI 助手；Tab 与页面标题同一水平线（现有 `SectionLinks`），选中态 `--selected` 底 + `--link` 字。

**AI 权限边界：3 张横向图形盾牌选择卡**（`grid 3 列`，`<900px` 单列）

| 档位 | 图标 | 标题 | 一句人话 |
|---|---|---|---|
| `deny` | `Lock` | 严格守护 | AI 做什么都先问你，你不同意就不动 |
| `ask`（推荐） | `Hand` / `Bot` | 动手前先举手 | 每次动手前先问你，你同意才执行 |
| `allow` | `Home` / `Folder` | 软件文件夹内自主处理 | 只在软件自己的文件夹里自己动手，红线照常生效 |

卡片规格：`--radius-card`、`padding: var(--space-4)`、48px 盾牌底座、标题 `--font-title-card`、说明 `--font-text-meta`；选中态 `--accent` 描边 + `--accent-soft-strong` 底 + 右上角 `Check` 角标。

**连接 AI 助手（原 MCP 接入）**

- 顶部 **3 步可视化图标步骤条**：① 复制配置（`Copy`）→ ② 粘进 TRAE（`FileCode2`）→ ③ 自动连上（`Plug` / `Check`）；每步 32px 圆形序号 + 图标 + 一句人话，当前步 `--accent` 实底。
- JSON 默认折叠（`展开技术详情`）；「检查连接」真实对接 `/api/health`。
- 体验模式不可用按钮：`inactive` 外观 + 点击给温和提示（沿用 `DEMO_OPEN_HINT` / `DEMO_PICK_HINT` 口径）。

**体验控制台浮窗瘦身**

```
浮窗（左下角，默认收起为 40px 圆形按钮）
├─ 模式切换分段〔本机｜体验〕
└─ 3 个带图标快捷体验按钮
   ├─ 看一次体检异常        （跳一键体检）
   ├─ 体验一次特殊操作确认  （触发模拟审批）
   └─ 体验保数据安全卸载    （打开某示例软件的卸载三步）
```

浮窗是 portal → 样式写 `[data-astra-ui]` 作用域；不做假按钮：三个按钮都对应真实动作（体验模式才出现后两个）。

### 5.6 3D 办公室（规则，源码待核对）

| 项 | 口径 |
|---|---|
| 「运行中」数字统一 | 首页统计卡与 3D 覆盖层都取 `summarizeApps().running`（**含从其他地方打开**）；3D 只画 `resolveAppState(app).running` 的小人；两处禁止各自 `filter` |
| 胶囊选中态统一 | 底部视角胶囊（主视角 / 俯视 / 巡视）与右上灯光胶囊（自动 / 白天 / 深夜）用**同一套语言**：选中＝`--accent-soft-strong` 实底 + `1px --accent` 描边 + 图标 + 文字；未选中＝透明 + `--ink-3`；停用 v2 的 `--spot` 黄色高亮（避免两套语言） |
| 俯视略拉远 | 俯视相机高度 34 → 37（注视点不变），或 fov 30 → 33；**地板分区不变**；验收：1280×720 四边留白 ≥ 24px，不切边 |
| 头顶标签收窄 | 默认只留「状态圆点 + 软件名称」（高 `1.5rem`，`--inverse-bg` 底 + `--inverse-fg` 字）；悬浮或点击后才展开详情卡（宽 `14.5rem`） |
| 颜色一致性 | 类型色 / 状态色从 CSS 变量读（`getComputedStyle`），与卡片 100% 同色；场景色板仍在 `features/office/scene-palette.ts` |
| 边界 | three 只在 `features/office/` 内 `React.lazy`；首屏 0 处 three / office 引用；WebGL 不可用回退卡片视图 |

### 5.7 体验版：锚定「学习科研」+ 60 秒导览

| 示例软件（中文名） | id（保留不变） | 类型 | 状态（体验数据） |
|---|---|---|---|
| 课程笔记整理器 | `course-notes` | 网页工具 | 启动失败（端口被占用） |
| 实验数据可视化页（原「社团报名页」） | `club-signup` | 静态网页 | 已停止 · 久未使用 23 天 |
| 论文文件改名脚本 | `thesis-renamer` | 小脚本 | 运行中 |
| 离线学术词典（原「离线词典查询器」） | `offline-dict` | 便携软件 | 从其他地方打开 |

- **id 保留不改**（避免动演示数据关联），但**表面一律显示中文名**；审批标题、日志摘要、体检行都不得出现 id。
- **60 秒体验导览**（仅体验模式、首页顶部一条、可关闭）：标题「60 秒体验导览」+ 3 个步骤按钮〔查看体检异常 / 体验 AI 特殊操作确认 / 体验保数据安全卸载〕+ 关闭 `×`；关闭状态存 `sessionStorage`（不写 `localStorage`，避免跨会话骚扰）。

---

## 6. 完整中文文案表

### 6.1 导航与页面标题

| 位置 | 文案 |
|---|---|
| 侧栏 4 项 | 我的软件 / 一键体检 / 操作记录 / 设置 |
| 页面 H1 | 我的软件 / 一键体检 / 操作记录 / 设置 |
| 模式徽标 | 本机真实模式 / 体验模式（虚拟沙盒数据） / 正在连接本机后台服务… |
| 侧栏红点 | 「N 条待确认」 |

### 6.2 首页

| 元素 | 文案 |
|---|---|
| 页头摘要 | 「4 个软件 · 2 个正在运行」；读取中「正在读取软件列表…」；失败「软件列表没有读出来」 |
| 视图分段 | 卡片视图 / 3D 办公室 |
| 刷新 | 刷新 |
| 统计卡 1 | 全部软件 · 副信息「网页 1 · 静态 1 · 脚本 1 · 便携 1」 |
| 统计卡 2 | 运行中 · 副信息「合计 139.0 MB」 |
| 统计卡 3 | 需关注 · 副信息「失败 1 · 写入 1」/「全部正常」 |
| 统计卡 4 | 磁盘总占用 · 副信息「久未使用 1」 |
| 空态（无软件） | 标题「还没有托管任何软件」；说明「让 AI 按标准流程装进来，装好就会出现在这里。」；动作「去装一个」 |
| 空态（筛选无结果） | 标题「这里现在没有软件」；说明「换个指标看看，或者点『显示全部』。」；动作「显示全部」 |
| 体验导览 | 「60 秒体验导览」+〔查看体检异常 / 体验 AI 特殊操作确认 / 体验保数据安全卸载〕+「关闭导览」 |

### 6.3 软件卡片与抽屉

| 元素 | 文案 |
|---|---|
| 类型名 | 网页工具 / 静态网页 / 小脚本 / 便携软件 |
| 状态 | 运行中 · {内存} / 已停止 / 启动失败 / 写入活动异常 · {速率} / 从其他地方打开 · {内存} / 久未使用 · {N} 天 |
| 主按钮 | 启动 / 运行一次 / 打开网页 / 停止 / 查看原因 / 重试 / 查看情况 |
| 「···」菜单 | 查看详情 / 打开软件文件夹 / 打开网页 / 生成桌面快捷方式 / 安全卸载 |
| 抽屉信息块 | 内存 / 空间 / 上次使用 |
| 空间图例 | 📦 程序和依赖 / 📁 我的数据 / 📄 运行记录 |
| 异常区 | 标题「出了什么问题」+ 人话原因 + 动作「复制问题给 AI」 |
| 运行设置区 | 标题「运行设置」；无参数时「这个软件没有可调参数」 |
| 技术区 | 折叠标题「展开技术详情」 |
| 抽屉快捷按钮 | 打开网页 / 打开文件夹 / 生成快捷方式 / 查看日志 / 安全卸载 |

### 6.4 安全卸载（三步 + 回执）

| 步骤 | 标题 | 文案 |
|---|---|---|
| ① | 关闭软件 | 「{程序名}（运行编号 {pid}）会被停止」/「没有程序在运行」 |
| ② | 将保留的我的数据 | 「下面这些会原样保留：」+ 路径列表；开关「先备份到备份文件夹」（默认开） |
| ③ | 移入回收站 | 「独立文件夹会移入回收站，需要时可以还原；桌面快捷方式一并移除」；暖色区「其他位置的文件（默认不动）」 |
| 底部 | 取消 / 确认卸载 | — |
| 回执 | 已停止 / 已备份 / 已移入回收站 | 每步一句人话 + 数字（停止了几个、备份了多大） |

### 6.5 一键体检

| 元素 | 文案 |
|---|---|
| Hero 标题 | 健康总览 |
| 评分 | 「健康分 76」+「有 1 个问题会挡住运行」/「一切正常」 |
| 三格 | 阻断运行 / 建议处理 / 上次检查 |
| 主按钮 | 重新检查 |
| 折叠卡 | 「{软件名}」+「N 个问题」 |
| 问题标题（人话） | 有后台程序没关干净 / 一直在后台运行，你也许并不知道 / 写入活动异常 / 端口被别的软件占用了 / 运行记录占的空间太大了 / 这个软件占的空间太大了 / 很久没有用了 |
| 水位条 | 「46.5 MB/min」+「提醒线 30 MB/min」 |
| 动作 | 停止 / 复制问题给 AI / 查看日志 / 打开安全卸载 |
| 全清态 | 「都正常，没有要处理的事」 |

### 6.6 操作记录与 AI 审批

| 元素 | 文案 |
|---|---|
| 区块标题 | 需要你确认 / 操作记录 |
| 审批卡四行 | 谁发起 / 针对哪个软件 / 准备做什么 / 影响哪些文件 |
| 审批按钮 | 允许本次卸载 / 允许本次操作 / 拒绝 |
| 倒计时 | 「还剩 01:59」 |
| 无待审批 | 「现在没有需要你确认的操作」 |
| 分类筛选 | 全部 / 我的操作 / AI 的操作 / 特殊操作确认 |
| 状态 | 成功 / 已拦截 / 失败 / 待确认 |
| 筛选 | 按软件筛选 / 只看拦截或失败 |
| 计数 | 「共 N 条」 |
| 视图切换 | 时间线 / 表格 |
| 展开 | 展开技术详情 |
| 空态 | 「没有符合条件的记录」/「暂无记录」+「你和 AI 的每一步操作都会记在这里。」 |

### 6.7 设置

| 元素 | 文案 |
|---|---|
| Tab | 外观 / AI 权限边界 / 文件与存储 / 连接 AI 助手 |
| 权限三档 | 严格守护 / 动手前先举手（推荐）/ 软件文件夹内自主处理 |
| 权限说明 | 「AI 做什么都先问你，你不同意就不动」/「每次动手前先问你，你同意才执行」/「只在软件自己的文件夹里自己动手，红线照常生效」 |
| 规则折叠 | 「查看拦截规则」；「确认超过 {N} 秒没有处理，会自动拒绝」 |
| 目录行 | 软件存放文件夹 / 快捷方式文件夹 / 数据文件夹（只读）/ 备份文件夹（只读）；动作「打开」「选择目录」 |
| 迁移确认 | 「这个文件夹里已有 {N} 个软件，要一起搬过去吗？」+「一起搬过去」「先不换」 |
| 连接助手标题 | 「把 AgentTrace 接到 TRAE 里，AI 就能帮你管这些软件」 |
| 三步条 | ① 复制配置 → ② 粘进 TRAE → ③ 自动连上 |
| 连接动作 | 复制 / 查看配置（折叠时「展开技术详情」）/ 检查连接 |
| 连接状态 | 未检查 / 检查中… / 已连接 / 未连接 |
| 桌面快捷方式 | 「双击就能打开，启动好会用浏览器自动打开首页」；动作「打开所在文件夹」「生成到桌面」 |
| 体验模式提示 | 「体验模式不能打开你电脑上的文件夹，装到你自己电脑上就能用了」/「体验模式不能改文件夹，装到你自己电脑上就能选了」 |

### 6.8 3D 与体验控制台

| 元素 | 文案 |
|---|---|
| 视角胶囊 | 主视角 / 俯视 / 巡视 |
| 灯光胶囊 | 自动 / 白天 / 深夜 |
| 头顶标签 | 状态圆点 + 软件名称（默认）；展开后「运行中 · 96.4 MB」等 |
| 加载态 | 「正在加载 3D 办公室…」+「第一次进入才加载，不影响卡片视图」 |
| 兜底 | 「已回到卡片视图：{原因}软件状态不受影响。」+「知道了」 |
| 超过 12 个 | 「还有 {N} 个在卡片视图」 |
| 体验控制台 | 模式：本机 / 体验；快捷：看一次体检异常 / 体验一次特殊操作确认 / 体验保数据安全卸载 |

### 6.9 反馈（toast / 空态 / 错误）

| 场景 | 文案 |
|---|---|
| 启动 / 停止成功 | 「已启动『X』」/「已停止『X』」 |
| 运行一次 | 「『X』运行完成」/「『X』运行结束了，但没有正常完成」/「『X』运行时间太长，已自动停止」 |
| 复制 | 「已复制问题给 AI」/「复制没有成功，请手动选中复制」 |
| 审批 | 「已允许本次操作」/「已拒绝该申请」 |
| 错误（人话） | 端口被别的软件占用了 / 空间不够了 / 没有权限访问这个文件夹 / 找不到这个程序，可能被删掉了 / 等待回应超时了 |
| 错误详情 | 折叠标题「展开技术详情」，内含原码与时间 |

---

## 7. 去黑话对照表（技术原码只进「展开技术详情」）

| 现在的文案 | 改为 | 出现位置 |
|---|---|---|
| 全部托管 | **全部软件** | 统计卡、筛选、页头 |
| 正在看：全部托管 · 4 个 | **删除该行** | 首页 |
| 演示模式 · 虚拟沙盒 | **体验模式（虚拟沙盒数据）** | 模式徽标、提示 |
| 系统日志 | **操作记录** | 侧栏、页面标题 |
| 参数与配置 | **运行设置** | 抽屉分区 |
| 软件形态 / 形态 | **软件类型** | 抽屉、卡片 |
| 外部启动 / 运行中 · 自己启动的 | **从其他地方打开** | 状态文案 |
| 越界审批 / 越界执行 | **特殊操作确认 / 特殊操作** | 审批、记录分类 |
| AI 越界执行权限 | **AI 权限边界** | 设置 Tab |
| 复制 AI 排障指令 | **复制问题给 AI** | 体检、抽屉 |
| MCP 接入 | **连接 AI 助手** | 设置 Tab |
| 接入配置 | **连接配置** | 设置 |
| 目录与存储 | **文件与存储** | 设置 Tab |
| 托管软件目录 / 快捷方式目录 | **软件存放文件夹 / 快捷方式文件夹** | 设置 |
| 笼子 | **独立文件夹** | 抽屉、卸载、演示文案 |
| 说明书 | **软件档案** | 抽屉、提示 |
| 磁盘读写速率 | **进程 I/O 读写速率** | 趋势图 |
| 磁盘写入异常 / 写入文件的速度快得不正常 | **写入活动异常** | 体检、状态 |
| 日志 / 日志体积异常 | **运行记录 / 运行记录占的空间太大了** | 图例、体检 |
| 程序与依赖 | **程序和依赖** | 图例 |
| 模拟越界审批 | **体验一次特殊操作确认** | 体验控制台 |
| 仅同意本次 | **允许本次卸载 / 允许本次操作** | 审批卡 |
| 暂无待审批请求 | **现在没有需要你确认的操作** | 审批区 |
| 技能安装位置 | **AI 技能文件夹** | 设置 |
| `offline-dict` / `club-signup` / `run_command` / `list_apps` / `uninstall_app` / `POLICY_DENIED` / `listen EADDRINUSE` | **一律不显示在表面**，只出现在「展开技术详情」 | 审批卡、记录、体检 |
| 「应用」 | **软件** | 全站（`plain.ts` 已有规则，保持） |

**表面禁令**：审批卡、操作记录、体检、卡片、抽屉表面**不得**裸露英文 id、工具名、错误码；渲染层兜底——标题与摘要一律走人话模板（`actionLabel` / `plainText` / 中文名映射），演示数据里的英文标题同步改写。

---

## 8. Bug 与打磨清单

| # | 问题 | 修复口径 | 落点（待核对） |
|---|---|---|---|
| 1 | 原生下拉框出现**双向下箭头叠加** | `.atSelect select` 补齐 `appearance: none; -webkit-appearance: none;` 与 `select::-ms-expand { display: none }`；确认没有任何 `background-image` 箭头；`.atSelectArrow` 保持唯一；`field-sizing: content` 不支持时退回 `min-width` | `web/src/components/patterns/kit.css`（共享底座，影响全站） |
| 2 | 3D 与首页总览「运行中」数字不一致 | 两处统一取 `summarizeApps().running`（含从其他地方打开）；3D 只画 `resolveAppState(app).running`；禁止各自 filter | `features/apps/status.ts`、`features/office/state.ts` |
| 3 | 3D 底部视角胶囊与右上灯光胶囊选中态语言不一致 | 统一为「实底 `--accent-soft-strong` + `1px --accent` 描边 + 图标 + 文字」；停用 `--spot` 黄色高亮 | `features/office/overlay.tsx`、`office.css` |
| 4 | 俯视视角在 1280×720 切边 | 俯视相机高度 34 → 37（或 fov 30 → 33），注视点与地板分区不变；验收四边留白 ≥ 24px | `features/office/office-stage.tsx` |
| 5 | 小人头顶标签信息过载 | 默认只「状态圆点 + 软件名称」；悬浮 / 点击才展开详情卡 | `features/office/overlay.tsx` |
| 6 | 统计卡窄屏截断、「?」与副信息重叠 | 问号绝对定位右上角；副信息区预留 `--space-6`；`<360px` 隐藏副信息 | `features/apps/overview-bar.tsx`、`apps.css` |
| 7 | 视图分段与刷新歪在右下角 | 收进 `pageHeadEnd`，与页头摘要同一水平线 | `features/apps/apps.tsx` |
| 8 | 磁盘三段用透明度区分，对比不足 | 改实色三色（`--usage-*`），条高 4px，最小可见宽 2px | `features/apps/apps.css`、`.diskBar` |

---

## 9. 落地顺序（10 批，每批可独立验收）

| 批 | 内容 | 依赖 | 主要风险 |
|---|---|---|---|
| 0 | **底座先行**：`surfaces.css` 新增 / 修正 token + `verify-styles` 白名单 + 3 个 `astra*` keyframes；不改任何页面 | 无 | 改错 token 名会全站偏色 → 先跑 `npm run check` 确认零页面影响 |
| 1 | 类型色 / 状态色 / 48px 图标底座组件 + 卡片微光与描边 + 动效 | 批 0 | 图标名需确认 `lucide-react@0.577` 是否存在（`Globe` / `CircleAlert` / `TriangleAlert` / `Bot` / `Hand` / `Power`） |
| 2 | 首页：统计卡图形化、工具行、卡片三段式、主按钮状态机、删「正在看」行、窄屏 | 批 1 | 主按钮状态机与后端能力必须一一对应（零假按钮） |
| 3 | 详情抽屉 + 三步安全卸载 + 侧边栏恢复 | 批 1 | 卸载三步文案必须与真实回执字段一致 |
| 4 | 一键体检：Hero 评分环 + 聚合卡 + 水位条 | 批 1 | 评分算法要写进单测，禁止拍脑袋数字 |
| 5 | 操作记录 + AI 审批：紫色容器、四行事实、按钮具象化、时间线、表格视图、真分页、自动隐藏横幅 | 批 1 | 表面禁英文 id 需渲染层兜底 + 演示数据同步 |
| 6 | 设置：盾牌三档、3 步条、Tab 对齐、体验控制台瘦身 | 批 1 | 体验模式不可用按钮必须 `inactive` + 温和提示 |
| 7 | 3D：口径统一、胶囊统一、俯视拉远、头顶标签 | 批 1 | three 边界与首屏 0 引用必须复验 |
| 8 | 文案全量替换 + 去黑话（`plain.ts` 词表、演示数据、后端文案）+ 体验版示例改名 + 60 秒导览 | 批 2–7 | 后端文案改动需本机 Windows 真机验证 |
| 9 | 验收：300 / 900 组外观、五宽度、无障碍、真机清单 | 全部 | 云端 Linux 无法验证 Windows 能力，须标注「待真机验证」 |

---

## 10. 验收口径

**工程**
- `web/` 下：`npm run check`（含 `generate-measures --check`、`verify-boundaries`、`verify-styles`、`tsc --noEmit`）、`npm run lint`（零警告）、`npm test`、`npm run build` 全绿。
- 首屏 `dist/index.html` 与首屏 chunk **0 处** `three` / `office` 引用；卡片视图首屏 network 无 three 请求。

**样式**
- `verify-styles` 通过：新增两个裸色 token 已在白名单；无未登记色值；圆角只用 token；除 reduce-motion 外无 `!important`；所有规则落在 document / page / ui 作用域。
- 新增 `@keyframes` 顶层且 `astra` 前缀。

**视觉矩阵**
- 颜色组：5 皮肤 × 6 主色 × 2 明暗 × 5 强度 = **300 组**；加 3 密度 = **900 组配置**（`DESIGN_REFERENCE §15.1`，报告必须区分 300 与 900）。
- 必测最坏情况：强度 100%、素白、暖沙、深色；渐变中间点也要采样。
- 必测组合：默认（雾蓝 + 海盐蓝 + 浅色 + 25%）、深色默认、强度 100% 的雾蓝。

**宽度与无障碍**
- 320 / 390 / 768 / 1280 / 1440 五个宽度 + 200% 文本缩放；统计卡在 1280×720 不截断、「?」不重叠。
- 键盘可达、焦点环 2px、Esc 关闭浮层、读屏播报状态；`prefers-reduced-motion` / 减少动效下所有循环动效停止；`forced-colors` 下不固守品牌色。
- 文字对比度 ≥4.5:1，控件边界 ≥3:1（透明表面按实际合成背景测）。

**红线**
- 零假数据 / 零假进度 / 零假按钮：体验模式必须标注「虚拟沙盒数据」；不可用能力一律 `inactive` + 温和提示。
- 表面零英文 id / 工具名 / 错误码。

**待本机 Windows 真机验证**（云端无法自测）
文件夹选择弹窗、回收站、桌面快捷方式、停止「从其他地方打开」的进程、3D 真机性能与 WebGL 上下文丢失回退、非模态抽屉焦点返回。

---

## 11. 待拍板清单（10 条，每条带推荐项）

| # | 议题 | 选项 | 推荐 |
|---|---|---|---|
| 1 | 类型色是否与交互主色彻底解耦 | A 固定四色（`--tile-*`）｜B 保持网页工具跟随主色 | **A**——否则换主色时「网页工具」图标会变色，违反「类型色独立稳定」，也破坏 3D 与卡片的一致性 |
| 2 | 久未使用（灰紫）与等待确认（AI 紫）是否新增固定色 | A 新增 2 个 token + 登记白名单｜B 复用现有 `--tile-purple` / `--status-neutral` | **A**——灰紫与 AI 紫在语义上必须和「便携软件紫」「已停止灰」区分；代价只有 2 个色值 + 1 行白名单 |
| 3 | 统计卡「一卡一色」是否走规范例外 | A 批准例外（限定复用既有语义色）｜B 全部改中性底 + 只用图标区分 | **A**——`DESIGN.md §14.2` 禁止「每个指标一种主色」，本稿限定为「复用类型色 / 状态色、不新增第 5 种色、必配图标 + 文字」，可写进例外记录 |
| 4 | 轻拟物双层阴影是否替换规范三档几何 | A 采用双层（高光 + 接触 + 环境）｜B 沿用 `§7.2` 单层三档 | **A**——单层阴影做不出「轻拟物厚度」，几何值登记在 `surfaces.css` 注释里，不动 `DESIGN_REFERENCE` 数值表 |
| 5 | 卡片悬浮上浮范围 | A 只有整卡可点的卡片升 2px｜B 全部卡片都升 | **A**——符合 `§7.2`「只有整卡可操作的卡片允许 shadow-2」；统计卡不可点就不升 |
| 6 | 动效时长区间 | A 位移 / 尺寸类用 180 / 240ms，纯颜色反馈保留 130ms｜B 为满足 150–250 新增 150ms 档 | **A**——130ms 等同规范 `motion.fast`(120ms)，新增档位会破坏「不新增视觉参数」原则 |
| 7 | 3D 办公室相关条目如何落地 | A 先按本稿统一口径，由前端在真实分支核对后回填类名｜B 等 office 源码可见后再出细则 | **A**——本沙箱无 office 源码，规则与 token 已确定，类名级映射标注「待核对」 |
| 8 | 体验版示例软件改名是否连 id 一起改 | A 只改中文名，id 保留｜B id 同步改成语义一致 | **A**——id 会出现在审批模板与日志关联里，改 id 收益小于风险；表面一律显示中文名即可 |
| 9 | 表面禁英文 id / 工具名 / 错误码的兜底位置 | A 前端渲染层兜底 + 演示数据同步改｜B 只改演示数据 | **A**——真实模式下后端文案不可控，必须有渲染层人话模板兜底（`actionLabel` / `plainText` / 中文名映射） |
| 10 | 体验控制台浮窗的定位 | A 左下角浮窗，仅体验模式显示后两个快捷按钮｜B 常驻所有模式 | **A**——本机真实模式下「体验一次特殊操作确认」没有意义，浮窗只应服务体验场景 |

---

## 附录 A · 评审稿使用说明（`design-review-v3.html`）

- 单文件、零外部依赖，双击即可在浏览器打开。
- 顶部控制台可实时切换：**背景主题 5 种 × 背景强度 5 档 × 交互主色 6 种 × 浅 / 深 × 密度 3 档 × 减少动效**；切换算法与仓库 `appearance.tsx` 一致。
- 每个区块右上角标注了所用 token 名与尺寸；右上角「显示标注」开关可隐藏标注。
- 评审稿默认**跟随系统「减少动态效果」**（`prefers-reduced-motion`）：系统开了该选项时，控件动效会全部归零、顶部「减少动效」开关显示为按下状态；想看动效请在控制台把它关掉。
- 外观可用链接参数分享：`?skin=forest&strength=50&accent=emerald&dark=1&motion=reduce`。
- 所有数据为**评审示意数据**，不代表真实运行结果。
- 交互可试：卡片悬浮抬起、点击卡片开抽屉、抽屉内「安全卸载」走三步、体检卡展开 / 折叠、审批允许 / 拒绝、记录时间线 / 表格切换与分页、设置三档盾牌、3 步步骤条、体验控制台浮窗。

## 附录 B · 我实际读过的仓库文件（基线 `536dee4`）

`web/AI_CONTRACT.md` · `web/verify-styles.mjs` · `web/verify-boundaries.mjs` · `web/package.json` · `web/src/style.css` · `web/src/main.tsx` · `web/src/theme/{appearance.tsx,surfaces.css,navigation.generated.ts,navigation.generated.css,measures.generated.ts,measures.generated.css,measures.json}` · `web/src/components/{primitives/ui.tsx,patterns/kit.tsx,patterns/kit.css,overlays/hint.tsx,overlays/hint.css,overlays/feedback-controls.tsx,overlays/feedback-controls.css}` · `web/src/layouts/{shell.tsx,sidebar.tsx,sidebar.css,sections.css}` · `web/src/features/{apps/apps.tsx,apps/apps.css,apps/app-detail.tsx,apps/uninstall-wizard.tsx,apps/format.ts,apps/type-icon.tsx,checkup/checkup.tsx,checkup/checkup.css,logs/logs.tsx,logs/logs.css,approvals/describe.ts,settings/settings.tsx,settings/business-settings.tsx,settings/settings.css,plain.ts,open-dir.ts}` · `web/src/app/bootstrap/agenttrace.tsx` · `web/src/domain/agenttrace.ts` · `web/src/mocks/agenttrace-demo-data.ts` · `docs/DESIGN.md` · `docs/DESIGN_REFERENCE.md`
