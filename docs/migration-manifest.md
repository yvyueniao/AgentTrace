# AgentTrace 前端底座迁移清单

- 迁移日期：2026-12-17
- 源：`D:\workspace\Projects\frontend-foundation\astra`（Astra V1.1.0 工作目录，全程只读，未被写入）
- 目标：`app/web/`；另有 3 份规范原文存入 `app/docs/`
- 范围：仅前端底座基线，**不含任何 AgentTrace 业务代码**

## 一、复制范围与排除

复制：`src/`、`tests/`、`index.html`、`package.json`、`package-lock.json`、`tsconfig.json`、`vite.config.mjs`、`vitest.config.mjs`、`eslint.config.mjs`、`prettier.config.mjs`、`generate-measures.mjs`、`verify-boundaries.mjs`、`verify-styles.mjs`、`AI_CONTRACT.md`、`AI_USAGE.md`、`DEVELOPMENT.md`；根目录 `ARCHITECTURE.md`、`DESIGN.md`、`DESIGN_REFERENCE.md` 存入 `app/docs/`。

排除：`node_modules`、`dist`、`.local`、`.cache`、`screenshots`、`delivery/*.zip`、其余 30 个绑定示例业务的 `verify-*.mjs`、源仓库 `.git`。

## 二、迁移后实测结果

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| 类型 | `npx tsc --noEmit` | 通过 |
| 设计/边界/样式/类型 | `npm run check` | 通过（standalone snapshot） |
| 构建 | `npx vite build` | 通过 |
| 单测 | `npm test` | 3 个文件 / 21 个用例通过 |
| Lint | `npm run lint` | 通过 |
| 格式 | `npm run format:check` | 通过 |
| 产物 | `dist/` | 9 个文件 / 738.7 KB，资源引用全部为 `./assets/...` |

## 三、逐文件指纹（SHA-256）

目标共 **77** 个受控文件 = **59** 个逐字节一致 + **17** 个迁入后修改 + **1** 个新增。

### 3.1 逐字节一致（59 个）

把「相对路径 + 空格 + SHA-256」按路径排序、换行拼接后整体取 SHA-256，源与目标结果相同：

`8f48eca1a9231ea850327339a905d2f20e17c26bf2e0649f85975fa4cb9a135c`

统计范围为 `app/web/` 下除 `node_modules`、`dist` 外的全部一致文件，可用同一算法复算核对。

### 3.2 迁入后修改（17 个）

