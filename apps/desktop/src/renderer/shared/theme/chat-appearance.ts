/**
 * 聊天外观：对话页长什么样，由四组互相独立的取值决定。
 *
 * 与「纹理」（新会话页底衬）同构：这里只声明有哪些档、各档怎么画、怎么存取；
 * 画法与取值的应用分别交给实现表与主题层。四组分开存，不合并成一个组合枚举——
 * 否则「N 种形状 × M 种配色」要写成 N×M 个 id，新增任一项都要动另一项。
 *
 * 所有默认值都等于改动前的观感：没选过的用户升级后看到的东西不变。
 */

/* ─── 背景 ─── */

export type ChatAppearanceBackgroundId = "doodle" | "none";

/* ─── 气泡形状 ─── */

/**
 * - `rounded`：两角大圆角、底角收小（默认，与改动前一致）
 * - `pill`：全圆角胶囊
 * - `square`：直角
 */
export type ChatAppearanceBubbleShapeId = "pill" | "rounded" | "square";

/* ─── 气泡配色 ─── */

/**
 * `default` 用主题的二级底色；其余五色各自带一深一浅两套取值，
 * 由实现表给出气泡底色、正文色与装饰线的透明度。
 */
export type ChatAppearanceBubbleColorId = "blue" | "default" | "green" | "pink" | "purple" | "yellow";

/* ─── 消息字重 ─── */

export type ChatAppearanceWeightId = "bold" | "medium" | "normal" | "semibold";

export const CHAT_APPEARANCE_TINTABLE_COLORS: readonly ChatAppearanceBubbleColorId[] = [
	"blue",
	"yellow",
	"green",
	"purple",
	"pink",
];

/* ─── 存储 ─── */

export const CHAT_APPEARANCE_KEYS = {
	background: "astravia-chat-background",
	bubbleColor: "astravia-chat-bubble-color",
	bubbleShape: "astravia-chat-bubble-shape",
	weight: "astravia-chat-weight",
} as const;

export const DEFAULT_CHAT_APPEARANCE: {
	background: ChatAppearanceBackgroundId;
	bubbleColor: ChatAppearanceBubbleColorId;
	bubbleShape: ChatAppearanceBubbleShapeId;
	weight: ChatAppearanceWeightId;
} = {
	background: "none",
	bubbleColor: "default",
	bubbleShape: "rounded",
	weight: "normal",
};

export interface ChatAppearanceCatalogEntry<T extends string> {
	readonly hintKey: string;
	readonly id: T;
	readonly labelKey: string;
}

export const CHAT_BACKGROUND_CATALOG = [
	{ id: "none", labelKey: "chatBackgroundNoneTitle", hintKey: "chatBackgroundNoneHint" },
	{ id: "doodle", labelKey: "chatBackgroundDoodleTitle", hintKey: "chatBackgroundDoodleHint" },
] as const satisfies readonly ChatAppearanceCatalogEntry<ChatAppearanceBackgroundId>[];

export const CHAT_BUBBLE_SHAPE_CATALOG = [
	{ id: "rounded", labelKey: "chatBubbleShapeRoundedTitle", hintKey: "chatBubbleShapeRoundedHint" },
	{ id: "pill", labelKey: "chatBubbleShapePillTitle", hintKey: "chatBubbleShapePillHint" },
	{ id: "square", labelKey: "chatBubbleShapeSquareTitle", hintKey: "chatBubbleShapeSquareHint" },
] as const satisfies readonly ChatAppearanceCatalogEntry<ChatAppearanceBubbleShapeId>[];

export const CHAT_BUBBLE_COLOR_CATALOG = [
	{ id: "default", labelKey: "chatBubbleColorDefaultTitle", hintKey: "chatBubbleColorDefaultHint" },
	{ id: "blue", labelKey: "chatBubbleColorBlueTitle", hintKey: "chatBubbleColorBlueHint" },
	{ id: "yellow", labelKey: "chatBubbleColorYellowTitle", hintKey: "chatBubbleColorYellowHint" },
	{ id: "green", labelKey: "chatBubbleColorGreenTitle", hintKey: "chatBubbleColorGreenHint" },
	{ id: "purple", labelKey: "chatBubbleColorPurpleTitle", hintKey: "chatBubbleColorPurpleHint" },
	{ id: "pink", labelKey: "chatBubbleColorPinkTitle", hintKey: "chatBubbleColorPinkHint" },
] as const satisfies readonly ChatAppearanceCatalogEntry<ChatAppearanceBubbleColorId>[];

export const CHAT_WEIGHT_CATALOG = [
	{ id: "normal", labelKey: "chatWeightNormalTitle", hintKey: "chatWeightNormalHint" },
	{ id: "medium", labelKey: "chatWeightMediumTitle", hintKey: "chatWeightMediumHint" },
	{ id: "semibold", labelKey: "chatWeightSemiboldTitle", hintKey: "chatWeightSemiboldHint" },
	{ id: "bold", labelKey: "chatWeightBoldTitle", hintKey: "chatWeightBoldHint" },
] as const satisfies readonly ChatAppearanceCatalogEntry<ChatAppearanceWeightId>[];

