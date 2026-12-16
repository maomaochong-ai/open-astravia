import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { BrowserWindow, type NativeImage, nativeImage, screen } from "electron";
import type {
	InstalledPlugin,
	PluginOffscreenCaptureOptions,
	PluginOffscreenCaptureResult,
} from "../../preload/api-types/plugins.js";
import { getAppLogger } from "../logger.js";
import { listPlugins } from "./plugin-catalog.js";
import { encodeOpaqueBgraToPng } from "./png-encode.js";
import { PngEncodeWorkerClient } from "./png-encode-worker-client.js";

const captureLog = getAppLogger("plugin");

const DEFAULT_TIMEOUT_MS = 20_000;
const MAX_TIMEOUT_MS = 60_000;
const MAX_SETTLE_MS = 5_000;
const MAX_VIEWPORT_PX = 4_096;
/** `pixelRatio` 的上限：再高只是更大的位图，看不出更锐。 */
const MAX_PIXEL_RATIO = 4;
/**
 * 页面缩放的下限，即 Chromium 允许的最小缩放。再低会被它悄悄抬回 0.25，而窗口已按
 * 更低的倍数缩小，页面看到的 CSS 视口就比请求的小（实测 0.2 时 1440 宽只排出 1152）。
 */
const MIN_PAGE_ZOOM = 0.25;
/** 就绪表达式的轮询间隔。 */
const READY_POLL_MS = 100;
/** 出图后那次可选度量的独立预算。 */
const PROBE_TIMEOUT_MS = 2_000;
/** 闲置窗口的回收时限：位图队列是突发的，截完一批就没了，不值得常驻一个 renderer。 */
const IDLE_TTL_MS = 30_000;
/** 每插件的并存会话上限，防泄漏（一个会话最多两个隐藏 renderer 进程：当前窗口和停着的那个）。 */
const MAX_SESSIONS_PER_PLUGIN = 4;

interface CaptureSession {
	pluginId: string;
	sessionKey: string;
	/** 窗口所在的会话分区，换窗口时沿用（见 {@link switchWindow}）。 */
	partition: string;
	window: BrowserWindow;
	/** 当前生效的页面缩放（`pixelRatio` 换算出的倍数，见 {@link pageZoomFor}）。 */
	zoom: number;
	/** 上次成功加载的地址；相同则跳过重新导航（SPA 复用的关键）。 */
	loadedUrl: string | null;
	/** 串行链：同一会话内的请求排队执行，互不交错。 */
	chain: Promise<unknown>;
	idleTimer: NodeJS.Timeout | null;
	/** 换倍率时退下来的窗口（见 {@link switchWindow}）；一次性会话没有。 */
	parked: ParkedWindow | null;
}

interface ParkedWindow {
	window: BrowserWindow;
	/** 它出图时用的页面缩放：只在再要这个缩放时才把它换回来。 */
	zoom: number;
}

const sessions = new Map<string, CaptureSession>();

/**
 * PNG 编码交给工作线程。toPNG 在浏览器 UI 线程上同步做过滤和压缩，2880×1800 一张
 * 就卡住 300–900ms，期间所有窗口的输入都在排队；挪走后 UI 线程只剩 toBitmap 那次拷贝。
 * 线程和截图窗口一样闲置 IDLE_TTL_MS 后回收。
 */
const pngEncoder = new PngEncodeWorkerClient(
	() => new Worker(join(dirname(fileURLToPath(import.meta.url)), "png-encode-worker.js")),
	IDLE_TTL_MS,
);
let pngFallbackLogged = false;

/**
 * toBitmap 的通道顺序跟平台的 Skia 原生格式走，macOS 实测是 BGRA，其余平台没有逐一验证。
 * 不靠假设：把一颗按 BGRA 写的纯红像素编码成 PNG，再让 Electron 解回位图，字节原样回来
 * 才说明编码器读的顺序与 toBitmap 给的一致。不一致就不走编码线程，红蓝对调的图比卡
 * 一下更糟。
 */
