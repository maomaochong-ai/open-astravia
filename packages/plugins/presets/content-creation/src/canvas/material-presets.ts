import assets_materials_neon_rain_webp from "../assets/materials/neon-rain.webp";
import assets_materials_mecha_wasteland_webp from "../assets/materials/mecha-wasteland.webp";
import assets_materials_cyber_changan_webp from "../assets/materials/cyber-changan.webp";
import assets_materials_twist_revenge_webp from "../assets/materials/twist-revenge.webp";
import assets_materials_midnight_call_webp from "../assets/materials/midnight-call.webp";
import assets_materials_neon_rain_jpg from "../assets/materials/neon-rain.jpg";
import assets_materials_cyber_changan_jpg from "../assets/materials/cyber-changan.jpg";
import assets_materials_twist_revenge_jpg from "../assets/materials/twist-revenge.jpg";
import assets_materials_xianxia_sword_jpg from "../assets/materials/xianxia-sword.jpg";
import assets_materials_mecha_wasteland_jpg from "../assets/materials/mecha-wasteland.jpg";
import assets_materials_midnight_call_jpg from "../assets/materials/midnight-call.jpg";
export type MaterialCategory = "character" | "style" | "palette" | "composition" | "rhythm" | "camera";

export interface MaterialPreset {
	readonly id: string;
	readonly category: MaterialCategory;
	readonly name: string;
	readonly nameEn?: string;
	readonly description: string;
	readonly descriptionEn?: string;
	readonly promptSnippet: string;
	readonly tags: readonly string[];
	readonly tagsEn?: readonly string[];
	readonly aspectHint?: string;
	readonly coverUrl?: string;
	readonly swatches?: readonly string[];
}

export const MATERIAL_PRESET_DRAG_MIME = "application/x-astravia-material-preset";

const NEON_RAIN_WEBP = assets_materials_neon_rain_webp;
const MECHA_WASTELAND_WEBP = assets_materials_mecha_wasteland_webp;
const CYBER_CHANGAN_WEBP = assets_materials_cyber_changan_webp;
const TWIST_REVENGE_WEBP = assets_materials_twist_revenge_webp;
const MIDNIGHT_CALL_WEBP = assets_materials_midnight_call_webp;
const NEON_RAIN_JPG = assets_materials_neon_rain_jpg;
const CYBER_CHANGAN_JPG = assets_materials_cyber_changan_jpg;
const TWIST_REVENGE_JPG = assets_materials_twist_revenge_jpg;
const XIANXIA_SWORD_JPG = assets_materials_xianxia_sword_jpg;
const MECHA_WASTELAND_JPG = assets_materials_mecha_wasteland_jpg;
const MIDNIGHT_CALL_JPG = assets_materials_midnight_call_jpg;

export const MATERIAL_CATEGORY_TABS: readonly { id: MaterialCategory; labelKey: string }[] = [
	{ id: "character", labelKey: "canvas.material.category.character" },
	{ id: "style", labelKey: "canvas.material.category.style" },
	{ id: "palette", labelKey: "canvas.material.category.palette" },
	{ id: "composition", labelKey: "canvas.material.category.composition" },
	{ id: "rhythm", labelKey: "canvas.material.category.rhythm" },
	{ id: "camera", labelKey: "canvas.material.category.camera" },
];

