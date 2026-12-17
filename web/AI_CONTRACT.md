# Astra 开发约定速查

> 基线说明：本文随 Astra V1.1.0 底座迁入，示例业务（项目、设备、监控、展示中心）已从 AgentTrace 移除；组件、样式与数据契约的接入方式仍然有效。

适用于本前端工程。任务示例见 [AI_USAGE.md](AI_USAGE.md)，实现细节见 [DEVELOPMENT.md](DEVELOPMENT.md)。本页给出接入路径，精确参数类型以链接中的导出为准。

## 增加一个列表页

1. 在 [能力表](src/domain/access.ts) 定义读写权限。在 `src/mocks/` 提供模拟数据，在 `src/features/<业务名>/` 写页面。先确认哪些字段和操作允许只读用户访问。参考 [设备页](src/features/devices/devices.tsx)。
2. 在 `src/app/bootstrap/` 写入口，将模块级工厂传给 [useStore](src/app/bootstrap/scope.ts)。按写入能力创建 [createCollection](src/mocks/repositories.ts)，向页面注入仓库和权限。参考 [设备入口](src/app/bootstrap/devices.tsx)。
3. 在 [页面清单](src/app/page-map.ts) 登记唯一 `path`、`capability` 和相对 `src/` 的 `entry`，省略扩展名。在 [main.tsx](src/main.tsx) 用 `loadPage` 动态导入同一入口，登记标题、图标和组件。菜单与路由共用权限过滤结果。新页面专属 CSS 才需要在 [样式检查](verify-styles.mjs) 登记路径作用域。
4. 在 [工作台回归](verify-workspace.mjs) 增加编辑者与只读者场景，参考 [设备用例](verify-devices.mjs)。涉及新规则时补 `tests/*.test.ts` 或 `tests/*.test.mjs`。检查直接访问、筛选后返回、空结果和 320 像素窄屏。

## 字段和组件

| 用途 | 入口与参数 |
| --- | --- |
| 行与模型 | [RecordItem、ListModel](src/components/patterns/list-model.ts) 要求行有稳定的字符串 `id`、`name`、`status` 和毫秒时间戳 `updated`。模型提供 `noun`、`unit`、`statuses`、`search(row)`、`placeholder`。 |
| 表格列 | [DataColumn](src/components/patterns/data-table.tsx) 提供唯一 `key`、`title`、`width`、`render`。同名字符串或数值字段可以直接排序，派生列启用排序要传 `compare`。 |
| 管理列表 | [RecordList](src/components/patterns/record-list.tsx) 传 `model`、`columns`、`rows`、[useSelection(rows)](src/components/patterns/list-state.ts) 的结果 `selection`、`reload`、独立 `preferenceKey`、`actions(row, open)` 和 `details(row)`。可选 `create`、`detailParam`、`batchActions` 与 `onBatch`。 |
| 数据源 | [LocalCollection](src/domain/repositories.ts) 用 `useSyncExternalStore` 订阅快照，用 `replace` 提交完整新数组。`QueryRepository` 仅约定分页读取，不能把返回的单页交给本地列表重复分页。 |
| 编辑与反馈 | [DraftModal](src/components/overlays/draft-modal.tsx) 传 `open`、`title`、`dirty`、`onClose`、同步 `onSave` 和子内容，字段值由调用方持有。使用 [useToast](src/components/overlays/feedback-controls.tsx) 时挂载一次返回的 `holder`。 |
| 表单 | [FormGrid](src/components/patterns/form-grid.tsx) 按容器宽度排版。[Attachments](src/components/patterns/attachments.tsx) 用 `value`、`onChange` 管理本地文件，可设 `formats`、`limit`、`maxMB`。 |
| 监控 | [TrendPanel](src/components/charts/resource-trend.tsx) 传 `controls={useTrendView(definition, chartId)}` 和按窗口组织的 `windows`。按 [ChartDefinition、Samples](src/components/charts/chart-model.ts) 提供唯一系列编号、递增时间和等长数值，缺失写 `null`，不同单位拆图。 |

## 开发与验收

- 使用 [共享控件](src/components/primitives/ui.tsx)、[尺寸](src/theme/measures.generated.ts) 与 [主题](src/theme/appearance.tsx)。不在业务页直接引入 Ant Design、自定字号间距或手改生成文件。共享组件不导入业务和模拟实现。
- 保留“模拟数据”标识。只读角色禁止业务写入，个人偏好仍可修改。请求失败保留真实错误，取消时不报失败。不要连接真实系统、写入密钥或更新冻结包。
- 在 `astra/` 运行 `npm.cmd run verify:quick`。页面再跑 `npm.cmd run verify:workspace`，交互和视觉分别跑 `npm.cmd run verify:components`、`npm.cmd run verify:visual`。完整回归用 `npm.cmd run verify:all`，独立安装用 `npm.cmd run verify:clean`。
- 交付时写清预览入口、复用点、改动范围、验证证据和待确认的业务假设。自动扫描未能判定的对比度需要人工检查。
