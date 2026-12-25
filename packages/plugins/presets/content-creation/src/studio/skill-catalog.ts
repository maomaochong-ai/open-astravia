export type StudioSkillGroup = "all" | "film" | "short-drama" | "comic" | "commercial" | "game-mv" | "ops";

export interface StudioSkillEntry {
	readonly id: string;
	readonly slashCommand: string;
	readonly category: Exclude<StudioSkillGroup, "all">;
	readonly titleZh: string;
	readonly titleEn: string;
	readonly summaryZh: string;
	readonly summaryEn: string;
	readonly tags: readonly string[];
	readonly applicableScenariosZh: readonly string[];
	readonly applicableScenariosEn: readonly string[];
	readonly requiredInputsZh: readonly string[];
	readonly requiredInputsEn: readonly string[];
	readonly expectedDeliverablesZh: readonly string[];
	readonly expectedDeliverablesEn: readonly string[];
	readonly coverUrl?: string;
}

const COVERS: Record<string, string> = {
	"opentv-director": new URL("../assets/skills/opentv-director.webp", import.meta.url).href,
	"opentv-cli": new URL("../assets/skills/opentv-cli.webp", import.meta.url).href,
	"opentv-short-drama": new URL("../assets/skills/opentv-short-drama.webp", import.meta.url).href,
	"opentv-comic-drama": new URL("../assets/skills/opentv-comic-drama.webp", import.meta.url).href,
	"opentv-3d-sculta": new URL("../assets/skills/opentv-3d-sculta.webp", import.meta.url).href,
	"cinematic-shot-designer": new URL("../assets/skills/cinematic-shot-designer.webp", import.meta.url).href,
	"storyboard-script-breakdown": new URL("../assets/skills/storyboard-script-breakdown.webp", import.meta.url).href,
	"character-casting-turnaround": new URL("../assets/skills/character-casting-turnaround.webp", import.meta.url).href,
	"action-choreography-director": new URL("../assets/skills/action-choreography-director.webp", import.meta.url).href,
	"canvas-asset-wiring-auditor": new URL("../assets/skills/canvas-asset-wiring-auditor.webp", import.meta.url).href,
	"prompt-diagnose-aspect-reframe": new URL("../assets/skills/prompt-diagnose-aspect-reframe.webp", import.meta.url).href,
	"short-drama-hook-rewriter": new URL("../assets/skills/short-drama-hook-rewriter.webp", import.meta.url).href,
	"anime-keyframe-motion-director": new URL("../assets/skills/anime-keyframe-motion-director.webp", import.meta.url).href,
	"commerce-ugc-15s-ad": new URL("../assets/skills/commerce-ugc-15s-ad.webp", import.meta.url).href,
	"product-hero-commercial": new URL("../assets/skills/product-hero-commercial.webp", import.meta.url).href,
	"game-pv-trailer-builder": new URL("../assets/skills/game-pv-trailer-builder.webp", import.meta.url).href,
	"music-mv-beat-storyboard": new URL("../assets/skills/music-mv-beat-storyboard.webp", import.meta.url).href,
};

export const STUDIO_SKILL_GROUPS: readonly { id: StudioSkillGroup; labelZh: string; labelEn: string }[] = [
	{ id: "all", labelZh: "全部", labelEn: "All" },
	{ id: "film", labelZh: "影视", labelEn: "Film" },
	{ id: "short-drama", labelZh: "短剧", labelEn: "Short Drama" },
	{ id: "comic", labelZh: "漫剧", labelEn: "Anime" },
	{ id: "commercial", labelZh: "广告", labelEn: "Ads" },
	{ id: "game-mv", labelZh: "游戏 MV", labelEn: "Game & MV" },
	{ id: "ops", labelZh: "效率", labelEn: "Workflow" },
];