export const OFFICIAL_MATERIAL_PRESETS: readonly MaterialPreset[] = [
	{
		id: "char-linye-detective",
		category: "character",
		name: "林夜 · 赛博雨夜侦探",
		nameEn: "Lin Ye · Neon Detective",
		description: "黑风衣、湿发、冷峻眼神，右眉骨微疤，适合都市悬疑/赛博短剧男主。",
		descriptionEn: "Black trench coat, damp hair, cold stare and a subtle scar above the right brow — lead for urban mystery / cyber short dramas.",
		promptSnippet:
			"Chinese young man in his late 20s, sharp jawline, subtle scar above right eyebrow, damp black hair, dark tailored trench coat with glowing cyan collar trim, brooding expression",
		tags: ["短剧男主", "赛博", "悬疑"],
		tagsEn: ["Drama Lead", "Cyber", "Mystery"],
		aspectHint: "9:16",
		coverUrl: NEON_RAIN_WEBP,
	},
	{
		id: "char-suwan-hacker",
		category: "character",
		name: "苏晚 · 霓虹黑客少女",
		nameEn: "Su Wan · Neon Hacker",
		description: "银灰短发、机能风透明雨衣、冷静敏锐，适合都市/科幻漫剧女主。",
		descriptionEn: "Silver-gray short hair, translucent techwear raincoat, calm and sharp — lead for urban / sci-fi motion comics.",
		promptSnippet:
			"East Asian young woman, sleek silver-ash bob hair, translucent techwear rain jacket over black crop top, luminous holographic visor glasses, calm determined gaze",
		tags: ["漫剧女主", "机能风", "科幻"],
		tagsEn: ["Comic Lead", "Techwear", "Sci-Fi"],
		aspectHint: "9:16",
		coverUrl: MECHA_WASTELAND_WEBP,
	},
	{
		id: "char-shenqing-sword",
		category: "character",
		name: "沈清 · 赛博长安剑客",
		nameEn: "Shen Qing · Cyber ChangAn Swordsman",
		description: "玄墨刺绣唐装、机械义臂、青铜光纹佩剑，国风赛博漫剧核心角色。",
		descriptionEn: "Ink-embroidered Tang robe, mechanical arm and a bronze-glowing sword — core character for cyber Guofeng motion comics.",
		promptSnippet:
			"Chinese martial hero in dark ink embroidered Tang-style robe with subtle gold circuit patterns, sleek obsidian cybernetic left forearm, holding a bronze-glowing jian sword",
		tags: ["国风赛博", "漫剧", "武侠"],
		tagsEn: ["Guofeng Cyber", "Motion Comic", "Wuxia"],
		aspectHint: "9:16",
		coverUrl: CYBER_CHANGAN_WEBP,
	},
	{
		id: "char-ceo-ceo",
		category: "character",
		name: "顾沉 · 都市高冷总裁",
		nameEn: "Gu Chen · Urban Drama Lead",
		description: "深灰高定西装、金丝眼镜、压迫感十足，适合都市情感反转短剧。",
		descriptionEn: "Charcoal tailored suit, gold-rimmed glasses, commanding presence — for urban romance twist dramas.",
		promptSnippet:
			"Handsome East Asian man in early 30s, tailored charcoal three-piece suit, thin gold-rimmed glasses, sleek swept-back dark hair, composed commanding aura",
		tags: ["都市情感", "反转短剧", "现代"],
		tagsEn: ["Urban Romance", "Twist Drama", "Modern"],
		aspectHint: "9:16",
		coverUrl: TWIST_REVENGE_WEBP,
	},
	{
		id: "char-chenmo-commuter",
		category: "character",
		name: "陈默 · 末班车乘客",
		nameEn: "Chen Mo · Last Train Passenger",
		description: "疲惫上班族，湿伞与灰色卫衣，适合循环悬疑短剧。",
		descriptionEn: "Tired office worker with a wet umbrella and grey hoodie — for looping suspense short dramas.",
		promptSnippet:
			"tired East Asian office worker in his 30s, grey hoodie, damp umbrella, exhausted eyes, cinematic rain night lighting",
		tags: ["悬疑", "循环", "上班族"],
		tagsEn: ["Mystery", "Time Loop", "Office Worker"],
		aspectHint: "9:16",
		coverUrl: MIDNIGHT_CALL_WEBP,
	},
	{
		id: "style-cinematic-neon",
		category: "style",
		name: "王家卫霓虹电影感",
		nameEn: "Cinematic Neon Noir",
		description: "潮湿反光柏油路、35mm胶片颗粒、迷离散景霓虹、强烈情感张力。",
		descriptionEn: "Wet reflective asphalt, 35mm film grain, dreamy neon bokeh and strong emotional tension.",
		promptSnippet:
			"cinematic live-action film still, 35mm anamorphic lens, wet asphalt reflections, atmospheric rain mist, subtle film grain, dramatic chiaroscuro lighting",
		tags: ["真人短剧", "电影感", "夜景"],
		tagsEn: ["Live-Action", "Cinematic", "Night"],
		coverUrl: NEON_RAIN_JPG,
	},
	{
		id: "style-guofeng-cyber-comic",
		category: "style",
		name: "国风赛博漫剧",
		nameEn: "Cyber Guofeng Motion Comic",
		description: "锐利工笔线条、玄幻建筑霓虹灯笼、厚涂赛博光影、高辨识漫剧画风。",
		descriptionEn: "Crisp fine-line ink, fantasy architecture with neon lanterns and heavy cyber lighting.",
		promptSnippet:
			"high-detail Chinese donghua / motion comic illustration, crisp ink linework, Tang dynasty architecture fused with glowing holographic lanterns, dramatic rim light, ultra detailed",
		tags: ["漫剧", "国风", "赛博"],
		tagsEn: ["Motion Comic", "Guofeng", "Cyber"],
		coverUrl: CYBER_CHANGAN_JPG,
	},
	{
		id: "style-urban-glossy",
		category: "style",
		name: "高定都市爽剧质感",
		nameEn: "Glossy Urban Drama",
		description: "通透皮肤质感、落地窗都市天际线、高级柔光，适合竖屏热播短剧。",
		descriptionEn: "Luminous skin texture, floor-to-ceiling city skyline and soft luxury light for vertical hit dramas.",
		promptSnippet:
			"high-end modern urban TV drama photography, clean studio softbox key light, luxury penthouse glass backdrop, crisp focus, natural skin texture",
		tags: ["都市短剧", "写实", "竖屏"],
		tagsEn: ["Urban Drama", "Realistic", "Vertical"],
		coverUrl: TWIST_REVENGE_JPG,
	},
	{
		id: "style-korean-webtoon",
		category: "style",
		name: "精品条漫厚涂",
		nameEn: "Premium Webtoon Paint",
		description: "细腻赛璐璐混合厚涂，强高光眼眸与发丝表现，适合恋爱/奇幻漫剧。",
		descriptionEn: "Delicate cel-shaded painterly blend with bright eye highlights and hair strands for romance / fantasy comics.",
		promptSnippet:
			"premium Korean/Chinese webtoon key art, luminous cel-shaded painterly finish, expressive eyes, flowing hair strands, dramatic bloom highlights",
		tags: ["漫剧", "二次元", "唯美"],
		tagsEn: ["Motion Comic", "Anime", "Romantic"],
		coverUrl: XIANXIA_SWORD_JPG,
	},
	{
		id: "style-wasteland-machine",
		category: "style",
		name: "末世机甲冷硬质感",
		nameEn: "Gritty Wasteland Mech",
		description: "钢铁锈蚀、沙尘雾气、冷硬金属高光，适合机甲追击与废土短剧。",
		descriptionEn: "Rusting steel, dust haze and hard metal highlights for mech chases and wasteland dramas.",
		promptSnippet:
			"gritty post-apocalyptic film still, weathered metal armor, drifting dust haze, hard cold rim light, cinematic realism",
		tags: ["机甲", "废土", "追车"],
		tagsEn: ["Mecha", "Wasteland", "Chase"],
		coverUrl: MECHA_WASTELAND_JPG,
	},
	{
		id: "palette-teal-amber",
		category: "palette",
		name: "青橙霓虹冷暖撞色",
		nameEn: "Teal & Amber Neon",
		description: "冷青蓝雨夜基调搭配琥珀暖橙霓虹点缀，极具戏剧冲突。",
		descriptionEn: "Cold teal-blue rain-night base with warm amber-orange neon accents for strong dramatic conflict.",
		promptSnippet:
			"color palette of deep midnight teal, electric cyan, and warm amber-orange neon accents, high cinematic contrast",
		tags: ["冷暖撞色", "悬疑", "赛博"],
		tagsEn: ["Teal & Orange", "Mystery", "Cyber"],
		swatches: ["#0b1d26", "#16c2d5", "#ff8c38", "#ffd29d"],
	},
	{
		id: "palette-ink-crimson-gold",
		category: "palette",
		name: "玄墨赤金",
		nameEn: "Obsidian Crimson & Gold",
		description: "玄墨黑底衬朱砂红与流金纹路，国风史诗与赛博长安首选配色。",
		descriptionEn: "Obsidian black with vermilion red and burnished gold — go-to palette for Guofeng epics and cyber ChangAn.",
		promptSnippet:
			"color palette of obsidian ink black, vermilion crimson, and burnished antique gold highlights, rich ceremonial atmosphere",
		tags: ["国风", "漫剧", "史诗"],
		tagsEn: ["Guofeng", "Motion Comic", "Epic"],
		swatches: ["#111015", "#b8292f", "#e0a94f", "#f4dec2"],
	},
	{
		id: "palette-champagne-slate",
		category: "palette",
		name: "香槟冷灰高级感",
		nameEn: "Champagne & Slate",
		description: "低饱和高级灰与暖香槟金高光，适合都市商战与情感短剧。",
		descriptionEn: "Low-saturation luxury grey with warm champagne-gold highlights for urban business and romance dramas.",
		promptSnippet:
			"sophisticated muted slate gray and warm champagne gold color grading, clean editorial look",
		tags: ["都市", "高级感", "写实"],
		tagsEn: ["Urban", "Luxury", "Realistic"],
		swatches: ["#1e2229", "#4a5260", "#c7b299", "#f2e8dc"],
	},
	{
		id: "palette-violet-magenta",
		category: "palette",
		name: "电光紫夜",
		nameEn: "Electric Violet Dusk",
		description: "深紫与洋红霓虹营造梦幻悬疑或末世浪漫氛围。",
		descriptionEn: "Deep violet and magenta neon create a dreamy suspense or post-apocalyptic romantic mood.",
		promptSnippet: "vivid deep violet, ultraviolet mist, and magenta neon edge lighting, dreamy nocturnal palette",
		tags: ["夜景", "幻想", "霓虹"],
		tagsEn: ["Night", "Fantasy", "Neon"],
		swatches: ["#160f29", "#5a2ca0", "#e040fb", "#98e2ff"],
	},
	{
		id: "comp-vertical-rule-thirds",
		category: "composition",
		name: "9:16 竖屏三分构图",
		nameEn: "9:16 Vertical Rule of Thirds",
		description: "人物居上三分之一视觉焦点，底部预留字幕安全区，短剧黄金构图。",
		descriptionEn: "Subject on the upper-third focal point with a subtitle-safe zone at the bottom — the golden vertical framing.",
		promptSnippet:
			"vertical 9:16 framing, subject positioned in upper-third rule-of-thirds intersection, clean headroom, lower quarter uncluttered for dialogue subtitles",
		tags: ["竖屏短剧", "字幕安全区"],
		tagsEn: ["Vertical Drama", "Subtitle Safe"],
		aspectHint: "9:16",
	},
	{
		id: "comp-ots-confrontation",
		category: "composition",
		name: "过肩对峙镜头",
		nameEn: "Over-the-Shoulder Confrontation",
		description: "前景虚化肩膀引入对话压迫感，聚焦对手微表情反转。",
		descriptionEn: "Blurred foreground shoulder adds confrontation pressure and focuses on the rival's micro-expression twist.",
		promptSnippet:
			"over-the-shoulder two-shot composition, blurred foreground silhouette framing the speaker in sharp focus, intense dramatic tension",
		tags: ["对话", "冲突", "反转"],
		tagsEn: ["Dialogue", "Conflict", "Twist"],
	},
	{
		id: "comp-dutch-suspense",
		category: "composition",
		name: "荷兰角斜构图",
		nameEn: "Dutch Angle Suspense",
		description: "12度倾斜地平线制造危机感、失衡感与心理压迫。",
		descriptionEn: "A 12-degree tilted horizon creates crisis, imbalance and psychological pressure.",
		promptSnippet: "subtle 12-degree Dutch tilt composition, diagonal leading lines, psychological tension and urgency",
		tags: ["悬疑", "高潮", "危机"],
		tagsEn: ["Suspense", "Climax", "Crisis"],
	},
	{
		id: "comp-low-angle-hero",
		category: "composition",
		name: "低机位仰拍气场",
		nameEn: "Low-Angle Heroic Frame",
		description: "低角度仰视放大人物气场与高耸建筑纵深，适合打脸/觉醒名场面。",
		descriptionEn: "A low upward angle enlarges presence and towering architecture — for face-slap / awakening hero moments.",
		promptSnippet:
			"dramatic low-angle upward framing, towering architectural background converging overhead, heroic dominant presence",
		tags: ["爽剧名场面", "气场", "动作"],
		tagsEn: ["Payoff Moment", "Presence", "Action"],
	},
	{
		id: "rhythm-hook-3s",
		category: "rhythm",
		name: "3秒黄金钩子快剪",
		nameEn: "3s Viral Hook Pacing",
		description: "强动作起手+瞬间定格眼神特写，前3秒锁定完播率。",
		descriptionEn: "Strong action opener plus an instant eye-contact freeze locks retention in the first three seconds.",
		promptSnippet:
			"snappy kinetic motion, sudden dramatic eye-contact pause at climax, high-retention 3-second short-drama hook pacing",
		tags: ["黄金3秒", "开场", "快节奏"],
		tagsEn: ["Golden 3s", "Opening", "Fast Pace"],
	},
	{
		id: "rhythm-slow-tension",
		category: "rhythm",
		name: "慢镜头情绪拉满",
		nameEn: "Slow-Motion Emotional Beat",
		description: "雨滴/发丝/衣袂缓动，配合内心独白或眼神揭秘。",
		descriptionEn: "Slow rain drops, hair and fabric movement paired with inner monologue or an eye reveal.",
		promptSnippet: "graceful slow-motion movement, drifting rain droplets and subtle fabric motion, lingering emotional suspense",
		tags: ["情感", "独白", "慢动作"],
		tagsEn: ["Emotion", "Monologue", "Slow Motion"],
	},
	{
		id: "rhythm-action-impact",
		category: "rhythm",
		name: "动作打击顿挫感",
		nameEn: "Action Impact Beat",
		description: "起势蓄力后骤然爆发，适合武侠/漫剧打斗与追逐场面。",
		descriptionEn: "Wind-up anticipation followed by a sudden burst for wuxia / comic fights and chases.",
		promptSnippet:
			"explosive kinetic burst with crisp motion blur, sharp anticipation pose followed by decisive strike",
		tags: ["动作", "漫剧打斗", "爆发"],
		tagsEn: ["Action", "Comic Fight", "Burst"],
	},
	{
		id: "cam-dolly-in-closeup",
		category: "camera",
		name: "推近特写 (Dolly In)",
		nameEn: "Slow Dolly-In Close-up",
		description: "稳定缓慢推进至人物眼部特写，放大微表情与心理震动。",
		descriptionEn: "Steady slow push into an eye close-up, amplifying micro-expressions and inner shock.",
		promptSnippet:
			"smooth slow dolly-in camera movement closing into an expressive medium close-up, shallow 85mm f/1.4 depth of field",
		tags: ["推镜", "微表情", "特写"],
		tagsEn: ["Push-In", "Micro-Expression", "Close-up"],
	},
	{
		id: "cam-orbit-hero",
		category: "camera",
		name: "环绕弧线运镜 (Orbit)",
		nameEn: "Dramatic Orbit Arc",
		description: "半环绕人物旋转展示周遭环境变化与觉醒时刻。",
		descriptionEn: "A half orbit around the subject reveals the surroundings and the awakening moment.",
		promptSnippet: "cinematic 90-degree orbital camera arc around the subject, parallax background lights sweeping past",
		tags: ["环绕", "觉醒", "名场面"],
		tagsEn: ["Orbit", "Awakening", "Hero Shot"],
	},
	{
		id: "cam-handheld-chase",
		category: "camera",
		name: "手持呼吸跟拍",
		nameEn: "Handheld Tracking Follow",
		description: "轻微真实呼吸抖动跟拍主角奔跑或潜行，代入感极强。",
		descriptionEn: "Subtle realistic handheld breathing follows a running or sneaking lead for strong immersion.",
		promptSnippet:
			"immersive handheld tracking shot following closely behind/beside the character, dynamic 35mm wide-angle energy",
		tags: ["跟拍", "追逐", "临场感"],
		tagsEn: ["Tracking", "Chase", "Immersion"],
	},
];

