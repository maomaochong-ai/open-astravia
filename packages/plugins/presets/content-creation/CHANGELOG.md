# Changelog

## [Unreleased]

### Changed

- Remake 工作台统一三栏卡片布局与弹窗化披露（ADR 0032）：左中右三栏改为统一 16px 圆角、细边框、同一表面色与 10px 间距的卡片，去掉全高直角分栏线和各栏不同底色；顶部栏改为独立卡片（标题块 + 不换行的操作组），窄容器下操作组按宽度自动等宽成列；制作阶段工具条、逐镜操作与底部操作改用确定性网格避免按钮随意换行；「查看拍摄提示词」与「更多镜头设置」改为带焦点管理、Escape/遮罩关闭的圆角弹窗，拍摄提示词弹窗支持分块展示与复制提示词；制作阶段「刷新状态」在加载期间保持可点击，可强制刷新取代缓慢的项目加载；去掉右栏自身的容器查询声明，修复首帧右栏三个面板塌陷为 0×0、只显示空卡片的问题。
- 修复模板详情弹窗「同类模板推荐」卡片被通用 `.ig-btn` 的 32px 高度压扁、内容溢出而弹窗体不可滚动的问题：`.otv-tpl-related-card.ig-btn` 恢复自然高度/纵向布局，封面设置 `flex: 0 0 auto` 保持 16:9，弹窗内容超出时可通过滚轮滚动查看。
- 小地图始终右侧锚定：默认保持在画布右下角；当选中节点的参数 Dock 会遮挡它时，只沿右侧向上抬到 Dock 上方 8px，不再跳到左侧或右上角（`src/canvas/minimap-placement.ts`）。
- 资产侧栏卡片样式对齐与功能修复（ADR 0031）：卡片名称样式改为只在资产页卡片生效，抽屉素材名称恢复 11px/500；添加按钮补回 `flex-shrink: 0`，不再被长文件名挤窄；可预览卡片的覆盖按钮接手拖拽，预览按钮 cursor 与拖拽区域对齐参考实现；远端模板素材不再被归入生成历史，搜索同时匹配生成路径，切换页签/筛选后自动剔除不可见的已选素材。
- 视频节点兼容中继服务生成修复（HTTP 404）：
- 画布空态、节点选中、画布选择箭头与触控平移修复（ADR 0030）：
- 模板新开画布
- 资产上传、媒体满铺与上游模板库移植（ADR 0027）：资产库上传改为有界并发探测（图片读宽高、视频/音频读宽高与时长），坏文件和不支持类型逐个跳过并在界面提示失败/跳过数量，不再整批中断或静默失败；媒体节点在资产尚无尺寸时保留上一次自动测得的尺寸，配合导入时记录的资产尺寸/视频元数据，节点卡片按图片和视频实际比例铺满（不再因回落到模板比例而出现上下/左右黑边）。模板库从上游 Prism 目录移植全部 139 个可见模板（112 个画布模板 + 27 个参考模板，含封面与预览节点），画布模板按需懒加载图数据；模板节点自带的远端图片/视频以 `remote` 资产来源直接流式显示（持久化支持、导出跳过远端字节），应用时预校验边避免不兼容连接中断整批命令。
- 画布交互修复（ADR 0026）：资产库移除冗余的上传按钮，4 个页签统一为单行 chip，点击「上传素材」页签直接打开文件选择器；修复删除节点后迟到的自动测高/尺寸回调触发 `node not found` 并被显示为「无法保存内容创作项目」的问题（过期节点命令静默忽略）；顶部错误横幅新增关闭按钮；小地图补齐上游行为（选中节点且舞台较小时收缩为 112×84，被参数 Dock 遮挡时避让到左侧或上方，底部间距考虑 Agent 启动器）；修复底部 Dock 点击「互动影游」总是打开 Hub 而不是上次打开的故事的问题（含入口回调被回退覆盖与 StrictMode 下恢复 effect 被跳过两层原因）。
- 画布性能优化（ADR 0025）：节点工具条只在可见时订阅视口变换，平移/缩放不再让所有节点重渲染；平移视口状态只在选中节点、Dock 需要定位时更新，缩放显示与拖动位置按动画帧合并；节点自动测高只在内容变化时测量，不再随悬停或选中反复读取布局；画布打开时只为当前画布节点引用的资产（画布资产工作集）解析预览，无关项目更新不再重新解析；可见性检测由 400ms 轮询改为 IntersectionObserver；抽屉关闭时不再筛选节点/资产，背景与小地图元素保持稳定；视口与节点增加合成层与布局隔离样式。
- 画布剩余差距闭环（ADR 0024）：3D 节点 Dock 的「AI 建模」按钮可用，会把建模需求发送到宿主对话 Agent（无活动会话时创建会话），空输入禁用、发送中显示加载态；「打开 3D 导演台」按钮不再错误显示双击提示。底栏任务徽标改为打开任务队列弹层，列出活动与最近任务并可定位节点、取消活动任务（按任务取消，节点回到空闲，失败/成功迟到事件不会覆盖取消状态）。保存失败时保留内存修改并在底栏显示「保存失败 · 重试」，正常时显示同步状态 pill。媒体节点预览补上游 `.otv-original-preview` 容器类；同一节点存在多个成功生成版本时，Dock 显示 `.otv-node-takes` 版本切换。修复重新加载项目后历史快照因 `subtitleTrackHidden` 默认值不一致而丢失撤销记录的问题。
- 画布交互与侧栏审查修复（ADR 0023）：点击节点端口可直接打开兼容节点创建菜单；节点列表类型筛选补齐脚本、导演与 3D 节点，不再只有 7 类；从连接菜单创建「分镜脚本」不再误建为提示词节点；画布顶栏当前画布按钮改用画板图标且长名称不再挤压，重名画布在切换列表中带 `#n` 序号；素材广场「打开模板库」按钮恢复正常控件高度；画布根容器统一继承设计系统字体、字号与行高；3D 机位同步在无相机时显示正确的本地化提示。
- 提示词优化稿行为校正（ADR 0022，ADR 0003 / 0007 合同）：提示词节点编辑区显示原提示词，优化稿仅作为输出块且与原提示词相同时不再重复显示；在 Dock、展开编辑器或卡片内联编辑提示词后自动清除过期的优化稿，未提供新优化稿时 `node.update` 也会清理旧值；脚本节点与导演节点一样把优化结果直接写回提示词（对脚本生成实际生效）；优化稿标签随界面语言本地化。
- 画布页审查修复（ADR 0022）：画布顶部文档标签行占满容器宽度，第二个标签不再被压缩裁切；画布运行可用性与底栏范围运行统一解析生成器/导演/脚本节点的提示词来源（支持连接文本与导演 `outputText`），底栏「运行当前分镜 / 全部」补齐脚本节点执行，Dock 脚本生成在无本地提示词时使用已连接文本；用户自建的材料预设重新支持拖放到画布；侧栏节点列表搜索同时匹配提示词与模型标识。
- 统一画布侧栏与控件排版（ADR 0020）：插件根容器统一 13px 基础字号/1.45 行高，侧栏搜索框由继承的 16px 改为 12px 并补上统一聚焦环与占位符颜色；抽屉标题提升为 14px、计数徽标收紧为 20px；筛选 chip、列表标签、副标题与材料表单控件统一到同一字号与 8px 圆角体系，清理 subbar 字面字号。
- 统一界面字体、圆角、间距与字号并修复多处布局问题（ADR 0019）：画布节点/故事板/侧栏/3D 导演台统一使用设计系统字体；节点提示词内部间距、底栏按钮字号与实体标签间距统一；无边框空态媒体节点与编辑器节点底部不再出现灰带；故事板视频卡片改为与图片卡片一致的 4 列 4:3 卡片与圆角；节点列表筛选条改用节点类型图标，不再显示空白方框占位；3D 导演台六个工具标签改为单行横排、恢复三栏布局使右侧属性面板完整显示、底部提示条相对视口居中，并修正检查器字号与滑块裁切。
- 修复所有节点空态样式不一致与有文字的分镜脚本节点仍被判为空态的问题（ADR 0018）：`node.update` 在 `prompt` 变化时重建陈旧的空 `promptDocument`，读取旧项目时也会回退到 `prompt`，有文字的节点不再进入 frameless（padding 0）导致文字贴边裁切；提示词与音频空态改为 surface 直接子项，统一使用富空态 20/24 内边距与 `min-height: 244px`（提示词图标对齐上游 `align-left`），并像导演/脚本节点一样按内容自动测高。
- 修复节点卡片文字被边框裁切与底部按钮偏上：富空态节点不再被 `.otv-node .otv-media-empty` 强制撑满父高度（消除测高反馈与富空态内容截断），空态脚本节点的实体标签移入富空态内容流并保留内边距；节点底部操作栏加 `margin-top: auto` 贴合节点底边，脚本卡片自动测高可正确收敛到内容高度。
- 修复空态分镜脚本节点内容被裁剪（ADR 0010 修订、ADR 0012 补充）：空态脚本节点带入实体标签后高度超出固定 248px 并被 surface 裁切；脚本节点现与导演节点一样按实际内容自动测量高度并回写（保留空态宽度 292px / 非空 440px 的内容自适应规则，手动调整尺寸后不再覆盖）。
- 补齐上游命名映射（ADR 0010 修订）：新增统一映射层，连接解析接受上游输出句柄 `out_text / out_image / out_video / out_audio` 与输入别名 `ref_image`（兼容旧脚本 `media`）；脚本文档接受上游 `model` 别名并在序列化时同时写出 `modelKey` 与 `model`；模板与自定义模板导入映射上游节点类型、模型字段、完整 `ScriptShot` 字段并重映射镜头节点绑定；自定义模板导入不再把 `director` 降级为提示词节点。
- 分镜脚本节点对齐补齐（ADR 0010 修订）：补齐 LLM 生成分镜管线（「生成分镜脚本文本」、Dock、工具条运行与底栏运行全部会实际生成并写回 `scriptShots` 与 `outputText`，失败进入错误条并可重试）；内联编辑显示 `outputText` 输出块并把输出计入空态判断；提取角色支持 `prompt → outputText → 镜头文本` 兜底来源并为角色创建提示词节点；脚本节点显示项目实体标签；输入端口拆分为「创意/文本 + 参考图 + 参考视频」；镜头数据补齐 `lighting / characters / motionPrompt / sfxPrompt / handoff / sceneId / lines` 并持久化。
- 分支对比入口与界面（ADR 0017 补充）：节点右键菜单新增「A/B 分支对比」；画布左上角项目菜单新增「分支 / A/B 分支对比」入口并显示当前/其他分支计数；新增左右分栏分支对比弹窗，展示当前分支与其他分支的节点素材缩略图、类型、状态与文本摘要，可一键定位节点到画布。
- 对齐上游导演分支与运行范围（ADR 0017）：根据导演 `scriptShots` 的图片/视频/音频/提示词节点绑定推导当前分支与其他分支（重新拆解后保留的旧稿自动归入其他分支），存在其他分支时节点标题显示「当前 / 其他分支」前缀；底栏主按钮切换为「运行当前分镜 (N)」只运行当前绑定分镜，当前分镜为空时禁用并提示重新拆解，其他分支存在时提供「运行全部」范围菜单并提示额外费用；拆解生成的镜头视频连接到导演节点以支持下游推导。
- 节点工具条补齐 A/B 分支对比（ADR 0007 修订）：点击后复制当前节点为 `(Branch B)` 分支节点并复制入边、( +30, +220 ) 放置、清除旧输出与错误并自动选中；分支节点保留提示词、模型与分镜等配置。
- AI 分镜导演节点继续对齐上游（ADR 0007 修订）：导演卡片不再固定 300px 高，按输入条、实体标签、按钮等实际内容自动测量并回写高度（手动调整尺寸后保持手动高度），Dock 定位随实际高度更新。
- AI 分镜导演节点继续对齐上游（ADR 0007 修订）：拆解生成的 `outputText` 标签与分隔符跟随界面语言（英文界面不再写中文标签）；拆解前检查宿主模型清单，未配置可用模型时直接给出本地化提示。
- AI 分镜导演节点继续对齐上游（ADR 0007 修订）：Dock 补齐页脚运行按钮、提示词字符数与模型/比例设置行，运行按钮随拆解显示加载态并调用统一导演执行；@ 引用菜单加入已连接画布节点并支持插入节点输出引用；预设提示词值改为随界面语言本地化；导演连接文本来源改为忽略入边句柄并去重；拆解失败在卡片显示错误摘要、可在错误条重试，错误信息随项目持久化。
- AI 分镜导演节点交互对齐（ADR 0007 修订）：移除节点外 Dock 中重复的「自动搭建」复选框、「拆解分镜工作流」「提取角色」与重复「生成分镜」按钮，卡片内保留与上游一致的复选框与两项操作；修复 Dock 中点击无效果的按钮：画布引用/@ 引用菜单可正常打开（无素材时展示空态）、预设提示词可追加到输入框、模型/比例设置生效且移除无实际作用的画质下拉、提示词优化会直接应用结果；卡片拆解/提取/工具条运行在提示词为空时回退到已有 `outputText` 或连接文本，空提示词返回本地化提示。
- AI 分镜导演节点执行闭环（ADR 0007 修订）：多选「运行所选」与底栏「运行全部」现会执行导演节点拆解；拆解期间节点进入 `running` 状态（卡片显示生成覆盖层、按钮禁用），成功回到 `idle`、失败置为 `failed`；拆解结果写入 `outputText`，下游文本节点优先读取该输出，编辑提示词会清除旧输出。
- 修复分镜脚本与导演节点在项目文档中的持久化：序列化/反序列化补齐两种节点及 `scriptShots`、`autoCreateWorkflow`、`outputText`、`modelKey` 字段，刷新或重开项目不再丢失节点。
- 导演节点停靠栏补齐生成模型选择（宿主 `ModelPicker`，写入节点 `modelKey` 并传给拆解服务）与展开提示词编辑器；收起时保存会重建提示词文档并清除旧输出。
- 修复小地图只能拖动、不能点击定位的问题：点击小地图按点击位置以当前缩放居中画布，并补齐无障碍描述与视口框描边（ADR 0014 修订）。
- AI 分镜导演节点第二轮对齐（ADR 0007 修订）：卡片拆解/提取在本地提示词为空时使用已连接文本，拆解按钮加入本地加载态；停靠栏「自动搭建分镜工作流」checkbox 与节点 `autoCreateWorkflow` 同步，卡片、停靠栏与工具条共用同一状态。
- 修复分镜脚本节点显示 `node.kind.script` / `node.script.try.*` 与旧节点持久化脏名称（如 `node.kind.script 2`）的问题：插件升至 0.1.34 并重新打包、stage 到系统插件目录，以便宿主刷新语言包；名称解析兼容两种历史格式。
- 修复横向视频节点左右黑边
- 修复图片节点上下黑边与节点变量名
- 节点产出素材后按真实宽高比重算节点尺寸
- 节点参数 Dock 在拖动节点期间实时跟随（ADR 0012 修订）；新增节点语义边与流动连接线（ADR 0013）：边按文本/图片/视频/音频通道着色，选中/运行中/相连节点与拖线时叠加流动光带，边中点悬停可一键断开。
- 画布底部 Dock 补齐输入设备按钮（自动/触控板/鼠标）并收敛到弹层（ADR 0014），选择结果持久化并影响画布滚轮缩放/平移行为。
- 导航/节点文案修复：导演节点操作通知与 3D 场景提示词不再直出 `{{shots}}` / `{{title}}` / `{{count}}` / `{{camera}}` 占位符；补齐资产库、导出成片、新建角色/场景等缺失文案。
- 新增独立「分镜脚本」画布节点（ADR 0010 修订）
- 「AI 分镜导演」节点进一步对齐上游（ADR 0007 修订）：上游文本来源扩展到提示词/分镜脚本/导演节点，工具条新增运行按钮，提取角色禁用条件与输入条标题对齐。
- 节点点击后的上方工具条与下方参数 Dock 改为跟随选中节点与视口定位（ADR 0012）：工具条按视口裁剪 offset 并在贴顶时右对齐；Dock 默认位于节点下方、底边空间不足时翻转到上方、水平夹在画布内，并带弹出方向与最大高度变量。
- 画布节点视觉与交互按上游 OpenTV 逐节点对齐
- 参考 Cloudflare Code Mode 的渐进式能力发现
- `add_node` / `update_node` 不再重复暴露视频 `promptPlan`；Agent 视频创作计划由 `configure_video_shot` 单一高层操作拥有，避免通用节点编辑 Schema 携带整套视频方法合同。
- 修正编辑工具及工作流文档中已失效的首次调用确认说明；保留六个 Skill 的原有功能描述与专业流程。
- 移除 `content_creation_edit` 的副作用声明与宿主首调确认，编辑直接执行；`content_creation_run` 的生成计划全局确认保持不变。
- 内容创作的四个领域工具改为固定模型工具面，不再按用户消息关键词逐轮启停；插件移除动态 System Prompt Provider，改为固定贡献一段简洁的工作流路由提示，明确复杂、规范、可审查的生产任务应使用内容工作流，简单、一次性、要求立即出结果的任务应走直接能力；专业方法由宿主 `invoke_skill` 按需返回到消息历史，工具 Schema 与提示词内容不再跨 Turn 变化，并移除不再需要的 `agent.tools.control` 权限。
- Prompt 节点明确收敛为可选的多消费者复用原语：Agent 默认将单次使用的提示词保存在生成节点，并在自动 Prompt 只有一个消费者时通过 readiness 给出可修复诊断；操作 Schema 与工作流 Skill 提供一致的选择规则。
- 四个领域工具的 description 重写为“正向触发、反向边界、必要前置、副作用、关键返回”的简洁路由合同，并按 `tools/` 下的独立模块拆分名称、模板字符串描述、Schema 与 handler；`content_creation_edit` 的视频方法教程移回按需 Skill/reference，`assets` / `edit` 明确替代路径，关键 action/ID/批次字段和全部 operation 判别分支补齐模型可见语义说明，同时保留 run 全局确认边界。

