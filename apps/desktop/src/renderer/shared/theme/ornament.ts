import { isPluginDecorId, type PluginDecorId } from "./plugin-decor";

/**
 * 装饰件（Ornament）：新会话页输入框上方那块「可任意替换的挂饰位」。
 *
 * 这里只定义「选了哪个」与目录元数据（标签/预览图），具体怎么画由各自的
 * preset 组件实现（见 domains/conversation/.../new-session/ornament）。
 * 目录放在 shared 是因为设置页与会话页两边都要读：设置页要标签和预览图，
 * 会话页只要 id。
 */

export type OrnamentId = "maomao" | "maomao-winter" | "mario" | "none";

/** 早期版本把经典 MaoMao 存成 `vivi`；读到旧值时按 `maomao` 处理。 */
const LEGACY_ORNAMENT_IDS: Record<string, OrnamentId> = { vivi: "maomao" };

export const ORNAMENT_STORAGE_KEY = "astravia-hero-ornament";

/**
 * 默认挂经典 MaoMao（静态图，不会在空闲时重绘）；主动选过「无」的用户保持不挂。
 * 目录里只收「平时静止、被触发才动一下」的装饰件：常驻无限动画的那几枚（燃烧、火把、
 * 星轨、玩手、能源井）每帧都要重绘，窗口空闲时单燃烧一枚就占掉近三成 GPU，已整体移除。
 * 存过这些 id 的用户会被 isOrnamentId 判为无效，回落到默认。
 */
export const DEFAULT_ORNAMENT_ID: OrnamentId = "maomao";

export interface OrnamentCatalogEntry {
	/** i18n 描述文案（settings 命名空间）。 */
	readonly hintKey: string;
	readonly id: OrnamentId;
	/** i18n 名称文案（settings 命名空间）。 */
	readonly labelKey: string;
	/** 设置页卡片里的静态预览图；「无」没有预览。 */
	readonly preview?: string;
}

/** MaoMao 静态图：与新会话页用的是同一张，走 public 相对路径。 */
const MAOMAO_PREVIEW_URL = "./new-session/maomao.webp";
/** 冬季 MaoMao：戴圣诞帽的白色毛毛虫，输入框上另画积雪与结霜。 */
const MAOMAO_WINTER_PREVIEW_URL = "./new-session/maomao-winter.webp";

/**
 * 装饰件目录：新增装饰件只要在这里加一项，再在 ornament-registry 里挂上组件。
 * 保留 `as const` 是为了让 i18n key 收敛成字面量类型，`t()` 的键名校验才生效。
 */
export const ORNAMENT_CATALOG = [
	// preview 显式给 undefined：`as const` 下缺字段会让联合类型里读不到 preview。
	{ id: "none", labelKey: "ornamentNoneTitle", hintKey: "ornamentNoneHint", preview: undefined },
	{ id: "maomao", labelKey: "ornamentMaomaoTitle", hintKey: "ornamentMaomaoHint", preview: MAOMAO_PREVIEW_URL },
	{
		id: "maomao-winter",
		labelKey: "ornamentMaomaoWinterTitle",
		hintKey: "ornamentMaomaoWinterHint",
		preview: MAOMAO_WINTER_PREVIEW_URL,
	},
	// 马里奥没有静帧：砖块是按点阵画的 SVG，预览卡直接画一排小的。
	{ id: "mario", labelKey: "ornamentMarioTitle", hintKey: "ornamentMarioHint", preview: undefined },
] as const satisfies readonly OrnamentCatalogEntry[];

export function isOrnamentId(value: string | null | undefined): value is OrnamentId {
	return ORNAMENT_CATALOG.some((entry) => entry.id === value);
}

export function getStoredOrnamentId(): OrnamentId | PluginDecorId {
	const raw = localStorage.getItem(ORNAMENT_STORAGE_KEY);
	const stored = raw ? (LEGACY_ORNAMENT_IDS[raw] ?? raw) : raw;
	return isOrnamentId(stored) || isPluginDecorId(stored) ? stored : DEFAULT_ORNAMENT_ID;
}

/** 用户主动选择装饰件；选过之后，冬季换装到期也不再恢复旧值。 */
export function setStoredOrnamentId(id: OrnamentId | PluginDecorId): void {
	localStorage.setItem(ORNAMENT_STORAGE_KEY, id);
	localStorage.removeItem(ORNAMENT_BEFORE_WINTER_KEY);
}

/** 记录 2026 冬季的自动换装已经处理过；有它在就再也不自动换上。 */
export const WINTER_ORNAMENT_APPLIED_KEY = "astravia-hero-ornament-winter-2026-applied";

/** 自动换装前存的原始值，空串表示从没选过；只在用户还没自己改选时存在。 */
export const ORNAMENT_BEFORE_WINTER_KEY = "astravia-hero-ornament-before-winter-2026";

/** 本地时间 2027-02-04（立春）零点起不再自动换装，并恢复原来的装饰件。 */
const WINTER_ORNAMENT_END = new Date(2027, 1, 4);

/**
 * 2026 年冬季一次性换上冬季 MaoMao，到期后给没动过的用户换回原样。须在首次读取装饰件之前调用。
 *
 * 已经是冬季 MaoMao 时也要留下标记，否则用户之后主动换掉，下次启动会被改回来。
 */
export function syncWinterOrnament(now: Date = new Date()): void {
	if (now >= WINTER_ORNAMENT_END) {
		restoreOrnamentBeforeWinter();
		return;
	}
	if (localStorage.getItem(WINTER_ORNAMENT_APPLIED_KEY) !== null) return;
	const rawPrevious = localStorage.getItem(ORNAMENT_STORAGE_KEY);
	const previous = rawPrevious ? (LEGACY_ORNAMENT_IDS[rawPrevious] ?? rawPrevious) : rawPrevious;
	if (previous !== "maomao-winter") {
		localStorage.setItem(ORNAMENT_BEFORE_WINTER_KEY, previous ?? "");
		localStorage.setItem(ORNAMENT_STORAGE_KEY, "maomao-winter");
	}
	localStorage.setItem(WINTER_ORNAMENT_APPLIED_KEY, "1");
}

function restoreOrnamentBeforeWinter(): void {
	const previous = localStorage.getItem(ORNAMENT_BEFORE_WINTER_KEY);
	if (previous === null) return;
	if (previous) localStorage.setItem(ORNAMENT_STORAGE_KEY, previous);
	else localStorage.removeItem(ORNAMENT_STORAGE_KEY);
	localStorage.removeItem(ORNAMENT_BEFORE_WINTER_KEY);
}
