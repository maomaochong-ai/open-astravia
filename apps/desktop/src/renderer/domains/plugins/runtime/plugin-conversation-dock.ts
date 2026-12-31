import type { PluginActivityTabContribution, PluginConversationDockOptions } from "@astravia-org/plugin-sdk";

const ALIGNS: readonly unknown[] = ["left", "center", "right"];
const MODES: readonly unknown[] = ["composer", "expanded", "minimized"];

function assertRange(name: string, value: unknown, min: number, max: number): void {
	if (value === undefined) return;
	if (typeof value !== "number" || !(value >= min && value <= max)) {
		throw new Error(`Activity tab conversationDock.${name} must be a number between ${min} and ${max}`);
	}
}

function assertOneOf(name: string, value: unknown, allowed: readonly unknown[]): void {
	if (value !== undefined && !allowed.includes(value)) {
		throw new Error(`Activity tab conversationDock.${name} must be one of ${allowed.join(", ")}`);
	}
}

function assertColor(name: string, value: unknown): void {
	if (typeof value !== "string" || value.trim() === "") {
		throw new Error(`Activity tab conversationDock.${name} must be a CSS color`);
	}
}

/** 校验插件声明的悬浮对话；没要时为 undefined，只写 `true` 时为空选项。 */
export function resolveConversationDock(
	declared: PluginActivityTabContribution["conversationDock"],
): PluginConversationDockOptions | undefined {
	if (declared === undefined || declared === false) return undefined;
	if (declared === true) return {};
	if (typeof declared !== "object" || declared === null) {
		throw new Error("Activity tab conversationDock must be a boolean or an options object");
	}
	const { align, width, composerWidth, height, inset, defaultMode, radius, background, bubble } = declared;
	if (inset !== undefined && (typeof inset !== "object" || inset === null || Array.isArray(inset))) {
		throw new Error("Activity tab conversationDock.inset must be an object");
	}
	assertOneOf("align", align, ALIGNS);
	assertOneOf("defaultMode", defaultMode, MODES);
	assertRange("width", width, 320, 1600);
	assertRange("composerWidth", composerWidth, 320, 1600);
	assertRange("height", height, 0.3, 1);
	assertRange("inset.left", inset?.left, 0, 400);
	assertRange("inset.right", inset?.right, 0, 400);
	assertRange("radius", radius, 0, 48);
	if (background !== undefined) assertColor("background", background);
	if (bubble !== undefined) {
		assertColor("bubble.background", bubble?.background);
		assertColor("bubble.foreground", bubble?.foreground);
	}
	return { align, width, composerWidth, height, inset, defaultMode, radius, background, bubble };
}