### Added

- `content_creation_execute` 新增 `generate` 一次直达操作：单次调用自动创建或复用当前工作区项目、把图片/视频/音频生成节点落到画布（图片可绑定已导入的参考素材，音频可设置音色），并准备运行交给既有全局确认弹窗；视频同样经过生产方法校验，未确认前不消耗生成额度。
- `run` 操作新增 `list` 与 `wait`：`list` 返回本会话已准备/活动运行及目标项目持久化的生成任务，`wait` 在限定 `timeoutMs` 内等待运行进入终态，补齐跨运行的任务查看与等待能力。
- 新增 `project` 操作：项目清单（插件存储登记）、创建/初始化、激活打开画布、导出语义文档与导入（非空项目需 `overwrite=true`）。
- 新增 `template` 操作：列出并实例化内置工作流模板（当前来自内置短剧样片），支持类别过滤与 revision 校验。
- 新增 `entity` 操作：从文本或节点提示词抽取角色/场景/道具，优先使用配置的 AI 模型并回退到确定性启发式，可一次创建对应提示词节点。
- `media` 新增 `analyze_reference`：分析本地路径或下载 http(s) URL 的图片尺寸或视频时长/分辨率/分镜窗口。
- 插件 `package.json` 版本与 `plugin.json`/`ability.json` 统一为 `0.1.31`。
- 自定义工作流模板：模板库页面可把当前画布保存为自定义模板、套用（节点追加到空白位置并自动排布）或删除；`template` 工具同时列出并使用内置与自定义模板。
- `media.export_file` 交付动作：把工作区内的输出文件复制到指定交付路径（对应 `--out` 便利）。
- 修复 3D 导演台节点快照图片触发浏览器原生拖拽导致节点无法拖动；锁定节点的画布标题栏锁图标现在可直接点击解锁。
- 修复剪辑工作台中心预览：按所选画幅显示对应比例画幅框与分辨率标识，图片/音频/视频按真实素材类型渲染（生成图片不再被当作视频播放）。
- 收敛冗余入口：剪辑工作台内的导出按钮只保留顶部一处，项目菜单移除重复的“导出成片”项（与“剪辑器”指向同一页面）。
- 短剧样片/模板套用时新增增量布局避免与已有节点重叠；画布已有内容时应用样片需要二次确认，不再静默覆盖视觉位置。
- 多画布标签页：画布顶部新增画布栏，可新建、切换、双击重命名、删除画布；主画布保持 `<cwd>/content-creation.json` 兼容，其余画布与索引存于 `<cwd>/.content-canvases/`；Agent `project` 操作新增 `canvas_list` / `canvas_create` / `canvas_use` / `canvas_rename` / `canvas_delete`，所有编辑作用到当前激活画布。