/** Localised preset text for the given host locale (English when locale starts with "en"). */
export function getMaterialPresetText(preset: MaterialPreset, locale: string | undefined) {
	const english = Boolean(locale && locale.toLowerCase().startsWith("en"));
	return {
		name: english ? (preset.nameEn ?? preset.name) : preset.name,
		description: english ? (preset.descriptionEn ?? preset.description) : preset.description,
		tags: english ? (preset.tagsEn ?? preset.tags) : preset.tags,
	};
}

/** Find an official preset by id (used by the canvas drag-and-drop handler). */
export const MATERIAL_PRESET_STORAGE_KEY = "astravia.content.materialPresets";

export function findOfficialMaterialPreset(id: string): MaterialPreset | undefined {
	return OFFICIAL_MATERIAL_PRESETS.find((preset) => preset.id === id);
}

export function loadUserMaterialPresets(): MaterialPreset[] {
	try {
		const raw = localStorage.getItem(MATERIAL_PRESET_STORAGE_KEY);
		const parsed: unknown = raw ? JSON.parse(raw) : [];
		return Array.isArray(parsed) ? (parsed as MaterialPreset[]) : [];
	} catch {
		return [];
	}
}

export function saveUserMaterialPresets(presets: readonly MaterialPreset[]): void {
	try {
		localStorage.setItem(MATERIAL_PRESET_STORAGE_KEY, JSON.stringify(presets));
	} catch {
		// ignore quota/storage errors
	}
}

export function findMaterialPreset(id: string): MaterialPreset | undefined {
	return findOfficialMaterialPreset(id) ?? loadUserMaterialPresets().find((preset) => preset.id === id);
}

/** Pick the display name for the given host locale. */
export function getMaterialPresetName(preset: MaterialPreset, locale: string | undefined): string {
	return getMaterialPresetText(preset, locale).name;
}

/** Pick the display description for the given host locale. */
export function getMaterialPresetDescription(preset: MaterialPreset, locale: string | undefined): string {
	return getMaterialPresetText(preset, locale).description;
}

export const MATERIAL_PRESET_MIME = "application/x-astravia-material-preset";
