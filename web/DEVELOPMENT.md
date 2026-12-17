# Astra 开发指南

> 基线说明：本文随 Astra V1.1.0 底座迁入，描述的是上游示例工作台（项目、设备、监控、展示中心及 `verify:*` 命令）。这些示例业务已从 AgentTrace 移除，对应章节待业务落地后重写；分层、组件、样式与请求约定仍然有效。

本指南说明如何在体验版内复用组件和数据接口。设计依据见 [DESIGN.md](../docs/DESIGN.md) 与 [DESIGN_REFERENCE.md](../docs/DESIGN_REFERENCE.md)，正式框架的目标分层见 [ARCHITECTURE.md](../docs/ARCHITECTURE.md)。运行入口、已验证范围及未完成事项以项目 [HANDOFF](../../HANDOFF.md) 为准。

## 两个入口与独立安装

根目录的 `src/main.tsx` 加载导航原型，负责导航方案和公共设计参照。Astra 的 [main.tsx](src/main.tsx) 加载模拟工作台，新增管理页和监控页以这套组件为起点。两个入口各有自己的依赖和锁文件，安装顺序互不影响。[开发约定速查](AI_CONTRACT.md) 汇总常用 API 与接入步骤。单独复制 Astra 时带上 `src/`、`tests/`、本层三份 Markdown 文档、两个 package 文件、`tsconfig.json`、`index.html` 及本层的 `.mjs` 脚本。无需复制依赖目录、构建产物、截图、缓存和本地环境变量。

在全新的 Astra 目录用 Node.js 22.20 和 npm 10 执行 `npm ci`、`npm run build`。浏览器检查需要本机 Edge。已有开发目录执行 `npm ci` 会重装依赖，验收独立性可直接在原目录运行 `npm run verify:clean`。该命令在 `.local/standalone-*` 新建一次性副本，禁用安装脚本，按锁文件安装，检查依赖解析、构建、工程契约、临时端口预览、双实例列表与独立组件复用。脚本关闭临时预览，保留副本供排查。

设计源仍是根目录的设计附录与导航主题。更新设计后，先在根目录核验导航主题，再在 Astra 运行 `npm run generate:measures`。脚本同步 [主题及尺寸表](src/theme) 并生成字号、间距和密度。父包名为 `frontend-foundation` 时构建逐项比对源文件，独立副本使用随附的设计快照。独立副本无法判断上游是否已有新版本。

## 工程分层

- [应用入口](src/main.tsx)装配路由和工作台。页面路径、入口模块与访问能力放在[页面清单](src/app/page-map.ts)。[工作台作用域](src/app/bootstrap/scope.ts)按工厂函数缓存数据源，工厂定义在模块顶层，首次访问页面时才创建集合。示例见[设备装配](src/app/bootstrap/devices.tsx)。
- `features/` 存放业务页面和 `showcase/` 示例。可复用的控件、组合组件、浮层、图表分别放入 `components/primitives/`、`components/patterns/`、`components/overlays/`、`components/charts/`。`layouts/` 管理框架布局，`theme/` 管理主题与尺寸，`lib/` 存放通用函数。
- `domain/` 声明能力和数据契约，`services/` 提供请求适配，`mocks/` 仅存放本地模拟实现。[依赖检查](verify-boundaries.mjs)从共享目录追踪转发导出、动态导入和本地样式引用，禁止反向引入业务、模拟实现和应用装配。

## 组件和样式边界

- 圆角遵循设计参考 §7.1。控件用 `--radius-sm`，卡片与表格容器用 `--radius-md`，弹窗、抽屉和外观预览用 `--radius-lg`，状态胶囊和分段控件用 `--radius-pill`。圆形头像保留 50%。组件库主题通过生成的 `radii` 取值。粗指针下用 `--touch-height` 扩展交互区域，图标和正文保持原字号。

