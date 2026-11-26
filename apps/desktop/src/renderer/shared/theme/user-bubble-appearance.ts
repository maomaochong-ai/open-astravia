import { atom } from "jotai";

/**
 * 用户气泡外观：形状 / 配色 / 字重。
 *
 * 与上游同构的取值与落地方式：
 * - 形状两档（`default` 原样、`chat` 带尾巴），不做「胶囊/直角」这类几何枚举——
 *   几何不是用户想要的决策，他要的是「像聊天软件那样」。
 * - 配色是**成对的实色**（底色 + 正文色），不是把主题色混进气泡：浅色底配深字、
 *   深色底配白字，对比度由取值本身保证，不依赖当前主题。
 * - 落地方式：根节点写 `data-user-bubble-*` 与两个 CSS 变量（`--user-bubble-bg/fg`），
 *   由样式层取用；对话页、预览、导出因此走同一套取值。
 *
 * 存储键用本项目自己的前缀；缺失或损坏时回落默认值，不抛错。
 */

export const USER_BUBBLE_SHAPES = ["default", "chat"] as const;
export const USER_BUBBLE_WEIGHTS = ["default", "medium", "semibold"] as const;

export const USER_BUBBLE_PALETTE = {
	default: null,
	blue: { background: "#065dca", foreground: "#ffffff" },
	yellow: { background: "#f5cf57", foreground: "#241700" },
	green: { background: "#14613e", foreground: "#ffffff" },
	purple: { background: "#6335a5", foreground: "#ffffff" },
	pink: { background: "#f3b6cf", foreground: "#351427" },
} as const;

export type UserBubbleShape = (typeof USER_BUBBLE_SHAPES)[number];
export type UserBubbleColor = keyof typeof USER_BUBBLE_PALETTE;
export type UserBubbleWeight = (typeof USER_BUBBLE_WEIGHTS)[number];

export interface UserBubbleAppearance {
	color: UserBubbleColor;
	shape: UserBubbleShape;
	weight: UserBubbleWeight;
}

const STORAGE_KEY = "astravia-user-bubble-appearance";

export const DEFAULT_USER_BUBBLE_APPEARANCE: UserBubbleAppearance = {
	color: "default",
	shape: "default",
	weight: "default",
};

export function isUserBubbleShape(value: unknown): value is UserBubbleShape {
	return USER_BUBBLE_SHAPES.some((shape) => shape === value);
}

export function isUserBubbleColor(value: unknown): value is UserBubbleColor {
	return typeof value === "string" && Object.hasOwn(USER_BUBBLE_PALETTE, value);
}

export function isUserBubbleWeight(value: unknown): value is UserBubbleWeight {
	return USER_BUBBLE_WEIGHTS.some((weight) => weight === value);
}

/** 读不到存储（测试 / 导出模板 / 静态渲染）或内容损坏时都回默认值。 */
export function readUserBubbleAppearance(): UserBubbleAppearance {
	try {
		if (typeof localStorage === "undefined") return DEFAULT_USER_BUBBLE_APPEARANCE;
		const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
		if (typeof value === "object" && value !== null) {
			return {
				shape: "shape" in value && isUserBubbleShape(value.shape) ? value.shape : "default",
				color: "color" in value && isUserBubbleColor(value.color) ? value.color : "default",
				weight: "weight" in value && isUserBubbleWeight(value.weight) ? value.weight : "default",
			};
		}
	} catch {
		// 坏数据按默认值处理：宁可回到原样，也不让对话页因为读偏好而白屏。
	}
	return DEFAULT_USER_BUBBLE_APPEARANCE;
}

/** 把取值写到根节点：属性驱动样式，实色配色走 CSS 变量。 */
export function applyUserBubbleAppearance({ shape, color, weight }: UserBubbleAppearance): void {
	if (typeof document === "undefined") return;
	const root = document.documentElement;
	root.dataset.userBubbleShape = shape;
	root.dataset.userBubbleColor = color;
	root.dataset.userBubbleWeight = weight;
	const palette = USER_BUBBLE_PALETTE[color];
	if (palette) {
		root.style.setProperty("--user-bubble-bg", palette.background);
		root.style.setProperty("--user-bubble-fg", palette.foreground);
	} else {
		root.style.removeProperty("--user-bubble-bg");
		root.style.removeProperty("--user-bubble-fg");
	}
}

/** 启动时套一次，避免首帧先按默认画再跳成用户选的样式。 */
export function applyInitialUserBubbleAppearance(): void {
	applyUserBubbleAppearance(readUserBubbleAppearance());
}

const initialAppearanceAtom = atom(() => readUserBubbleAppearance());
const appearanceOverrideAtom = atom<UserBubbleAppearance | null>(null);

export const userBubbleAppearanceAtom = atom(
	(get) => get(appearanceOverrideAtom) ?? get(initialAppearanceAtom),
	(get, set, change: Partial<UserBubbleAppearance>) => {
		const next = { ...(get(appearanceOverrideAtom) ?? get(initialAppearanceAtom)), ...change };
		set(appearanceOverrideAtom, next);
		applyUserBubbleAppearance(next);
		try {
			if (typeof localStorage !== "undefined") localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
		} catch {
			// 存储不可用时，当前窗口仍然按新取值显示。
		}
	},
);
