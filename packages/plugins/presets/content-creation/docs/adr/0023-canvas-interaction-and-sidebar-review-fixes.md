# 0023 画布交互与侧栏审查修复：端口快速创建、节点筛选、素材入口与顶栏画布切换

- 状态：已接受
- 日期：2026-12-24
- 相关：0002 共享节点外壳与端口、0014 画布底栏、0020 画布侧栏与控件样式统一、0022 画布页审查修复

## 背景

对画布页做第二轮 `code-review` + `diagnosing-bugs` 审查，对照上游 `opentv` 的 `CanvasSubBar`、`NodeFrame`/端口、`NodeListDrawer` 与素材抽屉，确认以下问题：

1. **连接创建菜单里「分镜脚本」建成了提示词节点**：`ConnectionCreateMenu` 的脚本条目 `kind` 误写为 `"prompt"`，从端口拖出创建脚本节点实际得到提示词节点；测试断言沿用了这个错误值。
2. **节点列表筛选 chip 只有 7 类**：`GraphOverlayLayer` 的节点筛选写死 `prompt/image/video/audio/asset/editor`，缺少脚本、导演、Stage3D，筛选「全部」时能看到却无法按类型筛。
3. **素材广场「打开模板库」按钮高度塌陷**：按钮误用横向 tab 的 `.otv-material-source-tab`（`flex: 1 1 0`），在纵向容器里高度只剩约 16px，文字被裁切。
4. **顶栏当前画布按钮图标与裁剪**：当前画布与切换列表使用 `lucide--square-dashed`（上游为画板图标），且 `.otv-current-canvas` 缺少 `flex-shrink: 0`，长画布名会挤压按钮；重名画布在切换列表中无法区分。
5. **端口点击不能快速创建节点**：上游 `NodeFrame` 端口点击会打开兼容节点创建菜单；本地 `ContentNodeHandle` 只有拖拽起连接，没有点击创建入口。
6. **零散问题**：3D 机位同步在无相机时误用 `director.noCharacters` 文案；画布根容器未挂 `.otv-canvas-root`，未继承统一设计系统字体/字号/行高；`runScriptAction` 存在重复三元表达式。

## 决策

1. 连接创建菜单脚本条目改为 `kind: "script"` 并使用 `NodeKindIcon`，同步修正测试预期。
2. 节点类型筛选改为 `["all", ...CONTENT_NODE_DEFINITIONS.map(kind)]`，新增节点类型自动进入筛选。
3. 新增 `.otv-material-open-templates` 类（高度 `var(--od-control)`、统一圆角与字号、`lucide--layout-template` 图标），文案改为「打开模板库，查看更多素材」。
4. 当前画布与切换列表图标改为 `lucide--frame`；`.otv-current-canvas` 增加 `flex-shrink: 0`；切换列表按重名出现顺序追加 `#n` 序号（`.otv-canvas-switcher-ordinal`）。
5. `ContentNodeHandle` 支持 `onActionClick`（点击时阻止冒泡并回传端口矩形中心）；`ContentNodeCard` 透传 `onPortClick`；`graph-flow-adapters` 增加 `onPortClick` 动作；`GraphWorkspace` 在端口点击时用 `listCompatibleNodeKinds` 打开 `PendingConnectionMenu`（位置内联 clamp，避免引用后置声明的 `clampOverlay`）。
6. 新增 `studio.d3d.noCameras`（zh/en）替换误用文案；根容器改用 `.otv-canvas-root`（`global-base.css` 定义字体/底色/字号/行高）；清理 `runScriptAction` 重复三元。

## 与上游一致性

| 项目 | 修改前 | 修改后 | 上游一致 |
| --- | --- | --- | --- |
| 端口点击创建节点 | 仅拖拽连接 | 点击端口打开兼容节点菜单 | 一致（NodeFrame 端口行为） |
| 节点列表类型筛选 | 缺 3 类 | 覆盖全部节点类型 | 一致（NodeListDrawer） |
| 连接菜单脚本条目 | 创建提示词节点 | 创建脚本节点 | 一致 |
| 当前画布按钮 | 虚线方框图标、可被压缩 | 画板图标、不可压缩、重名带序号 | 一致（CanvasSubBar） |
| 素材广场模板库按钮 | 高度塌陷约 16px | 正常控件高度与圆角 | 本地修复 |
| 画布根字体/字号 | 部分区域继承宿主样式 | `.otv-canvas-root` 统一设计系统 | 一致 |

## 验证

- `test/connection-create-menu.dom.test.tsx`（2）、`test/canvas-rail.dom.test.tsx`（20）、`test/style-contract.test.ts`（10）、`test/canvas-subbar.dom.test.tsx`（16）、`test/content-node-handle.test.tsx`（3）、`test/node-definitions.test.ts`（3）、`test/remake-locale.test.ts`（2）共 56 条通过。
- `bunx tsc --noEmit` 通过。
- 插件 0.1.54 已通过 `bun run build:preset:prebuilt` 重新构建并 stage 到 `apps/desktop/.artifacts/system-plugins/content-creation`。
- 未运行 `verify:ui:*`：仅使用开发桌面壳的调试端口做 DOM/计算样式复核。
