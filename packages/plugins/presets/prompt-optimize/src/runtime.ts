import type { PluginContext } from "@astravia-org/plugin-sdk";
import type { OptimizerSettings } from "./settings";

/**
 * 插件运行时单例。单独一个模块而不是塞在 index 里：
 * index ⇄ flow 会互相 import，循环依赖在联邦打包下容易在求值顺序上出问题。
 */
export interface PluginRuntime {
	readonly ctx: PluginContext;
	/** 当前设置；由 index 在激活时读盘装入。 */
	settings: OptimizerSettings;
	/** 最近几轮对话（user/assistant），供「参考当前对话」改写用。 */
	recent: readonly { readonly role: "user" | "assistant"; readonly text: string }[];
	/** 取消对会话事件的订阅。 */
	readonly releaseConversation: () => void;
}

let current: PluginRuntime | null = null;

export function setRuntime(next: PluginRuntime | null): void {
	current?.releaseConversation();
	current = next;
}

export function getRuntime(): PluginRuntime | null {
	return current;
}

/** 未激活时的兜底：所有字段都是「什么都不做」的取值。 */
const FALLBACK_SETTINGS: OptimizerSettings = {
	mode: "direct",
	guidance: "",
	presets: [],
	modelKey: null,
	resultCount: 1,
	useConversation: true,
};

/**
 * 设置页改完立刻同步到运行时。
 *
 * 否则运行时还拿着激活那一刻的快照：用户在设置里改成「直接优化」，点魔杖仍按旧模式
 * （例如「选项优化」+ 已清空的方向）走，于是被提示「还没有可用的优化选项」。
 */
export function setRuntimeSettings(next: OptimizerSettings): void {
	if (!current) return;
	current.settings = next;
}

export function readSettings(): OptimizerSettings {
	return current?.settings ?? FALLBACK_SETTINGS;
}

export function writeSettings(next: OptimizerSettings): void {
	if (!current) return;
	current.settings = next;
	void current.ctx.storage.writeFile("settings.json", JSON.stringify(next), "utf8").catch(() => undefined);
}

/** 最近几轮对话：宿主只给实时事件、没有历史读取接口，所以这里自己留一小段。 */
export function readRecentConversation(): readonly { readonly role: "user" | "assistant"; readonly text: string }[] {
	return current?.recent ?? [];
}