let bitmapIsBgra: boolean | null = null;
function assertBitmapIsBgra(): void {
	if (bitmapIsBgra === null) {
		const back = nativeImage.createFromBuffer(encodeOpaqueBgraToPng(Uint8Array.of(0, 0, 255, 255), 1, 1)).toBitmap();
		bitmapIsBgra = back[0] === 0 && back[2] === 255;
	}
	if (!bitmapIsBgra) throw new Error("NativeImage bitmap is not BGRA on this platform");
}

async function encodePngBase64(image: NativeImage): Promise<string> {
	const { width, height } = image.getSize();
	try {
		assertBitmapIsBgra();
		return await pngEncoder.encode(image.toBitmap(), width, height);
	} catch (error) {
		// 线程起不来或中途崩了，这一张退回同步编码：卡一下 UI，但图照样交付。
		// 只记第一次，线程文件缺失时每张都会走到这里。
		if (!pngFallbackLogged) {
			pngFallbackLogged = true;
			captureLog.warn("offscreen capture png worker failed, encoding on UI thread", {
				reason: error instanceof Error ? error.message : String(error),
			});
		}
		return image.toPNG().toString("base64");
	}
}

function sessionId(pluginId: string, sessionKey: string): string {
	return `${pluginId}\u0000${sessionKey}`;
}

function hasGrantedPermission(plugin: InstalledPlugin, permission: "capture.offscreen"): boolean {
	return plugin.permissions.includes(permission) && plugin.grantedPermissions.includes(permission);
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
	if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
	return Math.min(Math.max(Math.floor(value), min), max);
}

function sanitizeUrl(value: unknown): string {
	if (typeof value !== "string") throw new Error("Capture url must be a string");
	let parsed: URL;
	try {
		parsed = new URL(value);
	} catch {
		throw new Error(`Invalid capture url: ${value}`);
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		throw new Error(`Capture url must be http(s): ${value}`);
	}
	return parsed.toString();
}

function optionalScript(value: unknown, label: string): string | null {
	if (value === undefined || value === null) return null;
	if (typeof value !== "string") throw new Error(`${label} must be a string`);
	return value.trim().length > 0 ? value : null;
}

/**
 * 截图窗口的会话分区：每个窗口键一个**内存**分区。
 *
 * `pixelRatio` 靠页面缩放实现，而 Chromium 的缩放按「分区 + 主机」记：同一分区里
 * 同源的窗口共用一个缩放值。位图队列的几个窗口和交付物窗口开的是同一个引擎地址，
 * 共用分区的话，一张 4 倍的导出会让正在截的位图跟着放大、布局宽度缩成四分之一。
 * 按会话键分开后缩放互不串扰；同一个键的窗口被回收重建时还落回同一个分区，HTTP
 * 缓存不丢。不带 `persist:` 前缀，缩放与缓存都不落盘。
 */
function partitionOf(pluginId: string, sessionKey: string | null): string {
	return `offscreen-capture:${encodeURIComponent(pluginId)}:${sessionKey === null ? "one-shot" : encodeURIComponent(sessionKey)}`;
}

function createCaptureWindow(width: number, height: number, partition: string): BrowserWindow {
	const win = createHiddenWindow(width, height, partition);
	// 隐藏 renderer 崩了以后窗口对象还活着，但它上面的一切求值都不会再有回音。
	// 立刻销毁，免得后续请求复用一具尸体、白等满一个 timeoutMs。
	win.webContents.on("render-process-gone", (_event, details) => {
		captureLog.warn("offscreen capture renderer gone", { reason: details.reason });
		if (!win.isDestroyed()) win.destroy();
	});
	return win;
}

const INERT_DOCUMENT_SCRIPT = "document.documentElement.inert = true";

