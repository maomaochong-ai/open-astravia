import type { PluginFsApi } from "@astravia-org/plugin-sdk";
import { DESIGN_BUNDLE_EXT, LEGACY_DESIGN_BUNDLE_EXT, designBundlePathOf } from "./bundle-name";
import { designPackageJson, PACKAGE_FILE } from "./design-package";
import type { InteractionMode } from "./interaction-mode";
import { emptyManifest, type FrameSize, manifestPathOf, type AstraviaDesignManifest } from "./manifest-types";
import type { StatusBarSetting } from "./status-bar";

// 注意：这段是写进用户项目里的产物文件，不是插件 UI 文案，所以不走 locales；
// 但也不能是中文——英文宿主的用户同样会拿到这个文件。
/**
 * 脚手架主题是中性灰的占位，不是一套能直接用的配色：旧版写的是 indigo / slate / amber，
 * 正是一眼能认出的 AI 默认配色，模型没换就照着开画。占位带一个标记，check-sources 见到
 * 标记还在而已有画框，就报 `theme-placeholder`，直到方向表的 theme.css 把它整个换掉。
 */
export const PLACEHOLDER_THEME_MARK = "astraviaDesign:placeholder-theme";

export const DEFAULT_THEME_CSS = `/* ${PLACEHOLDER_THEME_MARK} — a neutral placeholder, not a palette.
 * Replace this whole file with your direction's theme.css (Tailwind v4 @theme
 * tokens, used by every frame as bg-primary, text-surface-foreground, …)
 * before the first frame. */
@theme {
	--color-primary: #3d3d3d;
	--color-primary-foreground: #ffffff;
	--color-surface: #f5f5f5;
	--color-surface-foreground: #171717;
	--color-panel: #ebebeb;
	--color-muted: #616161;
	--color-danger: #b42318;
}
`;

export interface ScaffoldResult {
	/** The `x.astd/` bundle directory. */
	astraviaDesignPath: string;
	/** Same directory; kept as a separate field because callers read sources from it. */
	dirPath: string;
}

/**
 * Create a design bundle skeleton (`x.astd/` + design.json). The plugin —
 * not the agent — always writes this scaffold (single-writer rule); the agent
 * goes through the astravia_design_create tool which lands here.
 *
 * 刻意不铺任何示例 frame：产物可能是界面、幻灯片、海报，预置一个手机画框等于
 * 替用户押了尺寸和品类。零 frame 的画布自己会给出引导（DesignCanvas 空态）。
 *
 * `defaultFrameSize` 是品类本身，和示例 frame 不是一回事：它不往画布上放任何东西，
 * 只在某个画框漏声明尺寸时兜底（frame-size.ts）。画布上手动新建设计时问不到品类，
 * 传 null 即可。
 */
export async function scaffoldDesign(
	fs: PluginFsApi,
	cwd: string,
	rawName: string,
	defaultFrameSize?: FrameSize | null,
	statusBar?: StatusBarSetting | null,
	interactionMode?: InteractionMode | null,
): Promise<ScaffoldResult> {
	const name = sanitizeDesignName(rawName);
	// 两种后缀都算「这个名字已被占用」：旧后缀的包还没被迁移（或改不了名）时，新建同名设计
	// 会在旁边多出一个空包，把用户原来那份遮挡住。
	const taken = async (baseName: string): Promise<boolean> =>
		(await fs.stat(`${cwd}/${baseName}${DESIGN_BUNDLE_EXT}`)) !== null ||
		(await fs.stat(`${cwd}/${baseName}${LEGACY_DESIGN_BUNDLE_EXT}`)) !== null;
	let resolvedName = name;
	let suffix = 1;
	while (await taken(resolvedName)) {
		resolvedName = `${name}-${suffix}`;
		suffix += 1;
	}
	const astraviaDesignPath = designBundlePathOf(cwd, resolvedName);
	await Promise.all([
		fs.createDirectory(`${astraviaDesignPath}/frames`),
		fs.createDirectory(`${astraviaDesignPath}/components`),
		fs.createDirectory(`${astraviaDesignPath}/assets`),
	]);
	const manifest: AstraviaDesignManifest = {
		...emptyManifest(),
		...(defaultFrameSize ? { defaultFrameSize } : {}),
		...(statusBar ? { statusBar } : {}),
		...(interactionMode ? { interactionMode } : {}),
	};
	await Promise.all([
		fs.writeFile(`${astraviaDesignPath}/theme.css`, DEFAULT_THEME_CSS),
		fs.writeFile(`${astraviaDesignPath}/${PACKAGE_FILE}`, designPackageJson(name)),
		fs.writeFile(manifestPathOf(astraviaDesignPath), `${JSON.stringify(manifest, null, "\t")}\n`),
	]);
	return { astraviaDesignPath, dirPath: astraviaDesignPath };
}

export function sanitizeDesignName(raw: string): string {
	const cleaned = raw
		.trim()
		.replace(/\.astd$/i, "")
		.replace(/[\\/:*?"<>|\s]+/g, "-")
		.replace(/-+/g, "-")
		.replace(/^-|-$/g, "");
	return cleaned || "design";
}

/** 新画框的底色按这个顺序在 theme.css 里找：靠前的更像「页面背景」。 */
const BACKGROUND_TOKEN_CANDIDATES = ["background", "bg", "surface", "base", "canvas"];

/**
 * 新画框用的底色 class：用当前色卡的背景色，色卡里没有（或还是脚手架的占位灰）就纯白。
 * 占位灰不是用户的配色，拿它当底色只会让每个新画框都灰着出生。
 */
export function blankFrameBackground(themeCss: string | null): string {
	const token = themeBackgroundToken(themeCss);
	return token ? `bg-${token}` : "bg-white";
}

/** 色卡里「页面背景」那个 token 的名字；占位色卡或没有候选时为 null。 */
export function themeBackgroundToken(themeCss: string | null): string | null {
	if (!themeCss || themeCss.includes(PLACEHOLDER_THEME_MARK)) return null;
	const declared = new Set([...themeCss.matchAll(/--color-([a-z][a-z0-9-]*)\s*:/g)].map((match) => match[1]));
	return BACKGROUND_TOKEN_CANDIDATES.find((name) => declared.has(name)) ?? null;
}

/** Frame source template used by the canvas "Frame" tool (drag-to-create). */
export function blankFrameSource(
	title: string,
	width: number,
	height: number,
	background = "bg-white",
	radius?: number,
): string {
	const radiusDecl = radius === undefined ? "" : `, radius: ${radius}`;
	return `export const frame = { width: ${width}, height: ${height}, title: "${title}"${radiusDecl} };

export default function Frame() {
	return <div className="h-full ${background}" />;
}
`;
}