| 目标路径 | 源 SHA-256 | 目标 SHA-256 | 改动 |
| --- | --- | --- | --- |
| `AI_CONTRACT.md` | `83c28bb1906ba7dab06dfd93d80474db338c224e48b7b2ffa7db189302688424` | `e85934446a85abe0c64872f8515db0ac880ef00d0891ddf61ec4d507ef10b1b0` | 加基线说明，去掉对根目录原型的引用 |
| `AI_USAGE.md` | `c145505afa0bd6e3a03512387fe25cd4d469939ca0c6e0b62c3b6c5ca997c295` | `92911dcebd819cfc542f5706030e20027a0b4a10a26304e20383963d336074a1` | 加基线说明 |
| `DEVELOPMENT.md` | `cabb389fce31c0dcd5548bb7d086e473557fc54058429fb00e923cd2fd32e988` | `53f8cec838f1769537fa50d5ecea4db656e44ead56f5689b87c71a1e6bc0a74f` | 加基线说明，规范链接改指 `../docs/`，HANDOFF 改指项目根 |
| `index.html` | `688d0c0bfdc31f19a080314b9bbcfd72c686ab07d2528b841d6b3cdf77c70f11` | `33a2fbae0ff2b6616627c8e0a38f1ec847cd2202cac827d586b283e200c81595` | 标题改为 AgentTrace |
| `package.json` | `eae99e3a7a62475da12b8f0905850f472e51329c80797010cb708830facb87e9` | `0c3e18af0333271ec0f104f633233f482cc8b195a2867f624e489d708fa8d734` | 包名 `agenttrace-web`，脚本只保留实际存在的命令 |
| `package-lock.json` | `145be90b2c416752c9ab1e4de2ac00bd55671d5ad7952b3cd4ebf7517838da93` | `7f74355d38564a142ef286638fb85c2a50a6396a1a67fa0bca0f3ed473f5f39f` | 同步根包名 |
| `src/app/config.ts` | `315404b0d01e286be4f115e267966f65392adda7602457b3811d2bdbfec28a69` | `e598d3996f8e2e282848684c4124b543e18142b7a08c980a00d7635d15ab04b2` | 默认应用名 AgentTrace，徽标改「底座基线」，偏好前缀改 `agenttrace.` |
| `src/app/page-map.ts` | `9e231017e9f5beedc60738257043530b6e68dccb2853792c431cbd36d2905ad2` | `9e795d6fb19d82ee7252b48a207af2d67a1eee026e40b2be32a28eff9b4cf951` | 只保留 `/workspace` 与 `/settings` |
| `src/app/router/errors.tsx` | `5eca9db72a3d7739829adb40bb8486e311d13d8ab8ae843690d2997db98f8d43` | `8e4299f5fdb2f79d68641e79118dcb717ffb19c076524fe95dc620dbaab54db1` | 去掉「模拟数据」措辞 |
| `src/domain/access.ts` | `f05fbe9835f3ce69e89f4b64dd9096c35386444b449391b0aa8f14b99f8752c1` | `72952e631b51c04c4df88eea02b41c126656882502eae114c663ee6b8fc45383` | 能力收敛为 `workspace.read` |
| `src/features/settings/settings.tsx` | `92c5cf149dcda68ff8766201f51ad14d33189184b149308f3df3d533c9423870` | `f9f3c98cdc9860ddfa25dc6381d2d7fadf66e38ca20868ed94ee4fa8da80bba0` | 实时预览区示例文案改为中性占位 |
| `src/layouts/shell.tsx` | `53728f1144f7169ba7c9793b6281058fca8e5ba03d27d80f8ae32430f1b5d119` | `48795c7fcc86dd4034111cd85030ee3383e7809b3529355af1531c7baac4ccf5` | 移除侧栏对比与试验样式加载 |
| `src/layouts/sidebar.tsx` | `6a85f3182d162b7d6b52fce0c6679388de9d694092e8a4d5da881fc96dbfe0cd` | `1418fe88dfc95d82d4ce57c9fb5d5a6777ba0280274d5caf1a7074182990d0fa` | 移除 `useSidebarTrial`、`variants` 与 `preview` 入参 |
| `src/main.tsx` | `625360e71a22985b9ae2421e06dc67fb8768f82418a88b00a1562c609464783f` | `5b865aad639c4e84d553d48ea795f9669c2e98b3e65100ea4e1a8909b68ba2a8` | 只注册工作台占位页与设置页 |
| `src/mocks/repositories.ts` | `3f232e11b62b548a066ca85c03e90582ada3c7debfab48f9e53f3b888c566613` | `fa6a241f0c0adb8c73961fb235897d1d30c1e64add2796660f55d7fc9d5af727` | **删除 `waitForList` 的 600ms 假延迟**及 `load` 注入点 |
| `verify-styles.mjs` | `1653d6b908b5aace524f07b9fdeb154fdec28c0c3e985259d2080f6a6879444c` | `e4d2ac125f96b4dbe9b7a3a6b0dca163f4c894febe07dc306f6e23dc6fb5c463` | 页面样式注册表只保留 `/settings` |
| `vite.config.mjs` | `825eee800f1ccf990d7a46f131787d101aba7e4022cf47e04fdb07f419297187` | `6d35b21594e39abed8b7b07e80b7d47cf04e7c2de474216cd9f979811331950d` | 补 `base: './'` 与 `/api` → `http://127.0.0.1:4399` 开发代理 |

### 3.3 新增（1 个）

| 目标路径 | 目标 SHA-256 | 说明 |
| --- | --- | --- |
| `src/app/bootstrap/workspace.tsx` | `b1b8097aad3c2cd57cb15abaf7d0c513a69023258a8f9bc2308914ce33afaa0b` | 最简空白占位路由入口 |