### Fixed

- 对齐上游审查修复：`media.export_file` 与 `media.analyze_reference` 拒绝父级穿越和越出工作区的路径，`export_file` 也不允许导出项目元数据文件；模板套用重映射 `promptSourceNodeId` / 资源绑定并支持重复套用；项目导入生成新的 `projectId` 并清空任务；`generate` 运行准备失败时回滚已创建的节点；剪辑工作台默认画幅改为按首个可视素材/节点比例推断；画布标签重命名改为内联输入（不再依赖 Electron 不支持的 `window.prompt`）；实体抽取对凭据/网络等致命 AI 错误直接报错，并持久化合并实体；`project.create` 不再静默覆盖已有项目；切换画布与写队列串行化；项目导出/导入支持携带 `assetFiles` 素材包。
- MiniMax H3 本地生成新增 720p、1K 和 2K 三档分辨率，默认使用 1K 档；分辨率选择会按所选宽高比确定性写入 ComfyUI 的宽高控制链路，不再使用模糊质量词、MP 或历史工作流中的尺寸。
- 视频 Agent 方法按文生视频、单图动画、首尾帧、全能参考和视频转换拆为可确定性路由的独立参考资料；`configure_video_shot.promptPlan` 改为五种判别式创作合同并分别编译世界定义、源图继承、端点过渡、多参考关系和视频变换语义，运行时拒绝计划与解析策略不一致，`inspect` 返回对应方法与输入合同。
- Agent 编辑操作改为按 `type` 判别的严格合同，普通连线统一为 `sourceNodeId` / `targetNodeId` / `edgeId`；高层视频配置吸收重复媒体连线、组合动态 Prompt 与导演计划，并提供与当前操作一致的恢复建议和遮蔽诊断。
- 图片生成节点新增用户侧「图片重绘」工作区：可在原图上绘制矩形、自由笔刷、箭头和文字标注，填写区域指令后交给支持 `image-to-image` 的图片模型生成新图；该能力仅由画布 UI 触发，不加入 Agent 工具或项目文档。
- 创作画布新增持久化撤销/重做：用户与 Agent 的领域编辑按原子批次进入同一历史栈，支持底部 Dock 按钮与 `Ctrl/Command+Z`、`Ctrl/Command+Shift+Z`（Windows 兼容 `Ctrl+Y`）；生成任务进度和结果不进入普通历史，活动生成节点也不会被历史恢复移除。
- 视频生成节点的首帧与尾帧现在可从已连接图片节点和项目素材中选择；图片节点来源会持续跟随上游最新输出，本地上传入口保持可用。
- 创作画布左下角缩放控件顺序为放大 → 当前百分比 → 缩小 → 适应画布；百分比可点击恢复默认缩放，并统一列宽避免文字竖排。
- 创作画布默认以 100% 打开：去掉打开时的自适应缩放，仅在默认比例下平移居中已有内容。
- Agent 新增高层 `configure_video_shot` 镜头计划：按明确控制需求选择单图、首尾帧或全能参考；首尾帧分别编译静态关键帧提示词，全能参考生成稳定的素材别名、语义角色与媒体引用清单，并通过 inspect 暴露实际策略和方法诊断。
- 内容创作 Agent 会按最近用户意图确定性加载匹配的 Skill 与场景参考资料；视频提示词新增结构化 `promptPlan` 编译、实际生效提示词质量门禁和可操作诊断，避免模型跳过专业方法后提交泛化镜头描述。
- 创作画布左上角新增项目菜单，集中展示当前工作区的节点、素材、可用模型与生成任务，并提供内容定位、默认缩放和插件生成服务设置入口。
- Agent 创建和插入工作流节点时新增确定性增量拓扑布局：只整理受影响连通分量，优先保留用户位置，在空间不足时最小平移相关下游走廊，并保持锁定节点不动。

