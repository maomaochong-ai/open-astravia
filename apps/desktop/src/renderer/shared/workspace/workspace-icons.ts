/**
 * 侧栏工作空间的图标。
 *
 * 侧栏顶栏只有几十像素宽，写文字要 truncate 又认不出是哪个空间；图标一眼扫完，
 * 名称留给 aria-label / title（见 ADR-0193）。图标用仓库统一的 iconify 类名，
 * 不引入任何图片资源，换主题时跟随前景色。
 */

export const WORKSPACE_ICONS = {
	folder: "icon-[solar--folder-linear]",
	code: "icon-[solar--code-linear]",
	star: "icon-[solar--star-linear]",
	book: "icon-[solar--book-linear]",
	rocket: "icon-[solar--rocket-linear]",
	case: "icon-[solar--case-linear]",
	cup: "icon-[solar--cup-linear]",
	gamepad: "icon-[solar--gamepad-linear]",
	music: "icon-[solar--music-note-linear]",
	pen: "icon-[solar--pen-linear]",
	palette: "icon-[solar--palette-linear]",
	idea: "icon-[solar--lightbulb-linear]",
	heart: "icon-[solar--heart-linear]",
	cart: "icon-[solar--cart-large-linear]",
	chart: "icon-[solar--chart-2-linear]",
	document: "icon-[solar--document-text-linear]",
	layers: "icon-[solar--layers-minimalistic-linear]",
	chip: "icon-[solar--cpu-bolt-linear]",
	glob: "icon-[solar--globe-linear]",
	leaf: "icon-[solar--leaf-linear]",
	target: "icon-[solar--target-linear]",
	server: "icon-[solar--server-square-linear]",
	shield: "icon-[solar--shield-check-linear]",
	chat: "icon-[solar--chat-round-linear]",
	wallet: "icon-[solar--wallet-linear]",
	buildings: "icon-[solar--buildings-2-linear]",
	paw: "icon-[solar--paw-linear]",
	compass: "icon-[solar--compass-linear]",
	flag: "icon-[solar--flag-2-linear]",
	/** 主空间专用：不出现在可选列表里，避免和其它图标重复。 */
	home: "icon-[solar--home-smile-angle-linear]",
} as const;

export type WorkspaceIconKey = keyof typeof WORKSPACE_ICONS;

/** 新建 / 编辑分组时可选的图标；主空间的 `home` 不在其中。 */
export const WORKSPACE_ICON_VALUES = (Object.keys(WORKSPACE_ICONS) as WorkspaceIconKey[]).filter(
	(key) => key !== "home",
);

export const PRIMARY_WORKSPACE_ICON: WorkspaceIconKey = "home";

export function isWorkspaceIconKey(value: unknown): value is WorkspaceIconKey {
	return typeof value === "string" && Object.hasOwn(WORKSPACE_ICONS, value);
}

export function workspaceIconClass(key: WorkspaceIconKey): string {
	return WORKSPACE_ICONS[key];
}

/** 新建分组默认拿一个还没被用过的图标；都占用了就按序号回绕。 */
export function pickWorkspaceIcon(used: readonly WorkspaceIconKey[], index: number): WorkspaceIconKey {
	const taken = new Set(used);
	const free = WORKSPACE_ICON_VALUES.find((key) => !taken.has(key));
	return free ?? WORKSPACE_ICON_VALUES[index % WORKSPACE_ICON_VALUES.length];
}
