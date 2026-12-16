import type { InteractionMode } from "./interaction-mode";
import type { StatusBarSetting } from "./status-bar";

/** A canvas frame's pixel size. */
export interface FrameSize {
	width: number;
	height: number;
}

/** Frame meta declared in the tsx (`export const frame = {...}`). */
export interface FrameMeta {
	width: number;
	height: number;
	title: string;
	/**
	 * 屏幕圆角（px）。可选声明：agent 建设备画框时写进 `frame = {…, radius: 62}`，
	 * 没写就是「没意见」，不会动用户在画布上调的圆角（见 reconcile）。
	 */
	radius?: number;
}

/**
 * One canvas frame in the manifest. `meta` is the last frame-meta snapshot the
 * plugin synced from the tsx: current width/height follow the manifest (user
 * drags win) until the tsx meta CHANGES again (last writer wins, ADR-0053).
 */
export interface AstraviaDesignFrameEntry {
	id: string;
	/** Path relative to the bundle dir, e.g. `frames/login.tsx`. */
	file: string;
	x: number;
	y: number;
	width: number;
	height: number;
	title: string;
	meta: FrameMeta;
	/**
	 * 画布上展开显示完整内容（见 canvas/frame-extent）。只是显示状态：width/height
	 * 仍是标准设计尺寸，收缩就是去掉它，不必另记原值。
	 */
	expanded?: true;
	/**
	 * 画布上四角统一的圆角（px，设计稿坐标）。只是画布显示：frame 的 tsx 仍是直角画布，
	 * 圆角由画布裁出来。没有这个字段 = 默认圆角 {@link DEFAULT_FRAME_RADIUS}；0 = 直角。
	 */
	radius?: number;
}

/** 老文档和新建的画框没有 radius 时用的圆角。 */
export const DEFAULT_FRAME_RADIUS = 12;

/** 取 frame 的圆角，并钳到短边的一半以内（再大就不是圆角而是胶囊了）。 */
export function frameRadius(frame: Pick<AstraviaDesignFrameEntry, "radius" | "width" | "height">): number {
	const raw = frame.radius ?? DEFAULT_FRAME_RADIUS;
	return Math.max(0, Math.min(raw, Math.min(frame.width, frame.height) / 2));
}

export interface AstraviaDesignCanvasViewport {
	x: number;
	y: number;
	zoom: number;
}

/** Working-form `x.astd` manifest (plugin is the single writer). */
export interface AstraviaDesignManifest {
	version: 1;
	type: "astravia-design";
	canvas: AstraviaDesignCanvasViewport;
	frames: AstraviaDesignFrameEntry[];
	/**
	 * 这份设计是什么品类的，用创建时声明的一对 px 表示。只在**画框自己漏了声明、
	 * 且整份设计还没有多数派尺寸**时兜底（见 frame-size.ts）。
	 *
	 * 为什么要存：漏声明的兜底原本是写死的桌面 1440x900，而「用户要的是什么品类」
	 * 这个信息在 astravia_design_create 那一刻最清晰、之后再也没有地方记着（实测现场：用户第
	 * 一句就是 "Mobile APP"，五个 frame 全漏声明，整份设计落成桌面尺寸）。
	 *
	 * 老文档没有这个字段，所以是可选的——读不到就继续用全局兜底。
	 */
	defaultFrameSize?: FrameSize;
	/**
	 * 手机界面的状态栏：`island` / `notch` / `flat` 是 `@astravia/ios` 的变体，`none` 是用户
	 * 明确不要。只在移动端设计里有，老文档没有——读不到就当默认的灵动岛（见 status-bar.ts）。
	 */
	statusBar?: StatusBarSetting;
	/**
	 * 交互模式按哪类设备呈现：手机带机身外壳和触摸手势，桌面和其他是裸画面（见 interaction-mode.ts）。
	 * 老文档没有这个字段，运行时按首页画框尺寸推断，不回写；用户在交互模式工具条里改了才写入。
	 */
	interactionMode?: InteractionMode;
}

export function emptyManifest(): AstraviaDesignManifest {
	return {
		version: 1,
		type: "astravia-design",
		canvas: { x: 0, y: 0, zoom: 1 },
		frames: [],
	};
}

/**
 * 一份设计 = 一个 `x.astd/` 目录（bundle）。manifest 是它里面的一个文件，不再是
 * 目录旁边的兄弟节点：从前 `x.astd` + `x.astd.d/` 是两个条目，移动、复制、删除、
 * `git mv` 都要成对操作，漏一个就剩下半份设计。
 *
 * 目录而不是单文件容器：引擎（vite dev server）要的是磁盘上的真实文件树，agent
 * 也要能用普通读写工具改 tsx —— 见 ADR-0053、ADR-0066。
 */
export const MANIFEST_FILE = "design.json";

/** `x.astd/` → 其中的 manifest 文件。 */
export function manifestPathOf(designPath: string): string {
	return `${designPath}/${MANIFEST_FILE}`;
}

/** 旧格式（v1 工作态）的旁挂目录，只有迁移用得到。 */
export function legacySidecarDirOf(astraviaDesignPath: string): string {
	return `${astraviaDesignPath}.d`;
}

/**
 * 一个叫 `.astd` 的**文件**是哪种旧形态：v1 工作态 manifest 以 `{` 开头，打包
 * 分享文件是 zip（`PK`）。v2 设计包是目录，走不到这里。
 */
export function sniffAstraviaDesignKind(head: string): "working" | "packaged" | "unknown" {
	const trimmed = head.trimStart();
	if (trimmed.startsWith("{")) return "working";
	if (head.startsWith("PK")) return "packaged";
	return "unknown";
}

export function designNameOf(designPath: string): string {
	const base = designPath.split("/").pop() ?? designPath;
	return base.replace(/\.astd$/, "");
}
