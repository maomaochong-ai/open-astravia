import type { SponsorProvider } from "../../sponsors/sponsor-feed.js";

/** 拉取模型列表的适配器种类——各家 /models 接口形状不同,按此分派。 */
export type PresetFetcher = "anthropic" | "openai-compatible" | "gemini" | "cline-pass";

export interface PresetProviderDef {
	/** 预设标识,同时用作 models.json 里的 provider key 与 templateId。 */
	readonly id: string;
	readonly displayName: string;
	/** 图标 symbol,见 @astravia-org/theme-ui 的 provider-icon 注册表。 */
	readonly icon: string;
	readonly api: string;
	readonly baseUrl: string;
	readonly fetcher: PresetFetcher;
	/**
	 * 由外部程序接入并管理:Astravia 不能启用、改 key 或删除,只展示它写进 models.json 的那一条。
	 * Magpie 由其 Astravia 插件在 Agents 页写入 `providers.magpie`(source: "magpie"),关掉即还原。
	 */
	readonly managedBy?: "magpie";
	/** 服务商官网，用来领取 API Key。只有远程追加的服务商带它。 */
	readonly websiteUrl?: string;
	/** 与另一个预设共用 models.dev 目录时填它的 id(同一家的不同区域站点,模型阵容一致)。 */
	readonly catalogId?: string;
	/** 上游 /models 会混入 embedding / tts / 图像等非对话模型,按此过滤。 */
	readonly isChatModel: (id: string) => boolean;
}

// live / realtime 走独立的双向流式接口,veo / lyria / imagen 是视频音乐图像生成模型,
// deep-research / computer-use / 角色定制版走各自的专用接口或专用参数,当普通对话模型用会报错,
// 都不能当普通对话模型用,一并滤掉。
const NON_CHAT =
	/embedding|embed|whisper|tts|audio|realtime|-live-|moderation|dall-e|image|transcribe|rerank|vision-ocr|veo-|lyria|imagen|deep-research|computer-use|-character|livetranslate/i;