### 3.4 迁入后删除的示例业务（41 个，仅记录源指纹）

| 源相对路径 | 源 SHA-256 |
| --- | --- |
| `src/app/bootstrap/devices.tsx` | `8e9750fa74072ace097cb31a49e985246e489f95d4a7a72f42c31bf93298d718` |
| `src/app/bootstrap/monitor.tsx` | `eccf85824adda9a122c1f028a5031bbbfa13fc6432584b30edb21a004878953c` |
| `src/app/bootstrap/projects.tsx` | `54b8bd918efae0a8441753c4091d09c4214d8f97af41862bff6947f337cdaaab` |
| `src/domain/resources.ts` | `904a6c5c88d1c864250d6a20aee99ba09ada09cb1a7e14bcbf0ae8d8121c7642` |
| `src/features/devices/devices.tsx` | `dbc2cd48f6603f375ff4af13a472e6e6c00ec5f3246504b048f752c240953400` |
| `src/features/monitoring/monitor-data.ts` | `c1f04ada2e0f0840686b2ab758318d6391bb846dba19cda776ff9628cc7fc9b4` |
| `src/features/monitoring/monitor.tsx` | `ae6e8405c4e56ac9fb9c06e425af55619a1fb65d142368d1d583ec767db781a9` |
| `src/features/projects/data.tsx` | `150cdfbff146eb2fad0a0e9a037221b8aa14dcbaff1670e25755e05f8c5296b7` |
| `src/features/projects/forms.css` | `f660e3564b2f1b401eef5187d58d42f747fe35d35c0505ac9db641da5736dd10` |
| `src/features/projects/list.tsx` | `2ea997e2c6f3a6d94b60581396fd0b8688bd86e9d8b117d5fb037bf40131e9e4` |
| `src/features/projects/plan-fields.tsx` | `230bd78974847a01b76e042a95fe1852ed02bb3f902716fe520e8036ae6cd136` |
| `src/features/projects/project-actions.tsx` | `2d101d64c62893b29a1042903c20952e1cfdb975bf3cbc37600ab74527a65edc` |
| `src/features/projects/project-change-form.tsx` | `0015b5aba617b67eb8e1236bd17000258202bf33125cb705e6ce839f88f1f483` |
| `src/features/projects/project-plan-page.css` | `b95b279db793e074fb0b5878bc73caee682ae20720a4060176121400d773f05c` |
| `src/features/projects/project-plan-page.tsx` | `f886b94b60daa5ee66cf5aeb9f336d4e3bcffe558c30dfaf2500a915dce24237` |
| `src/features/projects/project-plans.ts` | `dd2c56461431af072082551585f871bae72ac4648220130fef218e4f784132f6` |
| `src/features/showcase/data-examples.css` | `6ff1aef2bdd10339e88f07fbd4da1fa276a5c52f336df9b551efe7e7c700282e` |
| `src/features/showcase/data-examples.tsx` | `198c5397918946ee9753b5f80c4d02110ac483b82ddcbce3ff96c435a3167ece` |
| `src/features/showcase/feedback.css` | `7cce8e2425aa6dcbe8132d229ae38e2182a931a973ed8e76415ae6ee9c49df56` |
| `src/features/showcase/feedback.tsx` | `90345c76fa6ca3b8d54071aab73ba9e0a89f62ac4455daaa49eb4a5a7862abe0` |
| `src/features/showcase/forms.tsx` | `165bebfbed94962d9be5bfa753dd421b9734981b80ae6fb75eb700969ff8035c` |
| `src/features/showcase/gallery-parts.tsx` | `791b87305bd281c68a04cee6102f04f69dd5279b86907492fa3934a4e6124bd3` |
| `src/features/showcase/gallery.css` | `1817cc7e5e08dd99caaab06e3c541e286fe03c158b8505b74160a3010af8ee10` |
| `src/features/showcase/gallery.tsx` | `650c423f75ff02b338c5227e97f6723b6c83ce261585a67e75b684d25393eb2d` |
| `src/features/showcase/monitor-examples.css` | `f1c27218df9bb28431ad3299c131866b321ed0419fad285ef00c39dbecc48379` |
| `src/features/showcase/monitor-examples.tsx` | `b9e78509b9930b7a9b6c1201579555d070fe1045eb4b9f80b012f6658b8fc71d` |
| `src/features/showcase/navigation-data.ts` | `14be208ea3035a04eb4bd62fed714c6beef32bf6b0b4342675b7ddc44940326d` |
| `src/features/showcase/navigation-examples.tsx` | `69ddafc16a18765c8aa03f01958d43f768f6b4ee251b38d945727dad16f9280f` |
| `src/features/showcase/project-navigation.tsx` | `dfa0362f6d4d086d45553d071440c9b6433e184d54f91f893e71a8bb98aa1c28` |
| `src/layouts/sidebar-comparison.css` | `cc19c15bf69e49aad9eb58240371e4d8be7cb215679d94f6b382bdfb3304c072` |
| `src/layouts/sidebar-comparison.tsx` | `3038cc7ab5af9250b98b05dc4e2406166d42a503a210bb71a7e3f720c0a5dec4` |
| `src/layouts/sidebar-trials.css` | `17fb11a6be96bbbe3215e9796aa41c02961dbe8847e1914938631077127873db` |
| `src/mocks/devices.ts` | `6d91c66b4e14dbabdeeeb8df16c26a6da1d21e09606f9d9aadcbdbfb492e7765` |
| `src/mocks/monitor.ts` | `3a41802e474961fbb816897b13b17982eedcde52f5ef858507ff1c0ced10f9a8` |
| `src/mocks/trend-examples.ts` | `498cb9b46948385ddbfdc203a6bc3c040c672c320b96cafbbb1cded437ca4c48` |
| `tests/contract.test.mjs` | `83ad77eed9ec8a4da740ad52cdd7c0ffbbe856fa5051916e09efba8f49d3803d` |
| `tests/isolated.tsx` | `e72003362c5aeeb7a2468c6debda9e1671133107e7c88d8aba1ea917788dec96` |
| `tests/locators.mjs` | `1e572500d2ce3a91bc2da23f7da81469144857874d86cc3e5853595232325d13` |
| `tests/readonly.ts` | `0b1be7abee2686206a591604497bc0e6afe3da60add2e7ec7474be1622052646` |
| `tests/reuse.tsx` | `01151ab63f6728c46ee7786dda1fa6716423a14fa171291d185ee1d62caf9c6f` |
| `tests/workspace.test.mjs` | `89dd4b94ef07d2aaf4abb1657d3601921bec788e3b2d40af9ffd5db046d54c4c` |

### 3.5 规范文档（`app/docs/`，源与目标一致）

| 文件 | SHA-256 |
| --- | --- |
| `ARCHITECTURE.md` | `884ad168e5a705da5142109dd862c3f1a7509455ff84968689b81de457625736` |
| `DESIGN.md` | `9a3b799d1d829a6a6238938d0993e4116f81844bc2f5cbaa4b2a9f2007a34fe2` |
| `DESIGN_REFERENCE.md` | `5dcc6bfd7644bc09699681660d657a7dbe41a3e27ce933845f4e5d2126bbdfea` |

## 四、备注

- 依赖未复制，按锁文件执行 `npm ci` 重新安装（253 个包）。
- `generate-measures.mjs` 因父包名不再是 `frontend-foundation`，自动改用随附的独立设计快照（`src/theme/measures.json` + `navigation.generated.css`），无需改动。
- `playwright`、`axe-core` 两个开发依赖当前没有脚本使用（配套 verify 脚本未迁入）；后续清理时需同步刷新锁文件。
- 三份 Astra 文档已加基线说明并修正相对链接；其中描述的示例业务与 `verify:*` 命令在 AgentTrace 中不适用。
- `dist/`、`node_modules/` 由 `app/.gitignore` 排除，未纳入提交。
