import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { BridgeHub } from "./bridge-client";
import { getFrameError } from "./design-runtime";
import {
	captureFrameOffscreen,
	isOffscreenServerUnavailable,
	OFFSCREEN_RASTER_SLOTS,
	offscreenRasterSupported,
	releaseOffscreenRasterSession,
} from "./offscreen-raster";
import { loadRasters, pruneRasters, saveRaster } from "./raster-cache";

/**
 * 空闲帧位图化 + 挂载节流。
 *
 * 画布上每个 frame 都是一个活的跨源 iframe，等于 N 套完整渲染树同时参与合成、
 * 还都套在画布的 scale 变换下。frame 一多，Chromium 的 tile 显存就不够用
 * （主进程日志里的 `tile memory limits exceeded, some content may not draw`），
 * 画不出来的部分被直接丢弃——这就是那种整窗口的撕裂闪烁。
 *
 * 两件事一起做：
 * 1. frame 渲染完成后截一张图，之后卸掉 iframe、改用位图显示。选中它、进入
 *    检查态、或它的代码变了时再换回活体。
 * 2. 启动时不一次性把所有 iframe 挂上去：同时活着的最多 MOUNT_WINDOW 个，
 *    截完一个放行下一个。否则「全部活着」的那几秒照样撑爆 tile 显存。
 */

/** 渲染信号到实际截图之间的静置时间：等字体、图片、布局都落定。 */
const SETTLE_MS = 450;
/**
 * 位图按设备像素比截。
 *
 * 曾经写死 1 倍，理由是「原尺寸位图在 100% 缩放下就是 1:1」——这漏掉了
 * devicePixelRatio：Retina 上 100% 缩放已经是 2 倍放大，画布再放大更糊，而旁边
 * 活体 iframe 是矢量渲染怎么放大都锐利，两态一对比就非常刺眼。
 *
 * 当初降到 1 倍是为了压内存（png dataUrl 一张好几 MB）。现在位图改用 jpeg 编码，
 * 同样像素数下字符串小一个量级，再配合下面的字节预算，2 倍的成本已经付得起。
 */
const RASTER_PIXEL_RATIO = Math.min(window.devicePixelRatio || 1, 2);
/** 画布位图的编码质量：肉眼看不出与 png 的差别，体积却只有零头。 */
const RASTER_JPEG_QUALITY = 0.92;
/**
 * 所有位图 dataUrl 的字符串总量上限。jpeg 下一张 390×844@2x 大约几百 KB，正常
 * 规模的设计稿远远够用；这只是防「几十上百帧」把内存吃穿的安全阀。触发淘汰后，
 * 被淘汰的 frame 会重新进入挂载窗口重截——真到那一步，反复重截就是它的代价。
 */
const RASTER_BUDGET_BYTES = 64 * 1024 * 1024;
/** 同时允许活体渲染的 frame 数上限。 */
const MOUNT_WINDOW = 2;
/**
 * 离屏路径的并发截图数。
 *
 * 队列串行时，二十帧的设计稿冷启动要一张接一张地「切帧 → 等就绪 → 静置 → 编码」，
 * 排在后面的十几帧全程显示启动占位——这就是「每个 frame 都载入得很慢」。离屏窗口
 * 不占画布渲染进程，并行的成本是宿主侧多开隐藏 renderer。
 *
 * 上限 3 不是随手取的：宿主对同一插件最多允许 4 个离屏会话
 * （offscreen-capture-service 的 MAX_SESSIONS_PER_PLUGIN），留一个给交付物截图
 * （astravia_design_screenshot / 导出走 tools.ts 的同一套 API），否则那条路会直接报
 * 「Too many capture sessions」。
 */
const OFFSCREEN_CONCURRENCY = 3;