### Fixed

- 修复短剧改编启动页（RemakeStudioPage）样式与布局错乱：补齐 `remake-shell.css` 中缺失的 `.rmk-field` 与 `.rmk-sample-media` 基底样式（对齐上游 remake.css），链接/故事输入框恢复边框、内边距与内联布局，样本卡片的封面图与视频恢复绝对定位铺满海报，不再撑破栅格。
- 修复首尾帧被作为两次独立图片生成的问题：`configure_video_shot` 现在保留首帧自身已有的合法素材依据，原子建立 `首帧 -> 尾帧基于首帧图生图 -> 首尾帧插值视频` 依赖链，清理尾帧旧媒体引用，拒绝缺少双帧槽的模式，并在错误拓扑或模式下阻止运行准备。
- 修复 `configure_video_shot.promptPlan` 顶层缺少 `type: "object"` 导致 OpenAI 兼容工具 Schema 清洗器误删视频计划联合分支的问题。
- 创作画布框选改为拖动结束后一次性提交最终选区，拖动期间不再重建整张 React Flow 节点数据；节点内容面也会忽略纯选择/拖动态变化，降低大画布框选时的主线程和 GC 压力。
- 创作画布现在通过宿主快捷键作用域支持 `Ctrl+A` / `Command+A` 全选全部节点；输入框仍保留原生文字全选，并同步 React Flow 与画布选择状态。
- 活动栏品牌图标改由宿主按 `plugin.json#icon` 注入（省略 `registerActivityTab.icon`），不再 `import` 包内 png 或拼宿主协议，避免 `/icon.png` 误解析为应用图标。
- `content_creation_edit` 不再由 JSON Schema 提前拒绝旧版或直觉式 `targetInput`；解析器会按目标节点归一化并返回可重试的领域错误。`configure_generation` 新增明确的 `targetNodeId`，错误会列出可用视频生成节点并提示将来源放入 `sources[]`。
- 新增 `content_creation_assets` 本地素材桥接工具：可发现宿主已授权文件/目录、导入受管素材并返回可供 `configure_generation` 使用的节点和素材 ID；缺少 `animate-still` 图片来源时返回明确的恢复建议。

