# ADR-0230：桌面引导浮层基础能力（跨应用 Guide / 预演标注）

## 状态

已接受（accepted）。

## 背景

千里眼在「仅指引（Guide）」与「预演（Dry-run）」模式下需要把标注画在用户正在操作的目标窗口上。
自有窗口目标已由插件全局插槽里的 DOM 标注层实现；当操控目标切换到「最前应用（frontmost）」时，
目标应用是独立进程，插件的 DOM 标注层只能画在 Astravia 自身窗口内，位置完全不对，
此前的实现只能把引导步骤留在活动面板里，用户在目标应用上看不到任何标注。

桌面操控基础能力已经拥有前台窗口的元素快照、截屏与动作执行（ADR-0226），
前台坐标统一为「目标窗口内的 0–1000 网格」，但缺少一个宿主拥有的标注显示通道。

## 决策

1. 在 `cap.foundation.astravia.desktop-control.*` 家族新增基础能力
   `cap.foundation.astravia.desktop-control.overlay`：
   - 输入 `{ target, annotations, answer? }`，`annotations` 为至多 32 条
     `point` / `box` / `step` / `target` 标注（0–1000 网格、可选标签与步骤序号）；
     `annotations` 为空且无 `answer` 表示清除。
   - 仅接受 `frontmost` 目标；由宿主 `DesktopControlService` 处理，不改 revision、不经过动作引擎。
   - 宿主按「最近一次前台元素快照的窗口边界」定位浮层；macOS 直接使用 AX 窗口 frame，
     Windows 使用 `desktop-control` 脚本返回的前台窗口矩形并通过 `screen.screenToDipRect` 转成 DIP。
2. 插件侧扩展 `desktopControl.overlay`，插件权限与 `frontmost` 一致（`desktop-control.frontmost`）；
   capability grant 在 `DESKTOP_CONTROL_FRONTMOST` 时包含 `OVERLAY`。
3. 宿主用独立的透明、无边框、置顶、忽略鼠标事件的 `BrowserWindow` 渲染浮层，
   样式与插件自有窗口 DOM 标注层一致（引导蓝点/蓝框、预演琥珀色目标、步骤徽标、解答卡片）。
   浮层随桌面操控服务释放；空内容或 `clear` 时隐藏，不销毁窗口。
4. 千里眼编排在 `frontmost` 目标下把引导步骤、`answer`/`say` 文本、预演待确认目标同步到该浮层；
   新指令、`clear`、取消以及非 Guide 收尾时清除；Guide 收尾后保留到下一次清除。

## 备选方案

| 方案 | 结论 | 原因 |
| --- | --- | --- |
| 在 `act` 里新增 overlay 动作类型 | 否决 | 会让「标注」进入动作合同与 revision/权限校验路径，语义错位且影响两个引擎的 exhaustive 分支 |
| 插件用透明窗口自行覆盖 | 否决 | 插件没有创建原生窗口的权限；窗口定位需要宿主持有的前台窗口边界 |
| 仅把标注写入活动面板 | 否决 | 用户在看的目标应用上没有任何提示，Guide/预演不成立 |
| 全屏覆盖而不做窗口边界换算 | 否决 | 多显示器与窗口偏移下会错位；复用快照的窗口边界换算最准确 |

## 后果

- `capability-sdk` 目录新增 1 个基础能力（45→46），生成的能力目录文档需要随脚本更新。
- `DesktopControlEngine` 增加可选的 `frontmostWindowBounds()` 查询；两个平台引擎在元素快照时缓存窗口边界。
- 宿主主进程新增一个常驻透明浮层窗口（仅在跨应用标注有内容时显示），在桌面操控服务释放时销毁。
- 跨应用 Guide/预演现在可以在目标应用窗口上显示与自有窗口一致的标注；不引入新的系统权限。
