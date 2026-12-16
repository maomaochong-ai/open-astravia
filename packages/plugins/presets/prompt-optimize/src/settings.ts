import { readJsonFile, writeJsonFile } from "@astravia-org/plugin-sdk";
import { getRuntime } from "./runtime";

const SETTINGS_PATH = "settings.json";

/** 结果数量的上下限：超过 5 个候选，挑选本身就成了负担。 */
export const RESULT_COUNT_MIN = 1;
export const RESULT_COUNT_MAX = 5;

/**
 * `direct`：点按钮就按「优化指引」直接改写。
 * `options`：先在舞台上从用户自己维护的几种优化方向里挑一个。
 */
export type OptimizeMode = "direct" | "options";

/** 选项优化里的一种优化方向，名称给人看，指引交给模型。 */
export interface OptimizePreset {
	readonly id: string;
	/** 用户自己写的名称；内置方向留空，显示时按 id 取译文。 */
	readonly name: string;
	/** 用户自己写的指引；内置方向留空，显示时按 id 取译文。 */
	readonly instruction: string;
}

export interface OptimizerSettings {
	readonly mode: OptimizeMode;
	/** 直接优化时附加给模型的要求，可以留空。 */
	readonly guidance: string;
	readonly presets: readonly OptimizePreset[];
	/** 用哪个模型优化；null 跟随宿主默认模型。 */
	readonly modelKey: string | null;
	/** 一次生成几个候选；1 时直接写回输入框，不弹出挑选。 */
	readonly resultCount: number;
	/** 把最近几轮对话一并发给模型，让它看懂草稿里「上面那个」指什么。 */
	readonly useConversation: boolean;
}

/** 内置方向的 id：它们的名称与指引永远按当前语言现取，不落盘。 */
export const BUILTIN_PRESET_IDS = ["clear", "specific", "structured"] as const;
const BUILTIN_PRESET_ID_SET: ReadonlySet<string> = new Set(BUILTIN_PRESET_IDS);

export function isBuiltinPreset(id: string): boolean {
	return BUILTIN_PRESET_ID_SET.has(id);
}

/**
 * 内置方向的默认值：**只存 id**，名称与指引在显示/使用时按当前语言取。
 *
 * 以前这里把 `t("preset.clear.name")` 的结果写进存档：激活那一刻语言包还没就绪时
 * `t()` 原样返回键名，于是存档里存进了 `preset.clear.name`，界面上长期显示占位符，
 * 切语言也不会变。现在存档只留结构，文案是渲染期的事。
 */
export function defaultSettings(_t?: (key: string) => string): OptimizerSettings {
	return {
		mode: "direct",
		guidance: "",
		presets: BUILTIN_PRESET_IDS.map((id) => ({ id, name: "", instruction: "" })),
		modelKey: null,
		resultCount: 1,
		useConversation: true,
	};
}

/** 方向名称：用户写过就用用户写的，否则取内置译文。 */
export function presetName(preset: OptimizePreset, t: (key: string) => string): string {
	if (preset.name.trim() !== "") return preset.name;
	return isBuiltinPreset(preset.id) ? t(`preset.${preset.id}.name`) : "";
}

/** 方向指引：同上。 */
export function presetInstruction(preset: OptimizePreset, t: (key: string) => string): string {
	if (preset.instruction.trim() !== "") return preset.instruction;
	return isBuiltinPreset(preset.id) ? t(`preset.${preset.id}.instruction`) : "";
}

/** 展示用的一份拷贝：名称与指引都已解析成当前语言的文案。 */
export function resolvedPresets(
	presets: readonly OptimizePreset[],
	t: (key: string) => string,
): OptimizePreset[] {
	return presets.map((preset) => ({
		id: preset.id,
		name: presetName(preset, t),
		instruction: presetInstruction(preset, t),
	}));
}

function clampCount(value: unknown): number {
	const count = typeof value === "number" && Number.isFinite(value) ? Math.round(value) : RESULT_COUNT_MIN;
	return Math.min(RESULT_COUNT_MAX, Math.max(RESULT_COUNT_MIN, count));
}

/** 旧存档里可能存过 i18n 的键名：它不该按用户自定义文案对待，清空后按 id 现取。 */
const CATALOG_KEY = /^preset\.[a-z0-9-]+\.(?:name|instruction)$/i;

function parsePresets(raw: unknown): OptimizePreset[] | null {
	if (!Array.isArray(raw)) return null;
	return raw.flatMap((entry) => {
		if (entry === null || typeof entry !== "object") return [];
		const { id, name, instruction } = entry as Record<string, unknown>;
		if (typeof id !== "string") return [];
		const cleanName = typeof name === "string" && !CATALOG_KEY.test(name) ? name : "";
		const cleanInstruction = typeof instruction === "string" && !CATALOG_KEY.test(instruction) ? instruction : "";
		return [{ id, name: cleanName, instruction: cleanInstruction }];
	});
}

/** 存档可能是旧版本或被手改过：认得的字段照用，其余回到默认值，不在界面上抛错。 */
export function parseSettings(raw: unknown, fallback: OptimizerSettings): OptimizerSettings {
	if (raw === null || typeof raw !== "object") return fallback;
	const value = raw as Record<string, unknown>;
	return {
		mode: value.mode === "options" ? "options" : "direct",
		guidance: typeof value.guidance === "string" ? value.guidance : fallback.guidance,
		presets: parsePresets(value.presets) ?? fallback.presets,
		modelKey: typeof value.modelKey === "string" && value.modelKey.length > 0 ? value.modelKey : null,
		resultCount: clampCount(value.resultCount),
		useConversation: typeof value.useConversation === "boolean" ? value.useConversation : fallback.useConversation,
	};
}

/**
 * 能拿去优化的选项：解析后名称为空的（用户新建了却还没写名字/指引）不出现在挑选里。
 * 内置方向永远可用——它们的文案是现取的。
 */
export function usablePresets(
	settings: OptimizerSettings,
	t: (key: string) => string,
): OptimizePreset[] {
	return resolvedPresets(settings.presets, t).filter(
		(preset) => preset.name.trim() !== "" && preset.instruction.trim() !== "",
	);
}

export async function loadSettings(): Promise<OptimizerSettings> {
	const runtime = getRuntime();
	if (!runtime) return defaultSettings();
	const { ctx } = runtime;
	const fallback = defaultSettings();
	try {
		return parseSettings(await readJsonFile<unknown>(ctx.storage, SETTINGS_PATH), fallback);
	} catch {
		return fallback;
	}
}

export async function saveSettings(settings: OptimizerSettings): Promise<void> {
	const runtime = getRuntime();
	if (!runtime) return;
	await writeJsonFile(runtime.ctx.storage, SETTINGS_PATH, settings);
}
