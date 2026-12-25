# 0020 画布侧栏与画布控件样式统一

- 状态：已接受
- 日期：2026-12-24
- 关联：ADR 0019

## 背景

节点列表侧栏的搜索输入框继承了插件根容器的 16px 宿主默认字号，明显大于同侧栏 12px 的筛选 chip、列表标签与 11px 的副标题；插件各界面根容器也缺少基础字号与行高，导致部分未显式设置字号的文本、表单控件随宿主默认值漂移。抽屉标题 13px 与 24px 计数徽标在视觉层级上偏弱/偏大。材料表单输入框为 11px + 4px 圆角，与其它统一为 12px + 8px 圆角的输入控件（搜索框、节点 Dock、3D 输入框）不一致。

## 决策

1. **统一基础排版**：`.otv-flow-wrap`、`.otv-storyboard`、`.otv-rail`、`.otv-drawer`、`.otv-d3d-root`、`.otv-d3d-shell`、`.otv-panel`、`.otv-popover`、`.otv-canvas-topbar`、`.otv-canvas-subbar`、`.otv-canvas-bottom-bar` 统一 `font-size: var(--od-text-md)`（13px）、`line-height: 1.45`、`color: var(--otv-text-1)`；全局表单元素 `font-family: inherit`。
2. **搜索框统一**：`.otv-search-wrap input` 使用 `--od-text-sm`（12px）、`line-height: 1.4`、`font-family: inherit`，占位符 `--otv-text-3`；聚焦时与 `.otv-input` 一致显示 `--otv-focus` 边框 + 2px 聚焦环。
3. **抽屉标题层级**：`.otv-drawer-title` 提升为 `--od-text-body`（14px）/600；标题旁计数徽标统一为 20px 高、`--od-space-6` 水平内边距、11px 字号。
4. **材料表单控件**：输入框/下拉/文本域统一 `--od-text-sm`、`--otv-radius-sm`、6/8 内边距与继承字体。
5. **字面字号清理**：subbar 计数徽标 `10px` 改为 `var(--od-text-step-10)`；3D 导演台根容器基础字号改为 `--od-text-md` 与统一行高。

## 与上游一致性

| 项目 | 修改前 | 修改后 | 上游一致 |
| --- | --- | --- | --- |
| 根容器基础字号 | 继承宿主 16px | 统一 `--od-text-md`（13px） | 一致（上游 body 同为 `--od-text-md`） |
| 侧栏搜索输入 | 16px | 12px、继承字体、统一聚焦环 | 一致 |
| 抽屉标题/计数 | 13px / 24px 徽标 | 14px / 20px 徽标 | 标题与列表层级更一致 |
| 筛选 chip / 列表标签 / 副标题 | 12 / 12 / 11px | 保持不变并成为侧栏基准 | 一致 |
| 材料表单控件 | 11px + 4px 圆角 | 12px + 8px 圆角 | 统一控件合同 |
| 3D 根字号 | 14px | 13px | 统一基准 |

## 验证

- `test/style-contract.test.ts` 新增合同测试：根排版与表单字体继承、搜索输入字号/聚焦环/占位符、抽屉标题与计数徽标、材料表单控件、subbar token 字面值清理。
- `canvas-rail.dom.test.tsx`、`studio-pages.dom.test.tsx` 通过。
- CDP 实测：搜索输入 12px、chip 12px、列表标签 12px/600、副标题 11px、抽屉标题 14px/600、计数徽标 20px 高、界面根字号 13px；无 16px 文本残留。
