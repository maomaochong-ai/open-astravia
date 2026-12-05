/**
 * 走宿主离屏窗口的位图截图（ctx.capture.offscreen）。
 *
 * 与 iframe 内 html-to-image 的本质区别：这里是真实 Chromium 渲染管线直接出图，
 * 不存在「克隆 DOM 到 SVG 再重排」带来的断行、半像素基线偏移——位图与活体逐像素
 * 一致。同一个引擎 dev server 复用一个离屏窗口（SPA 客户端路由切帧），每帧只付
 * React 渲染 + 静置的成本，且完全不占画布渲染进程的主线程。
 *
 * 旧宿主没有这个能力（ctx.capture 为 undefined），调用方据 supported() 回落到
 * html-to-image 老路。
 */
import { HOME_FRAME_ID } from "../../engine/src/routes";
import { STORAGE_SEED_PARAM, type StorageEntries } from "../../engine/src/storage-sync";
import { getPluginCtx } from "../plugin-context";
import { LAYOUT_PROBE_SCRIPT } from "../astravia-design/layout-probe";

/**
 * 画布位图队列可以并行占用的离屏会话数。
 *
 * 宿主对同一插件最多 4 个会话（offscreen-capture-service 的 MAX_SESSIONS_PER_PLUGIN），
 * 这里占 3，剩下的一个留给交付物截图（不带 slot 的调用，见下）——否则用户正在截图/
 * 导出时会撞上「Too many capture sessions」。
 */
export const OFFSCREEN_RASTER_SLOTS = 3;

export interface OffscreenRasterRequest {
	port: number;
	frameId: string;
	width: number;
	height: number;
	/** jpeg 质量，0–1。 */
	quality: number;
	/** 出图格式，默认 jpeg（画布位图）；交付物（复制、渲染图、标注图）要 png。 */
	format?: "jpeg" | "png";
	/**
	 * 期望的设备像素比（见 SDK 的 `PluginOffscreenCaptureOptions.pixelRatio`）。省略按
	 * 显示器缩放；旧宿主忽略它，同样按显示器缩放出图。
	 */
	pixelRatio?: number;
	/**
	 * 位图队列的槽位（0 起，上限 OFFSCREEN_RASTER_SLOTS）。同一 slot 的请求在宿主侧
	 * 串行复用同一个隐藏窗口，不同 slot 之间才是真并行。
	 * 省略表示交付物那条路：独占一个会话，不和后台队列抢窗口。
	 */
	slot?: number;
	/** 出图的同时量一次布局（见 astravia-design/layout-probe）。画布自己的刷新不需要。 */
	probeLayout?: boolean;
}

export interface OffscreenRasterResult {
	dataUrl: string;
	/** `probeLayout` 时探针的原始结果，交给 layoutIssues 解释；宿主不支持时为 undefined。 */
	probe: unknown;
}

export function offscreenRasterSupported(): boolean {
	try {
		return typeof getPluginCtx().capture?.offscreen === "function";
	} catch {
		return false;
	}
}

/**
 * 快照序列化后的上限。地址里装得下远比这大的东西，但设计稿的存储正常只有几 KB；
 * 超出说明页面在往里塞大块数据，整份搬进每次截图的地址不划算，退回不同步。
 */
const MAX_STORAGE_SEED_CHARS = 256 * 1024;

/** 引擎端口 → 画布那侧 localStorage 的快照（已序列化）。null 表示不同步。 */
const storageSeeds = new Map<number, string | null>();

/**
 * 记下画布那侧的 localStorage 快照，之后这个引擎的离屏截图都按它的状态出图
 * （为什么需要见 engine/src/storage-sync.ts）。返回快照是否与上次不同。
 *
 * 快照进的是截图地址：内容一变地址就变，宿主按地址判断要不要重新加载，离屏窗口
 * 于是自然地整页重开、在设计稿读存储之前拿到新状态；内容不变则继续复用窗口。
 */