interface FrameRasterOptions {
	bridge: BridgeHub;
	/** 位图缓存的归属键（设计文档路径），见 raster-cache.ts。 */
	cacheKey: string;
	/** 画布上的 frame id，按画布顺序——决定谁先挂载、先截图。 */
	frameIds: readonly string[];
	/**
	 * 当前「在操作」的那个 frame，必须保持活体：检查态的，或单独选中的一个。
	 * 多选时不算——那是在排版而不是在看内容，全转活体会把合成压力又拉回来。
	 */
	activeFrameId: string | null;
	/**
	 * 这一趟缩放/平移还在进行（见 use-viewport 的 interacting）。
	 *
	 * 为真时「已经有位图的 frame」一律降为位图显示：活体 iframe 是跨源渲染树，套在
	 * world 的 scale 底下，缩放每变一档就得连同它整棵树重新光栅化；位图是一张已经解码
	 * 好的图，缩放只是 GPU 拉伸。iframe 本身不卸（mounted 不受影响），只是收起来，所以
	 * 操作结束不用重新加载——交接照旧由 FrameView 押两帧，不会露白底。
	 */
	interacting: boolean;
	/**
	 * 宿主离屏截图所需的上下文（引擎端口 + frame 尺寸）。宿主支持时位图队列走
	 * 离屏窗口：截图不再要求 frame 挂活体 iframe，也不占画布渲染进程的主线程；
	 * 不支持（旧宿主）则整体回落 html-to-image 老路。
	 */
	offscreen: {
		port: number;
		sizeOf(frameId: string): { width: number; height: number } | null;
		/** 预览端口拒绝连接时通知上层重启引擎；同一端口最多通知一次。 */
		onUnavailable?(error: unknown): void;
	} | null;
}

export interface FrameRasterState {
	rasterOf(frameId: string): string | null;
	/** 该 frame 此刻是否需要挂上真正的 iframe。 */
	isMounted(frameId: string): boolean;
	/** 挂载之后是否显示活体（而不是位图）。截图失败的 frame 会留在活体，是安全兜底。 */
	isLive(frameId: string): boolean;
	/**
	 * 交互期临时显示位图：iframe 保持布局、只透明掉，好让从 frame 里起手的手势继续
	 * 把滚轮转发给画布。
	 */
	isParked(frameId: string): boolean;
	/**
	 * 内容变了就作废旧位图，重新排队截图。调用方（DesignCanvas）在热更新到达、
	 * 文件监听发现源码变更、以及交互改了 frame 尺寸时调用。
	 */
	invalidate(frameId: string): void;
	/**
	 * 该 frame 本次挂载后已经把内容画上屏（bridge 的 rendered 信号）。截图队列以它
	 * 为放行条件：iframe 挂上后到首帧画出来之间可能有数秒（dev server 编译、React
	 * 首渲染），这期间截到的是空白/加载态。rendered 之前一律不截。
	 */
	notifyRendered(frameId: string): void;
	/**
	 * 在 frame 保证处于活体的前提下跑一段异步逻辑（截图必须这样做：display:none
	 * 的 iframe 没有布局，截出来是空的）。结束后恢复原状态。
	 */
	runLive<T>(frameId: string, run: () => Promise<T>): Promise<T>;
	/**
	 * 画布上任何一次 html-to-image 都要经过这里排队。
	 *
	 * 后台位图队列本来就是串行的（一次只截一张），但交付物那条路（astravia_design_screenshot、
	 * 导出、复制）走的是另一个入口，两边谁也不知道谁。而 agent 的固定节奏正好让它们
	 * 撞上：写完源码 → 文件监听让这一帧变脏、进队列等重截 → 紧接着就来截图。同一个
	 * iframe 上并行跑两遍 documentElement 的克隆与编码，互相拖慢远不止一倍，30s 也
	 * 打不住——超时报的还是「capture timed out」，看不出跟并发有关。
	 */
	withCaptureLock<T>(run: () => Promise<T>): Promise<T>;
	/**
	 * 把所有 frame 重新排队重截。共享资源（theme.css、components/*）改动时用它：
	 * 位图化的 frame 会重新挂载并加载新代码，还挂着的 frame 走 HMR，不打断检查态。
	 */
	refreshAll(): void;
	/**
	 * 顶部刷新按钮：在 refreshAll 之上，额外强制每个 iframe 重新导航。
	 *
	 * 只标脏是不够的——标脏只影响挂载窗口，此刻已经挂着的 iframe（选中的那个、还在
	 * 截图队列里的那些）DOM 节点不变、src 不变，浏览器不会重新加载，文档还是旧的。
	 * 这正是「刷新按钮点了没反应」。按钮是热更新失效时的兜底出路，必须真的重载。
	 */
	reloadAll(): void;
	/**
	 * 用户在 `sourceFrameId` 里的操作改了 localStorage（切主题、改设置这类持久化状态）。
	 *
	 * 这种状态整个设计共用，不止属于那一帧：所有位图都按旧状态截的，全部重截；此刻
	 * 还挂着的其他 iframe 内存里也是旧状态（多数页面只在启动时读一次存储），重新加载
	 * 它们。来源那一帧本身就是新状态，不动它。
	 */
	storageChanged(sourceFrameId: string): void;
	/**
	 * 该 frame 的 iframe 地址上的重载计数，由 FrameView 拼进 URL 以触发重新导航。
	 * reloadAll 让所有 frame 一起变，storageChanged 只让被波及的那几个变。
	 */
	reloadNonceOf(frameId: string): number;
}

