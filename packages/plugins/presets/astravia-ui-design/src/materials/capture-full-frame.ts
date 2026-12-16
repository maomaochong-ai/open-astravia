/**
 * 截一帧的**完整内容**：视口之外的滚动空间也要。
 *
 * 走宿主离屏窗口（真实 Chromium 渲染管线）：
 * 1. 先按 frame 尺寸截一张，同一时刻用探针量出还藏着多少内容；
 * 2. 有的话把离屏视口拉高到「内容刚好放得下」再截——`h-full` 的滚动容器随之长高，
 *    底部 tab 之类的固定件落到真正的底部，画面就是设计师把画框拉长后看到的样子；
 *    拉高又可能让别的容器多出内容（min-h-screen 之类），所以最多迭代几轮；
 * 3. 内容比宿主允许的最大视口还高（长落地页）时退回分块：视口钉在上限，滚动
 *    容器逐页翻、逐块截，再按 tile-plan 在 Worker 里拼成一张（见 canvas/delivery-stitch）。
 *
 * 出图一律 CSS 尺寸 × 宿主的设备像素比；调用方拿到 dataUrl 与像素尺寸。
 */
import type { PluginOffscreenCaptureOptions, PluginOffscreenCaptureResult } from "@astravia-org/plugin-sdk";
import {
	FRAME_READY_EXPRESSION,
	framePrepareScript,
	OFFSCREEN_MAX_VIEWPORT_PX,
	offscreenEngineUrl,
	withReloadRearm,
} from "../canvas/offscreen-raster";
import { reducedCaptureRatio, reducedRatioOptions, startStitch } from "../canvas/delivery-stitch";
import { probeImageDimensionsFromDataUrl } from "../shared/binary";
import { SCROLL_PROBE_SCRIPT, SCROLL_RESET_SCRIPT, parseScrollProbe, scrollPrepareScript, scrollReadyExpression } from "./scroll-probe";
import { planTiles } from "./tile-plan";

export { OFFSCREEN_MAX_VIEWPORT_PX };
/** 视口拉高的迭代上限：每轮都是一次真实渲染，三轮还没收敛的（固定高度的内嵌列表）交给分块。 */
const MAX_GROW_PASSES = 3;
/** 出图前的静置：FRAME_READY_EXPRESSION 已等完 FramePainted + fonts.ready + img.complete，只需短暂缓冲。 */
const SETTLE_MS = 50;
/**
 * 单次截图的预算，取宿主允许的上限。
 *
 * 大头不在截图而在「准备」：引擎刚（重）启动时 vite 要现场编译 tailwind 与整帧模块，
 * 冷启动二三十秒并不罕见；第一帧还要付一次整页加载。位图队列 20s 的预算是给热路径
 * 的，素材导出是用户主动等着的一次性动作，宁可多等也别在编译到一半时放弃。
 */
const TIMEOUT_MS = 60_000;
/**
 * 超时后再试的次数。宿主一旦判超时就销毁那个隐藏窗口，下一次请求拿到的是干净窗口
 * 且服务器多半已经热了——重来一次通常就成。别的错误（页面构建失败、端口没了）重试
 * 也不会变好，原样抛出。
 */
const TIMEOUT_RETRIES = 1;

/** 宿主超时的判据：CaptureTimeoutError 过了 IPC 只剩消息文本。 */
export function isCaptureTimeout(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error);
	return message.includes("Capture timed out");
}

export type MaterialFormat = "png" | "jpeg";

export interface FullFrameRequest {
	port: number;
	frameId: string;
	/** frame 的画布尺寸（CSS px）：视口从这里起步。 */
	width: number;
	height: number;
	format: MaterialFormat;
	/** 仅 jpeg。 */
	quality?: number;
	/** 期望的设备像素比；省略按显示器缩放（见 SDK 的 `pixelRatio`）。 */
	pixelRatio?: number;
}

export interface FullFrameImage {
	dataUrl: string;
	/** 内容的 CSS 尺寸：PDF 页面按它定点数。 */
	cssWidth: number;
	cssHeight: number;
	/** 位图的像素尺寸。 */
	pixelWidth: number;
	pixelHeight: number;
}