export function setOffscreenStorageSeed(port: number, entries: StorageEntries): boolean {
	const serialized = JSON.stringify(entries);
	const next = serialized.length > MAX_STORAGE_SEED_CHARS ? null : serialized;
	if (next === null && storageSeeds.get(port) !== null) {
		console.warn(`[astravia-design] localStorage 快照过大（${serialized.length} 字符），离屏截图不再同步画布状态`);
	}
	const changed = !storageSeeds.has(port) || storageSeeds.get(port) !== next;
	storageSeeds.set(port, next);
	return changed;
}

/** 离屏窗口要加载的引擎地址：恒为根路径，带上画布状态的快照（有的话）。 */
export function offscreenEngineUrl(port: number): string {
	const base = `http://127.0.0.1:${port}/`;
	const seed = storageSeeds.get(port);
	return seed ? `${base}?${STORAGE_SEED_PARAM}=${encodeURIComponent(seed)}` : base;
}

function sessionKeyOf(port: number, slot: number | null): string {
	return slot === null ? `design-raster:${port}:delivery` : `design-raster:${port}:${slot}`;
}

/**
 * 地址栏此刻显示的是哪一帧（页面表达式）。规则与引擎 routes.ts 的 frameOfPath 一致：
 * 首页 `/` 是 index，其余路径段百分号解码后即 frame id。
 */
const SHOWN_FRAME_EXPRESSION = `(function () {
	var segment = location.pathname.replace(/^\\/+|\\/+$/g, "");
	try { segment = decodeURIComponent(segment); } catch (error) {}
	return segment === "" ? ${JSON.stringify(HOME_FRAME_ID)} : segment;
})()`;

/** 当前历史条目的 key。react-router 每次导航（含页面自己的重定向）都会换一个新 key。 */
const HISTORY_KEY_EXPRESSION = `(history.state && history.state.key ? history.state.key : "initial")`;

/**
 * 「切帧已经发生，且地址栏显示的那一帧画完了」的页面表达式。
 *
 * 不写成 `__astraviaDesignPainted === 目标帧`：有的帧挂载后会立刻跳走（首页 `index.tsx` 里
 * `navigate("/welcome-ongoing")` 这种重定向），写回的是跳转后那一帧，目标帧自己的
 * 标记永远不会出现——每次都只能耗满宿主超时。改为比对地址：普通帧地址与标记一致；
 * 重定向帧的地址被页面改成了跳转目标，标记也是它，截到的就是画布上看到的样子。
 *
 * 光比地址还不够：show-frame 是异步消息，发出后的一小段时间里地址还停在上一帧，
 * 上一帧迟到的标记这时落下会和地址对上，误把上一帧当成就绪。所以切帧脚本记下出发时
 * 的历史 key（`__astraviaDesignNavFrom`），这里要求 key 已经变了；不需要切帧时记为空串。
 */
export const FRAME_PAINTED_EXPRESSION = `(function () {
	var painted = window.__astraviaDesignPainted;
	if (typeof painted !== "string") return false;
	if (window.__astraviaDesignNavFrom === null) return false;
	if (window.__astraviaDesignNavFrom && ${HISTORY_KEY_EXPRESSION} === window.__astraviaDesignNavFrom) return false;
	return painted === ${SHOWN_FRAME_EXPRESSION};
})()`;

/**
 * 帧构建失败时引擎写下的标记（见 engine/src/main.tsx 的 FrameBoundary）。
 *
 * 抛错的帧永远不会提交，绘制信号也就永远不会出现。只等绘制的话，每张坏帧都要
 * 耗满宿主超时，画布上留下的是「无预览 / 正在截图…」而不是「构建失败」。同样要求
 * 切帧已经发生，避免把上一帧迟到的失败当成这一帧的。
 */