- [appearance.tsx](src/theme/appearance.tsx) 管理主题、语言与尺寸，[ui.tsx](src/components/primitives/ui.tsx) 是控件入口。普通控件仍使用组件库类型，弹窗、抽屉统一遮罩和宿主。导航抽屉使用 `preset="navigation"`，全屏图表由 `PopupHost` 和 `fullscreenHost` 指向全屏容器。
- 原生按钮与输入框重置放在 `astra-reset` 层，组件库样式放在 `antd` 层，应用规则保留原有作用域。键盘焦点使用 `--color-focus-ring`。复合输入控件在可见外框显示焦点。正文使用 `text.body`，时间等次级内容使用 `text.meta`。应用尺寸沿用 rem，组件库所需的数值尺寸由主题入口按根字号换算一次。
- `Modal` 必须传入 `interaction`，只读详情用 `view`，确认用 `confirm`，等待任务用 `busy`。`Drawer` 默认是 `view`。编辑器接入 [useDraftGuard](src/components/overlays/use-draft-guard.ts)，将 `guard.interaction` 传给弹窗或抽屉。未改动时点击遮罩保留编辑器，有改动时遮罩、取消和 Escape 共用 `guard.cancel`。确认放弃时提供 `guard.resume` 和 `guard.discard`，取消确认恢复草稿，遮罩保持确认界面。表单校验通过后用 `guard.commit` 包裹同步保存动作。参考 [项目编辑](src/features/projects/project-actions.tsx) 和 [计划抽屉](src/features/projects/project-plan-page.tsx)。
- 页面通过 [PageActions](src/layouts/actions.tsx) 把按钮挂到当前外壳的工具栏。跨页分组导航使用 [sections.css](src/layouts/sections.css)，列表与分页样式随共享列表加载。共享控件需要自行引入其样式，不能依赖此前访问过另一页面。
- 独立文档的 html 标记 `data-astra-document`，应用根节点标记 `data-astra-ui`。入口重置覆盖 UI 根内和指定浮层内的元素。位于文档作用域内的根偏好选择器用 `&:root`。共享组件仍需独立类名，文档级主题变量和部分组件库样式仍会在同一文档中共享。
- 新增页面样式使用外壳提供的路径标记，例如 `:where([data-astra-page="/settings"])`。注册到 [样式检查](verify-styles.mjs) 的页面映射。跨路由或挂到 body 的弹层使用共享控件或专属类名。状态、头像和阴影配色见 [surfaces.css](src/theme/surfaces.css)，页面使用变量。动画名用 astra 前缀并放在文件顶层。
- `npm run check` 执行尺寸、[依赖边界](verify-boundaries.mjs)、样式和类型检查。检查直接导入、声明依赖、共享列表对业务模块的引用、显式样式和浮层宿主属性、内联字号与间距常量、CSS 顶层作用域和颜色来源。动态对象展开与最终 CSS 效果仍需用浏览器验证。

## 独立复用组件

独立入口参考 [模拟采购表单](tests/isolated.tsx)。加载一次 [基础样式](src/style.css)，在入口调用 `usePreferences()`，用 `<Controls state={state}>` 包裹页面，并保留上文的文档与根节点标记。日期选择器从 [ui.tsx](src/components/primitives/ui.tsx) 引入。附件、表格、表单网格和反馈控件各自加载样式，无需导入展示中心或业务页。

- [FormGrid](src/components/patterns/form-grid.tsx) 根据表单可用宽度切换单双列。`formWide` 让较宽的字段在中窄容器中跨两列。字段、选项和校验规则由调用方定义。
- [DraftModal](src/components/overlays/draft-modal.tsx) 适合工作台路由内的简单编辑。页面持有字段值，传入 `dirty`、`onClose` 和同步的 `onSave`。默认仅有改动时允许保存，可用 `canSave` 覆盖。该组件使用 React Router 的数据路由拦截器，同一编辑器只挂载一份草稿保护。
- [反馈控件](src/components/overlays/feedback-controls.tsx) 提供 `InlineError`、`EmptyState` 与 `useToast`。调用 `const [toast, holder] = useToast()` 并渲染一次 `{holder}`。异步任务保留 `const notice = toast('loading', '正在保存')`，完成时调用 `notice.finish('success', '已保存')`。已经关闭或被新消息替换时返回 `false`，旧任务不会覆盖新消息。

## 列表配色