/** 可注入的宿主边界：测试用假的截图函数与解码器代替离屏窗口。 */
export interface FullFrameDeps {
	capture(options: PluginOffscreenCaptureOptions): Promise<PluginOffscreenCaptureResult>;
	loadImage(dataUrl: string): Promise<HTMLImageElement>;
}

function sessionKeyOf(port: number): string {
	// 与 offscreen-raster 的「交付物」会话同名：宿主对同一插件最多 4 个会话，
	// 3 个已归画布位图队列，素材导出与 astravia_design_screenshot 共用剩下这一个。
	return `design-raster:${port}:delivery`;
}

/**
 * 一次离屏截图 + 同帧量滚动空间。frame 切换走 show-frame 消息，url 不变才能命中
 * 宿主的窗口复用。
 */
async function shoot(
	deps: FullFrameDeps,
	request: FullFrameRequest,
	viewportHeight: number,
	extra: Partial<PluginOffscreenCaptureOptions>,
): Promise<PluginOffscreenCaptureResult> {
	for (let attempt = 0; ; attempt += 1) {
		try {
			return await shootOnce(deps, request, viewportHeight, extra);
		} catch (error) {
			if (attempt >= TIMEOUT_RETRIES || !isCaptureTimeout(error)) throw error;
		}
	}
}

async function shootOnce(
	deps: FullFrameDeps,
	request: FullFrameRequest,
	viewportHeight: number,
	extra: Partial<PluginOffscreenCaptureOptions>,
): Promise<PluginOffscreenCaptureResult> {
	return deps.capture(withReloadRearm({
		url: offscreenEngineUrl(request.port),
		width: request.width,
		height: viewportHeight,
		sessionKey: sessionKeyOf(request.port),
		prepareScript: framePrepareScript(request.frameId),
		readyExpression: FRAME_READY_EXPRESSION,
		settleMs: SETTLE_MS,
		timeoutMs: TIMEOUT_MS,
		format: request.format,
		...(request.format === "jpeg" ? { quality: request.quality ?? 0.92 } : {}),
		...(request.pixelRatio === undefined ? {} : { pixelRatio: request.pixelRatio }),
		...extra,
	}));
}

async function fromDataUrl(deps: FullFrameDeps, dataUrl: string, cssWidth: number, cssHeight: number): Promise<FullFrameImage> {
	// 优先直接解析 PNG/JPEG 头读像素尺寸，省掉为拿宽高去解码 30MP RGBA 位图。
	const probed = probeImageDimensionsFromDataUrl(dataUrl);
	if (probed) {
		return { dataUrl, cssWidth, cssHeight, pixelWidth: probed.width, pixelHeight: probed.height };
	}
	const image = await deps.loadImage(dataUrl);
	return { dataUrl, cssWidth, cssHeight, pixelWidth: image.naturalWidth, pixelHeight: image.naturalHeight };
}

interface Grown {
	/** 停下时那一张（视口已拉到内容放得下，或拉到上限）。 */
	shot: PluginOffscreenCaptureResult;
	viewportHeight: number;
	/** 视口拉不动之后还藏着的滚动空间；null 表示这一张就是全部。 */
	rest: { hidden: number; top: number; bottom: number } | null;
	/** 截这一张（以及之后各块）用的降倍率，见 reducedCaptureRatio；null 是照常。 */
	ratio: 1 | null;
}

/**
 * 从 frame 尺寸起步，把视口拉高到内容刚好放得下（或拉到宿主上限）。
 *
 * 截图倍率起步按 frame 的声明高度估（见 reducedCaptureRatio），与同一帧的交付截图一致，
 * 量高度与截图交替时交付会话不必为换倍率重载页面。`adaptRatio` 时倍率再跟着量出的完整高度走：
 * 要的倍率与之不同，下一张就按新倍率截——声明 900 高、内容四万像素的落地页，分块不该按 2 倍
 * 截了再缩掉四分之三；声明很高、内容却一屏放得下的，也不该交出一张 1 倍的图。只量高度时不用
 * 像素，倍率不再动，免得为它换窗口。
 */