function createHiddenWindow(width: number, height: number, partition: string): BrowserWindow {
	const win = new BrowserWindow({
		show: false,
		frame: false,
		width,
		height,
		useContentSize: true,
		webPreferences: {
			sandbox: true,
			partition,
			contextIsolation: true,
			nodeIntegration: false,
			// 离屏合成：窗口从不上屏，capturePage 读的是合成器输出。
			offscreen: true,
			// 不上屏的窗口默认会被降频，rAF 驱动的「渲染完成」信号会等不到。
			backgroundThrottling: false,
		},
	});
	// 离屏窗口默认按 60fps 在主进程里做整窗软件光栅化并投递 paint 帧，而这里没人消费
	// paint：页面上只要有一个动画，几个常驻会话就能把主进程吃满。capturePage 直接向
	// 合成器要当前帧，rAF 也照常跑，停绘不影响出图与就绪判定。
	win.webContents.stopPainting();
	// 离屏窗口没有人能感知，可系统一旦开了无障碍（读屏、窗口管理器、远程桌面都会触发），
	// Chromium 照样给它的页面建无障碍树，每次切帧、每次重载都把整棵树发到浏览器 UI 线程
	// 上处理：实测一次约 80ms，Agent 连续改稿时每 10 秒合计 1–6 秒，所有窗口的输入跟着卡。
	// inert 的文档不进无障碍树，排版与绘制不受影响。每次文档就绪都要重设：页面自己整页
	// 重载（HMR）后属性就没了。
	win.webContents.on("dom-ready", () => {
		if (win.isDestroyed()) return;
		void win.webContents.executeJavaScript(INERT_DOCUMENT_SCRIPT).catch(() => undefined);
	});
	return win;
}

function destroySession(session: CaptureSession): void {
	if (session.idleTimer) clearTimeout(session.idleTimer);
	// 只摘自己：窗口崩溃后同一个键已经换了新会话时，旧会话迟到的超时不能把新会话的登记删掉。
	const id = sessionId(session.pluginId, session.sessionKey);
	if (sessions.get(id) === session) sessions.delete(id);
	if (!session.window.isDestroyed()) session.window.destroy();
	if (session.parked && !session.parked.window.isDestroyed()) session.parked.window.destroy();
	session.parked = null;
}

function applyZoom(session: CaptureSession, zoom: number): void {
	session.window.webContents.setZoomFactor(zoom);
	session.zoom = zoom;
}

/** exact 模式按取整后的窗口宽反推缩放，每个宽度差一点零头（见 performCapture），不算换了缩放。 */
const SAME_ZOOM_TOLERANCE = 0.05;

function zoomChanged(current: number, next: number): boolean {
	return Number.isFinite(current) && Math.abs(next / current - 1) > SAME_ZOOM_TOLERANCE;
}

/** 停着的窗口显示的页面，见 {@link switchWindow}。 */
const PARKED_URL = "about:blank";
/** 清空页面的时限：渲染进程不响应的窗口不值得留。 */
const PARK_TIMEOUT_MS = 2_000;

/**
 * 换过页面缩放的窗口不再出图，换一个：会话里停着同一缩放的窗口就用回它，没有才新建。
 *
 * 实测：同一个窗口先按 1 倍、再按 2 倍截同一页，第二张里 24px 的文字比新窗口直接按 2 倍
 * 截的窄约 3%（换成了更紧的一套字形），足以让折行与在屏的活体对不上；换窗口后两者一致。
 * 推测是 Chromium 的字体缓存按缩放后的字号记，而系统字体的字距与光学尺寸取决于缩放前的
 * 字号：两种缩放下字号相撞，就拿到上一种缩放留下的字形。新窗口带来新的渲染进程，代价是
 * 重新加载一次页面，所以常换倍率的调用方应把同倍率的请求排在同一个会话键上。
 * 新页面的缩放在它提交时就定好（见 performCapture），不会先按旧缩放排一遍。
 *
 * 退下来的窗口不销毁，清空页面后停在会话里。销毁离屏窗口要同步销毁它的合成器，浏览器主线程
 * 得等 GPU 线程应答：Agent 忙着出图时实测一次 64ms，随后回收 WebContents 再来 33ms，期间
 * 所有窗口收不到输入。在 1 倍和 2 倍之间来回的会话（长图按 1 倍、普通截图按 2 倍）每换一次
 * 就卡这么一下。停着的窗口随会话一起回收（闲置半分钟、画布关闭、截图超时），或在来了第三种
 * 缩放时让位销毁，不再是每换一次倍率就来一下；闲置回收时这个会话已经半分钟没出图，等 GPU
 * 的时间短得多（Agent 不出图时实测不到 20ms）。在三种以上缩放之间轮换的会话键得不到这个好处。
 *
 * 停之前先清空页面，而且等它清完再让接手的窗口动：页面缩放按「分区 + 域名」记，接手的窗口
 * 一定缩放，还停在同一个域上的窗口会跟着被改缩放，字形缓存就脏了，正是换窗口要避开的事；
 * 空白页也不会在后台接着跑动画、跟着热更新重渲染。它的渲染进程只按自己那个缩放排过版，
 * 所以只在再要这个缩放时用回它。清不掉页面的窗口（渲染进程不响应）直接销毁。
 */