### Changed

- 空画布起步态改为更轻的高级布局：标题浮于选项之上、单层玻璃选择面、线形图标无色块、生成类优先；去掉嵌套卡片与 sparkles 装饰。
- 节点创建入口（空态、节点库、连线创建菜单）统一为中性 muted 图标底，去掉按节点类型分色的 sky/amber/emerald 等彩色底；删除定义中仅用于该配色的 `accent` 字段。
- 移除输入栏「内容创作」开关；活动栏工作区默认上栏，Agent tools/skills 仍在插件启用后直接贡献，不再依赖该 toggle 做软显隐或 prompt 装饰。
- 创作画布缩放范围由 50%–200% 扩展为 10%–400%，默认与重置缩放仍为 100%。
- 项目文档升级到 schema v6，在独立 `view` 中记录节点布局所有权；旧项目位置迁移为用户所有，Agent 与本地素材工具创建的节点标记为自动布局，用户拖动、缩放或手动排列后重新取得所有权。
- `content_creation_edit` 不再向 Agent 暴露或接受画布坐标；语义操作与布局位置在同一 revision 中原子提交。
- `content_creation_edit` 现在对创建、修改、删除与连线批次执行 revision-safe 原子提交，不再创建会话预览卡或要求用户确认。
- `content_creation_run(action="prepare")` 的授权入口从会话卡片迁移为插件全局确认弹窗；准备阶段仍不调用供应商，只有用户确认后才开始生成。
- Agent 视频工作流改为意图驱动的 `configure_generation`：区分文生视频、单图动画、首尾帧插值、多模态参考和视频转换，原子写入实际模型模式、来源引用及首帧/尾帧/图片/视频/音频角色；机械媒体连线与只有集合边、没有具体素材引用的图会被诊断并禁止运行。
- 项目文档升级到 schema v5，视频输入由旧的 `startImages` / `referenceVideos` 分组迁移为可扩展的带角色 `mediaSources`，保留旧项目的来源与角色信息。
- Agent 普通工作流操作继续使用 `targetInput` 语义输入，图片素材使用 `bind_assets`，不再要求模型猜测内部端口 handle。
- `inspect` 新增 `graph` 与 `readiness` 视图，返回语义连接、连通分量、孤立节点、可运行/阻塞节点及工作流状态。
- 暂时去掉 `contributionMode.hardIsolation` 与输入栏硬隔离：活动栏「内容创作」默认上栏（`initiallyVisible: true`），Agent skills/tools 在插件启用后始终贡献；输入栏开关仅作软显隐与 prompt 装饰。
- 原 7 个画布工具收敛为 `inspect`、`edit`、`run` 三个领域工具，并按当前用户意图动态启用最小集合。
- Agent Skill 扩展为创意概念、工作流操作、图片创作、视频创作、质量审查和多资产 Campaign 六个渐进式入口；完整融合 visual-skills 的模型 Prompt Profile、提示词骨架、文字信息设计、视觉拆解、多面板、行业配方、镜头戏剧性、角色模式、Animatic、视频编辑/延长与速度场景方法。
- 完整审阅并融合 Generative-Media-Skills Library 的 57 个 Skill：新增品牌与发布、电商与空间、身份与试穿、UI 与分镜、产品视频、UGC 与表演、动作与教程、社媒与切片等按需场景手册，并补齐引用角色、时间码、工作流发现执行和场景质量闸门。
- 视频生成 Prompt 补齐连续时间窗、连续单镜头、多镜头、分镜映射和 5-30 秒场景示例。
- Activity panel tab icon now uses the plugin's own `icon.png` instead of a generic lucide glyph.
- MiniMax H3 视频输入改为能力驱动的三种创作模式：文本生成无需参考素材，首尾帧显示独立的首帧/尾帧槽并跟随输入比例，全能参考接受模型声明的图片、视频和音频数量；切换模式会保留非当前模式素材，但生成时只提交当前模式输入。
- Selected nodes are now named one by one on the input bar instead of collapsing into a single "N nodes" capsule, matching the host's new attachment strip.