管理列表和展示中心采用同一套配色。一个列表使用一个交互主色系，正文、次要信息和头像使用中性色。业务状态保留独立语义色。新增页面复用 [记录字段](src/components/patterns/record-fields.tsx)、[基础样式](src/style.css) 和 [颜色变量](src/theme/surfaces.css)。

| 元素 | 浅色和深色的处理 |
| --- | --- |
| 新建、选中与排序 | 保留主题提供的交互色和反馈 |
| 记录图标 | 图形区分类型，颜色用 `--record-symbol`，底色用 `--record-icon-bg`。不按行号、类别或姓名轮换装饰色 |
| 进度条 | 用 `--record-tone`，保留长度和百分比。深色下图标及进度条降低主色占比，填充与底轨对比至少 3∶1 |
| 头像与行操作 | 首字头像使用中性色。行操作在悬停或键盘聚焦时显示链接色及下划线，保留焦点轮廓 |
| 状态 | 通过 `Status` 显示状态文字和圆点。深色模式用设计附录 §3.3 的语义前景作为圆点色，文字与底色分别混入次要文字色和表面色。禁止用交互主色替换状态色 |

用 `npm.cmd run verify:visual -- record-colors` 验证两种明暗模式和六个主色下的列表颜色、进度对比和行操作。监控指标和图表继续使用独立配色。

## 列表交互

- 新页面直接使用 [RecordList](src/components/patterns/record-list.tsx)。它和展示中心的分项示例共享 `RecordToolbar`、`RecordGrid` 和 `ColumnSettings`。示例独立管理演示数据和加载状态。共享层禁止经由帮助函数或重新导出引入业务样例，`npm run check` 会给出违规的导入路径。

- 路由切换成功后，用 [useRouteOverlay](src/components/patterns/list-state.ts) 清掉上一条历史记录的弹窗、详情和列设置。编辑草稿仍由离开确认保护。跨页勾选由列表独立管理。
- 列定义只传给 `columns`。模型的 `detailKey` 指定详情入口列，默认 `name`。`defaultSort` 指定初始的 `{ key, asc }`，默认按 `updated` 降序。没有匹配的排序列时使用第一列可排序字段。没有可排序列时保留传入顺序。
- 对声明了 `sortable: true` 的列，键名与记录字段一致时，数字按数值比较，字符串按中文区域规则比较。计算列、别名列或特殊排序需传升序 `compare(a, b)`。值相同时先按更新时间降序，再按 ID 升序。详情展示按字段名引用，避免依赖数组位置。
- 按完整列定义查询。隐藏当前排序列时保留排序和页码，桌面标题旁提示排序依据，移动端排序选择器仍能切换该列。表格宽度不足以露出中间列时临时解除两侧固定，空间恢复后沿用之前的固定偏好和列宽。
- 批量更换负责人或分组时，仅更新实际发生变化的行及其时间戳。无变化时不写入，操作完成后清除本次选择。

## 页面加载与恢复

侧栏对比仅在打开时加载。展示中心开启时，编辑者可用 `#/settings?compare=sidebar` 进入评审窗口，设置页不再展示对比按钮。[对比窗口](src/layouts/sidebar-comparison.tsx)自带专用样式，关闭展示中心后构建会移除这组资源。检查加载成本时同时记录首屏的所有脚本和样式、请求数及压缩体积。

[loadPage](src/app/router/page-loader.tsx) 按需导入页面。项目和成员共享列表代码，项目编辑表单在打开弹窗时载入。脚本或样式加载失败时，当前区域可以重新加载资源。[错误边界](src/app/router/errors.tsx)允许重试渲染或从侧栏离开。两种恢复方式都保留工作台内已保存的模拟记录。重试会重新挂载页面，未保存的局部草稿可能丢失。工作台本身异常时提供整页刷新，刷新会重置模拟记录。事件回调和异步请求仍需调用方处理异常。

[Vite 配置](vite.config.mjs)从构建结果和页面清单生成首屏资源列表。显式链接优先，根路径按应用名称读取启动偏好和最近页面。提前请求的资源使用构建 `base` 和当前角色可访问的入口。HTML 在主脚本执行前先设置浅色或深色底色。独立复制时保留此配置，修改分块后用 `verify:clean` 检查冷启动与重试。

