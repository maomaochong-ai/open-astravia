/**
 * 应用图标（设置 → 外观 → 应用图标）。
 *
 * 主进程持久化并套用，renderer 只读写同一个 id。图标按设置页的三个分组分目录，
 * 一个分组一个目录，png 源图与 Windows 的 `.ico` 产物同组存放：
 * - 经典：`build/icons/classic/`，出厂图标（`default`）与配色变体；
 * - 动物：`build/icons/animals/`，黑底毛绒动物头像；
 * - 像素：`build/icons/pixel/`，按工作内容挑的像素白鼬。
 *
 * 每个分组目录里放 `<id>{,-mac,-round}.png` 与 `<id>.ico`；出厂图标是 `monogram-m`，
 * 它的 `.ico` 与 `build/icon.ico` 是同一张图。
 *
 * 设置页预览图与打包用的图标资源是两套，预览图在 `settings/assets/app-icons/`；
 * 展示「本应用」标识的地方统一取 `APP_ICON_DEFAULT_PREVIEW` / `APP_ICON_DEFAULT_DATA_URL`。
 */

/**
 * 经典组：出厂图标与配色变体。
 *
 * `monogram-m` 是出厂图标（砖块字母 M），固定排在第一枚；`monogram-a` 是它的字母 A 同族。
 * 旧的 `default`（蓝底眼镜水滴）已退场：出厂图标换成了 M，留着它只会让经典组出现两枚同一张图，
 * 旧配置里的 `default` 由 `normalizeAppIconId` 回落到 `monogram-m`，选出来的还是同一张。
 */
export const CLASSIC_APP_ICON_IDS = ["monogram-m", "monogram-a", "red", "black", "light", "dark", "binary"] as const;

/** 动物组：黑底毛绒动物头像（柯基、猫头鹰、狐狸等）。 */
export const ANIMALS_APP_ICON_IDS = [
	"router",
	"researcher",
	"architect",
	"executor",
	"auditor",
	"optimizer",
	"synthesizer",
	"translator",
] as const;

/** 像素组：按工作内容挑的像素白鼬。 */
export const PIXEL_APP_ICON_IDS = [
	"coding",
	"design",
	"work",
	"study",
	"read",
	"game",
	"sport",
	"cook",
	"travel",
	"sleep",
] as const;

export const APP_ICON_IDS = [...CLASSIC_APP_ICON_IDS, ...ANIMALS_APP_ICON_IDS, ...PIXEL_APP_ICON_IDS] as const;

export type AppIconId = (typeof APP_ICON_IDS)[number];

export type AppIconGroupId = "classic" | "animals" | "pixel";

/** 设置页按这三组做分段切换，`monogram-m` 属于经典组。 */
export const APP_ICON_GROUPS = [
	{ id: "classic", icons: CLASSIC_APP_ICON_IDS },
	{ id: "animals", icons: ANIMALS_APP_ICON_IDS },
	{ id: "pixel", icons: PIXEL_APP_ICON_IDS },
] as const satisfies readonly { id: AppIconGroupId; icons: readonly AppIconId[] }[];

/** 首次启动与未知配置的回落图标：砖块字母 M，与打包图标同一张。 */
export const APP_ICON_DEFAULT: AppIconId = "monogram-m";

/**
 * Windows 任务栏身份。必须与 electron-builder 的 `appId`、安装器快捷方式的 AppUserModelID
 * 保持同一值：三处不一致时任务栏会把同一个应用当成两个，图标与固定项都会对不上。
 */
export const APP_USER_MODEL_ID = "com.astravia.desktop";

/**
 * 未打包（开发壳）用的任务栏身份。
 *
 * Windows 按 AppUserModelID 把窗口归成同一个任务栏按钮，一个按钮只有一张图。开发壳跑的是
 * `electron.exe`，若与已安装的正式版共用同一个 id，两个应用的窗口会被并到一个按钮上，
 * 图标取的是系统给那个 id 记住的那一张（正式版的），于是无论选了什么图标，开发壳的任务栏
 * 都显示「之前的旧图标」。拆成独立的 id，开发壳才有自己的按钮与自己的图。
 */
export const APP_USER_MODEL_ID_DEV = `${APP_USER_MODEL_ID}.dev`;

/** 按是否打包选择任务栏身份：正式包沿用安装器那个 id，开发壳用自己的。 */
export function resolveAppUserModelId(isPackaged: boolean): string {
	return isPackaged ? APP_USER_MODEL_ID : APP_USER_MODEL_ID_DEV;
}

export function isAppIconId(value: unknown): value is AppIconId {
	return typeof value === "string" && (APP_ICON_IDS as readonly string[]).includes(value);
}

/** 未知或缺失的值回落默认，兼容将来删减图标后的旧配置。 */
export function normalizeAppIconId(value: unknown): AppIconId {
	return isAppIconId(value) ? value : APP_ICON_DEFAULT;
}

/** 插件随包图标写成 `<插件 id>/<图标 id>`；内置 id 不含 `/`。 */
export type PluginAppIconId = `${string}/${string}`;
/** 用户的选择。插件停用后选择照旧留着，只是先画默认图标，重新启用就恢复。 */
export type AppIconChoice = AppIconId | PluginAppIconId;

// 会拼进文件路径：两段都必须以字母或数字开头，`..` 进不来。与插件清单的 id 规则一致。
const PLUGIN_APP_ICON_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}\/[a-z0-9][a-z0-9._-]{0,63}$/u;

export function isPluginAppIconId(value: unknown): value is PluginAppIconId {
	return typeof value === "string" && PLUGIN_APP_ICON_PATTERN.test(value);
}

export function normalizeAppIconChoice(value: unknown): AppIconChoice {
	return isPluginAppIconId(value) ? value : normalizeAppIconId(value);
}

export function appIconGroupId(id: AppIconId): AppIconGroupId {
	if ((CLASSIC_APP_ICON_IDS as readonly string[]).includes(id)) return "classic";
	if ((ANIMALS_APP_ICON_IDS as readonly string[]).includes(id)) return "animals";
	return "pixel";
}

/** 图标资源所在目录：一个设置页分组一个目录。 */
export function appIconAssetDir(id: AppIconId): `icons/${AppIconGroupId}` {
	return `icons/${appIconGroupId(id)}`;
}

/** 同一图标的 Windows `.ico`：与它的 png 同组，换图标时直接取这一份。 */
export function appIconIcoFile(id: AppIconId): `icons/${AppIconGroupId}/${AppIconId}.ico` {
	return `${appIconAssetDir(id)}/${id}.ico`;
}

/**
 * 图标文件名的平台后缀。
 *
 * Dock、Windows 任务栏与 Linux 窗口图标都不会给 `setIcon` 的图片加遮罩，所以每个图标都按平台取好景：
 * - `-mac`：瓦片留边距，贴 Apple 图标网格；
 * - `-round`：自带圆角的贴满版本，Windows 任务栏与 Linux 窗口都用它。
 */
export function appIconFileSuffix(_id: AppIconId, platform: NodeJS.Platform = process.platform): "-round" | "-mac" {
	return platform === "darwin" ? "-mac" : "-round";
}