/**
 * 记下新位图，必要时按「最久没重截过」淘汰到预算内。Map 的迭代顺序就是写入顺序，
 * 拿它当近似 LRU 用；`keep` 里的（此刻挂着的、正在操作的）一律不动，淘汰它们只会
 * 立刻被重截。
 */
function withBudget(
	current: ReadonlyMap<string, string>,
	frameId: string,
	dataUrl: string,
	keep: ReadonlySet<string>,
): Map<string, string> {
	const next = new Map(current);
	// 先删再写：让这一帧回到队尾，否则老条目的位置会让它显得一直很「旧」。
	next.delete(frameId);
	next.set(frameId, dataUrl);
	let total = 0;
	for (const value of next.values()) total += value.length;
	if (total <= RASTER_BUDGET_BYTES) return next;
	for (const [id, value] of next) {
		if (total <= RASTER_BUDGET_BYTES) break;
		if (id === frameId || keep.has(id)) continue;
		next.delete(id);
		total -= value.length;
	}
	return next;
}

/**
 * 先把位图解码好再交给 React。
 *
 * 截图完成的那一刻 live 会翻成 false、iframe 收起、img 挂上——但一张还没解码的
 * img 是完全透明的，露出的是容器白底，也就是「切回位图时闪一下白」。这里提前把
 * 解码做掉（浏览器按 src 缓存解码结果），img 挂上就能直接画出来。
 * 解码失败不算错：交给 img 自己再试一次，大不了退回原来的行为。
 */
function decodeRaster(dataUrl: string): Promise<void> {
	const image = new Image();
	image.src = dataUrl;
	return image.decode().catch(() => undefined);
}

/**
 * nextPaint 的兜底时长。窗口被遮挡、最小化时 rAF 会停，而等它的截图正攥着串行锁——
 * 不兜底的话整条截图队列（导出工作台、旧宿主上的后台位图）都跟着卡死。
 */
const NEXT_PAINT_FALLBACK_MS = 1_000;

/** 等 React 提交 + 浏览器完成一次布局与绘制（rAF 停摆时最多等 NEXT_PAINT_FALLBACK_MS）。 */
function nextPaint(): Promise<void> {
	return new Promise((resolve) => {
		const fallback = setTimeout(resolve, NEXT_PAINT_FALLBACK_MS);
		requestAnimationFrame(() =>
			requestAnimationFrame(() => {
				clearTimeout(fallback);
				resolve();
			}),
		);
	});
}