export const FRAME_BUILD_FAILED_EXPRESSION = `(function () {
	var failed = window.__astraviaDesignBuildFailed;
	if (typeof failed !== "string") return false;
	if (window.__astraviaDesignNavFrom === null) return false;
	if (window.__astraviaDesignNavFrom && ${HISTORY_KEY_EXPRESSION} === window.__astraviaDesignNavFrom) return false;
	return failed === ${SHOWN_FRAME_EXPRESSION};
})()`;

/** 截图就绪：帧画完（或已确定构建失败），且图片都已解码。 */
export const FRAME_READY_EXPRESSION = `((${FRAME_PAINTED_EXPRESSION}) || (${FRAME_BUILD_FAILED_EXPRESSION})) && Array.from(document.querySelectorAll("img")).every((img) => img.complete)`;

/**
 * 页面里切到目标帧的语句片段（供切帧与分块翻页脚本共用，调用处需先定义变量 `ID`）。
 * 记下出发时的历史 key，让 {@link FRAME_PAINTED_EXPRESSION} 能认出切帧是否已经发生。
 *
 * 这里是注入页面执行的源码字符串，取不到插件里的常量；`astraviaDesign: true` 必须与
 * `engine/src/bridge-protocol.ts` 的 `BRIDGE_MARKER` 一致（`test/bridge-protocol.test.ts` 盯着它）。
 */
export const NAVIGATE_TO_FRAME_STATEMENTS = `window.__astraviaDesignPainted = null;
	window.__astraviaDesignBuildFailed = null;
	window.__astraviaDesignNavFrom = ${HISTORY_KEY_EXPRESSION};
	window.postMessage({ astraviaDesign: true, type: "show-frame", id: ID }, "*");`;

/** 地址栏已经显示目标帧（页面表达式，调用处需先定义变量 `ID`）。 */
export const SHOWING_FRAME_EXPRESSION = `${SHOWN_FRAME_EXPRESSION} === ID`;

/**
 * 等引擎路由落定的上限。只为兜住没有 `__astraviaDesignBooted` 标记的旧引擎：到点照旧切帧，
 * 退回原来的行为，而不是把整次截图耗到宿主超时。
 */
const ENGINE_BOOT_WAIT_MS = 3_000;

/**
 * 把切帧语句推迟到引擎路由落定之后（标记由 engine/src/main.tsx 的 EngineBooted 写入）。
 *
 * 新开的离屏窗口里，宿主在 load 后立刻执行准备脚本，引擎这时多半还没渲染；没有
 * index.tsx 的设计稿，首页随后会重定向到第一帧。切帧导航抢在前面发出就会被这次
 * 重定向盖掉，而地址、历史 key、绘制标记三者都对得上，就绪判断照样放行——位图于是
 * 截成了第一帧。
 *
 * 等待期间把 `__astraviaDesignNavFrom` 置为 null，{@link FRAME_PAINTED_EXPRESSION} 一律不放行：
 * 启动时第一帧写下的绘制标记不能被宿主或分块脚本里并行的轮询当成就绪。
 * 每次准备脚本带一个令牌，上一轮超时遗留的等待在路由落定时不再动手，免得两次切帧交错。
 *
 * `body` 运行在函数里，可以用 `return` 提前结束；路由已经落定时它同步执行。
 */
export function afterEngineBoot(body: string): string {
	return `var TOKEN = {};
	window.__astraviaDesignPrepareToken = TOKEN;
	window.__astraviaDesignNavFrom = null;
	var BOOT_DEADLINE = Date.now() + ${ENGINE_BOOT_WAIT_MS};
	(function run() {
		if (window.__astraviaDesignPrepareToken !== TOKEN) return;
		if (window.__astraviaDesignBooted !== true && Date.now() < BOOT_DEADLINE) {
			setTimeout(run, 20);
			return;
		}
		${body}
	})();`;
}