async function growToContent(deps: FullFrameDeps, request: FullFrameRequest, adaptRatio: boolean): Promise<Grown> {
	let viewportHeight = Math.min(Math.max(1, Math.round(request.height)), OFFSCREEN_MAX_VIEWPORT_PX);
	let ratio = reducedCaptureRatio(request.width, request.height, request.pixelRatio);
	for (let pass = 0; ; pass += 1) {
		const shot = await shoot(deps, request, viewportHeight, { ...reducedRatioOptions(ratio), probeScript: SCROLL_PROBE_SCRIPT });
		const probe = parseScrollProbe(shot.probe);
		// 探针没跑成（页面把 querySelectorAll 都搞挂了？）：视口这一屏就是能给的全部。
		if (!probe) return { shot, viewportHeight, rest: null, ratio };

		const wanted = viewportHeight + probe.hidden;
		const needed = adaptRatio ? reducedCaptureRatio(request.width, wanted, request.pixelRatio) : ratio;
		const canGrow = probe.hidden > 0 && viewportHeight < OFFSCREEN_MAX_VIEWPORT_PX && pass < MAX_GROW_PASSES;
		// 视口不用再拉，但这一张的倍率不是完整内容要的：同样的视口按该用的倍率重截一张。
		const reshoot = !canGrow && ratio !== needed && pass < MAX_GROW_PASSES;
		if (canGrow || reshoot) {
			viewportHeight = Math.min(wanted, OFFSCREEN_MAX_VIEWPORT_PX);
			ratio = needed;
			continue;
		}
		if (probe.hidden === 0) return { shot, viewportHeight, rest: null, ratio };
		// 拉不动了：视口停在这里，剩下的按滚动分块拼。
		return { shot, viewportHeight, rest: { hidden: probe.hidden, top: probe.top, bottom: probe.bottom }, ratio };
	}
}

export async function captureFullFrame(deps: FullFrameDeps, request: FullFrameRequest): Promise<FullFrameImage> {
	const { shot, viewportHeight, rest, ratio } = await growToContent(deps, request, true);
	if (rest === null) return fromDataUrl(deps, shot.dataUrl, request.width, viewportHeight);
	return stitchTiles(deps, request, shot, rest, viewportHeight, ratio);
}

/**
 * 完整内容有多高（CSS px）：画布「展开 frame」用。与 {@link captureFullFrame} 同一套
 * 拉高规则，所以展开后的高度就是下载素材拼出来的那张图的高度；只量不拼。
 */
export async function measureFullFrameHeight(deps: FullFrameDeps, request: FullFrameRequest): Promise<number> {
	const { viewportHeight, rest } = await growToContent(deps, request, false);
	return rest === null ? viewportHeight : planTiles({ viewportHeight, ...rest }).height;
}

async function stitchTiles(
	deps: FullFrameDeps,
	request: FullFrameRequest,
	first: PluginOffscreenCaptureResult,
	rest: { hidden: number; top: number; bottom: number },
	viewportHeight: number,
	ratio: 1 | null,
): Promise<FullFrameImage> {
	const plan = planTiles({ viewportHeight, ...rest });
	// 整图太高时整体等比缩小，而不是砍掉底部（拼接上限见 delivery-stitch）。
	const stitch = startStitch({
		width: request.width,
		height: plan.height,
		format: request.format,
		quality: request.quality ?? 0.94,
	});
	try {
		for (const [index, tile] of plan.tiles.entries()) {
			const last = index === plan.tiles.length - 1;
			// 第一块就是量高度那一张（scrollTop 为 0），不用再截。
			const shot =
				index === 0
					? first
					: await shoot(deps, request, viewportHeight, {
							...reducedRatioOptions(ratio),
							prepareScript: scrollPrepareScript(request.frameId, tile.scrollTop),
							readyExpression: scrollReadyExpression(tile.scrollTop),
							// 最后一块出图后把滚动归零，别让共用这个窗口的下一张截图接手一个滚到底的页面。
							...(last ? { probeScript: SCROLL_RESET_SCRIPT } : {}),
						});
			stitch.add({
				dataUrl: shot.dataUrl,
				scaleFactor: shot.scaleFactor,
				srcTop: tile.srcTop,
				rows: tile.srcBottom - tile.srcTop,
				destTop: tile.destTop,
			});
		}
	} catch (error) {
		stitch.cancel();
		throw error;
	}
	const image = await stitch.finish();
	return { ...image, cssWidth: request.width, cssHeight: plan.height };
}