### Fixed

- 内容创作运行时、媒体/设置订阅、快捷键桥接与运行审批队列现在绑定到具体插件 activation；热更新释放旧实例时不再清空新实例，避免 Activity Tab 启动时报 `content-creation runtime is not initialized`。
- 连线失败现在区分端口不存在、类型不匹配、目标端口占用、自连接与成环，并返回可操作的错误代码和上下文，不再统一报错 `node ports are incompatible or would create a cycle`。
- 未配置所需 API Key（或必要 endpoint/model）的 Provider 模型不再出现在模型列表；设置变化后画布模型选项会即时刷新。
- Generated video nodes now preserve a playable video MIME type and preload metadata instead of rendering an unusable `0:00` player.
- Generated video nodes now use compact custom playback controls; the video surface remains available for dragging the React Flow node while controls stay interactive.
- Image and video generation nodes now persist their host job handle, resume status/progress polling after a renderer refresh, and finish artifact persistence instead of remaining stuck in the last saved running state.
- Missing host jobs now become retryable generation failures instead of being polled indefinitely after recovery.
- Video generation now follows the first input image's aspect ratio by default, including legacy assets without persisted dimensions, preventing portrait MiniMax H3 frames from being stretched into a landscape canvas while preserving explicit ratio choices.
- Generator option menus and video settings now use consistent non-modal DropdownMenu/Popover interaction with shared borderless triggers and a canvas-aware capture boundary, preserving outside hover and reliable blank-area dismissal without event-order coordination; the grouped panel also consistently bounds aspect-ratio previews, removes duplicate inline controls, and filters stale model options.
- Video aspect-ratio chips stay on one row without vertical overflow: ratio icons use a fixed visual budget, and the settings popover is height-capped with scroll when space is tight.
- Strengthened the multi-node selection group outline: more visible primary fill, dashed border, and 12px inset spacing from selected cards (plus a clearer marquee while dragging).
- Kept node editors hidden during dragging and delayed a newly selected node's editor until drag end, while preserving already mounted editor state.
- Deferred generation-control option trees until their dropdown opens, avoiding a large first-frame mount when dragging an unselected generator node.
- Prevented React Flow position updates from rerendering the selected node's full generation editor during canvas dragging.
- Restored asset and generated-image previews after switching away from and back to the content-creation activity tab.
- Scoped generation failures to their originating node job instead of repeating them in the node editor, panel banner, and host notification.
- Kept node-bound editors mounted outside the card viewport and constrained long prompt inputs to internal scrolling.
- Preserved active prompt drafts across stale parent refreshes, removed colored node-card top accents, and raised placeholder contrast to a readable subdued level.
- Unified generator `@` suggestions across connected prompts and compatible media, including inline media previews and bindings.
- Centralized node editor interaction boundaries so future panels keep inputs editable while non-interactive panel areas remain draggable and text stays non-selectable.
- Reduced node editor placeholder contrast so empty prompts no longer compete with entered content.
- Restored `@` media suggestions for valid element-boundary carets, expanded candidates beyond connected nodes, and rendered image thumbnails in the picker and inline tokens.
- Restored focus and caret placement in node editors by excluding their interactive panels from React Flow canvas panning.
- Box selection now includes nodes that partially intersect the selection rectangle instead of requiring full containment.
- Restored primary-button canvas panning while keeping box selection available through Control-drag.
- Restored the “drop connection on empty canvas → create compatible node” menu: the pane click that follows `onConnectEnd` no longer immediately dismisses it.
- Node resize: disabled forced aspect ratio so corners and edges can free-resize width/height independently; edge controls are invisible hit strips (no outer frame gap) with quiet corner grips instead of a second primary border.