/**
 * 复用离屏窗口前先清掉上一帧的完成标记，再等这一帧重新画出来。
 *
 * 不清的话连续截同一个 frame 时 readyExpression 会立刻命中旧值，截图可能发生在本轮
 * React 更新、字体绘制或视口改尺寸后的重排之前，让「刚改完又截了一张」拿到旧画面。
 *
 * 但清完之后谁来写回，要看地址栏此刻显示的是不是这一帧：
 * - 别的帧：发 show-frame，引擎切路由、提交后由 FramePainted 写回；
 * - 已经是这一帧：切到同一路径时路由元素引用不变，React 直接跳过渲染，FramePainted
 *   不会再跑——只清不写就是死等，只能耗满宿主超时、销毁窗口、重开整页才截得到。
 *   完整内容截图每帧都要连着截同一帧两次（先量高度再按内容高度截），曾因此每帧
 *   白等一整个超时。这时脚本照 FramePainted 的顺序（一帧 → 字体 → 一帧）自己写回。
 *
 * 判断看地址而不看标记：标记可能刚被上一次（超时的）截图清空，看标记会再走进死等。
 */
export function framePrepareScript(frameId: string): string {
	const id = JSON.stringify(frameId);
	return `(() => {
	var ID = ${id};
	${afterEngineBoot(`if (${SHOWING_FRAME_EXPRESSION}) {
		window.__astraviaDesignPainted = null;
		window.__astraviaDesignNavFrom = "";
		requestAnimationFrame(function () {
			document.fonts.ready.then(function () {
				requestAnimationFrame(function () {
					if (window.__astraviaDesignPainted === null) window.__astraviaDesignPainted = ID;
				});
			});
		});
		return;
	}
	${NAVIGATE_TO_FRAME_STATEMENTS}`)}
})()`;
}

/** localhost 预览进程已经不在；与页面构建失败、截图超时等可恢复的单帧错误区分。 */
export function isOffscreenServerUnavailable(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error);
	return message.includes("ERR_CONNECTION_REFUSED") || message.includes("ECONNREFUSED");
}

export async function captureFrameOffscreen(request: OffscreenRasterRequest): Promise<OffscreenRasterResult> {
	const capture = getPluginCtx().capture;
	if (!capture) throw new Error("offscreen capture unavailable");
	const result = await capture.offscreen({
		// 恒定加载根路径，切帧走 show-frame 消息（bridge 的既有协议）：url 不变
		// 才能命中宿主的窗口复用，免掉每帧一次整页加载。只有存储快照变了地址才变。
		url: offscreenEngineUrl(request.port),
		width: request.width,
		height: request.height,
		sessionKey: sessionKeyOf(request.port, request.slot ?? null),
		prepareScript: framePrepareScript(request.frameId),
		// __astraviaDesignPainted 由引擎在「chunk 到齐 + 字体就绪 + 绘制过一帧」后写入
		// （见 engine/src/main.tsx 的 FramePainted）；图片解码另等 complete。
		readyExpression: FRAME_READY_EXPRESSION,
		settleMs: 300,
		...(request.probeLayout === true ? { probeScript: LAYOUT_PROBE_SCRIPT } : {}),
		timeoutMs: 20_000,
		format: request.format ?? "jpeg",
		quality: request.quality,
		...(request.pixelRatio === undefined ? {} : { pixelRatio: request.pixelRatio }),
	});
	return { dataUrl: result.dataUrl, probe: result.probe };
}

/**
 * 释放引擎对应的全部离屏窗口（切设计文档 / 强制刷新时；下次截图会重新加载页面）。
 * 池里每个槽位都是独立会话，漏掉任何一个都会让那一格继续拿旧页面出图。
 */
export function releaseOffscreenRasterSession(port: number): void {
	try {
		const capture = getPluginCtx().capture;
		if (!capture) return;
		for (let slot = 0; slot < OFFSCREEN_RASTER_SLOTS; slot += 1) {
			void capture.releaseOffscreen(sessionKeyOf(port, slot));
		}
		void capture.releaseOffscreen(sessionKeyOf(port, null));
	} catch {
		// ctx 未就绪或宿主不支持：无窗口可释放。
	}
}
