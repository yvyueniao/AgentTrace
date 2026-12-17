# 前端基础框架：项目架构与设计系统方案

设计依据：[DESIGN.md](DESIGN.md) 与 [DESIGN_REFERENCE.md](DESIGN_REFERENCE.md) v1.2。本文说明建议采用的架构、依赖和实施边界；当前采用状态、实际进展与验证结果只维护在 [HANDOFF.md](HANDOFF.md)。

查阅入口：[完整目录与依赖](#2-层次依赖与目录) · [页面/模块私有代码](#11-一个业务模块怎样组织) · [类型/API/函数](#12-类型api函数和副作用如何分开) · [路由归属](#13-路由导航权限与布局归属) · [测试与工具](#14-测试文件样本和工具的归属) · [依赖白名单](#16-可执行的依赖白名单与演进门槛)。

## 1. 目标与取舍

面向包含多业务模块、列表/详情/编辑等多个页面、权限、API、测试和维护工具的完整项目设计目录与边界；首轮只按需创建实际文件，完成“主题与组件样本 → 管理页 → 监控页”的验证。完整架构不等于提前实现所有能力。

目标是：一个业务变化主要在其模块内完成；一个页面的私有代码可以随该页面一起修改或删除；新增同类页面时主要填写业务字段、数据和动作。视觉、平台与业务公共能力分别有明确所有者，不能只有漂亮目录而没有依赖约束。

建议采用 **Ant Design 基础控件＋少量项目封装、CSS 变量、React 自带状态能力、SVG 趋势图**。保持单项目、单依赖锁文件。公共能力先在两个场景中验证，再判断是否需要独立包和版本分发。

不建设组件发布平台、微前端、运行时插件系统、通用低代码表单或自动页面生成器。首轮数据为本地模拟数据，不接真实系统。用户批准架构与用户授权开始实施分别记录，写出方案不表示已经安装依赖或完成兼容验收。

## 2. 层次、依赖与目录

```mermaid
flowchart TD
  A[app：启动、路由、依赖组装] --> B[features：完整业务模块与页面]
  A --> M[mocks：模拟实现]
  A --> C[layouts：共享骨架]
  B --> C
  B --> D[components：无业务通用UI]
  B --> E[domain：按需提取的业务公共契约]
  B --> S[services：平台与传输]
  E --> S
  C --> D
  D --> T[theme：视觉规则]
  T --> S
  S --> L[lib：无业务纯工具]
  M -.仅实现公开契约.-> B
```

箭头表示允许的主要代码依赖，不是业务数据流；Mock 的虚线只表示实现公开 Repository 类型。完整白名单以第 16 节为准。feature 只依赖 Repository 契约，具体模拟实现由 app 注入。

| 层 | 负责 | 不负责 |
|---|---|---|
| theme | 类型化参数、语义解析、生成产物、外观偏好/迁移、系统偏好 | 业务状态名、项目数据、表格字段 |
| components | 基础组件、表单/表格组合、格式展示组件、统一浮层和反馈 | 查询业务接口、猜测状态语义、全局路由；纯格式函数归 lib |
| layouts | 应用导航、页头、侧栏、PageShell、响应式结构 | 页面业务逻辑、另定义组件主题 |
| features | 字段与状态映射、查询条件、业务动作、数据契约、页面内容 | 直接改 token、引用组件库私有类、重做公共控件 |
| app | 组装 Provider、集中路由、导航配置、注入数据实现 | 持有所有业务状态或成为大型公共工具文件 |
| domain | 两个以上模块确需共享的稳定实体、权限/会话契约及公共能力 | 业务页面、弹窗开关、路由跳转、把一切类型集中保存 |
| services | HTTP、存储、环境适配等有 I/O 的基础设施 | 活动规则、用户角色判断、成功 toast、直接导入业务 store |
| lib | 无业务语义、无 I/O 的纯工具 | 学号规则、报名窗口、页面字段转换、随手收纳 helpers |

完整目标目录如下。页面全部归业务模块，不再平行维护根 pages 与 features 两棵业务目录；具体模块组织见第 11 节。保留 v1.2 规定的 theme/组件/布局职责，按需增加平台与业务公共层。

```text
public/                 必须固定URL的静态资源，不放业务配置或测试数据
docs/adr/               稳定技术决策及兼容说明，不复制HANDOFF当前状态
.github/workflows/      调用统一质量脚本的CI配置，不在此重写规则
scripts/                生成、检查、构建/发布辅助等 Node 工具，不承载应用功能
tests/
  setup/                Vitest/DOM初始化，测试配置专用
  support/              renderWithProviders、工厂、假transport等测试公共工具
  integration/          跨模块/应用组装集成测试
  e2e/                  Playwright用户旅程
  architecture/         依赖规则测试与反例样本
src/
  app/
    bootstrap/          读取配置、注入Repository、安装并清理平台回调
    providers/          组合主题、会话、浮层；不增加项目实体快照Provider
    router/             Router实例、路由装配、守卫、错误/加载边界
    config/             经过校验的客户端环境与运行配置
    navigation/         从路由元数据派生菜单，不另存权限/路径副本
  theme/
    tokens.ts          唯一可编辑参数与语义/预设元数据源
    resolve.ts         纯函数：外观选择 → 已解析语义 token
    ThemeProvider.tsx  偏好、系统监听、首屏外观应用
    adapters/          Ant Design 主题、rem/可访问修正适配
  components/
    primitives/        Button、TextField、SelectField、StatusBadge 等
    patterns/          DataTable、FormLayout、TableToolbar 等无业务组合
    overlays/          OverlayProvider、Modal、Drawer、Toast
    charts/            TimeSeriesChart、视图与导出工具
    index.ts           精选公共组件；大型组件另设公开子入口
  layouts/             AppShell、PageShell、导航与设置布局
  domain/              按需提取的跨模块业务公共能力；未出现真实共享不创建
  features/
    projects/          业务模块示例，内部拥有页面/组件/API/模型/测试
    monitoring/        监控页面、指标与数据契约
    settings/          组合主题设置；不另保存一份主题状态
    showcase/          内部主题/组件样本，非独立平台
  services/
    http/              通用fetch client、错误、取消；不直接读取业务会话
    storage/           安全读写和版本化存储适配
    backend/           确有共享时放当前后端协议编解码，不放业务领域规则
  lib/
    formatting/        数值/日期/空值格式器及参数化默认策略
    collections/       确实复用的纯集合运算，按需创建
  mocks/               本地模拟Repository；测试专用fixture不放这里
  assets/              应用共同使用且经构建处理的资源
  types/               仅环境/第三方声明扩展.d.ts，不放业务实体或DTO
  styles/              layers.css声明顺序、全局基础与生成 CSS
vite.config.ts          根工程配置
vitest.config.ts        单元/组件/集成测试配置
playwright.config.ts    E2E配置
.dependency-cruiser.cjs 模块边界配置，随业务模块引入时启用
.env.example            客户端配置项说明与无敏感占位值
.local/                 忽略的报告/截图/生成中间产物
dist/                   忽略的构建产物
```

单元/组件测试就近放在对应源码旁，因此上面的 tests 目录不收拢所有测试。纯函数不再放在 components/formatting；界面代码与无界面工具分开。全局 styles 不能集中加载各业务页CSS。类型、API、函数和测试的具体归属由第 11–15 节规定。

## 3. 组件与工具选型

以下是单一推荐组合，不同时维护多套 UI 库。

| 能力 | 选型 | 项目约束 |
|---|---|---|
| 应用工程 | 保留 React + TypeScript + Vite | 不为设计系统重建工程或更换框架 |
| 按钮、输入、选择、复选、分页 | Ant Design 6 的稳定版本 | 经 primitives 入口使用，主题及状态由适配器统一映射 |
| 表单、表格 | Ant Design Form / Table | 薄封装 FormLayout / DataTable；业务负责字段、数据与校验，不做配置驱动引擎 |
| Modal / Drawer / 菜单 / tooltip | Ant Design，同一 OverlayProvider 管理 | 整项目采用组件库浮层路径，不混用原生 showModal |
| Toast / InlineError / 空状态 | 小型项目组件 | 复用基础视觉与浮层宿主，直接满足暂停计时、持久提示和语义要求 |
| Card / 指标 / PageShell / 导航 | 小型项目组件 | 使用生成的语义 CSS 变量；尺寸来自预设，不模仿组件库默认风格 |
| 业务图标 | lucide-react | 统一 Icon 入口；导航与常用公开插槽遵守 v1.2，不逐页画新图标 |
| 趋势图 | 项目内单一 SVG TimeSeriesChart | 首轮只支持已要求的趋势图、范围、放大/全屏和导出；不造通用图表引擎 |
| 状态 | useState / useReducer / Context | 普通状态局部化，共享状态按职责建立 Provider |
| 路由 | React Router Data 模式，静态预览使用 createHashRouter | 从首轮使用成熟路由能力；路由实例/守卫在 app，业务路由声明随模块；不先写手工hash路由再迁移 |
| 样式 | CSS 变量＋CSS Modules | 首轮不增加 Tailwind；现有页面 CSS 在迁移对应场景时替换，不一次性全量重写 |
| 数据/请求 | Repository 契约＋本地模拟实现；后续原生 fetch | 不先增加请求缓存库、真实后端或全局业务 store |
| 验证 | Vitest＋Testing Library负责TS逻辑/组件；Playwright负责真实浏览器/E2E；保留Node数值核验脚本 | 测试按所有者就近放置，跨模块测试集中，工具各自收集不同测试范围 |
| 依赖边界 | dependency-cruiser＋ESLint厂商导入限制 | 使用现成解析/依赖图能力，项目只维护规则、运行包装和反例；不自研模块解析器 |

Ant Design 官方提供全局/组件 token 与动态主题能力，适合统一管理控件外观；项目适配器负责把这些能力限制在 v1.2 允许的规则内，而非接受组件库全部默认输出。[主题机制](https://ant.design/docs/react/customize-theme/)

业务页面禁止直接 `import ... from 'antd'`，也不直接使用 `@ant-design/cssinjs`；厂商导入仅允许实际需要的公共控件/浮层封装与集中主题适配入口，按文件路径登记。公开封装只固定视觉角色、合法预设、可访问名称、状态、浮层宿主，允许类型化的业务值、事件和内容插槽；不透传任意 `theme/styles/getContainer` 等逃生口。不为组件库每个参数重做别名，未使用组件不提前封装。

版本在开始实施时核对当前 React/Node/Vite 兼容性并锁定；本方案没有把在线文档中的版本号当作已经安装的依赖。Ant Design 内部提示图标在可配置公开插槽中统一替换，不能为改所有内部图形而改私有 DOM。

## 4. Token 唯一来源与主题运行时

### 4.1 参数链路

实施前：附录是数值唯一权威。开始参数化时，在同一批变更完成：

1. 从已采用 v1.2 初始化纯数据 `theme/tokens.ts`，包含基础档位、语义映射、组件预设及用途元数据；不重新手选色值。
2. `resolveTheme(preferences, environment)` 只计算已定义映射，产生只读语义对象。系统强制颜色、减少透明/动效及粗指针等优先级来自 v1.2。
3. 从同一源生成 CSS 变量、主题数值表和 Ant Design 适配输入。附录的生成区域带清晰边界；规则说明保留人工维护。
4. 检查重新生成结果无差异、数值与用途完整、原有对比度验证继续通过，然后在 HANDOFF 登记权威切换完成。

生成脚本使用现有 TypeScript 编译器将纯数据源编译到忽略目录，再由 Node 输出结果；不为了参数生成额外引入执行框架。先以本地统一命令重新生成并检查工作树差异，接入CI后调用同一命令，陈旧产物必须失败。生成结果不能自行批准新的设计参数。

现有 `verify-design.mjs` 在文档阶段继续读取附录；权威切换后改为验证 token 源并检查生成表一致性，不能长期只检查文档、放任运行时代码漂移。

### 4.2 运行时与适配

- ThemeProvider 只有一份有效偏好；Settings 通过命令修改它。持久化、迁移和系统事件清理由此统一负责，业务页不得各自读写主题存储。
- 页面首次绘制前应用已校验的模式与语义变量，避免先亮后暗。静态页可使用从同源生成的最小初始化产物；不手写第二套默认值/迁移规则。
- CSS 变量作用在应用根及浮层可继承的层级；页面只能消费角色与预设，不能改 root。
- Ant Design 的 ConfigProvider 由一个适配器集中配置：中文、颜色角色、密度、圆角、字体、组件间距、焦点、motion 和浮层容器。禁用其默认 wave、mask blur 等规范未允许的效果。
- 显式映射 normal/hover/active、onAccent、link、danger 和各组件 token；不假设 darkAlgorithm/compactAlgorithm 的结果恰好等于 v1.2。仅传 colorPrimary 不算完成主题适配。
- 样式层叠、焦点与单位策略固定采用§4.3–4.4；阶段2必须给出实际通过/失败结论，不以“已配置转换器”替代结果。

### 4.3 CSS 层叠顺序与覆盖权限

入口最先同步加载 `styles/layers.css`，在任何组件样式和懒加载CSS出现前声明唯一顺序：

```css
@layer reset, theme, antd, components, layouts, features, a11y;
```

- reset含项目reset与所需的Ant Design reset，通过CSS `@import ... layer(reset)`加载；禁止在main另行无层导入同一reset。theme放生成变量及基础文字规则，组件/布局/页面CSS Modules分别包在对应命名layer中。CSS Modules只隔离名称，不自动提供layer。
- Ant Design使用 `StyleProvider layer`，其内部包 `ConfigProvider`；首轮使用运行时主题路径，不同时引入zeroRuntime静态样式。新增第三方CSS先明确归层，不能留下无层覆盖规则。
- components中的集中主题适配可以覆盖antd层；layouts/features只控制自身容器与业务内容，不因层顺序较高就取得改写公共控件的权限。禁止页面 `:global(.ant-*)`、组件私有class、选择器堆叠和 `!important` 压库样式。
- a11y仅由共享适配器维护焦点、强制颜色等修正，页面不可写入。常规无层规则会压过已分层规则，故项目CSS不得绕开layer；层叠规则不能替代所有权规则。
- 阶段2核对开发/HMR与生产构建、不同页面先后加载、懒加载回访、模态portal及主题切换，计算样式一致；不能依赖某次style标签恰好后插入。CSS生成检查随样式适配建立，工具启用节奏见第16节。

Ant Design官方支持StyleProvider分层与reset归层；CSS层叠的实际优先级以浏览器规则为依据。[Ant Design样式兼容](https://ant.design/docs/react/compatible-style/) · [CSS @layer](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@layer)

### 4.4 焦点与 rem 的明确适配策略

- 适配器统一实现 `:focus-visible`：引用v1.2独立焦点色，2px实色外环＋2px承载表面隔离带；不能把默认controlOutline光晕或边框变色当成完成。不全局清除outline后等待页面补救。
- 优先通过公开语义插槽/项目包装根绑定真实焦点；复合组件可用明确的键盘焦点状态映射，不把普通鼠标focus-within一律变成焦点环。Select的搜索输入/触发器、DatePicker的输入与日历按钮、Table排序头/选择框、Pagination页码/跳页/页大小选择逐项核对；DatePicker未被业务使用时只做兼容探针，不提前建设完整业务封装。
- 每个焦点目标检查键盘顺序、环与隔离带、裁切、错误态/选中态共存、深浅色和forced-colors。无法经稳定公开能力满足时记录阻断与替代建议，不能转交页面修改厂商私有DOM。
- 根字号保持浏览器默认比例（如100%）；主题源按v1.2的16px参考基准换算rem，Ant Design采用官方px2remTransformer、rootValue取该基准、mediaQuery关闭。字体/空间及随文字增长的控件几何必须跟随根字号；页面不再重复转换。断点仍消费统一断点预设。
- 转换器不是所有输出的保证：阶段2检查CSS变量、内联尺寸、弹层定位/宽度和复合控件；漏转项只能在集中适配器通过公开能力修正。边框/描线以及焦点2px外环与2px隔离带使用规范允许的CSS px，不能被批量转换误伤；不靠转换器对小数值的隐含阈值保证。
- 阶段2留存单位决策表：各样本的默认值、增大浏览器默认字号后的计算值、200%文字缩放与页面缩放结果、px保留项和结论。文字/空间按比例增长且无裁切/遮挡才可通过；不把根字号改成固定16px来制造通过。完整复合焦点清单在阶段3补齐后才允许业务迁移。

官方提供px2remTransformer；上述焦点与单位保留规则是本项目适配要求，需要实际样本验证。[rem转换](https://ant.design/docs/react/compatible-style/#rem-adaptation)

## 5. 浮层：统一采用组件库路径

v1.2 附录 §7.3 允许在采用组件库时统一选择替代浮层实现。本方案选 Ant Design Modal/Drawer 体系，不修改 v1.2 的无障碍、层级和宿主要求，也不保留一套原生 dialog 与之并行。

| 场景 | 宿主与行为 |
|---|---|
| 普通页面 | AppShell 旁的应用 OverlayHost；与 AppShell 处于同一主题/Provider 树 |
| Modal / Drawer | 弹窗内容中的 OverlayScope；下拉、tooltip、toast 归当前有效作用域，不能被滚动 body 裁切或落在失活背景 |
| 中/小屏导航 | 复用 Drawer 与遮罩逻辑，先关导航再开业务模态 |
| 图表原生全屏 | ChartFullscreenRoot 同时包含图表和 OverlayHost，相关浮层位于 fullscreenElement 内；失败保留放大视图 |

- 同时最多一个阻塞业务模态，带遮罩Drawer也计入。选择固定的“当前容器内部切换”方案：详情Drawer内编辑切到edit视图，删除/放弃切到confirm视图；不再叠Modal。confirm有明确操作对象、后果、取消与确认，仍位于同一有名称的dialog中。
- 进入内部编辑/确认时移动焦点到新视图合适入口并更新标题；取消先回原视图与触发焦点，保留草稿/原详情位置。关闭按钮、Escape、遮罩统一交给当前dirty/确认状态处理；最终关闭才返回外部触发入口。菜单/tooltip不计阻塞模态，导航Drawer与业务模态也不叠开。
- OverlayProvider 统一生命周期、宿主注册、背景滚动锁与 AppShell inert；应用 OverlayHost 是 AppShell 的兄弟，不能被一起 inert。滚动锁作用于真实主滚动区，不能只锁 body 却放任独立 Content 滚动。局部浮层仍保留在模态可访问范围内；关闭先清理局部浮层、释放 inert/滚动锁，再返回触发焦点，取消动画时也完成相同清理。
- Ant Design Modal 的 `getContainer`、下拉的 `getPopupContainer` 只由此层设置。宿主必须稳定，不能每次渲染创建新 DOM；没有 triggerNode 时返回当前有效作用域，不能无条件取 parentNode。
- 在适配器中显式启用/核对焦点限制与返回、Escape/遮罩关闭策略、遮罩无 blur、禁用动效时的完成清理。不能因组件库有默认行为就宣称全部无障碍要求已满足。
- 不使用脱离上下文的静态 `Modal.confirm` / `message.*`；页面独立确认使用受控Modal，已在Drawer/Modal内的确认切换当前容器状态。Toast用统一组件，不再加入Ant Design App的另一套message/notification宿主。
- Toast只有一个会话级队列和一个持久播报实例（live region），消息有稳定ID及已播报记录。切换页面、打开/关闭模态或全屏只改变有效显示宿主，不重建队列、重置计时或重新入队；toast视觉项不再各自带role=alert/live，避免双播。
- live region必须处于当前可访问作用域，不能固定在被inert或被aria-modal排除的背景。作用域管理器保留同一DOM节点身份，必要时将其移动到有效OverlayScope，不因切换portal容器而让React卸载/重建播报节点；移动时暂停播报并清空旧播报文本，恢复后只处理尚未播报的新消息，不重放历史。视觉toast可迁位，剩余时长/暂停状态/恢复入口保留。
- toast可关闭/可操作入口随视觉项进入当前可访问作用域；关闭模态后的剩余提示不丢失且不重复播报。节点身份、ID去重是实现措施，实际是否双播/漏播需在目标浏览器＋读屏组合验收，DOM断言不能替代读屏验证。
- 应用内图表全屏使用浏览器 Fullscreen API；业务 Modal 不调用 showModal。未来新增必须进入 top layer 的能力时，先评审宿主策略，不能靠加大 z-index 修补。

API 依据：官方 Modal 支持容器、焦点和内容渲染配置，Select 支持 popup 容器；ConfigProvider 文档同时提示 triggerNode 缺失和静态 API 上下文问题。[Modal](https://ant.design/components/modal/) · [Select](https://ant.design/components/select/) · [ConfigProvider](https://ant.design/components/config-provider/)

## 6. 状态归属与生命周期

| 状态 | 所有者 | 持久化/生命周期 | 禁止事项 |
|---|---|---|---|
| 外观偏好与已解析模式 | ThemeProvider | 本应用版本化存储；系统偏好变化即时重算 | 组件各存一份主题 |
| 侧栏桌面收起偏好 | AppShell 的布局 reducer | 本应用布局偏好；中小屏临时展开不保存为桌面状态 | 把临时抽屉状态永久化 |
| 当前路由 | app/router 中唯一 Router | hash或明确部署适配；支持前进/后退、嵌套与错误边界 | 手工维护另一份路由/菜单权限状态 |
| 搜索、筛选、排序、分页 | feature 查询 hook | 可分享且非敏感的条件写路由 query；输入中草稿局部保存 | 把敏感字段写 URL；Table 自己再过滤/分页一遍 |
| 编辑草稿、校验、dirty、提交 | feature 表单/Ant Design Form | 当前编辑会话；失败保留，确认放弃后清除 | 将字段草稿放全局主题或全局业务 store |
| 项目实体与编辑结果 | app创建一次的Repository持有实体；页面查询hook只持有当前查询结果 | Repository跨路由存活；页面进入/重新进入时查询，提交成功后当前查询重新读取；浏览器刷新重置模拟实体 | 添加projects实体快照Provider、双写查询结果与实体、把页面结果当全局缓存 |
| 当前监控快照、刷新状态、错误 | monitoring hook | 页面订阅；取消旧请求；保留最后成功快照 | 刷新失败仍改成功时间、过期值补零 |
| 图表指标与 view | feature 定义指标；ChartView hook 管显示范围 | 按业务语义稳定 chartId 保存视图，不保存模拟快照 | 多指标无单位地共用范围 |
| 表格列偏好、页大小 | DataTable 偏好 hook | 按稳定 tableId 和 schema 版本保存 | 用标题字符串作为不稳定 ID |
| Modal 内容/开关 | 调用它的 feature | 受控 props | OverlayProvider 保存业务表单内容 |
| 当前浮层宿主、滚动锁、toast 队列/播报记录 | OverlayProvider | 会话级；切换清理失效浮层/锁，toast按消息策略继续或关闭，不重建队列 | 永久存储toast、重播历史或引入全局事件总线 |

普通局部状态使用 useState；同一职责的多步变更用 useReducer；确需跨组件共享才加 Context，不为每个字段建立 Provider。React 官方支持用 reducer 集中转换、Context 传播状态，这里只按职责使用。[React 状态组织](https://react.dev/learn/scaling-up-with-reducer-and-context)

Repository实例可由Context传递稳定引用，不能附带一份实体快照；首轮没有projects数据Provider、全局查询缓存或跨页失效总线。将来出现多处同时订阅/缓存需求时，再统一选择缓存所有者和失效规则并替换旧链路。业务字段格式、状态名称、精度和默认可见系列全部由feature显式提供。

## 7. 公开组件与数据边界

### 7.1 首轮组件范围

| 批次 | 公开能力 | 边界 |
|---|---|---|
| 基础样本 | Button、TextField、SelectField、StatusBadge、Surface、Icon、InlineError、EmptyState | 固定视觉/状态，值和动作由调用者提供 |
| 表单/浮层样本 | FormLayout、Modal、Drawer、Toast | 统一标签、校验展示、关闭与宿主；校验规则和业务提交在 feature |
| 场景组合 | PageShell、MetricCard、TableToolbar、DataTable、TimeSeriesChart | 只吸收两个场景实际复用的行为 |

- Button 接受语义 variant、loading/disabled、可访问名称及动作；不接受任意色/圆角/高度。
- FormLayout、FormField 和 useFormController 从公共入口提供；业务不直接调用 Ant Design Form.useForm，也不为规避导入边界再造完整表单引擎。公开接口只覆盖当前使用的字段、校验与提交能力。
- StatusBadge 接受 tone＋label；业务把“未知/运行/待启动”等映射完成后传入，不在组件中猜字符串。
- DataTable 接受类型化 rows、ColumnDef、query、selection 及事件；数据筛选/排序/分页只在一个查询所有者中执行。ColumnDef 可组合公共组件渲染业务内容，不做任意 HTML 注入。
- TimeSeriesChart 接受带单位/精度的 series、数据状态和受控 view；共用一个数据模型绘图、摘要及 PNG/SVG 导出。导出时解析 CSS 变量并嵌入必要样式，不依赖外部字体/图像加载。
- className/插槽用于合法布局和业务内容，不能成为绕开主题的入口；通用样式检查同时约束调用方。内部厂商 props 不全量透传到业务层。

### 7.2 数据适配

projects 定义 Project、ProjectStatusMap 和 ProjectRepository；monitoring 定义 Snapshot、MetricDefinition、MonitoringRepository。management 表示管理页场景，不作为所有未来业务混在一起的模块名。首轮只在 mocks 实现这些契约，由 app 创建一次并注入，保持“本地内存、刷新重置、模拟标识”语义。

Mock Repository是模拟实体唯一写入点；页面查询hook只保存当前条件下的显示结果，不增加中间Provider快照。提交成功后当前页面按当前查询重新读取，返回其他页面时该页重新查询；卸载/条件变化取消或忽略旧结果，避免晚到请求覆盖。首轮不做乐观双写；表单草稿独立保存直到提交。首轮不采用保活页面；未来增加保活须同时定义重新激活查询规则。

组件依赖契约和数据，不依赖 fetch 或 mocks。未来真实实现替换 Repository，由 services/http 提供超时、取消、错误归一；接口地址/认证/权限不写入 UI 基础包。无能力时明确反馈，不能把模拟成功当作真实写入。

## 8. 首轮实施顺序与通过条件

下表为开始实施后的顺序，各步只推进实际需要的能力。兼容点未通过前，暂停后续迁移并报告证据，不静默换库或放宽 v1.2。

| 阶段 | 交付 | 通过条件 |
|---|---|---|
| 1. 参数与最小约束 | tokens.ts生成/差异检查＋ESLint厂商导入限制两个工作包 | v1.2数值/用途无遗漏；现有数值核验继续通过；生成无差异；违规厂商导入被拒绝；登记单一源切换；不预建全部测试/CI设施 |
| 2. 最小兼容样本 | 分层主题适配＋Button/Input/Select＋Modal/Drawer/OverlayHost，建立所需测试入口 | 构建与加载顺序一致；样本焦点合格；rem有明确通过/失败记录；Drawer内部编辑/确认、toast迁位、滚动锁/inert清理正确 |
| 3. 组件样本页与最小图表 | 固定状态样本、统一外观设置；折线＋坐标轴＋可访问摘要 | 完成复合控件焦点清单；验证standard/compact的文字和单位；记录图表扩展工作量与风险后再进入业务；不把最小图表当完整验收 |
| 4. 应用骨架 | AppShell/PageShell、React Router装配与设置模块；路由元数据检查，CI复用本地质量命令 | 懒加载、路由错误/守卫、深链、前进/后退、断点、偏好迁移和侧栏恢复符合规范；路径/ID/菜单元数据不重复 |
| 5. 管理场景与业务边界 | 先启用dependency-cruiser边界/反例，再迁移首个业务模块 | Repository路径/跨模块/页面私有/类型依赖与测试泄漏规则可拦截；搜索/筛选/分页/编辑/创建/失败恢复完整；无实体Provider快照 |
| 6. 监控场景 | 用新组件替换草样监控页 | 刷新、过期/缺失、紧凑图表、范围、放大/全屏降级及导出完整 |

阶段 2 的重点检查必须包括：

- Modal/Drawer 内打开 Select、菜单和 tooltip；键盘前后导航及 Escape；关闭后焦点与页面滚动恢复。
- 样式顺序：reset正确归层、无无层业务CSS；不同页面加载顺序与生产构建一致；页面不提高选择器优先级压组件库。
- 焦点单列：核对2px实色外环＋2px隔离带；Select输入/触发器、DatePicker复合输入、Table排序/选择、Pagination内部入口逐一登记。阶段2先探测这些结构，阶段3完成适用状态检查，不以一个Button通过代表整体通过。
- rem单列：按§4.4输出默认/增大字号的计算值与结论，覆盖CSS变量/内联输出；px描线/焦点保留、文字增长无裁切，失败不得进入业务迁移。
- 模态中产生toast后关闭/切路由，队列/消息ID和剩余时间保留；播报节点不重建、已播报消息不重放，读屏实际检查；未保存放弃、Drawer内部状态、减少动效中途切换的清理。
- ChartFullscreenRoot 的下拉/tooltip/toast 不落在全屏元素外；浏览器拒绝全屏时仍可用。
- Ant Design 派生样式、波纹、遮罩模糊、不可配置尺寸与 v1.2 的差异。必要公开 API 无法满足时提出具体方案修订，不逐页打补丁。

阶段3中颜色按规范完整外观矩阵计算，几何与状态按完整配置覆盖；不要求人工逐个截图。最小图表提前验证实现难度，完整范围校验、定位/触摸、密集滚动、降采样标记、全屏和导出仍须阶段6验收，不能静默删减。若原生SVG路径成本超出预期，在阶段3提交明确库替代或范围建议再调整方案。样本页在本项目内实现，不先增加Storybook或组件发布服务。

## 9. 验收与简单性约束

- 沿用 [附录 §15](DESIGN_REFERENCE.md#15-实施验收门槛) 的完整门槛。本方案不重复定义色值、尺寸、时长或测试阈值。
- 参数/解析/迁移/格式器/范围校验用纯逻辑测试；生成结果和公共导入边界做自动检查；组件和关键流程用真实浏览器。构建成功、数值计算和浏览器通过分别记录。
- 为每个 feature 保留一个可独立阅读的页面入口；只因出现明确重复才提取组合组件，不把一个页面拆成大量转发文件。
- 不做全能组件、不加全局事件总线、不把所有状态放 Context；不为未来服务器请求先部署缓存框架。
- 一次迁移一个公共能力或一个场景，保留其他执行者的未提交工作。旧草样在对应新行为验收后再局部替换；明确旧 pages/components/styles 的迁移清单和归属，禁止长期双轨。参考项目不属于本项目迁移范围。
- 完成标准：新增一个管理列表页面只声明字段、数据、状态映射与动作；新增一个同类监控图只声明指标、采样和格式，公共布局与交互通过组件获得。若仍需复制颜色/尺寸/浮层逻辑，先修正抽象边界。

## 10. 审阅时需要确认的架构决定

核心选型为：Ant Design 基础控件、统一组件库浮层、CSS 变量＋React 原生状态、SVG首轮趋势图；应用组织同时采用业务模块内聚、React Router集中装配、Vitest/Testing Library＋Playwright分工。它们均服从 v1.2；依赖版本与UI兼容性在实施前核验，不能把目录设计或官方API存在当作实际验收通过。

方案审阅通过后，可按表启动实施。当前依赖、运行命令、源码状态和授权进度仍以 HANDOFF 为准，不能凭本文的目标目录认定实现已经存在。

## 11. 一个业务模块怎样组织

features 下按有共同业务含义和变更原因的模块命名，例如 projects、monitoring、members；不按“普通端/管理端”先复制两套实体/API，也不以 management 收拢所有业务。

```text
features/projects/
  index.ts                         精选公开类型/能力，外部不能绕过它读内部
  routes.ts                        公开路由子入口，内部懒加载自己的页面
  model/
    project.ts                     业务实体、状态与Repository端口
    projectRules.ts                无React/I/O的业务规则
    projectRules.test.ts            紧邻规则的单元测试
  api/
    projectDto.ts                  后端请求/响应字段，只在API边界使用
    projectMapper.ts               DTO ↔ 业务模型/命令
    projectMapper.test.ts
    httpProjectRepository.ts       真实适配器，实际接接口时才创建
  application/                     有多步业务流程时才创建，用例通过注入端口编排
  components/
    ProjectStatusTag.tsx           本模块两个页面真正在复用的业务组件
    ProjectStatusTag.module.css
    ProjectStatusTag.test.tsx
  hooks/                           本模块跨页面复用的React适配逻辑
  lib/                             本模块复用的具名纯函数，不能冒充全局工具
  pages/
    list/
      ProjectListPage.tsx           页面入口与内容组合
      useProjectListPage.ts         此页查询/提交/路由绑定
      listQuery.ts                 此页URL条件解析、归一、序列化
      listQuery.test.ts
      listColumns.tsx              此页列与动作构造，权限/回调显式传入
      listTypes.ts                 此页ViewModel，不是后端DTO
      ProjectListPage.module.css
      ProjectListPage.test.tsx
      components/
        EditProjectModal.tsx       只服务此页的私有组件
        EditProjectModal.test.tsx
    detail/
      ProjectDetailPage.tsx
      useProjectDetailPage.ts
      components/                  详情页私有组件
```

这是归属示例，不是每个页面必须创建的文件清单。小页面可以只有页面文件；函数/类型只被当前文件使用就先留在文件内。只有独立职责、明显复杂度或明确复用出现，才拆文件。不存在“每个页面固定一套 hooks/helpers/types 空壳”的要求。

页面私有 components 不从模块 index 导出，其他页面不能引用 `pages/list/components`。需要跨页复用时先判断语义是否一致，再提到该模块 components；仅 UI 外形相近不构成提取理由。

### 11.1 放置决策表

| 内容 | 默认位置 | 何时扩大范围 |
|---|---|---|
| 一个文件私有函数/类型 | 同文件，不 export | 文件复杂且职责可独立时再拆 |
| 一页的弹窗、列、过滤器、局部hook、ViewModel | 该页目录 | 同模块另一页面需要相同语义时提到模块内 |
| 同模块复用业务组件/hook/规则 | features/<模块>/components、hooks、model/lib | 不直接放全局 components/lib |
| 跨模块共享的业务实体/会话/权限/业务能力 | domain/<领域> 的公开接口 | 有真实独立消费者且所有者明确才创建 |
| 无业务含义的UI积木 | components/<类别> | 不能读实体store、HTTP、角色或路由 |
| 无业务含义的纯函数 | lib/<具名主题> | 语义稳定、无I/O/全局状态；不要建万能utils.ts |
| HTTP、存储、平台能力 | services/<能力> | 通过配置/回调注入业务策略 |

“两个地方用了”只是评估入口，不是自动上移的理由。若公共组件出现大量 onlyForX、isAdminPage 等开关，或依赖某页字段/角色，则保留业务封装，底下仅抽真正一致的积木。

### 11.2 跨模块协作

- feature A 不能读取 feature B 内部，也不能因为 B 有 index 就随意调用其整个业务流程。
- 稳定公共实体/查询能力提取到 domain/<领域>，例如项目选择能力同时被项目模块与监控模块使用；domain 不导入 features、页面、布局或路由。
- 仅一次性的协作，通过 app 装配注入窄回调/端口，feature 声明自己需要的能力；app 负责连线，不写业务决策和校验。
- domain 横向依赖默认禁止。真实实体关系所必需的公开类型依赖须定向登记、保持无环；运行时跨领域编排放在调用者业务用例中，不让两个领域服务互调。
- 不把“账户长度”“报名时窗”“初始邮箱规则”等业务政策放到通用 lib。跨模块使用也仍是业务公共能力，须有领域所有者。

借鉴 Feature-Sliced Design 的高内聚、同层隔离和公开入口思路，但不照搬其全部目录层次；本项目采用上述命名及规则。[模块边界](https://feature-sliced.design/docs/reference/slices-segments) · [公开入口](https://feature-sliced.design/docs/reference/public-api)

## 12. 类型、API、函数和副作用如何分开

### 12.1 类型归属

| 类型 | 所有者 | 使用限制 |
|---|---|---|
| 后端DTO/请求体 | 对应feature或domain的api/ | 不直接传给组件或当成全局User/Project |
| 业务实体、命令、状态语义 | 所属model/ | 不包含Ant Design表格/表单类型 |
| Repository端口 | 实体/能力所属model/ | 无fetch、React和UI；实现放api/或mocks |
| 页面ViewModel、搜索条件 | 所属页面 | 不因为另一个页面看着像就共用 |
| 通用组件Props/ColumnDef | 组件旁 | 不反向引用业务类型；用泛型/回调组合 |
| Session/Capability契约 | 确有共享时放domain/session | HTTP层通过注入访问，不向下反向导入认证feature |
| ApiError、传输结果 | services/http | 不包含页面跳转、角色标签或业务状态枚举 |
| 环境/第三方声明 | src/types/*.d.ts | 不能成为全局业务types仓库 |

前后端字段相似不代表 DTO=业务模型=表单值。API mapper 统一转换/校验，页面 mapper/selector 才形成显示字段。类型 import 也接受边界检查；它没有运行时副作用不代表可以任意反向依赖。

### 12.2 数据流和通知所有权

固定数据流：用户动作 → 页面controller/hook → 必要业务用例/Repository → API mapper/transport → 返回业务模型 → 页面状态/反馈。

- services/http 只处理连接、取消、超时和基础错误；不导航、不toast、不读取业务store。鉴权读取和未授权策略由 `createHttpClient({getAccessToken,onUnauthorized})` 等窄配置注入，实例属于应用，卸载后清理，不能留下不可撤销的模块全局回调。
- services/http及共享后端传输协议仅供feature/domain的api适配器与app/bootstrap装配使用；页面、业务组件、查询hook/controller和application不导入它们，也不直接调用fetch/XHR等网络原语。页面就近hook调用注入的Repository；非请求存储能力只按明确白名单使用，不把请求客户端换个名字塞进storage。
- 共享后端 `code/msg/data` 壳只在确有共同协议时由 services/backend 解码；业务字段、业务错误含义仍在所属API/用例转换。禁止把通用操作结果放在 auth/types 再让其他业务反向借用。
- api/ 不修改表单、不弹通知、不路由跳转。业务用例不直接访问React、DOM、localStorage或路由；运行需要的时间/权限/外部能力作为参数或端口传入。纯规则函数无副作用，用例可以通过端口执行显式外部操作，二者不能混称“纯函数”。
- 页面hook负责调用、pending、取消、成功/失败后的展示与导航。复杂多步流程先分离解析/校验/业务提交，不把文件解析、表格预览、权限、通知和HTTP堆成一个大hook。
- 同一操作只有一个用户通知所有者，避免 HTTP 拦截器和页面各弹一次错误。未经授权不在真实接口失败时切成模拟成功。
- 本地全量与远端分页是Repository返回的显式能力/查询模式；筛选/排序/分页由同一查询所有者执行一次，DataTable只呈现受控结果。
- 普通CRUD不机械增加 service→manager→controller 多层转发；复杂流程才加 application/ 用例，端口只为替换外部能力或表达真实边界而设。

### 12.3 私有函数与隐式依赖

函数按含义命名，例如 parseImportRows、validateProjectCommand、buildProjectListColumns；避免一个 helpers.ts 同时放政策、渲染标签、API壳和筛选算法。列构造接收 canEdit/canDelete 和回调，不在构造函数内部偷偷读 getUser/localStorage。

可注入条件包括权限判断结果、当前时间、时区和数据能力。纯函数结果由输入决定，便于独立测试；确需浏览器API的代码归适配层。页面样式使用就近 CSS Modules；全局只保留reset、token、布局基础与集中第三方适配，不在main一次性导入所有业务CSS。

## 13. 路由、导航、权限与布局归属

- `app/router/router.tsx` 创建唯一React Router Data router；静态预览优先 createHashRouter。部署支持History回退时可以在此换createBrowserRouter，不改变业务模块结构，不写第二套手工hash解析器。
- `features/<模块>/routes.ts` 是对app开放的路由子入口，声明本模块相对路径、稳定routeId、懒加载页面及导航/权限元数据。页面文件在模块内部懒加载；不从顶层大index提前导入所有页面。
- app负责父子路由组装、Layout/Outlet、公共错误/加载边界、Session/Capability守卫；菜单从已注册元数据派生，不在menuMap、routeAccess和页面中复制三份路径或权限。
- 首轮业务列表/快照的加载仍归feature查询controller与Repository；Router不再额外请求同一份业务数据。将来改用loader时须明确移交该数据所有权并删除旧加载链路，不让loader和hook各请求/缓存一次。
- 页面入口解析/校验params和search，调用就近listQuery等编解码函数；模型不导入router。分页筛选URL需要支持前进/后退与非法值恢复；输入草稿不每键都新增历史。
- 同模块导航使用本模块统一path构造函数；跨模块导航由app提供窄回调或链接配置，禁止拼另一个模块的内部路径常量。
- AppShell只接收品牌、导航项、当前项、退出/设置等回调与插槽；不直接调用“修改邮箱/密码/报名”等业务API。需要跨页显示的业务流程由app挂载对应feature组件，壳只提供位置。
- 守卫控制访问体验，按钮能力由明确的Capability契约提供；服务端授权仍需服务端验证。基础Button/Modal/Table不知道业务角色名，不读Session。
- 未保存拦截只由页面编辑会话触发，关闭浮层和离开路由走同一放弃策略；不要在全局监听器猜测哪个表单dirty。
- 基础组件只用事件/受控Props，不直接useNavigate；布局可以消费app传入的导航配置，业务页面controller才能绑定路由意图。

React Router提供嵌套/布局路由、hash/browser/memory router等能力；本项目只采用客户端应用所需部分，不同时引入框架模式或SSR工程。[路由机制](https://reactrouter.com/start/data/routing)

## 14. 测试文件、样本和工具的归属

| 内容 | 放置/工具 | 验证重点 |
|---|---|---|
| 纯函数/规则/mapper/reducer单测 | 被测文件旁 `*.test.ts`，Vitest | 时间边界、空值、合法/非法输入、迁移、业务规则 |
| 组件/页面/交互hook测试 | 被测组件旁 `*.test.tsx`，Testing Library＋Vitest | 用户可见行为、校验、提交失败、状态切换 |
| Repository契约测试 | 所属模块api/model旁 `*.contract.test.ts` | mock/后续HTTP实现遵守同一输入输出/取消/错误契约 |
| 跨模块集成 | tests/integration/*.test.tsx | app组装、Session/权限、路由和依赖注入 |
| 真实用户旅程/视觉 | tests/e2e/*.e2e.spec.ts，Playwright | 浏览器布局、焦点/inert、浮层、全屏、主题、缩放 |
| 共享测试工具与假数据 | tests/support，tests/setup | Provider渲染、假transport、确定性工厂；仅测试可引用 |
| 依赖规则正反例 | tests/architecture | 反向导入、跨模块偷读、循环依赖、生产引用测试工具 |
| 参数/文档生成和静态数值核验 | scripts/*.mjs | 确定性生成、文档一致性、对比度；不承载浏览器业务 |

- Vitest只收集约定的src单元/组件测试和tests/integration，排除tests/e2e、构建与生成产物；Playwright只收集tests/e2e。测试配置集中在根，不在每个页面新建一套。
- tests/architecture中的越界反例由dependency-cruiser读取；scripts/check-architecture.mjs仅负责调用工具、核对预期规则ID与退出状态，不实现解析器/依赖图。正例须通过，每个反例须按预期规则失败，不能把语法错误/缺文件等任意失败算拦截成功；反例排除在应用编译与普通Vitest收集中。
- DOM模拟环境不能验证真实CSS尺寸、浏览器焦点限制或原生全屏；这些必须用Playwright/真实目标设备。优先测试用户行为，不锁死组件内部实现细节或大量无意义快照。
- 单元测试允许访问同目录私有模块；跨模块集成只通过公开入口，不把内部函数全部export来凑覆盖率。没有需要时不为简单getter或可逆样式写镜像实现测试。
- 开发演示的 mocks/ 与测试fixture分离；生产源码禁止导入 tests/，测试不能依赖开发mock的可变单例。每个用例新建模拟Repository/工厂，避免顺序污染和时间随机失败。
- scripts/ 是开发/维护工具；应用运行不能import脚本、Node fs、部署参数或测试配置。旧verify-browser脚本在相同用例迁入E2E后再停用，不重复维护同一用户旅程两套断言。
- .local、coverage、Playwright报告和dist为忽略的产物；稳定E2E基线图片放tests/e2e/baselines并审阅更新。演示/测试不提交真实个人数据和凭据。

测试工具的职责依据：[Vitest](https://vitest.dev/guide/) · [Testing Library](https://testing-library.com/docs/guiding-principles/) · [Playwright配置](https://playwright.dev/docs/test-configuration)。它们的安装与现有工具链兼容性在实施时锁定，本文不表示已经建立这些测试配置。

## 15. 文件命名、公开入口与提取流程

- React组件文件使用PascalCase；hook使用use前缀；纯模块使用具名camelCase。每个页面目录一个清楚的入口，不使用多层index转发隐藏真正页面。
- 一个业务模块以index.ts作为精选能力入口，routes.ts作为路由公开子入口；domain按领域同样提供精选入口。大型DataTable/Chart可用明确公开子路径，避免一个根barrel把所有模块打包或形成循环。
- 禁止export *；模块内部相对导入具体文件，不反过来从自己的index导入。对外只export稳定契约和确需使用的能力，不导出页面私有组件、DTO或所有内部hook。
- 新增文件先写清所有者和消费者：当前文件足够→同页目录→同业务模块→必要domain→真正通用components/lib。先放最小范围，不因名字带“通用”就进公共层。
- 提取公共代码时同时检查语义、状态、权限、数据来源和变更原因；依赖若反而变多、参数出现页面专属开关，说明边界不合适。
- 修改公共契约时列出消费者与测试影响，在同一批变更更新调用方；不能只改公共函数再让其他页面靠any/默认值静默兼容。

## 16. 可执行的依赖白名单与演进门槛

| 导入方 | 允许的项目内依赖 |
|---|---|
| app | 各层公开入口、路由声明；显式mock模式下的mocks；自身实现 |
| features/A/pages、查询hook及controller | A的model/application/共享hooks与组件/本页私有代码、公开domain能力、layouts、components、只读theme/lib；仅明确非请求storage能力；不导入其他页面私有代码、A的api实现、services/http/backend或mocks |
| features/A/components | A的模型/纯规则、components、只读theme/lib；数据与动作通过props/回调；不导入传输/API实现或页面私有代码 |
| features/A/model及application | A内部契约/纯规则、公共domain、lib；用例I/O走传入端口，规则保持纯函数，不导入UI/router |
| features/A/api | A模型、必要domain契约、services/lib；不导入页面、layouts、UI通知 |
| domain/A | 自身模型/纯规则、lib及明确非请求平台能力；仅自身api适配器可导入http/backend；跨domain公开类型依赖必须显式登记且无环 |
| layouts | components、只读theme/lib、注入的布局偏好/导航能力；不导入feature/domain业务API |
| components | 自身、只读theme、lib；偏好存储由注入适配器提供；不直接请求HTTP |
| theme | 自身、lib、通用services/storage；不导入业务/session/http |
| services | 自身、lib；业务策略依赖由创建实例时注入，不能反向导入domain/features/app |
| lib | 自身的纯模块；无业务、UI、I/O或全局状态 |
| tests | 单元测试访问自身被测模块；跨模块集成只经公开入口；可用tests/support；生产不得反向引用tests |
| mocks | 仅依赖所实现的公开Repository/模型类型、lib与明确非请求平台能力，不导入http/backend；由app在显式模拟模式装配，业务代码不导入mocks |

app中仅bootstrap装配可创建/注入http客户端，路由/布局UI不直接请求业务数据；services/http内部与其契约测试可引用自身。全局网络原语限制同时覆盖features与domain非api目录，防止通过直接fetch绕开导入白名单。

依赖图采用dependency-cruiser，读取统一tsconfig及路径配置，开启编译前依赖并区分type-only/运行时边；以固定版本的能力验证别名、相对路径、字面量动态import、类型import和re-export。运行时环与含类型边的环分别报告，所有权越界无论是否type-only均拒绝。工具能力用正反例验证，不宣称安装即可全部满足。

禁止业务代码使用无法静态解析的变量拼接import。确需Vite glob等装配能力仅在app显式登记有限模块清单，并验证实际展开入口；检查器不能把未解析依赖静默当成功。公共入口不等于允许同层业务互相依赖，解析真实目标后检查，不能靠原始字符串前缀漏掉 `../../`。项目不自研TS解析器、依赖图或循环算法。[dependency-cruiser配置](https://github.com/sverweij/dependency-cruiser/blob/main/doc/options-reference.md) · [类型边与循环规则](https://github.com/sverweij/dependency-cruiser/blob/main/doc/rules-reference.md)

规则从开始即适用，自动化按风险出现的阶段接入，不等待实际违规再补：

| 启用时机 | 最小自动检查 |
|---|---|
| 阶段1 | token生成/差异＋既有数值核验；ESLint厂商导入限制及一对正反例，不提前建完整CI/测试工程 |
| 阶段2–3，加入样式适配/样本 | CSS归层/作用域和视觉常量检查；只建立兼容样本需要的逻辑/浏览器测试；不先铺所有业务测试目录 |
| 阶段4，加入路由装配 | 路由ID/路径/菜单元数据唯一性；CI调用已存在本地质量命令，不复制规则 |
| 阶段5，首个业务模块迁移前 | dependency-cruiser依赖白名单、类型/运行时环、Repository入口、页面私有边界、测试泄漏及对应反例 |
| 后续出现第二feature、domain/API、公共抽取时 | 在引入同批变更补具体模块/领域白名单与反例，列消费者及迁移影响，不预建不存在的规则实例 |

例外必须说明真实场景、所有者、允许方向和退出条件，走明确白名单；不允许关闭整个目录lint、`any`或复制代码长期绕过。需要的边界检查先于对应代码合入，按模块逐步迁移，保持每步可验证。