export const STUDIO_SKILL_ENTRIES: readonly StudioSkillEntry[] = 
[
	{
		"id": "opentv-director",
		"slashCommand": "/director",
		"category": "ops",
		"titleZh": "OpenDesign TV 无限画布总导演",
		"titleEn": "OpenDesign TV Infinite-Canvas Director",
		"summaryZh": "从自然语言规划、提取实体、批量搭建画布 DAG，经用户确认后再执行生成与 FFmpeg 合成。",
		"summaryEn": "Turn natural language ideas into wired canvas DAGs, pause for approval, then run generation and FFmpeg stitch.",
		"tags": [
			"总导演",
			"MCP",
			"无限画布",
			"全流程"
		],
		"applicableScenariosZh": [
			"从零搭建完整多镜头 AI 视频/短剧/漫剧节点工作流",
			"外部编码 Agent（Codex / Claude Code / Antigravity）通过 MCP 工具操控本地项目",
			"多模型 A/B 分支对比与多版本 Take 迭代"
		],
		"applicableScenariosEn": [
			"Build full multi-shot AI video, short drama, or motion comic DAGs from scratch",
			"Drive local OpenDesign TV projects from Codex, Claude Code, or Antigravity via MCP tools",
			"Run A/B video model branches with non-destructive take history"
		],
		"requiredInputsZh": [
			"故事大纲、创意需求或本地项目目录中的剧本/素材",
			"目标画幅（9:16 / 16:9 / 1:1）与预算倾向"
		],
		"requiredInputsEn": [
			"Story premise, creative brief, or existing scripts/assets in the project folder",
			"Target aspect ratio (9:16, 16:9, 1:1) and cost tier preference"
		],
		"expectedDeliverablesZh": [
			"阶段 A（0 消耗）：实体表 + 完整连线画布 DAG + 费用预估清单",
			"阶段 B（确认后）：关键帧、分镜视频、多轨配音及 FFmpeg 合成 final.mp4 + .srt"
		],
		"expectedDeliverablesEn": [
			"Phase A ($0): StoryEntity records, wired canvas DAG, and itemized USD budget",
			"Phase B (after confirmation): Keyframes, video clips, audio tracks, and stitched final.mp4 + .srt"
		],
		"coverUrl": COVERS["opentv-director"],
	},
	{
		"id": "opentv-cli",
		"slashCommand": "/cli",
		"category": "ops",
		"titleZh": "OpenDesign TV CLI 命令行驱动",
		"titleEn": "OpenDesign TV CLI Driver",
		"summaryZh": "通过 opentv CLI 在 Codex / Claude Code / DSH / WorkBuddy 中一行直出生图生视频，或搭建完整无限画布并一键打开 Studio。",
		"summaryEn": "Drive OpenDesign TV via the `opentv` CLI from Codex, Claude Code, DSH, or WorkBuddy for one-liner generation, full canvas DAGs, and instant Studio opening.",
		"tags": [
			"CLI",
			"命令行",
			"一行直出",
			"无限画布"
		],
		"applicableScenariosZh": [
			"在 Codex / Claude Code / DeepSeek Harness / WorkBuddy 中免配 MCP 直接驱动画布",
			"一行命令直出生图、生视频、配音，并自动落进可编辑画布",
			"批量搭建短剧/漫剧 DAG、费用预检、运行合成并一键打开客户端画布"
		],
		"applicableScenariosEn": [
			"Drive OpenDesign TV directly from Codex, Claude Code, DSH, or WorkBuddy without MCP config",
			"Run one-liner image, video, and audio generation that auto-lands on an editable canvas",
			"Build multi-shot DAGs, preview run costs, stitch final video, and focus Studio with `opentv open`"
		],
		"requiredInputsZh": [
			"创意提示词、参考图/视频路径或完整短剧/漫剧需求",
			"已登录 OpenDesign 账号或已配置 BYOK 供应商"
		],
		"requiredInputsEn": [
			"Creative prompt, local reference image/video paths, or full multi-shot brief",
			"Signed-in OpenDesign account or configured BYOK provider"
		],
		"expectedDeliverablesZh": [
			"一行直出：本地图/视频/音频文件路径 + 可编辑画布链接",
			"完整工作流：连线画布 DAG、质检结果、成片 MP4 并唤起 OpenDesign TV 客户端画布"
		],
		"expectedDeliverablesEn": [
			"One-liner mode: local output image/video/audio path plus editable canvas URL",
			"Workflow mode: wired canvas DAG, verified final MP4, and opened Studio canvas"
		],
		"coverUrl": COVERS["opentv-cli"],
	},
	{
		"id": "opentv-short-drama",
		"slashCommand": "/short-drama",
		"category": "short-drama",
		"titleZh": "9:16 竖屏短剧全流程制作",
		"titleEn": "9:16 Vertical Short Drama Pipeline",
		"summaryZh": "3 秒黄金钩子、角色一致性锁定、H3/HappyWan 1/10 成本生视频、对口型与竖屏字幕成片。",
		"summaryEn": "End-to-end 9:16 vertical drama pipeline with 3s hooks, character lock, 1/10-cost H3/HappyWan video, lip-sync, and SRT stitch.",
		"tags": [
			"短剧",
			"9:16",
			"1/10成本",
			"对口型"
		],
		"applicableScenariosZh": [
			"都市悬疑、甜宠反转、爽剧等 9:16 竖屏 AI 短剧单集制作",
			"需要多角色固定音色、口型同步与底部字幕安全区的短视频成片"
		],
		"applicableScenariosEn": [
			"Vertical 9:16 urban suspense, romance, or twist short-drama episodes",
			"Multi-speaker drama scenes requiring locked cast voices, lip-sync, and subtitle safe zones"
		],
		"requiredInputsZh": [
			"一句话短剧梗概或分场剧本",
			"可选：主角参考图与指定配音风格"
		],
		"requiredInputsEn": [
			"Short drama premise or scene script",
			"Optional: lead character reference photos and voice preferences"
		],
		"expectedDeliverablesZh": [
			"角色三视图定妆节点 + 9:16 多镜头分镜 DAG（确认前零消耗）",
			"确认后生成视频片段、多角色 TTS/BGM、可选对口型及 9:16 final.mp4 + .srt"
		],
		"expectedDeliverablesEn": [
			"Character sheets + wired 9:16 shot DAG ($0 before confirmation)",
			"Approved video clips, multi-speaker TTS/BGM, lip-sync passes, and 9:16 final.mp4 + .srt"
		],
		"coverUrl": COVERS["opentv-short-drama"],
	},
	{
		"id": "opentv-comic-drama",
		"slashCommand": "/comic-drama",
		"category": "comic",
		"titleZh": "国风 / 二次元漫剧全流程",
		"titleEn": "Guofeng & Anime Motion Comic Pipeline",
		"summaryZh": "小说改编 -> 画风配色锁定 -> 漫剧定妆与分格 -> 2.5D 动态视频 -> 旁白与国风配乐合成。",
		"summaryEn": "Novel adaptation with locked style/palette presets, stylized comic panels, 2.5D motion clips, narration, and FFmpeg final cut.",
		"tags": [
			"漫剧",
			"国风赛博",
			"二次元",
			"一致性锁定"
		],
		"applicableScenariosZh": [
			"网文小说改编国风赛博、玄幻仙侠或韩漫风动态漫剧",
			"需要多集跨画布维护统一角色服饰与工笔/赛璐璐画风"
		],
		"applicableScenariosEn": [
			"Adapting web novels into guofeng cyber, xianxia, or webtoon motion comics",
			"Keeping stylized outfits and ink linework consistent across multi-canvas episodes"
		],
		"requiredInputsZh": [
			"小说章节、分集梗概或角色设定文本",
			"偏好的画风（国风赛博 / 条漫厚涂）与画幅（9:16 或 16:9）"
		],
		"requiredInputsEn": [
			"Novel chapter, episode synopsis, or character sheet notes",
			"Preferred art style (Guofeng Cyber / Webtoon) and aspect ratio (9:16 or 16:9)"
		],
		"expectedDeliverablesZh": [
			"世界观实体表 + 锁定画风配色的漫剧节点工作流（确认前零消耗）",
			"确认后生成漫剧分格、2.5D 动效片段、旁白/音效/BGM 与 final.mp4"
		],
		"expectedDeliverablesEn": [
			"World entities + style-locked motion comic DAG ($0 before confirmation)",
			"Approved panels, 2.5D motion video, narration/SFX/BGM, and final.mp4"
		],
		"coverUrl": COVERS["opentv-comic-drama"],
	},
	{
		"id": "opentv-3d-sculta",
		"slashCommand": "/sculta-3d",
		"category": "film",
		"titleZh": "3D 场景白模预演",
		"titleEn": "3D Spatial Blocking (Sculta)",
		"summaryZh": "搭建参数化 3D 场景与道具，输出多视角参考图锁定多镜头空间一致。",
		"summaryEn": "Build parametric 3D white-box scenes and props, then render multi-angle references for spatial consistency.",
		"tags": [
			"3D",
			"Sculta",
			"白模",
			"空间一致",
			"预演"
		],
		"applicableScenariosZh": [
			"需要跨反打镜头保持房间、街道或建筑空间一致的短剧与漫剧",
			"复现关键道具、载具或舞台机位，减少 AI 生图抽卡试错"
		],
		"applicableScenariosEn": [
			"Multi-shot scenes needing consistent room, alley, or architecture layout across cuts",
			"Hero props and camera blocking references before running stylized image/video models"
		],
		"requiredInputsZh": [
			"场景或道具的结构描述（如尺寸、门窗位置与主要物件）",
			"可选：需要的视角列表（front / left / right / iso / top / quad）"
		],
		"requiredInputsEn": [
			"Description of the scene, architecture, or hero prop layout",
			"Optional: desired camera angles (front, left, right, iso, top, quad)"
		],
		"expectedDeliverablesZh": [
			"Sculta 参数化 3D 模型（.glb）与多视角白模参考图",
			"已挂接到画布的参考图节点（后续风格化生成前等待确认）"
		],
		"expectedDeliverablesEn": [
			"Watertight 3D .glb asset and multi-angle studio blocking renders",
			"Wired reference image nodes on the canvas (confirm before paid styling)"
		],
		"coverUrl": COVERS["opentv-3d-sculta"],
	},
	{
		"id": "cinematic-shot-designer",
		"slashCommand": "/shot-designer",
		"category": "film",
		"titleZh": "电影镜头语言设计师",
		"titleEn": "Cinematic Shot Designer",
		"summaryZh": "把一句简单剧情或情绪翻译为摄影机可执行的景别、焦段、光影动机与单轨迹运镜指令。",
		"summaryEn": "Translate rough scenes and emotions into camera-ready lens, lighting motivation, blocking, and I2V motion prompts with zero spend.",
		"tags": [
			"镜头语言",
			"运镜",
			"提示词",
			"纯规划"
		],
		"applicableScenariosZh": [
			"将抽象情绪词（如悲伤、震撼、压迫感）改写为具体画面与运镜动作",
			"为单张电影感关键帧、5 秒连续镜头或 3–6 镜段落编写可直接粘贴的提示词"
		],
		"applicableScenariosEn": [
			"Turn abstract emotion words into observable physical acting and camera moves",
			"Craft drop-in keyframe and I2V prompts for 1–6 shot cinematic sequences"
		],
		"requiredInputsZh": [
			"一句话场景描述、角色情绪或待优化的旧提示词",
			"可选：目标画幅与偏好的摄影风格"
		],
		"requiredInputsEn": [
			"Scene sentence, emotional beat, or draft prompt to upgrade",
			"Optional: aspect ratio and visual/lens mood"
		],
		"expectedDeliverablesZh": [
			"镜头语言拆解表（景别、焦段、光源动机、单轨迹运镜）",
			"可直接用于图片/视频节点的 Keyframe + Motion 双提示词及推荐模型"
		],
		"expectedDeliverablesEn": [
			"Cinematography breakdown (scale, focal length, motivated light, camera trajectory)",
			"Ready-to-paste Keyframe Image + Motion Video prompts with OpenDesign TV model pairing"
		],
		"coverUrl": COVERS["cinematic-shot-designer"],
	},
	{
		"id": "storyboard-script-breakdown",
		"slashCommand": "/storyboard-script",
		"category": "film",
		"titleZh": "影视分镜脚本与时长核算",
		"titleEn": "Storyboard Script & Runtime Auditor",
		"summaryZh": "把一段剧本拆解为全局锚点、节拍时长核对表与逐镜脚本三张表，确保总时长严丝合缝。",
		"summaryEn": "Decompose scripts into Global Bible, verified Runtime Budget, and Shot-by-Shot tables, optionally wiring idle canvas nodes.",
		"tags": [
			"分镜脚本",
			"时长核算",
			"三张表",
			"导演筹备"
		],
		"applicableScenariosZh": [
			"需要将 30 秒至 3 分钟剧本系统拆解为可执行的逐镜拍摄表",
			"防止单镜看似合理但整集时长严重偏离目标时长，或遗漏角色素材依赖"
		],
		"applicableScenariosEn": [
			"Break 30s–3min scripts into auditable shot-by-shot production sheets",
			"Prevent cumulative runtime drift and track character/prop asset dependencies per shot"
		],
		"requiredInputsZh": [
			"故事剧本或分场大纲",
			"目标成片时长（秒）、画幅与必须保留的原台词"
		],
		"requiredInputsEn": [
			"Script excerpt or scene outline",
			"Target total duration (sec), aspect ratio, and must-keep dialogue lines"
		],
		"expectedDeliverablesZh": [
			"三张标准表：全局锚点表、分幕节奏与总时长核对表、逐镜拍摄脚本表",
			"经你确认后，可一键在画布生成 idle 状态的完整分镜节点拓扑"
		],
		"expectedDeliverablesEn": [
			"3 auditable tables: Global Bible, Act Runtime Audit, and Shot-by-Shot Script",
			"Optional idle canvas DAG materialized after explicit user approval"
		],
		"coverUrl": COVERS["storyboard-script-breakdown"],
	},
	{
		"id": "character-casting-turnaround",
		"slashCommand": "/casting",
		"category": "film",
		"titleZh": "角色选角与三视图一致性定妆",
		"titleEn": "Character Casting & Turnaround Sheets",
		"summaryZh": "从剧本提取角色实体，锁定外观特征与配音音色，搭建三视图定妆节点与画布一致性锁。",
		"summaryEn": "Extract cast entities, assign distinct TTS voices, wire Nano Banana 3 turnaround sheet nodes, and enable consistencyLock.",
		"tags": [
			"选角",
			"三视图",
			"角色一致性",
			"定妆"
		],
		"applicableScenariosZh": [
			"多镜头短剧或漫剧开拍前统一主角/配角长相、服装与配音音色",
			"基于已有参考照片导入项目并延展为标准三视图定妆参考"
		],
		"applicableScenariosEn": [
			"Lock character faces, outfits, and TTS voices before generating multi-shot scenes",
			"Import an existing portrait photo and wire it into a multi-view turnaround sheet"
		],
		"requiredInputsZh": [
			"角色人设描述、剧本段落，或本地参考人物图片路径"
		],
		"requiredInputsEn": [
			"Character descriptions, script excerpt, or local reference portrait paths"
		],
		"expectedDeliverablesZh": [
			"持久化 StoryEntity 角色卡 + 音色分配方案 + 画布三视图节点（确认前不生图）",
			"确认后生成角色三视图并绑定至 consistencyLock"
		],
		"expectedDeliverablesEn": [
			"Saved StoryEntity cast roster, voice map, and idle turnaround sheet nodes",
			"Approved turnaround images wired into canvas consistencyLock"
		],
		"coverUrl": COVERS["character-casting-turnaround"],
	},
	{
		"id": "action-choreography-director",
		"slashCommand": "/action-choreo",
		"category": "film",
		"titleZh": "电影级动作调度与首尾帧编排",
		"titleEn": "Action Choreography & First-Last Frame",
		"summaryZh": "按 180° 轴线与蓄力-打击-收势三拍法设计打斗与追逐，结合首尾帧生视频与动作音效。",
		"summaryEn": "Choreograph clear combat and chase beats with paired start/end keyframes, First-Last Frame video, extend, and impact SFX.",
		"tags": [
			"动作戏",
			"打斗调度",
			"首尾帧",
			"音效"
		],
		"applicableScenariosZh": [
			"武侠过招、赛博近战、街头追逐等对空间逻辑要求高的动作戏",
			"使用首尾帧插值（HappyWan / FLUX 3）控制起势与落点姿势"
		],
		"applicableScenariosEn": [
			"Martial arts duels, sci-fi combat, or chase sequences requiring spatial clarity",
			"Controlling exact start/end poses using first-last-frame video models"
		],
		"requiredInputsZh": [
			"交战双方/追逐角色设定、环境场地与核心动作高潮",
			"可选：已有角色定妆图"
		],
		"requiredInputsEn": [
			"Combatants/runners, arena geography, and key impact beat",
			"Optional: existing character reference images"
		],
		"expectedDeliverablesZh": [
			"三拍动作调度方案 + 首尾帧图片节点与动作视频/音效连线 DAG（确认后执行）"
		],
		"expectedDeliverablesEn": [
			"Three-beat action breakdown + wired start/end keyframe, first-last video, and SFX DAG"
		],
		"coverUrl": COVERS["action-choreography-director"],
	},
	{
		"id": "canvas-asset-wiring-auditor",
		"slashCommand": "/canvas-audit",
		"category": "ops",
		"titleZh": "画布资产挂接与发射前巡检",
		"titleEn": "Canvas Asset & Pre-Flight Auditor",
		"summaryZh": "运行前自动检查缺失参考图、对口型/首尾帧断线、画幅混用、时长偏差与损坏媒体文件。",
		"summaryEn": "Audit missing references, broken lipsync/first-last wiring, aspect ratio drift, duration sums, and media health at zero cost.",
		"tags": [
			"画布巡检",
			"资产挂接",
			"防踩坑",
			"零消耗"
		],
		"applicableScenariosZh": [
			"批量运行昂贵视频工作流前做一次零消耗「发射前安全检查」",
			"本地目录导入了多张参考图，需要核对挂接关系并修复未连线节点"
		],
		"applicableScenariosEn": [
			"Run a zero-cost pre-flight check before launching a batch video workflow",
			"Verify reference attachments, handle contracts, and FFprobe health across existing nodes"
		],
		"requiredInputsZh": [
			"当前打开的项目画布（自动通过 MCP 读取，无需手动贴 JSON）"
		],
		"requiredInputsEn": [
			"Active OpenDesign TV project canvas (read automatically via MCP tools)"
		],
		"expectedDeliverablesZh": [
			"分级巡检报告（阻断项 / 风险提示 / 节点就绪状态分离表）",
			"零消耗的连线/参数修复建议（确认后执行修复，绝不私自生图生视频）"
		],
		"expectedDeliverablesEn": [
			"Severity-grouped pre-flight audit separating missing refs, idle nodes, running jobs, and verified media",
			"Safe wiring/import repair plan without running any paid generation"
		],
		"coverUrl": COVERS["canvas-asset-wiring-auditor"],
	},
	{
		"id": "prompt-diagnose-aspect-reframe",
		"slashCommand": "/reframe-prompt",
		"category": "ops",
		"titleZh": "提示词诊断与横竖屏画幅重构",
		"titleEn": "Prompt Doctor & Aspect-Ratio Reframer",
		"summaryZh": "定位导致画面崩坏、运镜打架的提示词病灶，并把构图无损改写适配 9:16、16:9 或 1:1。",
		"summaryEn": "Diagnose muddy or conflicting prompts and adapt framing cleanly across 9:16, 16:9, and 1:1 without spending credits.",
		"tags": [
			"提示词诊断",
			"横竖屏转换",
			"构图优化",
			"零消耗"
		],
		"applicableScenariosZh": [
			"某个节点生成结果不理想，需要针对性诊断并提升一次出片率",
			"把 16:9 横屏项目改制为 9:16 竖屏抖音/短剧版（或反之）"
		],
		"applicableScenariosEn": [
			"Debug underperforming image/video node prompts for higher first-try accuracy",
			"Repurpose a 16:9 widescreen project into 9:16 vertical short-form framing (or vice versa)"
		],
		"requiredInputsZh": [
			"选中画布节点（@节点）或直接粘贴需要诊断的提示词",
			"目标画幅比例与需要保留的原台词/要素"
		],
		"requiredInputsEn": [
			"Selected canvas node(s) or pasted prompt text",
			"Target aspect ratio and must-keep elements"
		],
		"expectedDeliverablesZh": [
			"病灶诊断清单 + 前后对比改写稿 + 节点参数更新建议（不自动重跑生成）"
		],
		"expectedDeliverablesEn": [
			"Root-cause list, before/after prompt diff, and optional node parameter update without re-running generation"
		],
		"coverUrl": COVERS["prompt-diagnose-aspect-reframe"],
	},
	{
		"id": "short-drama-hook-rewriter",
		"slashCommand": "/drama-hook",
		"category": "short-drama",
		"titleZh": "短剧前 3 秒钩子与反转医生",
		"titleEn": "Short Drama 3s Hook & Twist Doctor",
		"summaryZh": "砍掉冗长铺垫，生成 3 版高完播前 3 秒视觉/台词钩子与卡点反转结尾，直接衔接短剧开拍。",
		"summaryEn": "Replace slow openings with 3 high-retention 3-second visual/dialogue hooks and cliffhanger beats at zero generation cost.",
		"tags": [
			"黄金3秒",
			"短剧编剧",
			"反转",
			"完播率"
		],
		"applicableScenariosZh": [
			"短剧/信息流剧情片开场太平淡、前 3 秒留存率低",
			"开拍前快速迭代 3 种不同情绪切入点并挑选最强版本进入分镜"
		],
		"applicableScenariosEn": [
			"Fix slow-burn vertical drama openings before spending image/video credits",
			"Compare 3 distinct cold-open angles and lock a cliffhanger exit beat"
		],
		"requiredInputsZh": [
			"原始短剧梗概、第一集草稿或角色冲突设定"
		],
		"requiredInputsEn": [
			"Draft short-drama premise, Episode 1 script, or core conflict"
		],
		"expectedDeliverablesZh": [
			"开场流失诊断 + 3 套不同风格前 3 秒钩子方案 + 4–6 镜精修节奏表"
		],
		"expectedDeliverablesEn": [
			"Opening retention critique, 3 cold-open hook variants, and a 4–6 shot beat sheet"
		],
		"coverUrl": COVERS["short-drama-hook-rewriter"],
	},
	{
		"id": "anime-keyframe-motion-director",
		"slashCommand": "/anime-motion",
		"category": "comic",
		"titleZh": "二次元 / 国风动态漫镜头导演",
		"titleEn": "Anime & Guofeng 2.5D Motion Director",
		"summaryZh": "防写实化漂移：低价草图定构图 -> Nano Banana 3 成稿 -> 超分锐化线稿 -> 2.5D 动态漫视频。",
		"summaryEn": "Preserve crisp 2D cel-shaded linework from cheap panel drafts to Nano Banana 3 finals, upscale, and layered 2.5D motion.",
		"tags": [
			"动态漫",
			"二次元",
			"防漂移",
			"超分"
		],
		"applicableScenariosZh": [
			"已有条漫/插画或二次元人设，需要转为高质量动态漫镜头且不崩线稿",
			"通过 A/B 双分支视频对比不同动效模型的二次元还原度"
		],
		"applicableScenariosEn": [
			"Animate comic panels or anime art into 2.5D motion without photorealistic morphing",
			"Compare motion models side-by-side on hero anime keyframes"
		],
		"requiredInputsZh": [
			"漫剧场景描述，或本地条漫/插画图片路径",
			"期望风格（国风赛博 / 精品条漫 / 日系赛璐璐）"
		],
		"requiredInputsEn": [
			"Scene prompt or local comic panel image paths",
			"Target 2D art style (Guofeng Cyber, Webtoon, Cel Anime)"
		],
		"expectedDeliverablesZh": [
			"画风锁定配置 + 分格/超分/2.5D 动效 A/B 节点拓扑与估价（确认后生成）"
		],
		"expectedDeliverablesEn": [
			"Style-locked panel, image-upscaler, and A/B 2.5D motion video DAG ready for approval"
		],
		"coverUrl": COVERS["anime-keyframe-motion-director"],
	},
	{
		"id": "commerce-ugc-15s-ad",
		"slashCommand": "/commerce-ad",
		"category": "commercial",
		"titleZh": "15 秒买量带货与口播广告成片",
		"titleEn": "15s Commerce & UGC Performance Ad",
		"summaryZh": "痛点钩子(3s) + 产品特写(4s) + VEED 对口型口播(5s) + 转化尾帧(3s)，一键搭建 9:16 买量工作流。",
		"summaryEn": "4-beat 15s vertical ad DAG combining pain hook, imported product reveal, VEED lip-sync presenter, CTA card, and SRT stitch.",
		"tags": [
			"带货广告",
			"买量素材",
			"口播对口型",
			"15秒"
		],
		"applicableScenariosZh": [
			"电商商品、App 或本地生活 15 秒竖屏短视频投流素材快速测款",
			"结合实拍商品图与口播对口型降低真人出镜拍摄成本"
		],
		"applicableScenariosEn": [
			"Rapid 15s vertical ad creatives for e-commerce SKUs, apps, or DTC brands",
			"Pair real product photos with TTS + VEED lip-sync presenters at budget cost"
		],
		"requiredInputsZh": [
			"商品名称、核心卖点、目标受众与合规口径",
			"可选：商品白底图/实拍图本地路径"
		],
		"requiredInputsEn": [
			"Product name, verified key benefits, audience, and CTA copy",
			"Optional: local product photo paths"
		],
		"expectedDeliverablesZh": [
			"4 拍 15 秒买量分镜 DAG + 费用清单（绝不虚构未提供的参数/优惠）",
			"确认后生成视频、口播对口型、配乐与带字幕 9:16 final.mp4"
		],
		"expectedDeliverablesEn": [
			"4-beat 15s ad DAG + budget breakdown (strictly grounded in provided SKU facts)",
			"Approved clips, lip-sync presenter, ducked BGM, and 9:16 final.mp4 + .srt"
		],
		"coverUrl": COVERS["commerce-ugc-15s-ad"],
	},
	{
		"id": "product-hero-commercial",
		"slashCommand": "/product-hero",
		"category": "commercial",
		"titleZh": "商业产品棚拍大片与多机位展示",
		"titleEn": "Studio Product Hero & Multi-Angle Kit",
		"summaryZh": "严格保留商品外观与 Logo 几何，基于实拍图扩展棚拍主图、微距质感、生活场景与转台视频。",
		"summaryEn": "Keep product geometry and labels intact while building studio hero, macro texture, lifestyle stills, upscale, and orbit clips.",
		"tags": [
			"产品棚拍",
			"电商主图",
			"保真参考",
			"商业摄影"
		],
		"applicableScenariosZh": [
			"数码、美妆、饮品、潮玩等新品上市主视觉与详情页动态展示",
			"只有一张手机实拍产品图，需要低成本产出多机位商业棚拍感素材"
		],
		"applicableScenariosEn": [
			"Launch key visuals and product-page motion assets for hardware, beauty, or beverage SKUs",
			"Expand a single real product photo into studio, macro, lifestyle, and turntable views"
		],
		"requiredInputsZh": [
			"商品实拍图/白底图路径与材质说明",
			"偏好的棚拍背景材质与光线氛围"
		],
		"requiredInputsEn": [
			"Real product photo path and material details",
			"Preferred studio surface, lighting mood, and aspect ratio"
		],
		"expectedDeliverablesZh": [
			"已挂接原图的 3 机位棚拍 + 超分 + 缓慢环绕视频节点（确认后生成）"
		],
		"expectedDeliverablesEn": [
			"3-angle studio edit + image upscaler + reference-to-video turntable DAG ready for confirmation"
		],
		"coverUrl": COVERS["product-hero-commercial"],
	},
	{
		"id": "game-pv-trailer-builder",
		"slashCommand": "/game-pv",
		"category": "game-mv",
		"titleZh": "游戏实机联动与概念 PV 预告片",
		"titleEn": "Game Gameplay & Concept PV Trailer",
		"summaryZh": "无缝混剪真实游戏录屏与 AI 世界观切镜、角色立绘动效、燃向旁白/音效/史诗配乐。",
		"summaryEn": "Intercut real imported gameplay footage with AI world cutaways, animated hero splash art, hype VO, SFX, and epic BGM.",
		"tags": [
			"游戏PV",
			"实机混剪",
			"预告片",
			"独立游戏"
		],
		"applicableScenariosZh": [
			"独立游戏、手游新版本或 Steam 页面 30 秒实机联动 PV 制作",
			"利用已有录屏与角色立绘，仅对过渡与氛围镜头消耗少量 AI 预算"
		],
		"applicableScenariosEn": [
			"30s Steam, Bilibili, or mobile UA trailers blending real gameplay and concept cutaways",
			"Spend AI credits only on world hooks and transitions while keeping gameplay authentic"
		],
		"requiredInputsZh": [
			"游戏世界观/核心卖点，以及本地实机录屏或角色立绘路径",
			"目标投放画幅（16:9 横屏 PV 或 9:16 竖屏买量）"
		],
		"requiredInputsEn": [
			"Game world hook, key features, and local gameplay capture or splash art paths",
			"Target ratio (16:9 trailer or 9:16 mobile UA)"
		],
		"expectedDeliverablesZh": [
			"实机与 AI 切镜混排的 30 秒 PV 画布 DAG（明确区分 0 消耗实机段与 AI 预算）",
			"确认后生成过场、旁白/SFX/BGM 并 FFmpeg 合成成品 PV"
		],
		"expectedDeliverablesEn": [
			"30s hybrid gameplay + AI cutaway DAG separating $0 imported footage from paid cutaways",
			"Approved transitions, narration/SFX/BGM, and stitched PV final.mp4"
		],
		"coverUrl": COVERS["game-pv-trailer-builder"],
	},
	{
		"id": "music-mv-beat-storyboard",
		"slashCommand": "/mv-beat",
		"category": "game-mv",
		"titleZh": "音乐 MV 节拍分镜与声画合成",
		"titleEn": "Music MV Beat Storyboard & Cut",
		"summaryZh": "围绕 BPM 与主歌/预副歌/副歌 Drop 规划卡点镜头，支持导入原曲或生成配乐、对口型演唱与字幕合成。",
		"summaryEn": "Align visual shots to BPM and verse/chorus/drop phrasing with imported or generated music, optional vocal lip-sync, and FFmpeg cut.",
		"tags": [
			"音乐MV",
			"节拍卡点",
			"对口型",
			"歌词字幕"
		],
		"applicableScenariosZh": [
			"原创歌曲、AI 音乐单曲（MiniMax Music / ElevenLabs）的 30 秒视觉 MV",
			"需要按情绪递进与节拍时长精确卡点切镜并附带歌词字幕"
		],
		"applicableScenariosEn": [
			"30s visual music videos for original tracks or AI music generations",
			"Beat-aligned section pacing with optional singing lip-sync and lyric SRT overlay"
		],
		"requiredInputsZh": [
			"歌曲风格/主题/BPM（或本地音频文件路径）与关键歌词",
			"画幅比例（16:9 横屏 MV 或 9:16 竖屏音乐短视频）"
		],
		"requiredInputsEn": [
			"Song mood, BPM, lyrics (or local audio file path)",
			"Aspect ratio (16:9 widescreen MV or 9:16 vertical clip)"
		],
		"expectedDeliverablesZh": [
			"乐段节拍表 + 时长对齐的 MV 多镜头工作流 DAG（确认前零消耗）",
			"确认后生成音画素材、可选演唱对口型并 FFmpeg 合成带歌词字幕成片"
		],
		"expectedDeliverablesEn": [
			"BPM section beat map + runtime-aligned MV canvas DAG ($0 before confirmation)",
			"Approved music/visual clips, optional vocal lip-sync, and lyric-subtitled final.mp4"
		],
		"coverUrl": COVERS["music-mv-beat-storyboard"],
	},
	{
		"id": "opentv-drama-adaptation",
		"slashCommand": "/drama-adapt",
		"category": "short-drama",
		"titleZh": "短剧拉片改编与导演规范",
		"titleEn": "Short-drama adaptation and directing guide",
		"summaryZh": "拆解参考短剧的戏剧因果、人物关系与节奏钩子，给出改编方向并搭建可编辑的短剧制作工作流。",
		"summaryEn": "Break down reference short dramas into causality, characters and hooks, then build an editable adaptation workflow.",
		"tags": [
			"短剧改编",
			"拉片",
			"导演规范",
			"工作流"
		],
		"applicableScenariosZh": [
			"根据参考视频或故事大纲策划改编短剧",
			"需要统一拆解、编剧与导演流程的团队"
		],
		"applicableScenariosEn": [
			"Plan a short-drama adaptation from a reference video or story outline"
		],
		"requiredInputsZh": [
			"参考视频或故事文本",
			"目标画幅与时长"
		],
		"requiredInputsEn": [
			"Reference video or story text"
		],
		"expectedDeliverablesZh": [
			"改编方向与分镜制作工作流"
		],
		"expectedDeliverablesEn": [
			"Adaptation direction and shot production workflow"
		]
	}
];

const SKILL_RAW = import.meta.glob("../../agent/skills/*/SKILL.md", {
	query: "?raw",
	import: "default",
	eager: true,
}) as Record<string, string>;

export function getSkillMarkdown(id: string): string {
	return SKILL_RAW[`../../agent/skills/${id}/SKILL.md`] ?? "";
}
