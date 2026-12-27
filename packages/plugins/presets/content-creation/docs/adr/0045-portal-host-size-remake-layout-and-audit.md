# ADR 0045：顶层弹窗宿主尺寸修正、Remake 工作台单列改版与插件审计清理

## 背景

1. 上一轮把弹窗与工作台浮层移到 `document.body` 下的 `#content-creation-portal-root` 后，宿主元素没有定位与尺寸样式：相对定位/百分比高度的剪辑工作台（`.cc-ve-overlay`）高度塌陷为 0，打开后一片空白；3D 导演台根节点（`.cc-d3d-root`，`height: 100%`）按自动高度排版并撑出宿主滚动高度，鼠标滚轮会滚动页面并露出错位的 3D 导演台布局，建模弹窗的绝对定位遮罩也随之错位。
2. 旧版 Remake 工作台（`RemakeWorkbench`）使用左（方案列表）/中（编辑区）/右（制作与校验）三栏加顶栏的栅格，阅读动线分散。
3. 插件审计发现若干未使用声明，以及示例项目《赛博长安》的 `videoUrl` 写成字符串字面量 `"assets_samples_cyber_changan_mp4"` 而不是导入的资源 URL 的真实缺陷。

## 决策

1. **顶层宿主固定为全屏层**：在 `global-base.css` 定义 `.cc-portal-root { position: fixed; inset: 0; z-index: 1000; overflow: hidden; overscroll-behavior: contain; pointer-events: none; }`，并给直接子元素恢复 `pointer-events: auto`。剪辑工作台、3D 导演台、对话框和弹窗遮罩都获得全屏包含块，不再撑出宿主滚动高度，也不会被滚轮带出背景。
2. **Remake 工作台改为居中单列阅读布局**：顶栏保持吸顶并改用内阴影分隔线；方案列表改为横向滚动的胶囊卡片条；编辑区与制作/校验区改为单列，制作面板在宽容器下以自适应卡片网格排布，移除 960px 三栏栅格规则。同步更新样式契约断言。
3. **补齐定妆照相关能力**：Remake 工作台角色编辑区新增定妆照上传、从本地角色库选择与清除定妆照，上传后写入本地角色库并同步到 `photoUrl` / `libraryItemId`。
4. **清理未使用声明并修复示例视频地址**：移除未使用的导入/变量；把示例项目的 `videoUrl` 改为引用导入的视频资源。

## 影响

- 画布节点/侧栏按钮打开的剪辑工作台、3D 导演台、3D 建模弹窗恢复正常显示，滚动鼠标不再带出后台工作台。
- Remake 工作台从三栏加顶栏改为居中单列，编辑与制作信息顺次阅读，方案切换不占侧栏宽度。
- 示例项目视频地址可正常解析。

## 验证

- `bunx tsc --noEmit` 通过。
- `test/style-contract.test.ts` 新增宿主全屏契约断言并更新 Remake 工作台布局断言（16 条通过）。
- `test/remake-workbench.dom.test.tsx` 新增角色库绑定定妆照用例（13 条通过）。
- `test/plugin-portal.test.ts`、`test/remake-project.test.ts` 通过。