export function useFrameRasters({
	bridge,
	cacheKey,
	frameIds,
	activeFrameId,
	interacting,
	offscreen,
}: FrameRasterOptions): FrameRasterState {
	/** 离屏路径是否可用。宿主能力不会中途消失，判一次即可。 */
	const offscreenProvided = offscreen !== null;
	const offscreenActive = useMemo(() => offscreenProvided && offscreenRasterSupported(), [offscreenProvided]);
	/** 尺寸回调随 manifest 变，走 ref 免得截图 effect 反复重排队。 */
	const offscreenRef = useRef(offscreen);
	offscreenRef.current = offscreen;
	/** 同一失效端口只上报一次，避免三个并发槽各触发一轮重启和相同日志。 */
	const unavailablePortRef = useRef<number | null>(null);

	// 切设计文档（端口变化）/ 画布卸载时释放离屏窗口。
	const offscreenPort = offscreen?.port ?? null;
	useEffect(() => {
		unavailablePortRef.current = null;
		if (!offscreenActive || offscreenPort === null) return;
		return () => releaseOffscreenRasterSession(offscreenPort);
	}, [offscreenActive, offscreenPort]);
	const [rasters, setRasters] = useState<ReadonlyMap<string, string>>(new Map());
	/** 等待截图的 frame：它们必须先保持活体，截完才收起。 */
	const [dirty, setDirty] = useState<ReadonlySet<string>>(new Set());
	/** 被外部强制拉回活体的 frame（截图期间）。 */
	const [forced, setForced] = useState<ReadonlySet<string>>(new Set());
	/** frameId → 截图失败原因。用于把「优化没生效」这件事摆到台面上。 */
	const [failures, setFailures] = useState<ReadonlyMap<string, string>>(new Map());
	/** 正在截图（含静置等待）的 frame → 它占用的离屏槽位。 */
	const capturingRef = useRef<Map<string, number>>(new Map());
	/** 还在静置等待、尚未真正发起截图的定时器，按 frame 存：effect 重排时只作废这些。 */
	const timersRef = useRef<Map<string, number>>(new Map());
	/**
	 * 每个 frame 的失效代数。截图从静置到编码可达数秒，期间到达的 invalidate（agent
	 * 改代码 → HMR/文件监听）必须让这张「按旧内容截的图」作废重来；否则 finally 一清
	 * 脏标记，这次变更就永远丢了——位图停在旧版本，点进 frame 才发现对不上。
	 */
	const invalidationSeqRef = useRef<Map<string, number>>(new Map());
	/** 本次挂载后已收到 rendered 信号的 frame。iframe 卸载后作废（见 mounted 同步）。 */
	const renderedRef = useRef<Set<string>>(new Set());
	/**
	 * 因为构建失败被截图队列跳过的 frame。
	 *
	 * 这条队列没有「错误已经清掉了」的输入——错误态存在 design-runtime 的模块级 store
	 * 里，不是本 hook 的依赖。恢复完全靠 frame 重新渲染时那条 rendered 把队列踢一脚，
	 * 所以 notifyRendered 的去重必须把它们放行。
	 */
	const errorSkippedRef = useRef<Set<string>>(new Set());
	/** 最近一次被单独选中的 frame，取消选中后仍然记着（见 mounted）。 */
	const lastActiveRef = useRef<string | null>(null);
	if (activeFrameId !== null) lastActiveRef.current = activeFrameId;
	const [reloadNonce, setReloadNonce] = useState(0);
	/** storageChanged 对单个 frame 的重载计数，与 reloadNonce 相加后进 URL。 */
	const [frameReloads, setFrameReloads] = useState<ReadonlyMap<string, number>>(new Map());
	const frameIdsRef = useRef(frameIds);
	frameIdsRef.current = frameIds;

	/**
	 * 冷启动：先把上一次的位图顶上，再把全部 frame 标脏让队列在后台逐个刷新。
	 *
	 * 恢复出来的位图可能是过期的——画布关着的时候 agent 照样能改代码——所以这里不是
	 * 「有缓存就不截了」，而是「先有画面，该截的一张不少」。正确性一分不让，省掉的是
	 * 那段所有 frame 一起转圈的干等。
	 *
	 * 依赖只有 cacheKey：frameIds 随视口重排，进了依赖会让缓存反复重读。切设计文档时
	 * 画布本来就整个卸载重建（CanvasTab 会先退回 preparing），所以 restoredKeyRef 主要
	 * 是防御——真出现同一实例换 key 的情况，也能把上一份的位图整个换掉而不是串图。
	 *
	 * 恢复不走 withBudget：帧数多到超预算时，第一张新位图落地就会把它收敛回去。
	 */
	const restoredKeyRef = useRef<string | null>(null);
	useEffect(() => {
		if (restoredKeyRef.current === cacheKey) return;
		restoredKeyRef.current = cacheKey;
		const ids = frameIdsRef.current;
		let cancelled = false;
		void loadRasters(cacheKey, ids).then((cached) => {
			if (cancelled) return;
			// 整个替换而不是合并：上一份设计的位图必须在这一步消失。
			setRasters(new Map(cached));
			setDirty(new Set(ids));
		});
		void pruneRasters(cacheKey, ids);
		return () => {
			cancelled = true;
		};
	}, [cacheKey]);

	/**
	 * 截图串行锁。链在一条 promise 上：拿到锁的那次跑完（无论成败）下一次才开始。
	 * 锁只保护「发 capture 到拿到结果」这一段——排队等待期间 frame 该挂着照样挂着。
	 */
	const captureLockRef = useRef<Promise<unknown>>(Promise.resolve());
	const withCaptureLock = useCallback(<T,>(run: () => Promise<T>): Promise<T> => {
		const next = captureLockRef.current.then(run, run);
		captureLockRef.current = next.catch(() => undefined);
		return next;
	}, []);

	const bumpSeq = useCallback((frameId: string): void => {
		invalidationSeqRef.current.set(frameId, (invalidationSeqRef.current.get(frameId) ?? 0) + 1);
	}, []);

	const invalidate = useCallback(
		(frameId: string): void => {
			bumpSeq(frameId);
			setDirty((current) => {
				if (current.has(frameId)) return current;
				const next = new Set(current);
				next.add(frameId);
				return next;
			});
		},
		[bumpSeq],
	);

	const notifyRendered = useCallback(
		(frameId: string): void => {
			// 这一次挂载后的**第一条** rendered 才是门禁信号。门禁存在 ref 里、不触发
			// 重渲染，所以那一条必须换掉 dirty 的引用，好让截图 effect 重跑、发现该
			// frame 现在可以截了。
			const opensGate = !renderedRef.current.has(frameId);
			// 上一轮因构建失败被跳过：这条信号正是它唯一的复活入口，不能去重掉。
			const recovered = errorSkippedRef.current.delete(frameId);
			renderedRef.current.add(frameId);
			bumpSeq(frameId);
			setDirty((current) => {
				// 引擎侧的 FramePainted 没有依赖数组，frame 每提交一次就重发一条
				// rendered（engine/src/main.tsx）。门禁早就开着、这一帧也还排在队列里
				// 时，这条信号不带来任何新信息——再换一次引用只会让整块画布陪着重渲染
				// 一轮，还把截图队列重排一遍（cleanup 作废掉正在静置的那些，从头再等）。
				if (!opensGate && !recovered && current.has(frameId)) return current;
				return new Set(current).add(frameId);
			});
		},
		[bumpSeq],
	);

	/** 截图失败的 frame 不自动重试（免得死循环烧 CPU），靠这里手动重来。 */
	const refreshAll = useCallback(
		(): void => {
			for (const frameId of frameIds) bumpSeq(frameId);
			setFailures(new Map());
			setDirty(new Set(frameIds));
		},
		[frameIds, bumpSeq],
	);

	const reloadAll = useCallback((): void => {
		refreshAll();
		// 硬刷新语义也要落到离屏窗口上：释放后下一张截图会重新加载引擎页面。
		if (offscreenActive && offscreenPort !== null) releaseOffscreenRasterSession(offscreenPort);
		setReloadNonce((current) => current + 1);
	}, [refreshAll, offscreenActive, offscreenPort]);

	/**
	 * 只有「还需要活体」的 frame 才挂 iframe：当前在操作的那个（选中/检查态）、
	 * 截图期间被强制拉活的、以及还没截到图的（含截图失败的，留活体是安全兜底）。
	 * 其余的 iframe 直接卸掉——留着 display:none 的 iframe 等于把 N 个完整 React
	 * 应用连同它们的大图一直留在内存里，tile 显存照样不够用。
	 *
	 * 卸载会丢掉 HMR 连接，所以源码变更改由画布侧的文件监听感知（见 DesignCanvas），
	 * 变更的 frame 会重新变脏 → 重新挂载 → 重新截图。
	 */
	const mounted = useMemo(() => {
		const allowed = new Set<string>();
		if (activeFrameId) allowed.add(activeFrameId);
		// 刚取消选中的那一帧继续挂着（有没有位图都一样）。
		//
		// 没位图时不留会退回启动占位，要一直等到队列轮到它才恢复——用户看到的是
		// 「点一下正常了，取消选中又开始转圈」。
		// 有位图时不留的代价同样实在：离屏模式下有位图的 frame 一律不挂 iframe，于是
		// **每一次选中都是从零新建一个跨源 iframe、整页重启引擎**，取消选中再整个销毁。
		// 来回点几下就是来回重建几次，每次都要重走一遍「空白 → 位图盖住 → 画出来」，
		// 画布跟着一闪一闪。留着它只多一个 display:none 的 iframe（还在 MOUNT_WINDOW
		// 的量级上），换来的是再次选中时只翻一个 display，不用重新加载。
		const recent = lastActiveRef.current;
		if (recent !== null) allowed.add(recent);
		// 正在截图的那个必须留住。frameIds 的顺序跟着视口走（见 DesignCanvas），平移
		// 一下队列就重排，把它挤出挂载窗口会当场卸掉 iframe——这一张连同它已经等过的
		// SETTLE 一起白费，还要从头再来一遍。（离屏模式截图不经过 iframe，不用留。）
		if (!offscreenActive) for (const frameId of capturingRef.current.keys()) allowed.add(frameId);
		for (const frameId of forced) allowed.add(frameId);
		let budget = MOUNT_WINDOW;
		for (const frameId of frameIds) {
			if (allowed.has(frameId)) continue;
			// 离屏模式下截图不需要活体，iframe 只为「一张位图都没有」的 frame 兜底显示；
			// 有位图的脏 frame 继续显示旧图，新图在后台截好后直接换上，不闪活体。
			if (offscreenActive ? rasters.has(frameId) : !dirty.has(frameId) && rasters.has(frameId)) continue;
			if (budget <= 0) continue;
			allowed.add(frameId);
			budget -= 1;
		}
		return allowed;
	}, [frameIds, rasters, dirty, activeFrameId, forced, offscreenActive]);

	const mountedRef = useRef(mounted);
	mountedRef.current = mounted;
	const activeFrameIdRef = useRef(activeFrameId);
	activeFrameIdRef.current = activeFrameId;

	const storageChanged = useCallback(
		(sourceFrameId: string): void => {
			refreshAll();
			const stale = [...mountedRef.current].filter(
				(frameId) => frameId !== sourceFrameId && frameId !== activeFrameIdRef.current,
			);
			if (stale.length === 0) return;
			setFrameReloads((current) => {
				const next = new Map(current);
				for (const frameId of stale) next.set(frameId, (next.get(frameId) ?? 0) + 1);
				return next;
			});
		},
		[refreshAll],
	);

	const reloadNonceOf = useCallback(
		(frameId: string): number => reloadNonce + (frameReloads.get(frameId) ?? 0),
		[reloadNonce, frameReloads],
	);

	// iframe 卸掉后 rendered 门禁作废：下次挂载是一次全新加载，要等新的 rendered。
	useEffect(() => {
		for (const frameId of renderedRef.current) {
			if (!mounted.has(frameId)) renderedRef.current.delete(frameId);
		}
	}, [mounted]);

	/**
	 * 位图队列：按视口优先级取脏 frame，最多 limit 张同时在跑。
	 *
	 * frameIds 会随视口重排（见 DesignCanvas），所以平移到新区域时这个 effect 会重跑、
	 * cleanup 把还在 SETTLE 等待中的那些作废重来。这是有意接受的：cullRect 带一屏预留
	 * 且余量不足半屏才重算，平移一屏才可能触发一次；而重排的意义正是「用户看向哪里就
	 * 先截哪里」，为省下一次 450ms 的等待去守住旧队列并不划算。已经进入 capture 阶段的
	 * 不受影响——它们的定时器已经从 timersRef 里摘掉，cleanup 不动它们。
	 */
	useEffect(() => {
		// 离屏路径可以并行（多个隐藏窗口，互不占用画布主线程）；html-to-image 回落路径
		// 必须留在串行——它跑在画布自己的渲染进程里，并发只会把主线程占满。
		const limit = offscreenActive ? OFFSCREEN_CONCURRENCY : 1;

		const startCapture = (frameId: string): void => {
			// 槽位决定用宿主的哪个隐藏窗口：同槽串行、异槽并行（见 offscreen-raster）。
			const used = new Set(capturingRef.current.values());
			let slot = 0;
			while (used.has(slot)) slot += 1;
			capturingRef.current.set(frameId, slot);
			// 此后到截图落地之间任何一次失效（invalidate / notifyRendered / refreshAll）都
			// 意味着这张图可能按旧内容截的，落地后必须重截。
			const seqAtStart = invalidationSeqRef.current.get(frameId) ?? 0;
			const runCapture = (): Promise<string> => {
				if (offscreenActive) {
					const context = offscreenRef.current;
					const size = context?.sizeOf(frameId) ?? null;
					if (context === null || size === null) {
						return Promise.reject(new Error(`frame size unknown: ${frameId}`));
					}
					// 不占 withCaptureLock：离屏窗口与 iframe 内的 html-to-image（交付物
					// 截图）用的是两套互不竞争的资源，串行化只会平白拖慢两边。
					// 画布刷新只要位图：布局机检是截图工具那条路的事，位图队列是后台
					// 连续跑的，不该为每次刷新多付一次求值。
					return captureFrameOffscreen({
						port: context.port,
						frameId,
						width: size.width,
						height: size.height,
						quality: RASTER_JPEG_QUALITY,
						slot: slot % OFFSCREEN_RASTER_SLOTS,
					}).then((result) => result.dataUrl);
				}
				return withCaptureLock(() =>
					bridge.capture(frameId, {
						pixelRatio: RASTER_PIXEL_RATIO,
						timeoutMs: 20_000,
						format: "jpeg",
						quality: RASTER_JPEG_QUALITY,
					}),
				);
			};
			// 离屏路径不等 SETTLE：静置在宿主侧做（就绪信号之后），这里再等一次纯属浪费。
			const timer = window.setTimeout(
				() => {
					timersRef.current.delete(frameId);
					void runCapture()
						.then(async (dataUrl) => {
							// 解码在前、写状态在后：dirty 的清除在 finally，会等这个 await，
							// 所以位图进入 rasters 时一定是「挂上就能画」的。
							await decodeRaster(dataUrl);
							setRasters((current) => withBudget(current, frameId, dataUrl, mounted));
							// 落盘失败不影响这一轮（内存里已经有图），代价只是下次进画布得重截。
							void saveRaster(cacheKey, frameId, dataUrl);
						})
						.catch((error: unknown) => {
							const context = offscreenRef.current;
							let shouldLog = true;
							if (context && isOffscreenServerUnavailable(error)) {
								if (unavailablePortRef.current === context.port) shouldLog = false;
								else {
									unavailablePortRef.current = context.port;
									context.onUnavailable?.(error);
								}
							}
							// 截不到就让它继续活着——比显示一张坏图安全。但不能静默：一张都截
							// 不成时整块优化等于没生效，而表面上看不出任何区别。
							setFailures((current) =>
								new Map(current).set(frameId, error instanceof Error ? error.message : String(error)),
							);
							if (shouldLog) console.error(`[astravia-design] 位图化失败，frame 保持活体渲染: ${frameId}`, error);
						})
						.finally(() => {
							capturingRef.current.delete(frameId);
							const stale = (invalidationSeqRef.current.get(frameId) ?? 0) !== seqAtStart;
							setDirty((current) => {
								if (!current.has(frameId)) return current;
								// 截图期间内容又变了：保留脏标记重新排队。换引用是必须的——只有
								// state 变化能让本 effect 重跑、把空出来的槽位填上。
								if (stale) return new Set(current);
								const remaining = new Set(current);
								remaining.delete(frameId);
								return remaining;
							});
						});
				},
				offscreenActive ? 0 : SETTLE_MS,
			);
			timersRef.current.set(frameId, timer);
		};

		// 按 frameIds 而不是 dirty 的插入顺序取：dirty 是「谁先渲染完谁先进」，与视口
		// 优先级无关，眼前那几帧照样可能排在屏幕外的后面。
		//
		// 构建失败的 frame 此刻只剩兜底文案，截了会把「上一张好图」覆盖掉——正是出错时
		// 唯一还能看的东西。跳过它，保持活体，等它恢复渲染后重新排队。
		//
		// renderedRef 门禁：挂载到首帧画出来之间（dev server 编译、React 首渲染）截到的
		// 是空白/加载态。rendered 信号到达时 notifyRendered 会换 dirty 的引用触发本 effect
		// 重跑，所以这里跳过不会漏。
		// 离屏模式：截图走宿主的隐藏窗口，frame 不需要挂活体、也没有 rendered 门禁
		// （引擎自己的就绪信号由宿主轮询，见 offscreen-raster.ts）。
		const started: string[] = [];
		for (const frameId of frameIds) {
			if (capturingRef.current.size >= limit) break;
			if (capturingRef.current.has(frameId)) continue;
			if (!dirty.has(frameId)) continue;
			if (frameId === activeFrameId) continue;
			if (!offscreenActive && !(mounted.has(frameId) && renderedRef.current.has(frameId))) continue;
			if (getFrameError(frameId)) {
				errorSkippedRef.current.add(frameId);
				continue;
			}
			startCapture(frameId);
			started.push(frameId);
		}

		return () => {
			// 只作废「还在静置等待」的那些：已经发出去的截图放着跑完，它们的槽位由
			// finally 归还。
			for (const frameId of started) {
				const timer = timersRef.current.get(frameId);
				if (timer === undefined) continue;
				window.clearTimeout(timer);
				timersRef.current.delete(frameId);
				capturingRef.current.delete(frameId);
			}
		};
	}, [bridge, cacheKey, dirty, activeFrameId, mounted, frameIds, withCaptureLock, offscreenActive]);

	const rasterOf = useCallback((frameId: string): string | null => rasters.get(frameId) ?? null, [rasters]);

	const isMounted = useCallback((frameId: string): boolean => mounted.has(frameId), [mounted]);

	const { liveSet, parkedSet } = useMemo(() => {
		const live = new Set<string>();
		const parked = new Set<string>();
		for (const frameId of mounted) {
			// 截图期间被强制拉活的不能动：display:none 的 iframe 没有布局，截出来是空的。
			if (forced.has(frameId)) {
				live.add(frameId);
				continue;
			}
			if (frameId === activeFrameId || dirty.has(frameId) || !rasters.has(frameId)) {
				// 缩放/平移途中，有位图的一律先用位图顶着（见 interacting）。没位图的留活体：
				// 那是它此刻唯一有内容的那一层，收起来只会在操作期间变成一片空白。
				if (interacting && rasters.has(frameId)) parked.add(frameId);
				else live.add(frameId);
			}
		}
		return { liveSet: live, parkedSet: parked };
	}, [mounted, activeFrameId, forced, dirty, interacting, rasters]);

	const liveRef = useRef(liveSet);
	liveRef.current = liveSet;

	const isLive = useCallback((frameId: string): boolean => liveSet.has(frameId), [liveSet]);

	const isParked = useCallback((frameId: string) => parkedSet.has(frameId), [parkedSet]);

	const runLive = useCallback(async <T,>(frameId: string, run: () => Promise<T>): Promise<T> => {
		// 本来就活着的话切过去只要一帧；如果它还没进过挂载窗口，iframe 是刚挂上的，
		// 得等它把页面加载渲染出来，否则截到的是白板。
		const wasLive = liveRef.current.has(frameId);
		setForced((current) => {
			const next = new Set(current);
			next.add(frameId);
			return next;
		});
		try {
			await nextPaint();
			if (!wasLive) await new Promise((resolve) => setTimeout(resolve, SETTLE_MS * 2));
			return await run();
		} finally {
			setForced((current) => {
				if (!current.has(frameId)) return current;
				const next = new Set(current);
				next.delete(frameId);
				return next;
			});
		}
	}, []);

	return {
		rasterOf,
		isMounted,
		isLive,
		isParked,
		invalidate,
		notifyRendered,
		runLive,
		withCaptureLock,
		refreshAll,
		reloadAll,
		storageChanged,
		reloadNonceOf,
	};
}
