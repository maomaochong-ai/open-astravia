# ADR 0047：顶层弹窗挂载点放入作用域根内部

## 背景

插件样式被编译进 `@scope ([data-astravia-plugin-root="content-creation"])`。此前的顶层宿主 `#content-creation-portal-root` 自身带有该属性并同时承载 `.cc-portal-root` 类；但 `@scope` 规则不会应用到作用域根元素本身，导致 `position: fixed; inset: 0` 未生效，宿主停留在 static 文档流底部（计算位置在视口外），打开剪辑器/3D 导演台等工作台时界面全黑，点击节点入口看不到内容。

## 决策

- `#content-creation-portal-root` 只作为带 `data-astravia-plugin-root` 的作用域根；真正的 portal 挂载点是它内部新建的 `.cc-portal-root` 子元素，确保 `.cc-portal-root` 与 `.cc-portal-root > *` 规则落在作用域根的子孙上而正常生效。
- 同时在挂载层上写入内联全屏固定定位（`position: fixed; top/right/bottom/left: 0; z-index: 1000; overflow: hidden; overscroll-behavior: contain; pointer-events: none`），样式加载前也保持视口尺寸。

## 验证

- `test/plugin-portal.test.ts` 断言外层宿主挂载于 `body`、内层 `.cc-portal-root` 位于其下并带内联固定定位。
- `test/media-lightbox.dom.test.tsx` 断言对话框挂载在内层挂载层并脱离活动面板。