### Changed

- Migrated host media generation to the generic `media.submit`, `jobs`, and `artifacts` APIs so the same runtime can later consume composition Providers without depending on a specific render engine.
- The content-creation activity tab now expands to the host's maximum available panel width whenever it is activated, while remaining user-resizable afterward.
- Reworked visible project JSON as a self-describing schema v4 workflow document with explicit goals, deliverables, node purposes, typed inputs/results, semantic assets, and separate canvas layout; jobs and transient statuses remain in plugin storage, with toolkit-managed migration and TypeBox validation.
- Moved workspace project persistence to the visible root `content-creation.json`; legacy hidden projects are copied forward, and generated media now lives under the workspace `output/` folder with relative project references.
- Content assets now persist stable blob IDs and resolve host media URLs at runtime; schema v1 projects migrate automatically to schema v2.
- Limited asset preview URL resolution to eight concurrent host lookups and evicted cached references outside the current project.
- Restyled the multi-node selection outline with subdued theme colors, a thin solid border, and matching corner radii instead of React Flow's prominent default blue dotted frame.
- Replaced hand-authored plugin and node SVG icons with a consistent Lucide Iconify set, inlined static icon classes at their use sites, and corrected dock hover centers to match the rendered item widths.
- Node quick toolbar is icon-only (no inline rename) and sits 8px above the card to match the generation composer gap; identity header hides while the toolbar is open.
- Canvas Delete / Backspace now use the host plugin shortcut stack (`usePluginShortcutScope`) instead of React Flow `deleteKeyCode`, so they participate in scope priority, skip locked nodes, and stay inactive while the activity tab is hidden or focus is in an editable field.