/* ─── 形状 → 类名 ─── */

/**
 * 气泡形状的类名表。
 *
 * 尾巴只在 `rounded` 上存在：胶囊与直角都没有可挂尾巴的角。三者都保留底部一侧的
 * 小半径标记（`rounded-br-md` 那一类），这样同一段消息在三种形状下的右侧边线起点一致。
 */
export const CHAT_BUBBLE_SHAPE_CLASS: Record<ChatAppearanceBubbleShapeId, string> = {
	rounded: "rounded-2xl rounded-br-md",
	pill: "rounded-3xl",
	square: "rounded-md",
};

/* ─── 配色 → 类名 ─── */

/**
 * 气泡配色的类名表：底色 + 正文色一起给出。
 *
 * 彩色气泡必须同时换正文色：浅色底沿用页面正文色会直接糊掉。装饰线（水平线、引用边线、
 * 表格与代码块的外框）用 `[--bubble-fg]` 统一驱动，由样式层按该变量取半透明值。
 */
export const CHAT_BUBBLE_COLOR_CLASS: Record<ChatAppearanceBubbleColorId, string> = {
	default: "bg-secondary text-foreground",
	blue: "bg-blue-500/15 text-foreground dark:bg-blue-400/20",
	yellow: "bg-yellow-500/20 text-foreground dark:bg-yellow-400/20",
	green: "bg-emerald-500/15 text-foreground dark:bg-emerald-400/20",
	purple: "bg-purple-500/15 text-foreground dark:bg-purple-400/20",
	pink: "bg-pink-500/15 text-foreground dark:bg-pink-400/20",
};

/* ─── 字重 → 类名 ─── */

export const CHAT_WEIGHT_CLASS: Record<ChatAppearanceWeightId, string> = {
	normal: "font-normal",
	medium: "font-medium",
	semibold: "font-semibold",
	bold: "font-bold",
};

/* ─── 存取 ─── */

/**
 * 存储可能不存在：atom 的初值在模块加载时就算，而测试、导出模板、主进程侧没有 localStorage。
 * 没有它时回落默认值，而不是在 import 阶段抛错。
 */
function storage(): Storage | null {
	return typeof localStorage === "undefined" ? null : localStorage;
}

function readStored<T extends string>(key: string, catalog: readonly { id: T }[], fallback: T): T {
	const stored = storage()?.getItem(key);
	return catalog.some((entry) => entry.id === stored) ? (stored as T) : fallback;
}

export function isChatBackgroundId(value: string | null | undefined): value is ChatAppearanceBackgroundId {
	return CHAT_BACKGROUND_CATALOG.some((entry) => entry.id === value);
}

export function getStoredChatBackgroundId(): ChatAppearanceBackgroundId {
	return readStored(CHAT_APPEARANCE_KEYS.background, CHAT_BACKGROUND_CATALOG, DEFAULT_CHAT_APPEARANCE.background);
}

export function setStoredChatBackgroundId(id: ChatAppearanceBackgroundId): void {
	storage()?.setItem(CHAT_APPEARANCE_KEYS.background, id);
}

export function getStoredChatBubbleColorId(): ChatAppearanceBubbleColorId {
	return readStored(CHAT_APPEARANCE_KEYS.bubbleColor, CHAT_BUBBLE_COLOR_CATALOG, DEFAULT_CHAT_APPEARANCE.bubbleColor);
}

export function setStoredChatBubbleColorId(id: ChatAppearanceBubbleColorId): void {
	storage()?.setItem(CHAT_APPEARANCE_KEYS.bubbleColor, id);
}

export function getStoredChatBubbleShapeId(): ChatAppearanceBubbleShapeId {
	return readStored(CHAT_APPEARANCE_KEYS.bubbleShape, CHAT_BUBBLE_SHAPE_CATALOG, DEFAULT_CHAT_APPEARANCE.bubbleShape);
}

export function setStoredChatBubbleShapeId(id: ChatAppearanceBubbleShapeId): void {
	storage()?.setItem(CHAT_APPEARANCE_KEYS.bubbleShape, id);
}

export function getStoredChatWeightId(): ChatAppearanceWeightId {
	return readStored(CHAT_APPEARANCE_KEYS.weight, CHAT_WEIGHT_CATALOG, DEFAULT_CHAT_APPEARANCE.weight);
}

export function setStoredChatWeightId(id: ChatAppearanceWeightId): void {
	storage()?.setItem(CHAT_APPEARANCE_KEYS.weight, id);
}

/** 气泡形状 + 配色 + 字重合成一组类名；对话页与设置页预览共用它。 */
export function chatBubbleClassName(
	shape: ChatAppearanceBubbleShapeId,
	color: ChatAppearanceBubbleColorId,
	weight: ChatAppearanceWeightId,
): string {
	return [CHAT_BUBBLE_SHAPE_CLASS[shape], CHAT_BUBBLE_COLOR_CLASS[color], CHAT_WEIGHT_CLASS[weight]].join(" ");
}