构建保留原生 CSS 嵌套，避免每条规则展开同一组浮层选择器。CSS 目标为 Chromium 120、Safari 17.2、Firefox 121 及以上。项目脚本通过本机 Edge 验收，兼容其他浏览器及较旧 WebView 需单独实测。打包仅过滤第三方依赖中针对 React Server Components 的 `use client` 指令提示，保留其他告警和默认包体阈值。

## 配置与身份

环境变量在启动开发服务或构建时读取，修改后需要重新启动或重新构建。前端配置只放可以公开的值。数据来源固定为本地模拟，页面始终带模拟标识。

| 变量 | 默认值 | 作用 |
| --- | --- | --- |
| `VITE_APP_NAME` | 栖云工作台 | 侧栏名称、浏览器标题与偏好归属。空白值回退到默认名称 |
| `VITE_DEMO_ROLE` | `editor` | 可选 `viewer`。未设置时采用默认值，传入无法识别的值时只读 |
| `VITE_SHOW_GALLERY` | 开启 | 字符串 `false` 使构建移除展示中心和侧栏对比入口。只读身份也无法通过链接打开对比 |

[app/config.ts](src/app/config.ts) 解析名称和模拟身份。[main.tsx](src/main.tsx) 把展示开关放在动态导入处，便于构建工具移除未使用的分支。隐藏菜单与从构建包移除资源分别验证。

| 模拟功能 | editor | viewer |
| --- | --- | --- |
| 浏览项目、计划、运行监控 | 可用 | 可用 |
| 查看设备和负责人 | 可用 | 可用 |
| 更换设备负责人 | 可用 | 关闭 |
| 新建、编辑、删除、批量修改及勾选完成 | 可用 | 关闭 |
| 成员管理 | 可用 | 关闭 |
| 组件展示中心 | 受构建开关控制 | 关闭 |
| 个人外观、列设置、图表偏好 | 可用 | 可用 |

能力名称与角色映射集中在 [domain/access.ts](src/domain/access.ts)。页面注册表使用能力名。菜单与路由从同一份过滤结果生成，未注册的地址回到首个可访问页面。组件接收 `canEdit` 等布尔值或回调，不自行读取角色。模拟集合的写入方法也会检查写入能力。角色只用于演示前端行为，正式系统仍需在服务端校验身份和每一次数据访问。

## 本地偏好与附件

- [偏好键](src/app/preference-key.ts)按去掉首尾空格的应用名称区分同源应用。默认名称沿用旧键，其他名称使用独立的外观、列、图表和侧栏试用键。同名应用共享偏好，改名后原值留在原名称下。此机制只区分偏好，不能用于权限控制。
- 设置页分为主题与颜色、布局与导航、视觉效果、通用偏好。用 `#/settings?section=layout` 或 `#/settings?section=general` 直达布局或通用偏好。每组独立重置，恢复全部设置保留表格列和图表偏好。减少动效与减少透明效果独立保存，系统要求减少时优先生效。高对比及强制颜色模式也关闭侧栏透明效果。
- 仅根路由按启动偏好跳转。[路由入口](src/main.tsx)从当前角色可见的非开发页面生成选项。指定页面或最近页面不可用时回到系统首页。启用“上次访问的页面”后才在浏览器保存业务路径，忽略查询参数、设置页和展示中心。关闭该选项会移除保存的路径。
- 管理列表优先采用链接中有效的 `size`，其次使用个人默认条数，最后回退到 20。可选条数集中在 [list-query.ts](src/components/patterns/list-query.ts)。临时调整只影响当前列表链接，重置列表恢复个人默认值，组件展示中心的分页示例保持独立。
- [附件](src/components/patterns/attachments.tsx)仅在当前页面内存中使用。通过 `formats` 选择 PDF、PNG、JPG 的非空子集，JPG 包含 JPEG。默认允许全部三类，每个文件最多 `maxMB={5}`，共 `limit={3}` 个。超限或扩展名不符的文件不加入列表。已加入的文件另验文件头，图片还需解码，失败时提示并保留条目。PDF 仅检查文件头，内嵌显示依赖浏览器。接入业务前需明确失败文件的提交策略、读取权限和服务端校验。

