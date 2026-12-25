import assets_materials_neon_rain_jpg from "../assets/materials/neon-rain.jpg";
import assets_samples_neon_rain_mp4 from "../assets/samples/neon-rain.mp4";
import assets_materials_neon_rain_webp from "../assets/materials/neon-rain.webp";
import assets_materials_cyber_changan_jpg from "../assets/materials/cyber-changan.jpg";
import assets_samples_cyber_changan_mp4 from "../assets/samples/cyber-changan.mp4";
import assets_materials_cyber_changan_webp from "../assets/materials/cyber-changan.webp";
import assets_materials_midnight_call_jpg from "../assets/materials/midnight-call.jpg";
import assets_samples_midnight_train_mp4 from "../assets/samples/midnight-train.mp4";
import assets_materials_midnight_call_webp from "../assets/materials/midnight-call.webp";
import type { RemakePlan } from "../remake/remake-plan";
import { REMAKE_SAMPLE_OVERRIDES } from "./remake-sample-projects";

export interface StudioSample {
	readonly id: string;
	readonly title: string;
	readonly subtitle: string;
	readonly meta: string;
	readonly kind: string;
	readonly aspectRatio: "9:16" | "16:9";
	readonly durationLabel: string;
	readonly coverGradient: string;
	readonly coverUrl?: string;
	readonly videoUrl?: string;
	readonly shotUrls?: readonly string[];
	readonly sourceSummary: string;
	readonly plan: RemakePlan;
	readonly workflowNodes?: readonly RemakeSampleWorkflowNode[];
	readonly premise?: string;
	readonly scriptText?: string;
	readonly voiceOver?: string;
}

export interface RemakeSampleWorkflowNode {
	readonly id: string;
	readonly title: string;
	readonly kind: string;
}

