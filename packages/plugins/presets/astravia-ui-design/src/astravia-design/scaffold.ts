import type { PluginFsApi } from "@astravia-org/plugin-sdk";
import { DESIGN_BUNDLE_EXT, LEGACY_DESIGN_BUNDLE_EXT, designBundlePathOf } from "./bundle-name";
import { designPackageJson, PACKAGE_FILE } from "./design-package";
import type { InteractionMode } from "./interaction-mode";
import { emptyManifest, type FrameSize, manifestPathOf, type AstraviaDesignManifest } from "./manifest-types";
import type { StatusBarSetting } from "./status-bar";

// 注意：这段是写进用户项目里的产物文件，不是插件 UI 文案，所以不走 locales；
// 但也不能是中文——英文宿主的用户同样会拿到这个文件。
export const DEFAULT_THEME_CSS = `/* Shared color system for this design document: Tailwind v4 @theme tokens,
 * used by every frame. Reference them as utilities (bg-primary,
 * text-surface-foreground, …); edit here to reskin the whole document. */
@theme {
	--color-primary: #4f46e5;
	--color-primary-foreground: #ffffff;
	--color-surface: #f8fafc;
	--color-surface-foreground: #0f172a;
	--color-muted: #64748b;
	--color-accent: #f59e0b;
	--color-danger: #ef4444;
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
 *
 * `statusBar` 与 `interactionMode` 同理：都是「创建那一刻最清楚、之后只剩猜」的信息，
 * 存进 manifest 供后续每一屏沿用。画布手动新建时两者都不传。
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
	await fs.createDirectory(`${astraviaDesignPath}/frames`);
	await fs.createDirectory(`${astraviaDesignPath}/components`);
	await fs.createDirectory(`${astraviaDesignPath}/assets`);
	await fs.writeFile(`${astraviaDesignPath}/theme.css`, DEFAULT_THEME_CSS);
	await fs.writeFile(`${astraviaDesignPath}/${PACKAGE_FILE}`, designPackageJson(name));
	const manifest: AstraviaDesignManifest = {
		...emptyManifest(),
		...(defaultFrameSize ? { defaultFrameSize } : {}),
		...(statusBar ? { statusBar } : {}),
		...(interactionMode ? { interactionMode } : {}),
	};
	await fs.writeFile(manifestPathOf(astraviaDesignPath), `${JSON.stringify(manifest, null, "\t")}\n`);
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

/** Frame source template used by the canvas "Frame" tool (drag-to-create). */
export function blankFrameSource(title: string, width: number, height: number): string {
	return `export const frame = { width: ${width}, height: ${height}, title: "${title}" };

export default function Frame() {
	return <div className="h-full bg-surface" />;
}
`;
}
