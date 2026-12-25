import assets_samples_neon_rain_mp4 from "../assets/samples/neon-rain.mp4";
import assets_materials_neon_rain_shot_1_webp from "../assets/materials/neon-rain-shot-1.webp";
import assets_materials_neon_rain_shot_2_webp from "../assets/materials/neon-rain-shot-2.webp";
import assets_samples_cyber_changan_mp4 from "../assets/samples/cyber-changan.mp4";
import assets_materials_cyber_changan_shot_1_webp from "../assets/materials/cyber-changan-shot-1.webp";
import assets_materials_cyber_changan_shot_2_webp from "../assets/materials/cyber-changan-shot-2.webp";
/**
 *   examples/short-drama-neon-rain  (8 workflow nodes: premise, script, 2 stills, 2 videos, voiceover, editor)
 *   examples/comic-drama-cyber-changan (7 workflow nodes: premise, 2 stills, 2 videos, voiceover, editor)
 */
import type { StudioSample } from "./sample-workflows";

export const REMAKE_SAMPLE_OVERRIDES: Readonly<Record<string, Partial<StudioSample>>> = {
	"neon-rain": {
	"workflowNodes": [
		{
			"id": "neon-premise",
			"title": "故事设定 · 霓虹雨夜",
			"kind": "text"
		},
		{
			"id": "neon-script",
			"title": "AI 分镜剧本 (DeepSeek V4.1)",
			"kind": "script"
		},
		{
			"id": "neon-img-1",
			"title": "Shot 1 首帧 · 拾取记忆芯片",
			"kind": "image"
		},
		{
			"id": "neon-img-2",
			"title": "Shot 2 首帧 · 转身对峙",
			"kind": "image"
		},
		{
			"id": "neon-vid-1",
			"title": "Shot 1 视频 (MiniMax H3 Dev $0.015/s)",
			"kind": "video"
		},
		{
			"id": "neon-vid-2",
			"title": "Shot 2 视频 (HappyWan $0.045/s)",
			"kind": "video"
		},
		{
			"id": "neon-aud-vo",
			"title": "剧情配音 (Gemini 2.5 Flash TTS)",
			"kind": "audio"
		},
		{
			"id": "neon-editor",
			"title": "FFmpeg 竖屏成片合成",
			"kind": "editor"
		}
	],
	"videoUrl": assets_samples_neon_rain_mp4,
	"shotUrls": [
		assets_materials_neon_rain_shot_1_webp,
		assets_materials_neon_rain_shot_2_webp
	],
	"sourceSummary": "竖屏 9:16 赛博都市悬疑短剧《霓虹雨夜》。主角林夜（穿黑色风衣、冷峻气质的年轻侦探）在暴雨倾盆的霓虹巷道中发现一枚发光的记忆芯片，突然听到背后脚步声转身对峙。需要极强电影感、湿润霓虹反光、2 个紧凑镜头（每个 5 秒）。",
	"plan": {
		"adaptedTitle": "霓虹雨夜",
		"logline": "暴雨霓虹巷道里，林夜拾起发光记忆芯片，并转身与雨幕中的追杀者对峙。",
		"aspectRatio": "9:16",
		"characters": [
			{
				"id": "ent-062aa8",
				"name": "林夜",
				"description": "冷峻私家侦探，二十多岁东亚男性，穿黑色长风衣，右眉骨有一道浅疤，黑发被雨水打湿",
				"visualPrompt": "East Asian male detective, late 20s, lean sharp-boned face, cold narrowed eyes, short damp black hair slicked back by rain, thin pale scar above right eyebrow, black knee-length trench coat with high upturned collar, dark shirt and tie, black leather gloves, holding a small glowing blue chip in right hand, neon reflections of cyan and magenta on wet fabric, cinematic low-key lighting, cyberpunk noir, full body three-view character sheet, front view, side view, back view, neutral pose, consistent design",
				"role": "角色",
				"voiceStyle": "Fenrir"
			},
			{
				"id": "ent-3bb726",
				"name": "神秘黑衣追杀者",
				"description": "神秘追杀者，全身黑衣，面部被黑色高领与护目镜遮挡，身形高大",
				"visualPrompt": "tall mysterious masked pursuer, muscular build, fully covered in matte black tactical coat with high collar hiding lower face, black visor goggles with faint red glow, black gloves and boots, no visible skin, slight rain dripping from shoulders, glowing blue and magenta neon rim light on silhouette, cyberpunk noir, full body three-view character sheet, front view, side view, back view, neutral pose, consistent design",
				"role": "角色",
				"voiceStyle": "Zephyr"
			},
			{
				"id": "ent-2b9c54",
				"role": "关键道具",
				"name": "发光蓝色记忆芯片",
				"description": "一枚掌心大小的透明蓝色发光记忆芯片，内部有微缩电路光纹",
				"visualPrompt": "small palm-sized transparent memory chip, glowing electric blue, intricate micro circuit light patterns pulsing inside, thin metallic gold edge contacts, faint holographic data particles leaking around it, resting on wet asphalt with neon reflections, macro product shot, cyberpunk sci-fi prop, consistent design"
			}
		],
		"scenes": [
			{
				"id": "ent-de1bc5",
				"name": "暴雨霓虹巷道",
				"description": "赛博都市中的狭窄后巷，暴雨倾盆，霓虹灯牌倒映在积水地面",
				"visualPrompt": "narrow cyberpunk city back alley at night, torrential rain, towering walls dense with Chinese and Japanese neon signage in cyan magenta and pink, wet asphalt ground covered in reflective puddles, steam rising from vents, scattered trash and cables, distant fog and silhouette of skyscrapers, strong backlight and bloom, anamorphic lens flare, cinematic noir atmosphere, vertical composition"
			}
		],
		"shots": [
			{
				"index": 1,
				"takeId": "shot-1",
				"title": "拾取记忆芯片",
				"sceneId": "ent-de1bc5",
				"characterIds": [
					"ent-062aa8",
					"ent-3bb726"
				],
				"durationSec": 5,
				"camera": "竖屏9:16，低角度中近景，镜头随雨滴落下微微下沉，缓慢向指尖的芯片推进，浅景深虚化背景霓虹。",
				"visualPrompt": "Vertical 9:16 cinematic cyberpunk noir still, rainy neon alley in a futuristic city at night, heavy downpour, wet asphalt with mirror-like puddles reflecting cold cyan and magenta neon signs. A 26-year-old Asian man, Lin Ye, with sharp cold features, wet black hair, wearing a long black trench coat soaked by rain. He kneels on one knee in the water, slender fingers picking up a small glowing blue memory chip from a puddle. The chip emits a faint cyan glow illuminating half of his face. Rim lighting in cold cyan and magenta from both sides, atmospheric haze, steam, bokeh neon lights, high contrast, cinematic lighting, ultra-detailed, photorealistic, shallow depth of field, film grain.",
				"motionPrompt": "Rain pours heavily; the camera slowly pushes in toward the glowing chip in his fingers while slightly sinking downward. Lin Ye's wet hair and trench coat flutter in the wind, water drips from his fingers, the chip pulses with a faint blue glow, puddle reflections ripple with neon colors.",
				"lines": [
					{
						"speakerName": "林夜",
						"text": "（雨声）……记忆芯片？是谁故意留在这里的。",
						"startSec": 0.2,
						"endSec": 4.8
					}
				]
			},
			{
				"index": 2,
				"takeId": "shot-2",
				"handoff": "reverse",
				"title": "转身对峙",
				"sceneId": "ent-de1bc5",
				"characterIds": [
					"ent-062aa8",
					"ent-3bb726"
				],
				"durationSec": 5,
				"camera": "竖屏9:16，中景跟随起身动作轻微上摇，随后环绕半圈至林夜正面，背景人影在雨幕中由虚转实，最后定格在两人对峙的紧张构图。",
				"visualPrompt": "Vertical 9:16 cinematic cyberpunk noir still, rainy neon alley at night, heavy rain. Lin Ye, a 26-year-old Asian man in a long wet black trench coat, wet black hair, cold sharp eyes, stands up and turns around abruptly, coat hem swinging water droplets. Cold cyan and magenta neon backlight him, forming a dramatic silhouette outline. In the deep rain curtain behind him stands a blurred dark figure watching. Lin Ye clutches a faintly glowing blue memory chip in his fist, tense confrontation, rain streaks, steam, extreme contrast, neon reflections on wet ground, photorealistic, ultra-detailed, cinematic atmosphere, film grain.",
				"motionPrompt": "Lin Ye rises quickly from the ground and turns around, his long black coat swinging in an arc and splashing rainwater. The camera tilts up slightly following his movement, then arcs around to his front as the blurred figure in the background slowly becomes clearer through the rain. Rain streaks across the lens, neon light flickers, the chip glows in his clenched hand.",
				"lines": [
					{
						"speakerName": "林夜",
						"text": "既然来了，就别躲在雨里。",
						"startSec": 0.2,
						"endSec": 4.8
					}
				]
			}
		]
	},
	"premise": "竖屏 9:16 赛博都市悬疑短剧《霓虹雨夜》。主角林夜在暴雨霓虹巷道拾起记忆芯片并转身对峙。",
	"scriptText": "Shot 1 [拾取记忆芯片] (5s): 暴雨倾盆的赛博都市巷道，霓虹招牌在积水中碎成冷蓝与洋红光斑。林夜单膝蹲下，黑色长风衣的下摆浸入水洼，雨水顺着他的湿发滴落。他伸出手指，从水底夹起一枚微微发蓝光的记忆芯片，微弱的光映亮他冷峻的半张脸。 | 台词: \"（雨声）……记忆芯片？是谁故意留在这里的。\"\nShot 2 [转身对峙] (5s): 林夜猛然站起身，雨水从他衣角甩成弧线。他缓缓转身，冷蓝与洋红的霓虹光在他背后交错成剪影。巷道深处的雨幕中，一个模糊的人影静静站立。林夜握紧芯片，目光锐利，杀意在雨夜中凝结。 | 台词: \"林夜：既然来了，就别躲在雨里。\"",
	"voiceOver": "（雨声）……记忆芯片？是谁故意留在这里的。 林夜：既然来了，就别躲在雨里。"
},
	"cyber-changan": {
	"workflowNodes": [
		{
			"id": "changan-text",
			"title": "《赛博长安》故事梗概",
			"kind": "text"
		},
		{
			"id": "changan-img-1",
			"title": "分镜一首帧 · 衔火穿街",
			"kind": "image"
		},
		{
			"id": "changan-img-2",
			"title": "分镜二首帧 · 簪引万灯",
			"kind": "image"
		},
		{
			"id": "changan-vid-1",
			"title": "分镜一动画 · 衔火穿街",
			"kind": "video"
		},
		{
			"id": "changan-vid-2",
			"title": "分镜二动画 · 簪引万灯",
			"kind": "video"
		},
		{
			"id": "changan-aud-vo",
			"title": "中文旁白",
			"kind": "audio"
		},
		{
			"id": "changan-editor",
			"title": "合成《赛博长安》",
			"kind": "editor"
		}
	],
	"videoUrl": "assets_samples_cyber_changan_mp4",
	"shotUrls": [
		assets_materials_cyber_changan_shot_1_webp,
		assets_materials_cyber_changan_shot_2_webp
	],
	"sourceSummary": "唐代长安，朱雀大街的悬浮飞檐一盏接一盏熄灯。黄铜机关雀衔着城里最后一星金火，飞向宝塔屋脊。唐装女侠沈星河拔下发间的青玉簪接火，让整条街重新亮起来。",
	"plan": {
		"adaptedTitle": "赛博长安",
		"logline": "朱雀街灯火尽熄，机关雀衔来最后一星火；沈星河以簪接火，长安又亮了。",
		"aspectRatio": "16:9",
		"characters": [
			{
				"id": "ent-617fca",
				"name": "沈星河",
				"description": "唐装女侠客，长安地下暗道的守护者；高髻簪发光机关簪，玄色圆领窄袖劲装外罩绯色披风，双臂戴铜制机关护腕，腰间悬唐刀，神情冷静锐利，与铜羽机关雀心意相通。",
				"visualPrompt": "East Asian female Tang-dynasty vigilante, mid 20s, sharp calm eyes, high chignon bun pinned with a glowing mechanical hairpin emitting cyan light, dark round-collar narrow-sleeve Tang robe with crimson sash and short cape, bronze clockwork bracers on both forearms with etched cloud patterns, Tang dao sword at waist, cyan neon rim light on silhouette, semi-realistic guofeng cyberpunk comic style, front view / side view / back view turnaround sheet, full body, clean neutral gray background, consistent costume details, 16:9",
				"role": "角色",
				"voiceStyle": "Kore"
			},
			{
				"id": "ent-ccf5cc",
				"role": "机关灵兽",
				"name": "铜羽机关雀",
				"description": "铜制羽毛的机关雀，体内齿轮可见，眼珠为青色发光宝石，翅羽可开合，落于护腕时与机关簪产生青色共鸣光。",
				"visualPrompt": "Clockwork sparrow made of overlapping bronze feathers, visible brass gears at the chest, cyan glowing gemstone eyes, articulated wings spread open, tiny rivets and engraved feather lines, cyan resonance light pulsing along its body, hovering pose, prop turnaround sheet on dark background, guofeng steampunk design, 16:9"
			}
		],
		"scenes": [
			{
				"id": "ent-a4a57d",
				"name": "朱雀大街",
				"description": "宵禁后的长安朱雀大街，唐代飞檐楼阁以悬浮机关结构漂在空中，檐角垂落青色霓虹灯带，青石路面泛湿反光，街面空无一人，远处宝塔轮廓被全息灯笼映亮。",
				"visualPrompt": "Empty Tang-dynasty Chang'an Zhuque Avenue after curfew at night, wide 16:9 establishing shot, traditional flying eaves buildings lifted on hovering brass clockwork platforms, cyan neon strips hanging from curved roof corners, wet bluestone pavement with neon reflections, holographic paper lanterns floating, distant pagoda silhouette glowing, drifting mist and light rain, cyberpunk guofeng comic art, cinematic teal and magenta color grading, volumetric light"
			},
			{
				"id": "ent-b30db1",
				"name": "宝塔顶",
				"description": "长安城高耸的唐代宝塔顶层，琉璃瓦屋脊与铜制机械脊兽交错，塔尖悬浮旋转的机关轮盘，青色霓虹与全息星图光晕笼罩，是沈星河接收机关雀传讯的地点。",
				"visualPrompt": "Top level of a towering Tang pagoda, glazed tile ridge and rooftop with brass mechanical roof-beasts, hovering rotating clockwork gear floating above the spire, cyan neon glow and holographic star map light haze, night sky with faint stars, wide 16:9 cinematic composition, guofeng cyberpunk comic style, dramatic backlight, volumetric fog"
			}
		],
		"shots": [
			{
				"index": 1,
				"takeId": "changan-shot-1",
				"title": "衔火穿街",
				"sceneId": "ent-a4a57d",
				"characterIds": [
					"ent-617fca",
					"ent-ccf5cc"
				],
				"durationSec": 5,
				"camera": "低角度远景横移并上摇",
				"visualPrompt": "Shot 1 opening panel only. Cyber ChangAn neon Tang dynasty street, ink-wash cyberpunk anime comic style, widescreen 16:9. Low-angle wide shot down Zhuque Avenue over wet stone paving. Floating Tang roofs with upturned neon eaves and carved brackets recede through ink mist toward a distant pagoda. The nearest cold-cyan eaves are beginning to go dark. A brass clockwork sparrow with articulated wings skims the foreground carrying a tiny golden ember in its beak. Crisp ink linework, restrained cyan glow, deep indigo shadows, cel shading, single borderless panel.",
				"motionPrompt": "In one five-second move from the first frame, dolly low over the wet avenue with layered parallax in the floating eaves. Cyan strips wink out in sequence from near to far. The brass clockwork sparrow beats its hinged wings and climbs. Tilt up to follow, ending on its short golden ember trail against the distant pagoda. Preserve the ink linework, Tang architecture, and sparrow design throughout.",
				"lines": [
					{
						"speakerName": "旁白",
						"text": "朱雀街灯火尽熄，机关雀衔来最后一星火。",
						"startSec": 0.2,
						"endSec": 4.8
					}
				]
			},
			{
				"index": 2,
				"takeId": "changan-shot-2",
				"handoff": "reverse",
				"title": "簪引万灯",
				"sceneId": "ent-b30db1",
				"characterIds": [
					"ent-617fca",
					"ent-ccf5cc"
				],
				"durationSec": 5,
				"camera": "中景斜推并跟随越肩下摇",
				"visualPrompt": "Shot 2 opening panel only. A female Tang swordswoman with a glowing cybernetic hairpin on a neon pagoda rooftop, guofeng anime style, widescreen 16:9. Medium profile view of Shen Xinghe on the tiled ridge, wearing an indigo high-waisted ruqun and a windblown vermilion silk sash. Her hand reaches toward a faintly glowing cyan jade hairpin still in her black hair. A brass clockwork sparrow with articulated wings hovers at arm's reach, holding a tiny golden ember in its beak. Dark Zhuque Avenue and floating Tang eaves lie far below in ink mist. Crisp ink linework, cold-cyan rim light, deep indigo shadows, cel shading, single borderless panel.",
				"motionPrompt": "In one five-second move from the first frame, push diagonally toward Shen Xinghe as her vermilion sash lifts in the wind. She draws the cyan jade hairpin and holds its tip to the hovering sparrow. The gold ember leaps from its beak to the pin. Drift over her shoulder and tilt down to reveal warm light running along the floating eaves in rows and reflecting on Zhuque Avenue. Preserve her face, clothing, and the ink-wash comic linework.",
				"lines": [
					{
						"speakerName": "旁白",
						"text": "沈星河以簪接火，长安又亮了。",
						"startSec": 0.2,
						"endSec": 4.8
					}
				]
			}
		]
	},
	"premise": "唐代长安，朱雀大街的悬浮飞檐一盏接一盏熄灯。黄铜机关雀衔着城里最后一星金火，飞向宝塔屋脊。唐装女侠沈星河拔下发间的青玉簪接火，让整条街重新亮起来。",
	"voiceOver": "朱雀街灯火尽熄，机关雀衔来最后一星火。\n沈星河以簪接火，长安又亮了。"
},
};