async function switchWindow(
	session: CaptureSession,
	zoom: number,
	width: number,
	height: number,
	deadline: number,
): Promise<void> {
	const retiring = session.window;
	const retiringZoom = session.zoom;
	// 先记成没加载：下面任何一步失败，留在会话里的窗口都不能被当成还显示着原来的页面。
	session.loadedUrl = null;
	const parkDeadline = Math.min(deadline, Date.now() + PARK_TIMEOUT_MS);
	let blanked = true;
	try {
		await withDeadline(retiring.loadURL(PARKED_URL), parkDeadline, "park");
		// 页面自己正在整页重载时，加载「完成」的可能是它那一次：以地址为准。
		blanked = !retiring.isDestroyed() && retiring.webContents.getURL() === PARKED_URL;
	} catch (error) {
		// 耗尽的是请求自己的期限：不再建窗口，建了也来不及加载。按超时报出去，会话由调用方回收。
		if (error instanceof CaptureTimeoutError && parkDeadline === deadline) throw error;
		blanked = false;
	}
	// 等的这一下会话可能已被回收（插件释放、应用退出），两个窗口都销毁了：不再往下建新的，
	// 建了也没有人回收。
	if (sessions.get(sessionId(session.pluginId, session.sessionKey)) !== session) {
		throw new Error("Capture session destroyed");
	}
	const parked = session.parked;
	if (parked && !parked.window.isDestroyed() && !zoomChanged(parked.zoom, zoom)) {
		session.window = parked.window;
		// 记住它排过版的缩放：这次要是没加载成功，下一次换倍率还得照样换窗口。
		session.zoom = parked.zoom;
	} else {
		if (parked && !parked.window.isDestroyed()) parked.window.destroy();
		session.window = createCaptureWindow(width, height, session.partition);
		session.zoom = Number.NaN;
	}
	session.parked = blanked ? { window: retiring, zoom: retiringZoom } : null;
	if (!blanked && !retiring.isDestroyed()) retiring.destroy();
}

function scheduleIdleCleanup(session: CaptureSession): void {
	if (session.idleTimer) clearTimeout(session.idleTimer);
	session.idleTimer = setTimeout(() => {
		captureLog.info("offscreen capture session idle, destroying", {
			pluginId: session.pluginId,
			sessionKey: session.sessionKey,
		});
		destroySession(session);
	}, IDLE_TTL_MS);
	session.idleTimer.unref();
}

/**
 * 截图超时。单独立类是因为调用方要据此判定「这个隐藏窗口已经不可信」——
 * 参数错误之类的失败不该连累窗口复用。
 */
class CaptureTimeoutError extends Error {}