export const PRESET_PROVIDERS: readonly PresetProviderDef[] = [
	{
		id: "claude",
		displayName: "Claude",
		icon: "claude",
		api: "anthropic-messages",
		baseUrl: "https://api.anthropic.com",
		fetcher: "anthropic",
		isChatModel: (id) => id.startsWith("claude-"),
	},
	{
		id: "openai",
		displayName: "OpenAI",
		icon: "openai",
		api: "openai-responses",
		baseUrl: "https://api.openai.com/v1",
		fetcher: "openai-compatible",
		isChatModel: (id) => /^(gpt-|o[1345](-|$)|chatgpt-)/.test(id) && !NON_CHAT.test(id),
	},
	{
		id: "deepseek",
		displayName: "DeepSeek",
		icon: "deepseek",
		api: "openai-completions-deepseek",
		baseUrl: "https://api.deepseek.com",
		fetcher: "openai-compatible",
		isChatModel: (id) => !NON_CHAT.test(id),
	},
	{
		id: "zai",
		displayName: "Z.ai (GLM)",
		icon: "zai",
		api: "zai-openai-completions",
		baseUrl: "https://api.z.ai/api/paas/v4",
		fetcher: "openai-compatible",
		isChatModel: (id) => !NON_CHAT.test(id),
	},
	{
		// 国际站 platform.moonshot.ai 与国内站 platform.moonshot.cn 的 key 互不通用,
		// 填错站点只会得到 401,所以分成两个预设并在名字上标明区域。
		id: "kimi",
		displayName: "Kimi (Global)",
		icon: "kimi",
		api: "openai-completions",
		baseUrl: "https://api.moonshot.ai/v1",
		fetcher: "openai-compatible",
		isChatModel: (id) => !NON_CHAT.test(id),
	},
	{
		id: "kimi-cn",
		displayName: "Kimi (China)",
		icon: "kimi",
		api: "openai-completions",
		baseUrl: "https://api.moonshot.cn/v1",
		fetcher: "openai-compatible",
		catalogId: "kimi",
		isChatModel: (id) => !NON_CHAT.test(id),
	},
	{
		id: "grok",
		displayName: "Grok",
		icon: "grok",
		api: "openai-completions",
		baseUrl: "https://api.x.ai/v1",
		fetcher: "openai-compatible",
		// 非对话的都叫 grok-imagine-*(图像 / 视频生成),NON_CHAT 只挡得住图像那半边。
		isChatModel: (id) => id.startsWith("grok-") && !id.includes("imagine") && !NON_CHAT.test(id),
	},
	{
		id: "qwen",
		displayName: "Qwen",
		icon: "qwen",
		api: "qwen-openai-completions",
		baseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
		fetcher: "openai-compatible",
		// DashScope 一个接口里混着通义万相、语音、第三方模型,只留通义千问自家的对话模型;
		// ocr / asr / mt 是专用接口的模型,当普通对话用会直接报参数错。
		isChatModel: (id) => /^(qwen|qwq|qvq)/.test(id) && !/-ocr|-asr|-mt-/.test(id) && !NON_CHAT.test(id),
	},
	{
		id: "gemini",
		displayName: "Gemini",
		icon: "gemini",
		api: "google-generative-ai",
		// baseUrl 必须带版本段:google provider 见到 baseUrl 就不再追加 apiVersion。
		baseUrl: "https://generativelanguage.googleapis.com/v1beta",
		fetcher: "gemini",
		isChatModel: (id) => !NON_CHAT.test(id),
	},
	{
		id: "opencode-go",
		displayName: "OpenCode Go",
		icon: "opencode",
		api: "openai-completions",
		baseUrl: "https://opencode.ai/inference/go/openai/v1",
		fetcher: "openai-compatible",
		// OpenCode Go 的 /models 会混入 decision（jev-* / *-decision*）和 embedding 模型，不能当普通对话模型调用。
		isChatModel: (id) => !NON_CHAT.test(id) && !/(?:^|-)decision(?:-|$)|^jev-/i.test(id),
	},
	{
		id: "cline-pass",
		displayName: "ClinePass",
		icon: "cline",
		api: "openai-completions",
		baseUrl: "https://api.cline.bot/api/v1",
		fetcher: "cline-pass",
		// 同一把 Cline key 也能调 Cline 的按量模型；这个预设只收订阅里的 cline-pass/*。
		isChatModel: (id) => id.startsWith("cline-pass/"),
	},
	{
		// Magpie 是用户本机的代理,由 Magpie 在其 Agents 页接入 Astravia 并写入模型清单,是唯一事实源。
		id: "magpie",
		displayName: "Magpie",
		icon: "magpie",
		api: "openai-completions",
		baseUrl: "http://127.0.0.1:3425/v1",
		fetcher: "openai-compatible",
		managedBy: "magpie",
		isChatModel: (id) => !NON_CHAT.test(id),
	},
];

/** 该预设在 models.dev 目录里的 key。 */
export function presetCatalogId(def: PresetProviderDef): string {
	return def.catalogId ?? def.id;
}

/** 赞助配置里能追加的服务商（ADR-0231）。协议只能是客户端已支持的，过滤规则沿用通用那一套。 */
export function createRemotePreset(provider: SponsorProvider): PresetProviderDef {
	return {
		id: provider.id,
		displayName: provider.name,
		icon: provider.icon,
		api: provider.api,
		baseUrl: provider.baseUrl,
		fetcher: provider.api === "anthropic-messages" ? "anthropic" : "openai-compatible",
		websiteUrl: provider.url,
		isChatModel: (id) => !NON_CHAT.test(id),
	};
}

export function getPresetProvider(id: string): PresetProviderDef | undefined {
	return PRESET_PROVIDERS.find((provider) => provider.id === id);
}
