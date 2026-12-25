# 内容创作（content-creation）

Astravia 的系统 preset 插件，用节点画布组织提示词、素材生成与处理流程，并通过可扩展编排工作区完成内容创作。
图片与视频是首批内容能力，不作为插件的产品边界。

## 当前范围

- 创作画布：提示词、图片生成、视频生成、素材、输出节点。
- 编排工作区：首批提供视频轨、音频轨、片段添加、移动和裁剪的领域协议。
- 多画布：每个工作区支持多个画布标签页（画布栏位于画布顶部，可新建/切换/双击重命名/删除）；主画布仍写入 `<cwd>/content-creation.json`，其余画布与索引保存在 `<cwd>/.content-canvases/`，Agent 通过 `project` 操作的 `canvas_list`/`canvas_create`/`canvas_use`/`canvas_rename`/`canvas_delete` 管理当前激活画布。
- 项目存储：语义化 schema v6 文档写入 `<cwd>/content-creation.json`；视频媒体输入统一保存为带业务角色的 `mediaSources`（首帧、尾帧、参考图片、参考视频或参考音频），画布布局及其用户/自动所有权单独放在 `view`，jobs、宿主任务句柄、最多 100 个领域历史快照与临时状态保留在插件私有存储，renderer 刷新后会恢复活跃宿主任务与兼容的撤销/重做历史；无工作目录时整体回退到插件私有存储。
- Agent：插件启用后固定贡献一段内容工作流路由提示、内容创作 Skill，以及 `content_creation_search` / `content_creation_execute` 两个模型工具。`search` 默认只返回紧凑操作索引，按 query 或精确 operation ID 渐进披露当前步骤所需 Schema；`execute` 使用轻量 envelope 路由到 `inspect`、`assets`、`edit`、`run`、`generate`、`project`、`template`、`entity`、`media`、`remake`、`interactive`、`h3` 领域操作，并在插件边界再次按完整 Schema 校验嵌套输入。其中 `generate` 是一次直达入口：单次调用即可复用或创建当前工作区项目、添加图片/视频/音频生成节点、可选绑定已导入的图片参考素材并准备运行；视频仍需满足生产方法（方法完整提示词或 `promptPlan`）。`run` 支持 `list`（返回本会话已准备的运行与项目已持久化的生成任务）和 `wait`（等待运行进入终态或超时）；`project` 提供项目清单、创建、激活、导出与导入，登记信息保存在插件存储；`template` 列出并实例化内置工作流模板；`entity` 从文本或节点提示词抽取角色/场景/道具（优先配置的 AI 模型，失败回退确定性启发式，可顺带创建提示词节点）；`media.analyze_reference` 支持本地路径或 http(s) URL 的图片尺寸 / 视频时长与分镜分析；`media.export_file` 可把工作区产物复制到指定交付路径。`template` 同时支持内置短剧样片模板与用户保存的自定义模板（模板库页面可保存当前画布、套用或删除）。路由提示只声明复杂、规范、可审查的工作流适用边界；简单、一次性、要求立即出结果的任务仍走直接能力，但在内容创作工作区内处理单条素材时可使用 `generate` 一次完成。素材导入无需确认，编辑批次直接原子执行，生成计划（包括 `generate` 准备的运行）只有在用户点击全局确认弹窗后才会执行。
- Agent Skill：内置创意概念、工作流操作、图片创作、视频创作、内容质量审查和多资产 Campaign 六个 Skill；模型根据稳定路由提示与 Skill 索引调用宿主 `invoke_skill`，Skill 正文作为工具结果进入消息历史，再按任务读取文生视频、单图动画、首尾帧、全能参考或视频转换资料，而不是由插件按关键词动态注入提示词。高层 `configure_video_shot` 使用五种判别式 `promptPlan` 合同表达各自的世界构建、源图继承、端点过渡、多参考关系或视频变换语义，并拒绝计划类型与实际策略不一致；首尾帧分别使用静态 `image-keyframe` 计划，首帧保留自身已有的合法素材依据，尾帧以首帧产物为唯一视觉参考进行图生图，再强制交给具备 `firstFrame` / `lastFrame` 输入的插值视频模式。
- 内容生产：支持 OpenAI Images、Replicate、Gemini/Veo 与 NewAPI 视频适配器；用户导入素材保存在插件私有素材存储中，生成素材写入工作区 `output/`。
- 导出：本阶段仅预留 Renderer 边界。

## 架构边界

```text
React UI ─┐
          ├─ ContentCreationWorkspace ─ Command reducer ─ ProjectRepository
Agent ─ Agent service ─┘
```

UI 与 Agent 都只能通过 `ContentCreationWorkspace.dispatch()` 修改项目。领域命令保持纯函数，
供应商适配与素材存储位于独立 generation 模块，不进入组件；导出渲染将在后续阶段接入。

Agent 返回的是去除画布视图、时间戳、预览 URL 和私有存储 ID 的语义文档，同时补充节点/任务状态、
当前可用模型能力、语义连接、连通分量、孤立节点、可运行/阻塞节点和可执行诊断。通过 `content_creation_execute`
执行 `edit` 时携带 `expectedRevision` 原子提交完整批次。每类 operation 使用独立的判别式 Schema，并仅在搜索命中后进入模型上下文；普通拓扑边统一使用
`sourceNodeId`、`targetNodeId`、可选 `edgeId` 和语义 `targetInput`。Agent 视频媒体输入由 `configure_video_shot`
唯一拥有并编译为模型实际支持的模式与输入角色；低层 `configure_generation` 仅用于兼容和角色修复，失败会返回稳定错误代码和能力上下文。
本地文件或目录必须先经 `content_creation_execute(operation="assets")` 发现并导入；工作流只保存受管 `blobId`，不保存外部绝对路径。目录默认要求 Agent 明确选择一个文件，批量场景才显式使用 `directoryMode="all"`。
图片/视频生成通过依赖排序的运行计划执行，准备阶段不调用供应商、不消耗生成额度，并通过插件全局弹窗授权运行。
Agent 只提交语义节点和连接，不接触画布坐标；编辑服务会在完整批次上执行确定性的增量拓扑布局，优先保留用户节点，只整理新增节点、自动节点及空间不足时必要的下游走廊。
UI 与 Agent 的每次原子领域编辑共用同一个撤销边界；撤销/重做会创建新的单调 revision。生成任务进度、任务结果与外部文件不进入普通历史，历史恢复也不会取消或移除活动生成任务。
`inspect` 同时返回每个视频节点当前实际采用的生成策略、对应 `promptPlan` 类型、方法说明、输入合同与来源角色，并诊断通用提示词缺少策略方法、首尾帧复用提示词、关键帧误用视频提示词、尾帧未从首帧派生、关键帧模式错误、全能参考缺少语义清单、Agent 自动创建但未复用的 Prompt 节点以及已连接 Prompt 被本地文本遮蔽等问题。Prompt 节点仅用于两个以上消费者共享完全一致的片段，单次使用的提示词默认保存在生成节点。高层视频配置会把动态 Prompt 节点内容与分策略编译后的导演计划显式组合，保证画布连接、创作方法和实际请求一致。

## 设计分析

下一阶段的画布、节点、操作面板、模型注册和生成任务设计，以 [docs/README.md](./docs/README.md) 为分析入口。该目录分别记录 Open-AI Canvas、TwitCanva、Nodetool 和 Loomic 的参考结论；时间线暂不在本轮分析范围内。