/**
 * 给一次 await 套上 wall-clock 期限。
 *
 * 离屏窗口的每一步（loadURL / executeJavaScript / capturePage）都可能**永不 settle**：
 * 隐藏 renderer 崩溃后 Electron 不会 reject 在飞的 executeJavaScript，页面主线程被
 * 用户设计稿里的死循环占住时同理。没有这一层，`timeoutMs` 只是个摆设，一次卡死会
 * 顺着「插件工具 → agent 轮次」一路挂住整个会话。
 */
function withDeadline<T>(promise: Promise<T>, deadline: number, label: string): Promise<T> {
	const remaining = deadline - Date.now();
	if (remaining <= 0) return Promise.reject(new CaptureTimeoutError(`Capture timed out before ${label}`));
	return new Promise<T>((resolve, reject) => {
		const timer = setTimeout(() => reject(new CaptureTimeoutError(`Capture timed out during ${label}`)), remaining);
		timer.unref();
		promise.then(
			(value) => {
				clearTimeout(timer);
				resolve(value);
			},
			(error: unknown) => {
				clearTimeout(timer);
				reject(error instanceof Error ? error : new Error(String(error)));
			},
		);
	});
}

async function waitForReady(win: BrowserWindow, expression: string, deadline: number): Promise<void> {
	// 包一层求值兜底：表达式抛错按「未就绪」处理，别让一次瞬时错误毁掉整次截图
	// （SPA 切路由的瞬间全局变量可能还不存在）。
	const probe = `(() => { try { return !!(${expression}); } catch { return false; } })()`;
	for (;;) {
		if (win.isDestroyed()) throw new Error("Capture window destroyed while waiting");
		const ready =
			(await withDeadline(win.webContents.executeJavaScript(probe, true), deadline, "readyExpression")) === true;
		if (ready) return;
		if (Date.now() > deadline) throw new CaptureTimeoutError("Capture timed out waiting for readyExpression");
		await new Promise((resolveWait) => setTimeout(resolveWait, READY_POLL_MS));
	}
}

/**
 * 在截图的同一时刻取一次页面度量。
 *
 * 求值一律不抛：探针是搭车的附加信息，让它有能力毁掉一张本来截得好好的图是本末倒置。
 * 结果走 JSON 往返，既是 IPC 的要求，也顺带挡掉 DOM 节点这类带不回来的东西。
 */
async function runProbe(win: BrowserWindow, expression: string): Promise<unknown> {
	const wrapped = `(() => { try { return JSON.stringify((() => (${expression}))()) ?? null; } catch { return null; } })()`;
	try {
		// 探针跑在出图之后，用自己的小额预算：主预算可能已经花光，但一次求值卡住
		// 同样不能永久挂着（附加信息不该有能力挂死调用方）。
		const raw = await withDeadline(
			win.webContents.executeJavaScript(wrapped, true),
			Date.now() + PROBE_TIMEOUT_MS,
			"probeScript",
		);
		if (typeof raw !== "string") return undefined;
		return JSON.parse(raw) as unknown;
	} catch (error) {
		captureLog.info("offscreen capture probe failed", {
			reason: error instanceof Error ? error.message : String(error),
		});
		return undefined;
	}
}

/**
 * 把调用方要的设备像素比换算成页面缩放倍数。
 *
 * 离屏窗口按显示器缩放出图（Retina 为 2）；要更高就把窗口放大 zoom 倍、页面缩放
 * 同样的倍数，页面看到的 CSS 视口不变（布局、媒体查询、vw 都与 1 倍一致），位图的
 * 物理像素却多了 zoom 倍。设备仿真的 deviceScaleFactor 只改 devicePixelRatio，
 * capturePage 出的位图尺寸不变，所以不用它。
 *
 * 默认只放大不缩小：显示器本身已够的直接按 1。`exact` 时也往下缩，给只要缩略图的
 * 调用方省掉大位图在浏览器 UI 线程上的同步编码（2880×1800 的 JPEG 约 27ms，720×450
 * 不到 6ms）；下限 MIN_PAGE_ZOOM。缩小后经典滚动条仍占同样的窗口像素，折成 CSS 像素
 * 就更宽（0.25 时 15px 变 60px），要精确 CSS 宽度的页面得自己隐藏滚动条。
 *
 * 窗口边长受 MAX_VIEWPORT_PX 约束（超了 GPU 进程会崩），放不下就降到放得下为止。
 *
 * 显示器缩放不是整数（Windows 的 125%、150%）时，`exact` 一律按显示器自己的倍率出图：
 * 边框宽度按设备像素取整，1.5 倍下 1px 边框是 1 个设备像素 = 0.67 CSS px，而 1 倍、2 倍下
 * 都是整 1 CSS px。实测 1.5 倍屏上按 1 倍、2 倍截的图，一列带 1px 分隔线的长列表到底部
 * 与在屏内容差出好几像素；只有同一个倍率排出的版面才对得上。整数缩放的屏没有这个问题
 * （1 倍与 2 倍下 1px 都是整 CSS 像素）。
 */