## 增加一个管理页

从 [设备管理](src/features/devices/devices.tsx) 和 [模拟设备](src/mocks/devices.ts) 开始。名称、编号、头像和时间从 [record-fields.tsx](src/components/patterns/record-fields.tsx) 引入。无批量功能时可省略 `batchActions` 与 `onBatch`。需要直达详情时，在 `RecordList` 指定独立查询参数名，例如 `detailParam="device"`，地址为 `#/devices?device=DEV-001`。详情按稳定编号从可见权限范围内的完整集合读取，直接访问后关闭只移除该参数。普通列表打开详情后可用浏览器后退恢复筛选和分页。未指定该参数的列表沿用临时抽屉。

1. 定义实体、稳定 ID、状态映射、查询和编辑字段。对照 [data.tsx](src/features/projects/data.tsx) 中项目与成员的差异。状态规则、可用动作和可见字段需要业务依据。
2. 在应用装配处创建数据源，将稳定引用传给页面。全量本地列表使用 [LocalCollection](src/domain/repositories.ts)，页面通过 `useSyncExternalStore` 订阅。模拟集合在初始化和替换时复制并冻结嵌套数据，成功刷新时发布新的数组。编辑期间保存表单草稿，校验通过后以新数组调用 `replace`。记录使用普通对象、数组、基本值或不可变文件内容。计划把截止日期存成 YYYY-MM-DD，附件编号、名称和 File 分开保留。日期控件和上传组件使用单独的可编辑副本。
3. 使用 [RecordList](src/components/patterns/record-list.tsx) 组合表格、工具栏、详情和分页。按 [ListModel](src/components/patterns/list-model.ts) 声明名称、计量单位、状态和搜索字段，行提供稳定的 `id`、`name`、`status` 与 `updated` 时间戳。排序和详情入口见[列表交互](#列表交互)。各表使用独立的 `preferenceKey`。同屏两张独立列表还需要各自的路由查询上下文，参见 [设备列表测试](tests/reuse.tsx)。业务操作和权限接入可参考 [项目与成员](src/features/projects/list.tsx)。
4. 在[页面清单](src/app/page-map.ts)登记路径、能力和相对 `src/` 的入口模块名，省略 `.tsx`。在 [main.tsx](src/main.tsx) 引用清单并注册同一模块的动态导入、菜单标题和图标。详情链接保留来源查询，参考 [projectUrl](src/features/projects/project-plans.ts)。长表单使用 [FormGrid](src/components/patterns/form-grid.tsx)，维护取消、返回和未保存确认。仅项目计划复用 [PlanFields](src/features/projects/plan-fields.tsx)，由调用方传入负责人选项 `owners`。
5. 同时验证可编辑和只读路径，覆盖直接访问、返回、刷新、空结果及窄屏。页面只组合已定义的组件预设。缺少映射时走设计规范 §14.3 的例外流程。

## 增加监控指标

[指标卡](src/components/charts/metric-card.tsx)、[趋势面板](src/components/charts/resource-trend.tsx)、[坐标轴设置](src/components/charts/chart-settings.tsx)和[导出](src/components/charts/chart-export.ts)共用[指标与采样约定](src/components/charts/chart-model.ts)。按独立组件约定挂载主题。完整面板的设置弹窗使用数据路由保护未保存的修改，独立使用时可参考[内存路由示例](tests/isolated.tsx)。单独绘图可直接使用 [TimeSeriesChart](src/components/charts/time-series.tsx)。

```tsx
const latency: ChartDefinition = {
  title: '请求延迟趋势', filename: '模拟请求延迟', source: '模拟数据',
  periods: [15], initialSpan: 15,
  axis: { name: '请求延迟', unit: 'ms', precision: 1, domain: [0, 500] },
  series: [{ id: 'p95', name: 'P95', color: 0 }],
}

function Latency({ windows }: { windows: Record<number, Samples> }) {
  const controls = useTrendView(latency, 'service-latency')
  return <TrendPanel controls={controls} windows={windows} />
}
```

- `periods` 以分钟为单位。`windows[15]` 提供该时段的 `{ times, values: { p95: [...] } }`。`times` 是严格递增的毫秒时间戳，各序列与时间数组等长。多系列按稳定 ID 匹配，线色和虚实组合须能区分。图表偏好键在同一应用内唯一，省略键只保留当前实例的设置。业务含义或单位改变时使用新键。资源监控通过 `legacyOrder` 兼容旧版按 CPU、内存排列的偏好。
- 同一面板共用一根纵轴。单位不同的指标分别展示。`domain` 指定初始范围，`limits` 可选，用于限定自定义和自适应范围。`precision` 指定显示小数位，单位留空适用于训练损失。百分比按百分点传入，资源使用率保留一位小数。示例见[资源定义](src/features/monitoring/monitor-data.ts)与[多种指标](src/mocks/trend-examples.ts)。
- 采样值用有限数或 `null`。零值正常绘制。缺失处断线，明细显示缺失，CSV 留空。时间为空显示空状态，单点居中，不等间隔按时间差绘制。CSV 仅导出所选系列，保留原始精度与各采样时刻的 UTC 偏移。纵轴缩放仅影响绘图，PNG 与 SVG 使用浅色调色板。
- 新增概览指标直接给 `MetricCard` 传递标题、图标、纵轴定义、颜色与数值。资源页的指标与曲线共享同一快照和线色。仅在卡片呈现的指标无需注册到趋势面板。
- [监控仓库](src/domain/repositories.ts)的 `initial()` 提供首份快照，`read(signal)` 返回包含 `now` 的完整新快照。资源页同时接收各时段的序列和节点状态，详见[资源快照](src/domain/resources.ts)与[模拟实现](src/mocks/monitor.ts)。[刷新逻辑](src/components/charts/use-snapshot.ts)跳过繁忙轮询，手动刷新取代在途请求，停止自动刷新只取消自动请求，离开页面取消全部在途请求。过期响应不写入，失败保留上次成功快照并暂停轮询。
- 运行 `npm.cmd run verify:workspace -- isolated reuse` 复查单点、缺失、带负值的范围和慢刷新。运行 `npm.cmd run verify:components -- charts` 检查不同单位、偏好兼容、全屏、触摸及文件导出。

## 请求接口

[createHttpClient](src/services/http.ts) 接收遵守 AbortSignal 的传输函数、超时时间和可选的未授权回调。现有界面只注入 [本地模拟实现](src/mocks/repositories.ts)。HTTP 客户端可以通过以下示例独立测试，不会发出网络请求。

```ts
import { createHttpClient } from './services/http'

const request = createHttpClient({
  transport: async () => Response.json({ total: 24 }),
  timeoutMs: 3000,
})
const total = await request('/example', (raw) => {
  if (!raw || typeof raw !== 'object' || !('total' in raw) || typeof raw.total !== 'number') {
    throw new Error('无效的数量')
  }
  return raw.total
})
```

- 请求参数使用 RequestInit。调用方可通过 signal 取消。超时和取消会结束调用方的等待，传输函数仍需响应信号才能释放底层资源。已发出的写入可能已被处理，勿据此自动重发。
- 成功时由业务适配器解码 JSON，空响应传给解码器的值为 undefined。取消和超时分别返回 cancelled 和 timeout。传输失败、响应体读取中断归为 network，已收到响应时保留状态码。格式或解码失败归为 invalid-response。非成功响应归为 http。401 通知回调自身失败不改变请求结果，回调如需记录异常应自行处理。
- 请求层不弹提示、不跳转。页面处理加载、重试和错误展示，取消请求不显示失败消息。
- 未来接入真实后端时先明确授权、数据契约与分页模式。[QueryRepository](src/domain/repositories.ts) 约定 `query(params, signal)` 接收关键词、筛选、排序字段和方向、从 1 开始的页码和每页条数，返回 `rows`、筛选后 `total`、实际 `page` 与 `size`。当前 `RecordList` 使用全量本地集合，接入分页接口时需要单独处理首屏加载、失败、取消和单项写入，禁止对已分页数据再次本地分页或全量替换。接口失败不得回退到模拟成功。

## 最小验证

在 astra 目录使用 Node.js 22.20 或兼容版本。快速组只需要 Node 和已安装的依赖，其余浏览器检查使用本机 Edge。分组命令无需手动开启预览。

| 改动 | 对应命令 |
| --- | --- |
| 类型、设计、依赖、样式、ESLint、Prettier、Vitest | `npm.cmd run verify:quick` |
| 独立检查代码和格式 | `npm.cmd run lint`、`npm.cmd run format:check` |
| 纯逻辑与开发约定检查 | `npm.cmd test` |
| 浅色与深色无障碍扫描 | `npm.cmd run verify:visual -- axe` |
| 编辑和只读工作台、首轮回归、双实例列表、慢刷新 | `npm.cmd run verify:workspace` |
| 独立表单、附件、日期、表格和消息（已包含在工作台组） | `npm.cmd run verify:workspace -- isolated` |
| 展示中心、反馈、表格、表单、导航、图表、列表和计划 | `npm.cmd run verify:components` |
| 页面回访、加载重试、三档密度、布局偏好、侧栏与多尺寸截图 | `npm.cmd run verify:visual` |
| 单独复查键盘焦点、根字号放大、遮罩与草稿恢复（已包含在视觉组） | `npm.cmd run verify:visual -- accessibility` |
| 顺序运行以上四组 | `npm.cmd run verify:all` |
| 复查历史导航、隐藏排序、固定列、批量统计、圆角和触控 | `npm.cmd run verify:visual -- candidate` |
| 仅复查视觉组中的预览与偏好 | `npm.cmd run verify:visual -- preview preferences` |
| 单独做干净目录安装、构建和预览 | `npm.cmd run verify:clean` |
| 更新当前目录的 dist | `npm.cmd run build` |

[ESLint](eslint.config.mjs) 检查 Hooks 调用顺序、重复导入、未使用的脚本变量和异常控制流等问题。TypeScript 继续检查类型与未使用的源码变量。[Prettier](prettier.config.mjs) 检查手写 TS、TSX、测试和本层 MJS，修复单个文件可用 `npx --no-install prettier --write 文件路径`。生成文件由尺寸检查核对，CSS 仍走样式检查。

[Vitest](vitest.config.mjs) 在 Node 中运行 `tests/**/*.test.{ts,tsx,mjs}`。排序、边界值、权限、取消和持久化数据迁移优先放在这里。需要真实 DOM 的键盘、弹窗、路由与布局测试保留在 Playwright。新增用例不要依赖其他分组的运行顺序。

[axe-core 扫描](verify-axe.mjs) 运行 WCAG 2.0、2.1 的 A/AA 标签、2.2 AA 和最佳实践。违规使视觉组失败，`visual/axe/axe.json` 按场景记录规则和选择器。`incomplete` 是待人工复核项，尤其是渐变背景文字。自动结果不能替代键盘、缩放、读屏及人工验收。

[分组脚本](verify-suite.mjs) 为每轮生成 `.local/verify-*/report.json`，记录所选项目、各项耗时、状态和日志路径。快速组失败会阻止后续组运行。工作台组使用独立内存构建，构建文件名见各自日志。组件和视觉组使用应用默认配置，忽略本机 VITE 配置，在独立目录构建，通过临时回环端口逐文件比对响应并记录 SHA-256。脚本退出后关闭临时预览，保留本轮产物。

单组命令可在 `--` 后指定报告中的检查名，带空格的名称需要引号，例如 `npm.cmd run verify:components -- "feedback --touch"`。直接执行单个旧版页面脚本仍可能依赖 5186，截图写入 `.local/manual-*`。这些截图和分组截图都是可重建的测试输出。历史截图和人工评审基准单独保留，不能依据最新测试自动替换。视觉组检查布局和交互，截图供人工比较。

报告中的 `inputs` 记录源码、测试、脚本、锁文件与构建配置各自的 SHA-256，`sourceHash` 汇总按相对路径排序的清单。开始和结束时清单不一致会使本轮失败。比对运行结果时同时核对 `unchanged`、检查项和 `assets`。开发约定速查参与单测并纳入指纹。其余说明文档、安装目录和本机环境不计入源码指纹。

交给 AI 增加页面时，可使用 [AI 使用说明](AI_USAGE.md) 中的任务模板。
