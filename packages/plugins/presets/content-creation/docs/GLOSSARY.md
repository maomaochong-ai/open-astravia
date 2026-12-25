# Content Creation 术语表

- **Remake hub（短剧改编页）**：`RemakeStudioPage` 渲染的创作入口页，对应上游 `AdaptStudio` 的 hub 视图。包含 hero、来源 tab、composer 卡片、最近改编和「从样片开始」画廊。不是旧版三步 launchpad，也不是 Remake 工作台。
- **Remake plan（改编计划）**：`RemakePlan`，包含 `adaptedTitle / logline / aspectRatio / characters / scenes / shots`。它是改编流程的领域产物，不包含原片拆解、剧本草稿或改编版本历史。
- **Remake workbench（改编工作台）**：`RemakeWorkbench`，用于编辑并应用已保存的 `RemakePlan` 到当前项目画布；它与 Remake hub 是两个界面。
- **Built-in sample（内置样片）**：`STUDIO_SAMPLES` 中的本地样例（`StudioSample`），包含封面、样片视频、镜头静帧与预置 `RemakePlan`。
- **Sample workflow（样片工作流）**：把内置样片应用到画布后得到的节点图：角色图 / 场景图 / 镜头提示词 / 镜头视频 / 输出节点。
- **Recent remake（最近改编）**：`StoredRemakePlan` 列表项，也是本地持久化的改编会话摘要（名称、计划、更新时间、封面、来源、改编版本列表与已应用工作流），不是上游服务端完整会话。
- **Remake session（改编会话）**：点击最近改编后恢复的本地会话记录，对应上游 `AdaptSessionDetail` 的本地简化版；一个会话包含一个来源、一个或多个改编版本（runs）和至多一个已应用工作流摘要。
- **Remake workspace（改编工作区）**：点击最近改编后从 Hub 同页切换出的三步视图（拆解与改编 / 选角与剧本 / 开拍成片），顶部有「全部原片」与「拆解新原片」；与 `RemakeWorkbench`（计划编辑工作台）是两个界面。
- **Upstream alignment（上游对齐）**：以 `D:\open-source-projects\opentv` 的当前实现与互动影游页（`InteractiveHubView`）为基准，在插件侧保持同一 DOM/CSS 类名合同、设计令牌与交互流程，同时保留本地基础设施边界（无服务端、本地资产存储）。