function pageZoomFor(pixelRatio: unknown, exact: boolean, width: number, height: number): number {
	if (typeof pixelRatio !== "number" || !Number.isFinite(pixelRatio) || pixelRatio <= 0) return 1;
	const native = screen.getPrimaryDisplay().scaleFactor || 1;
	const fractionalDisplay = Math.abs(native - Math.round(native)) > 0.01;
	const wanted = exact && fractionalDisplay ? 1 : Math.min(pixelRatio, MAX_PIXEL_RATIO) / native;
	const fits = Math.min(MAX_VIEWPORT_PX / width, MAX_VIEWPORT_PX / height);
	return Math.max(exact ? MIN_PAGE_ZOOM : 1, Math.min(wanted, fits));
}

/** exact 模式的窗口宽：取整后反推的缩放不得跌破 {@link MIN_PAGE_ZOOM}，跌破就多给 1px。 */
function snappedWindowWidth(width: number, zoom: number): number {
	const rounded = Math.max(1, Math.round(width * zoom));
	return rounded / width < MIN_PAGE_ZOOM ? rounded + 1 : rounded;
}

async function performCapture(
	session: CaptureSession,
	options: PluginOffscreenCaptureOptions,
): Promise<PluginOffscreenCaptureResult> {
	if (session.window.isDestroyed()) throw new Error("Capture window destroyed");
	const width = clampInt(options.width, 1, MAX_VIEWPORT_PX, 0);
	const height = clampInt(options.height, 1, MAX_VIEWPORT_PX, 0);
	if (width === 0 || height === 0) throw new Error("Capture width/height must be positive numbers");
	const url = sanitizeUrl(options.url);
	const prepareScript = optionalScript(options.prepareScript, "prepareScript");
	const readyExpression = optionalScript(options.readyExpression, "readyExpression");
	const probeScript = optionalScript(options.probeScript, "probeScript");
	const settleMs = clampInt(options.settleMs, 0, MAX_SETTLE_MS, 0);
	const timeoutMs = clampInt(options.timeoutMs, 1, MAX_TIMEOUT_MS, DEFAULT_TIMEOUT_MS);
	const deadline = Date.now() + timeoutMs;

	const exact = options.exactPixelRatio === true;
	const wantedZoom = pageZoomFor(options.pixelRatio, exact, width, height);
	const windowWidth = exact ? snappedWindowWidth(width, wantedZoom) : Math.max(1, Math.round(width * wantedZoom));
	// exact 下的缩放常常不是整数倍，窗口却只能是整像素：390 宽按 0.25 缩是 97.5px，取整成
	// 98 后页面会按 392 宽排版，与高倍率那张图的折行对不上。所以按取整后的窗口宽反推缩放，
	// 页面看到的 CSS 宽度恰好是请求值；高度取整剩下的零头留在视口里，不影响排版。
	const zoom = exact ? windowWidth / width : wantedZoom;
	const windowHeight = Math.min(MAX_VIEWPORT_PX, Math.max(1, Math.round(height * zoom)));
	if (zoomChanged(session.zoom, zoom)) await switchWindow(session, zoom, windowWidth, windowHeight, deadline);
	const win = session.window;
	const [currentWidth, currentHeight] = win.getContentSize();
	if (currentWidth !== windowWidth || currentHeight !== windowHeight) {
		win.setContentSize(windowWidth, windowHeight);
	}
	if (session.loadedUrl !== url) {
		// 加载失败要把 loadedUrl 清掉：下一次请求必须重试导航，而不是把坏页面当已加载。
		session.loadedUrl = null;
		// 页面一提交就定缩放，赶在它的脚本排版之前。新窗口起步用的是分区里上次记的缩放
		// （新分区是 1）：等加载完再改，页面就先按旧缩放排过一遍，正是 switchWindow 要
		// 避开的情形。
		const zoomAtCommit = (): void => applyZoom(session, zoom);
		win.webContents.once("did-navigate", zoomAtCommit);
		try {
			await withDeadline(win.loadURL(url), deadline, "loadURL");
		} finally {
			if (!win.isDestroyed()) win.webContents.removeListener("did-navigate", zoomAtCommit);
		}
		session.loadedUrl = url;
	}
	// 在切帧脚本之前定缩放：脚本会清掉「画完了」标记，就绪判定等的是缩放后重排出的那一帧。
	if (session.zoom !== zoom) applyZoom(session, zoom);
	if (prepareScript !== null) {
		await withDeadline(win.webContents.executeJavaScript(prepareScript, true), deadline, "prepareScript");
	}
	if (readyExpression !== null) {
		await waitForReady(win, readyExpression, deadline);
	}
	if (settleMs > 0) {
		await new Promise((resolveSettle) => setTimeout(resolveSettle, settleMs));
	}
	if (win.isDestroyed()) throw new Error("Capture window destroyed");
	const image = await withDeadline(win.webContents.capturePage(), deadline, "capturePage");
	// 位图先到手再跑探针：页面此刻已经静置，两者看到的是同一帧，而这个顺序保证一次
	// 慢或失败的求值最多让 probe 缺席，不会连累已经截好的图。
	const probe = probeScript === null ? undefined : await runProbe(win, probeScript);
	const size = image.getSize();
	const scaleFactor = size.width / width;
	const quality = typeof options.quality === "number" ? Math.round(options.quality * 100) : 92;
	const dataUrl =
		options.format === "png"
			? `data:image/png;base64,${await encodePngBase64(image)}`
			: `data:image/jpeg;base64,${image.toJPEG(Math.min(Math.max(quality, 1), 100)).toString("base64")}`;
	return probe === undefined ? { dataUrl, scaleFactor } : { dataUrl, scaleFactor, probe };
}