- Node surface copy and placeholders scale with the card size (container query units) so image/video empty states stay proportional when resized.
- Softened bottom dock hover magnification (lower peak scale, narrower influence, smoother easing) to reduce visual dizziness.
- Reorganized the package by feature folders (`panel` / `canvas` / `node` / `timeline` / `project` / `generation` / `plugin` / `shared`) instead of a catch-all `domain` + flat `components` layout; split React Flow and node styles into per-area CSS files under `styles/` + feature modules.
- Removed the content-creation panel header (title, path, revision, graph/timeline switch) so the canvas uses the full tab area; timeline workspace remains in the package for later re-entry.
- Collapsed typed port capsules into one centered connection handle per card side; the UI now infers compatible logical ports while persisted edges keep their typed semantics.
- Added a Mac Dock–style magnification hover effect on the bottom node-creation dock (with reduced-motion fallback).
- Kept node bodies as zoomable content previews and mounted per-node editors in a non-scaling `NodeToolbar`, so controls remain usable at low canvas zoom.
- Polished content-creation canvas UX: node chrome, themed React Flow controls, and broader `@astravia-org/ui` usage (Button / Select / DropdownMenu / Slider / Spin).
- Activity tab「内容创作」默认不上栏（`initiallyVisible: false`）；由 `open_content_creation` 或用户从「+」添加后再显示。
- Replaced the permanent node inspector with content-first media nodes, persistent canvas sizing, node-bound generation composers, contextual creation menus, and a compact bottom dock inspired by Open-AI Canvas and Loomic.
- Added multi-selection alignment and layouts, lock-aware canvas geometry, drag alignment guides, viewport-clamped context menus, inline node naming, larger connection hit targets, and detailed generation job feedback.
- Simplified the canvas chrome by removing the minimap, dot background, and React Flow attribution, and separated node interaction overflow from the clipped content shell.
- Moved node identity into an external header, added hover-discoverable quick actions, simplified content surfaces, and memoized node rendering while keeping full generation settings selection-bound.

### Added

- Added an agent-native content workflow service with semantic state inspection, model capabilities, actionable diagnostics, automatic node placement, revision-safe edits, a global generation approval gate, dependency-ordered execution status, and bundled workflow/video creation Skills.
- Added a structured, persistent input-bar context for the current canvas selection so the agent receives selected node IDs, current semantic node data, adjacent connections, and safe asset summaries without canvas layout, jobs, timestamps, previews, or private storage IDs.
- Added input-bound, opt-in prompt optimization through host-managed AI models with reusable node-specific profiles; successful results replace the effective prompt while preserving the structured original.
- Added host media-provider discovery and image generation through the plugin media capability, with generated artifacts persisted as visible workspace output files.
- Added structured multimodal prompt documents with compact inline media tokens and mixed `@` prompt references, preserving editable local text while carrying referenced media into generation model compatibility checks.
- Upgraded asset nodes into scalable image, video, and audio collections with recursive file or folder drop, host-side zero-Base64 import, canvas drop-to-create, compact summaries, incremental management, and model-compatible selection from connected generation nodes.
- Added explicit select and hand tools to the canvas dock with visible active state.
- Added the initial content-creation canvas and multitrack composition preset foundation.
- Added reference-project design notes, a schema-driven node registry, typed ports, connection validation, compatible-node creation, and node workflow tests.
- Added secure plugin credentials, provider/model registration, a real OpenAI-compatible image adapter, generation jobs, artifact return, and fully mocked tests.
- Added capability-based OpenAI Images, Replicate, Gemini/Veo, and configurable NewAPI video adapters with the Loomic media model catalog.
- Added model-declared image/video reference slots, persistent reference imports, shared compatibility resolution, and multimodal Provider request mapping.

### Fixed

- Replaced controlled React Flow node and edge props with internal transient canvas state plus one-way project snapshot synchronization, preventing drag and ResizeObserver updates from feeding back through the StoreUpdater passive effect.
- Fixed typed connection ports being clipped by the node content container; ports now remain discoverable and reveal their labels on hover or selection.