const BASE_STUDIO_SAMPLES: readonly StudioSample[] = [
	{
		id: "neon-rain",
		title: "霓虹雨夜 · 赛博都市短剧",
		subtitle: "暴雨霓虹天台悬疑短剧",
		meta: "9:16 · 10 秒 · 暴雨霓虹天台悬疑短剧",
		kind: "短剧",
		aspectRatio: "9:16",
		durationLabel: "00:10",
		coverGradient: "linear-gradient(135deg, #0f172a 0%, #1d4ed8 45%, #db2777 100%)",
		coverUrl: assets_materials_neon_rain_jpg,
		videoUrl: assets_samples_neon_rain_mp4,
		shotUrls: [
			assets_materials_neon_rain_webp,
			assets_materials_neon_rain_jpg,
		],
		sourceSummary: "暴雨夜的霓虹天台上，女侦探林夏与神秘人周野就一段失踪录像对峙，真相在最后一秒反转。",
		plan: {
			adaptedTitle: "霓虹雨夜",
			logline: "暴雨天台的对峙中，失踪录像揭开了另一重身份。",
			aspectRatio: "9:16",
			characters: [
				{ id: "lin", name: "林夏", role: "女侦探", description: "执拗冷静的调查者", visualPrompt: "short black hair, beige trench coat, rain soaked", voiceStyle: "冷静低沉" },
				{ id: "zhou", name: "周野", role: "神秘人", description: "掌握关键录像的陌生人", visualPrompt: "black leather jacket, scar on brow, neon rim light", voiceStyle: "克制沙哑" },
			],
			scenes: [
				{ id: "rooftop", name: "霓虹天台", description: "暴雨拍打铁皮屋顶", visualPrompt: "rainy rooftop at night, neon city skyline, wet reflections, cinematic blue and magenta" },
			],
			shots: [
				{
					index: 1,
					takeId: "take-1",
					title: "天台对峙",
					sceneId: "rooftop",
					characterIds: ["lin", "zhou"],
					durationSec: 5,
					camera: "中景推近",
					visualPrompt: "林夏握着手电站在雨里，周野背对霓虹站立",
					motionPrompt: "雨水顺着伞沿落下，镜头缓慢推近两人",
					lines: [{ speakerName: "林夏", text: "那段录像，是你删的？", startSec: 0.6, endSec: 2.6 }],
				},
				{
					index: 2,
					takeId: "take-1",
					handoff: "reverse",
					title: "反转证据",
					sceneId: "rooftop",
					characterIds: ["zhou", "lin"],
					durationSec: 5,
					camera: "近景反打",
					visualPrompt: "周野转身亮出手机屏幕，屏幕映出林夏的脸",
					motionPrompt: "周野抬起手机，霓虹在屏幕上一闪而过",
					lines: [{ speakerName: "周野", text: "不是我删的，是你自己。", startSec: 0.5, endSec: 2.8 }],
				},
			],
		},
	},
	{
		id: "cyber-changan",
		title: "赛博长安 · 国风悬疑漫剧",
		subtitle: "朱雀门霓虹夜雨国风漫剧",
		meta: "16:9 · 10 秒 · 朱雀门霓虹夜雨国风漫剧",
		kind: "漫剧",
		aspectRatio: "16:9",
		durationLabel: "00:10",
		coverGradient: "linear-gradient(135deg, #1e1b4b 0%, #7c2d12 45%, #eab308 100%)",
		coverUrl: assets_materials_cyber_changan_jpg,
		videoUrl: assets_samples_cyber_changan_mp4,
		shotUrls: [
			assets_materials_cyber_changan_webp,
			assets_materials_cyber_changan_jpg,
		],
		sourceSummary: "霓虹夜雨中的朱雀门，机关师沈砚发现城门上的星图正在倒转，守夜人小满却坚持那是有人在传信号。",
		plan: {
			adaptedTitle: "赛博长安：倒转星图",
			logline: "霓虹长安的雨夜里，城门星图倒转指向一场未发生的叛乱。",
			aspectRatio: "16:9",
			characters: [
				{ id: "shen", name: "沈砚", role: "机关师", description: "精通机关与星图的年轻匠人", visualPrompt: "ink wash style, dark teal robe with brass gears, long hair tied up", voiceStyle: "清朗克制" },
				{ id: "man", name: "小满", role: "守夜人", description: "朱雀门的守夜少女", visualPrompt: "red lantern glow, short cape, golden hairpin", voiceStyle: "坚定倔强" },
			],
			scenes: [
				{ id: "gate", name: "朱雀门", description: "赛博霓虹与唐风城楼交叠", visualPrompt: "cyberpunk Chang'an, neon rain, vermilion gate, giant holographic star chart, ink wash texture" },
			],
			shots: [
				{
					index: 1,
					takeId: "act-1",
					title: "星图异动",
					sceneId: "gate",
					characterIds: ["shen", "man"],
					durationSec: 5,
					camera: "大远景横摇",
					visualPrompt: "朱雀门上空星图倒转，霓虹雨丝斜落",
					motionPrompt: "镜头从城楼横摇到星图，金光沿纹路流转",
					lines: [{ speakerName: "小满", text: "星图又转了。", startSec: 0.6, endSec: 2.2 }],
				},
				{
					index: 2,
					takeId: "act-1",
					handoff: "continue",
					title: "机关启动",
					sceneId: "gate",
					characterIds: ["shen"],
					durationSec: 5,
					camera: "特写拉远",
					visualPrompt: "沈砚按下机关，铜铃声穿透雨幕",
					motionPrompt: "齿轮咬合并亮起青光，雨滴在铜环上炸开",
					lines: [{ speakerName: "沈砚", text: "不是天象，是有人在发信号。", startSec: 0.5, endSec: 3 }],
				},
			],
		},
	},
	{
		id: "midnight-train",
		title: "午夜末班车 · 悬疑短剧",
		subtitle: "末班地铁失踪事件",
		meta: "9:16 · 10 秒 · 末班地铁悬疑短剧",
		kind: "短剧",
		aspectRatio: "9:16",
		durationLabel: "00:10",
		coverGradient: "linear-gradient(135deg, #111827 0%, #065f46 50%, #84cc16 100%)",
		coverUrl: assets_materials_midnight_call_jpg,
		videoUrl: assets_samples_midnight_train_mp4,
		shotUrls: [
			assets_materials_midnight_call_webp,
			assets_materials_midnight_call_jpg,
		],
		sourceSummary: "末班地铁驶入不存在的隧道站台，乘客发现车票上的日期是三年前。",
		plan: {
			adaptedTitle: "午夜末班车",
			logline: "一张三年前的车票，把末班车乘客困在循环站台。",
			aspectRatio: "9:16",
			characters: [
				{ id: "chen", name: "陈默", role: "加班乘客", description: "疲惫的普通上班族", visualPrompt: "tired office worker, grey hoodie, wet umbrella", voiceStyle: "疲惫疑惑" },
				{ id: "conductor", name: "列车员", role: "神秘列车员", description: "沉默寡言的末班车列车员", visualPrompt: "vintage railway uniform, dim green lamp, expressionless face", voiceStyle: "平静冰冷" },
			],
			scenes: [
				{ id: "platform", name: "空荡站台", description: "绿光闪烁的地铁站台", visualPrompt: "empty subway platform, flickering green lights, wet tiles, eerie silence" },
			],
			shots: [
				{
					index: 1,
					takeId: "loop-1",
					title: "列车到站",
					sceneId: "platform",
					characterIds: ["chen"],
					durationSec: 5,
					camera: "低机位跟拍",
					visualPrompt: "陈默走出末班车，站台空无一人",
					motionPrompt: "列车门缓缓合拢，灯光逐节熄灭",
					lines: [{ speakerName: "陈默", text: "这站……我来过。", startSec: 0.7, endSec: 2.4 }],
				},
				{
					index: 2,
					takeId: "loop-1",
					handoff: "reverse",
					title: "车票日期",
					sceneId: "platform",
					characterIds: ["conductor", "chen"],
					durationSec: 5,
					camera: "特写",
					visualPrompt: "列车员递回车票，日期停在三年之前",
					motionPrompt: "手指弹开车票，绿色灯光扫过日期",
					lines: [{ speakerName: "列车员", text: "欢迎回来。", startSec: 0.5, endSec: 2.2 }],
				},
			],
		},
	},
];

export const STUDIO_SAMPLES: readonly StudioSample[] = BASE_STUDIO_SAMPLES.map((sample) => {
	const override = REMAKE_SAMPLE_OVERRIDES[sample.id];
	return override ? { ...sample, ...override } : sample;
});

export function findStudioSample(id: string): StudioSample | undefined {
	return STUDIO_SAMPLES.find((sample) => sample.id === id);
}