/**
 * 插件离屏截图（真实渲染管线，见 plugin-sdk 的 PluginCaptureApi）。
 * 权威门禁（渲染端软门之后的第二道）：插件存在、启用、持有 `capture.offscreen`。
 * 同 sessionKey 的请求串行复用同一个隐藏窗口；无 sessionKey 则一次一窗、用完即毁。
 */
export async function capturePluginOffscreen(
	pluginId: string,
	options: PluginOffscreenCaptureOptions | undefined,
): Promise<PluginOffscreenCaptureResult> {
	if (typeof pluginId !== "string" || pluginId.trim().length === 0) {
		throw new Error("Invalid plugin id");
	}
	if (options === undefined || options === null || typeof options !== "object") {
		throw new Error("Capture options are required");
	}
	const plugin = listPlugins().find((candidate) => candidate.id === pluginId);
	if (!plugin) throw new Error(`Plugin not found: ${pluginId}`);
	if (!plugin.enabled) throw new Error(`Plugin disabled: ${pluginId}`);
	if (!hasGrantedPermission(plugin, "capture.offscreen")) {
		throw new Error("Plugin permission denied: capture.offscreen");
	}

	const sessionKey =
		typeof options.sessionKey === "string" && options.sessionKey.length > 0 ? options.sessionKey : null;
	if (sessionKey === null) {
		const width = clampInt(options.width, 1, MAX_VIEWPORT_PX, 0);
		const height = clampInt(options.height, 1, MAX_VIEWPORT_PX, 0);
		if (width === 0 || height === 0) throw new Error("Capture width/height must be positive numbers");
		const partition = partitionOf(pluginId, null);
		const win = createCaptureWindow(width, height, partition);
		const oneShot: CaptureSession = {
			pluginId,
			sessionKey: "",
			partition,
			window: win,
			zoom: Number.NaN,
			loadedUrl: null,
			chain: Promise.resolve(),
			idleTimer: null,
			parked: null,
		};
		try {
			return await performCapture(oneShot, options);
		} finally {
			if (!win.isDestroyed()) win.destroy();
		}
	}

	const id = sessionId(pluginId, sessionKey);
	let session = sessions.get(id);
	if (!session || session.window.isDestroyed()) {
		// 窗口没了（渲染进程崩溃）的会话整个回收：它可能还停着一个窗口。
		if (session) destroySession(session);
		const alive = [...sessions.values()].filter((candidate) => candidate.pluginId === pluginId);
		if (alive.length >= MAX_SESSIONS_PER_PLUGIN) {
			throw new Error(`Too many capture sessions for plugin ${pluginId} (max ${MAX_SESSIONS_PER_PLUGIN})`);
		}
		const partition = partitionOf(pluginId, sessionKey);
		session = {
			pluginId,
			sessionKey,
			partition,
			window: createCaptureWindow(
				clampInt(options.width, 1, MAX_VIEWPORT_PX, 390),
				clampInt(options.height, 1, MAX_VIEWPORT_PX, 844),
				partition,
			),
			zoom: Number.NaN,
			loadedUrl: null,
			chain: Promise.resolve(),
			idleTimer: null,
			parked: null,
		};
		sessions.set(id, session);
	}
	if (session.idleTimer) clearTimeout(session.idleTimer);

	const stable = session;
	const run = async (): Promise<PluginOffscreenCaptureResult> => {
		try {
			return await performCapture(stable, options);
		} catch (error) {
			// 超时说明这个隐藏窗口（或它的 renderer）已经不响应了：留着它，串行链上
			// 后面每一次截图都会先耗满自己的预算再失败，画布位图队列与 astravia_design_screenshot
			// 会一直卡在同一堵墙上。直接销毁，下一次请求换一个干净窗口重来。
			if (error instanceof CaptureTimeoutError) {
				captureLog.warn("offscreen capture timed out, destroying session", {
					pluginId: stable.pluginId,
					sessionKey: stable.sessionKey,
					reason: error.message,
				});
				destroySession(stable);
			}
			throw error;
		}
	};
	const next = stable.chain.then(run, run);
	stable.chain = next.catch(() => undefined);
	try {
		return await next;
	} finally {
		// 窗口中途没了（渲染进程崩溃）也照排：会话里可能还停着一个窗口，得有人回收。
		if (sessions.get(id) === stable) scheduleIdleCleanup(stable);
	}
}

/** 幂等释放一个会话窗口（插件主动调用，或画布切换设计文档时）。 */
export function releasePluginOffscreenSession(pluginId: string, sessionKey: string): void {
	if (typeof pluginId !== "string" || typeof sessionKey !== "string") return;
	const session = sessions.get(sessionId(pluginId, sessionKey));
	if (session) destroySession(session);
}

/** 回收一个插件的全部离屏窗口（卸载 / 禁用 / 重载）。 */
export function destroyOffscreenSessionsForPlugin(pluginId: string): void {
	for (const session of [...sessions.values()]) {
		if (session.pluginId === pluginId) destroySession(session);
	}
}

/** 回收全部离屏窗口（应用退出 / IPC teardown）。 */
export function destroyAllOffscreenSessions(): void {
	for (const session of [...sessions.values()]) destroySession(session);
	pngEncoder.dispose();
}
