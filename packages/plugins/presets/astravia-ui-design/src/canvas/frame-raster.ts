import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { AstraviaDesignFrameEntry } from "../astravia-design/manifest-types";
import { refreshCover } from "./cover-compose";
import { coverInputsKey } from "./cover-inputs";
import { getFrameError, onFrameErrors } from "./design-runtime";
import {
	captureTileOffscreen,
	isOffscreenServerUnavailable,
	OFFSCREEN_RASTER_SLOTS,
	offscreenRasterSupported,
	releaseOffscreenRasterSession,
} from "./offscreen-raster";
import { deleteTiles, loadTiles, pruneRasters, readTileBlobs, saveFrameIndex } from "./raster-cache";
import { createIngest } from "./raster/ingest";
import { type CaptureScheduler, createCaptureScheduler, type TileCapturer } from "./raster/scheduler";
import { createRasterStore, type RasterPersistence, type RasterStore } from "./raster/store";
import { createRasterView, type RasterView, type SettledView } from "./raster/view";
import type { Viewport } from "./use-viewport";

/**
 * 画布位图的 React 外壳：哪些 frame 挂活体 iframe（挂载窗口、交接、拉活），以及把位图
 * 子系统（raster/）接到画布上。
 *
 * 画布上每个 frame 都是一个活的跨源 iframe 时，N 套渲染树同时合成，Chromium 的 tile
 * 显存不够用就整窗口撕裂闪烁。所以空闲 frame 一律显示位图，只有在操作的那一帧挂活体。
 * 位图本身（分层分块、截图调度、落盘）不在 React 里：块落地只重渲染那一个 FrameView，
 * 视口需求从平移/缩放的绘制路径直接写给调度器。
 */

/** 画布位图的编码质量：肉眼看不出与 png 的差别，体积却只有零头。 */
const RASTER_JPEG_QUALITY = 0.9;
/** 截图失败、只能挂活体兜底的 frame 数上限。 */
const MOUNT_WINDOW = 2;
/** 强制拉活一个原本没挂的 frame 后，等它加载、渲染完的时间。 */
const MOUNT_SETTLE_MS = 900;
/** 位图停止变化多久后合成一次画廊封面：一批块连续落地只合成一次。 */
const COVER_REFRESH_DEBOUNCE_MS = 1_500;

interface FrameRasterOptions {
	/** 位图缓存的归属键（设计文档路径），见 raster-cache.ts。 */
	cacheKey: string;
	/**
	 * 当前「在操作」的那个 frame，必须保持活体：检查态的，或单独选中的一个。
	 * 多选时不算——那是在排版而不是在看内容。
	 */
	activeFrameId: string | null;
	/** 这一趟缩放/平移还在进行：在操作的那一帧先用位图顶着（见 isParked）。 */
	interacting: boolean;
	/**
	 * 宿主离屏截图的引擎端口。位图只从离屏窗口截（插件要求的宿主版本都有）；宿主不给的话
	 * 每一帧都按截图失败处理，挂活体兜底。
	 */
	offscreen: {
		port: number;
		/** 预览端口拒绝连接时通知上层重启引擎；同一端口最多通知一次。 */
		onUnavailable?(error: unknown): void;
	};
}

export interface FrameRasterState {
	/** 交给 FrameView 的位图来源；子系统还没建好时为 null。 */
	rasters: RasterView | null;
	/** 该 frame 此刻是否需要挂上真正的 iframe。 */
	isMounted(frameId: string): boolean;
	/** 挂载之后是否显示活体（而不是位图）。 */
	isLive(frameId: string): boolean;
	/**
	 * 本该是活体、只因缩放/平移进行中才临时显示位图。这类 frame 的 iframe 不能
	 * display:none：手势如果是从 frame 里起手的，滚轮全程锁定在那个跨源 iframe 上，
	 * 收起来之后余下的滚轮全部丢失。只把它透明掉，转发就不断。
	 */
	isParked(frameId: string): boolean;
	/** 内容变了：位图作废重截（旧图在新图落地前照常显示）。 */
	invalidate(frameId: string): void;
	/** 在 frame 保证处于活体的前提下跑一段异步逻辑（交付物截图、元素查询）。 */
	runLive<T>(frameId: string, run: () => Promise<T>): Promise<T>;
	/**
	 * 画布上任何一次 html-to-image（交付物截图的退路）都要经过这里排队：同一个 iframe 上
	 * 并行跑两遍 documentElement 的克隆与编码，互相拖慢远不止一倍。
	 */
	withCaptureLock<T>(run: () => Promise<T>): Promise<T>;
	/** 全部重截（顶部刷新按钮、共享状态变化），截失败的也重试。 */
	refreshAll(): void;
	/** 在 refreshAll 之上强制每个 iframe 与离屏窗口重新加载：热更新失效时的兜底出路。 */
	reloadAll(): void;
	/** 用户在 sourceFrameId 里改了 localStorage：全部重截，并重载其他还挂着的 iframe。 */
	storageChanged(sourceFrameId: string): void;
	/** 该 frame 的 iframe 地址上的重载计数，由 FrameView 拼进 URL 以触发重新导航。 */
	reloadNonceOf(frameId: string): number;
	/**
	 * 画布上显示的 frame（显示尺寸：展开的是内容高度）。显示尺寸要等量完内容高度才有，
	 * 而量高度又以位图版本为依据，所以由画布在算出显示尺寸之后推进来，而不是作为参数。
	 * `provisional`：高度还没量的展开帧。位图库不按它们的高度删缓存，按缓存记下的高度来
	 * （见 {@link FrameRasterState.cachedHeightOf}），直到量出真的高度。
	 */
	syncFrames(frames: readonly AstraviaDesignFrameEntry[], provisional?: ReadonlySet<string>): void;
	/** 位图库此刻按多高管这一帧：高度还没量的展开帧就是缓存里记下的高度。 */
	cachedHeightOf(frameId: string): number | null;
	/** 视口变化：平移/缩放的每一帧（interacting）与落定时调用。不碰 React。 */
	setViewport(viewport: Viewport, size: { width: number; height: number }, interacting: boolean): void;
	/** 各帧的源码指纹（见 raster/stamps.ts）：首次到达前不截图。 */
	setStamps(stamps: ReadonlyMap<string, string>): void;
	/** 内容版本（量内容高度用）：invalidate 或指纹变化时变。 */
	versionOf(frameId: string): string | null;
	/** frame 级变化（覆盖、基础层内容、代数）的订阅。 */
	subscribeCoverage(listener: () => void): () => void;
	/** 最清晰的单块整帧图（渲染图工作台的预览）。 */
	cachedImage(frameId: string): Promise<Blob | null>;
}

interface RasterSystem {
	cacheKey: string;
	/** 位图库是否已经按第一份显示尺寸打开。 */
	opened: boolean;
	store: RasterStore;
	scheduler: CaptureScheduler;
	view: RasterView & { setSettled(next: SettledView): void };
}

const idbPersistence: RasterPersistence = {
	load: loadTiles,
	saveIndex: (cacheKey, frameId, record) => void saveFrameIndex(cacheKey, frameId, record),
	deleteTiles: (cacheKey, tiles) => void deleteTiles(cacheKey, tiles),
	prune: (cacheKey, keep) => void pruneRasters(cacheKey, keep),
	readBlobs: readTileBlobs,
};

/**
 * nextPaint 的兜底时长。窗口被遮挡、最小化时 rAF 会停，而等它的截图正攥着串行锁——
 * 不兜底的话整条截图队列都跟着卡死。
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

/** 把显示尺寸交给一套子系统：第一次是打开位图库，之后是增删帧、改尺寸。 */
function attachFrames(system: RasterSystem, frames: readonly AstraviaDesignFrameEntry[], provisional: ReadonlySet<string>): void {
	system.scheduler.setFrames(frames);
	const sizes = frames.map((frame) => ({
		id: frame.id,
		width: frame.width,
		height: frame.height,
		...(provisional.has(frame.id) ? { provisional: true } : {}),
	}));
	if (system.opened) {
		system.store.syncFrames(sizes);
		return;
	}
	system.opened = true;
	void system.store.open(system.cacheKey, sizes).then(() => system.scheduler.poke());
}

const NONE: ReadonlySet<string> = new Set();

/** 每 CSS 像素超过这么多设备像素的屏才截 2 倍的按需层。 */
const SHARP_DISPLAY_FROM = 1.05;

/**
 * 屏幕的档位：1（只要基础层）或 2（放大后按需截 2 倍）。
 *
 * 取档而不是用 devicePixelRatio 原值：应用界面缩放（Cmd +/-）也会改它，2 倍屏缩到 90% 是
 * 1.8。跟着原值走，每按一次都要重建整套位图系统、重开三个截图窗口，缓存里 2 倍的块还会
 * 因为倍率对不上被删掉。同一档内的小数差别只让「该不该用清晰层」的判断略早一点。
 */
const displayScale = (): number => ((window.devicePixelRatio || 1) >= SHARP_DISPLAY_FROM ? 2 : 1);

/** 屏幕档位。窗口从 1 倍屏拖到 2 倍屏上会变，只在打开时读一次的话要重开设计才对。 */
function useDisplayScale(): number {
	const [scale, setScale] = useState(displayScale);
	useEffect(() => {
		if (typeof window.matchMedia !== "function") return;
		// 只在跨过档位线时触发。
		const query = window.matchMedia(`(min-resolution: ${SHARP_DISPLAY_FROM}dppx)`);
		const onChange = (): void => setScale(displayScale());
		query.addEventListener("change", onChange);
		return () => query.removeEventListener("change", onChange);
	}, []);
	return scale;
}

export function useFrameRasters({
	cacheKey,
	activeFrameId,
	interacting,
	offscreen,
}: FrameRasterOptions): FrameRasterState {
	/** 宿主能不能离屏截图。宿主能力不会中途消失，判一次即可。 */
	const offscreenActive = useMemo(() => offscreenRasterSupported(), []);
	const offscreenPort = offscreen.port;
	const onUnavailableRef = useRef(offscreen.onUnavailable);
	onUnavailableRef.current = offscreen.onUnavailable;
	/** 最近一次推进来的显示尺寸；null 表示画布还没算出来。 */
	const framesRef = useRef<readonly AstraviaDesignFrameEntry[] | null>(null);
	const provisionalRef = useRef<ReadonlySet<string>>(NONE);
	const activeRef = useRef(activeFrameId);
	activeRef.current = activeFrameId;
	const stampsRef = useRef<ReadonlyMap<string, string> | null>(null);
	const demandRef = useRef<{ viewport: Viewport; size: { width: number; height: number }; interacting: boolean } | null>(
		null,
	);

	const dpr = useDisplayScale();
	const [system, setSystem] = useState<RasterSystem | null>(null);
	const systemRef = useRef<RasterSystem | null>(null);
	systemRef.current = system;
	/** 截图失败且没有位图的 frame：留活体是安全兜底。 */
	const [failures, setFailures] = useState<ReadonlySet<string>>(new Set());
	/** 被外部强制拉回活体的 frame（交付物截图期间）。 */
	const [forced, setForced] = useState<ReadonlySet<string>>(new Set());
	const mountedRef = useRef<ReadonlySet<string>>(new Set());
	/** 最近一次被单独选中的 frame，取消选中后仍然记着（见 mounted）。 */
	const lastActiveRef = useRef<string | null>(null);
	if (activeFrameId !== null) lastActiveRef.current = activeFrameId;
	const coverSentKeyRef = useRef<string | null>(null);
	/** 封面输入可能变了（帧移动、增删也算）：排一次防抖后的比对。 */
	const coverCheckRef = useRef<(() => void) | null>(null);
	const [reloadNonce, setReloadNonce] = useState(0);
	const [frameReloads, setFrameReloads] = useState<ReadonlyMap<string, number>>(new Map());

	/**
	 * 交付物 html-to-image 截图的串行锁。链在一条 promise 上：拿到锁的那次跑完（无论
	 * 成败）下一次才开始。离屏截图不经过它：隐藏窗口与 iframe 是两套互不竞争的资源。
	 */
	const captureLockRef = useRef<Promise<unknown>>(Promise.resolve());
	const withCaptureLock = useCallback(<T,>(run: () => Promise<T>): Promise<T> => {
		const next = captureLockRef.current.then(run, run);
		captureLockRef.current = next.catch(() => undefined);
		return next;
	}, []);

	const pushDemand = useCallback((target: RasterSystem | null): void => {
		const demand = demandRef.current;
		if (!target || !demand) return;
		const { viewport, size, interacting: moving } = demand;
		if (size.width === 0 || size.height === 0) return;
		const world = {
			x: -viewport.x / viewport.zoom,
			y: -viewport.y / viewport.zoom,
			width: size.width / viewport.zoom,
			height: size.height / viewport.zoom,
		};
		target.scheduler.setDemand({ viewport: world, zoom: viewport.zoom, interacting: moving, activeFrameId: activeRef.current });
		if (!moving) target.view.setSettled({ zoom: viewport.zoom, viewport: world });
	}, []);

	// 一份设计、一个引擎端口、一种显示器缩放一套子系统：切设计、引擎重启、换屏时整体重建
	// （位图从库里读回来，只有换屏那次要补截新倍率的块）。
	useEffect(() => {
		const store = createRasterStore({ dpr, persistence: idbPersistence });
		let unavailableReported = false;
		let loggedUnavailable = false;
		const capturer: TileCapturer = {
			slots: offscreenActive ? OFFSCREEN_RASTER_SLOTS : 1,
			capture: (job, slot) =>
				offscreenActive
					? captureTileOffscreen({
							port: offscreenPort,
							frameId: job.frameId,
							frame: job.frame,
							rect: job.rect,
							pixelRatio: job.ratio,
							quality: RASTER_JPEG_QUALITY,
							slot,
						})
					: Promise.reject(new Error("宿主不支持离屏截图")),
		};
		const ingest = createIngest();
		const scheduler = createCaptureScheduler({
			store,
			capturer,
			ingest,
			cacheKey,
			dpr,
			quality: RASTER_JPEG_QUALITY,
			isBlocked: (frameId) => getFrameError(frameId) !== null,
			onFailure: (frameId, error, final) => {
				const unavailable = isOffscreenServerUnavailable(error);
				// 预览端口拒绝连接：引擎挂了，马上叫上层重启，不等重试用完。
				if (unavailable && !unavailableReported) {
					unavailableReported = true;
					onUnavailableRef.current?.(error);
				}
				// 调度器还会退避重试的，先不声张。
				if (!final) return;
				if (!store.hasImage(frameId)) {
					setFailures((current) => (current.has(frameId) ? current : new Set(current).add(frameId)));
				}
				// 截不到就让它继续活着——比显示一张坏图安全。但不能静默：一张都截不成时
				// 整块优化等于没生效，而表面上看不出任何区别。端口失联只报一次。
				if (!unavailable || !loggedUnavailable) console.error(`[astravia-design] 位图化失败: ${frameId}`, error);
				if (unavailable) loggedUnavailable = true;
			},
		});
		const next: RasterSystem = { cacheKey, opened: false, store, scheduler, view: createRasterView(store, dpr) };
		setSystem(next);
		setFailures(new Set());
		const offErrors = onFrameErrors(() => scheduler.poke());
		return () => {
			offErrors();
			scheduler.dispose();
			store.dispose();
			ingest.dispose();
			setSystem(null);
			if (offscreenActive) releaseOffscreenRasterSession(offscreenPort);
		};
	}, [cacheKey, offscreenActive, offscreenPort, dpr]);

	// 子系统建好之前推进来的尺寸、指纹、视口都先记在 ref 里，建好后一并补上。
	useEffect(() => {
		if (!system) return;
		if (framesRef.current) attachFrames(system, framesRef.current, provisionalRef.current);
		if (stampsRef.current) system.store.setStamps(stampsRef.current);
		system.scheduler.poke();
	}, [system]);

	useEffect(() => {
		pushDemand(system);
	}, [system, activeFrameId, pushDemand]);

	/**
	 * 位图安静下来之后合成一次画廊封面。不能只在画布卸载时合成：那与画廊的挂载是竞态。
	 * 输入键没变（选中、平移、缩放只换引用）就不排合成。
	 */
	useEffect(() => {
		if (!system) return;
		let timer: ReturnType<typeof setTimeout> | null = null;
		const check = (): void => {
			if (timer !== null) clearTimeout(timer);
			timer = setTimeout(() => {
				timer = null;
				const current = framesRef.current;
				if (!current) return;
				const key = coverInputsKey(cacheKey, current, (frameId) => system.store.coverVersionOf(frameId));
				if (key === coverSentKeyRef.current) return;
				coverSentKeyRef.current = key;
				refreshCover(cacheKey, current);
			}, COVER_REFRESH_DEBOUNCE_MS);
		};
		check();
		coverCheckRef.current = check;
		const off = system.store.subscribeCoverage(check);
		return () => {
			off();
			coverCheckRef.current = null;
			if (timer !== null) clearTimeout(timer);
		};
	}, [system, cacheKey]);

	const invalidate = useCallback((frameId: string): void => {
		systemRef.current?.scheduler.invalidate(frameId);
	}, []);

	const refreshAll = useCallback((): void => {
		setFailures(new Set());
		systemRef.current?.scheduler.invalidateAll();
	}, []);

	const reloadAll = useCallback((): void => {
		refreshAll();
		// 硬刷新语义也要落到离屏窗口上：释放后下一张截图会重新加载引擎页面。
		if (offscreenActive) releaseOffscreenRasterSession(offscreenPort);
		setReloadNonce((current) => current + 1);
	}, [refreshAll, offscreenActive, offscreenPort]);

	/**
	 * 只有「还需要活体」的 frame 才挂 iframe：在操作的那个、刚取消选中的那个（再次选中
	 * 只翻一个 display，不用重建跨源 iframe）、截图期间被强制拉活的，以及截图失败且没有
	 * 位图的（安全兜底）。其余的 iframe 直接卸掉。
	 */
	const mounted = useMemo(() => {
		const allowed = new Set<string>();
		if (activeFrameId) allowed.add(activeFrameId);
		const recent = lastActiveRef.current;
		if (recent !== null) allowed.add(recent);
		for (const frameId of forced) allowed.add(frameId);
		let budget = MOUNT_WINDOW;
		for (const frameId of failures) {
			if (budget <= 0) break;
			if (allowed.has(frameId)) continue;
			allowed.add(frameId);
			budget -= 1;
		}
		return allowed;
	}, [activeFrameId, forced, failures]);
	mountedRef.current = mounted;

	/**
	 * 挂着活体的那几帧里哪些已经有整层位图。只订阅这几帧：位图落地不重渲染画布，
	 * 除非它让一帧可以退出活体（或改尺寸让它不得不回到活体）。
	 */
	const subscribeCoverage = useCallback(
		(listener: () => void) => system?.store.subscribeCoverage(listener) ?? (() => undefined),
		[system],
	);
	const coveredKey = useSyncExternalStore(subscribeCoverage, () =>
		[...mounted].filter((frameId) => system?.store.snapshot(frameId)?.covered === true).join("\n"),
	);
	const { liveSet, parkedSet } = useMemo(() => {
		const live = new Set<string>();
		const parked = new Set<string>();
		const coveredIds = new Set(coveredKey.split("\n"));
		const covered = (frameId: string): boolean => coveredIds.has(frameId);
		for (const frameId of mounted) {
			// 截图期间被强制拉活的不能动：display:none 的 iframe 没有布局，截出来是空的。
			if (forced.has(frameId)) live.add(frameId);
			else if (frameId === activeFrameId) {
				// 缩放/平移途中先用位图顶着；没位图的留活体，那是它此刻唯一有内容的一层。
				if (interacting && covered(frameId)) parked.add(frameId);
				else live.add(frameId);
			} else if (!covered(frameId)) live.add(frameId);
		}
		return { liveSet: live, parkedSet: parked };
	}, [mounted, activeFrameId, forced, interacting, coveredKey]);
	const liveRef = useRef(liveSet);
	liveRef.current = liveSet;

	const storageChanged = useCallback(
		(sourceFrameId: string): void => {
			refreshAll();
			const stale = [...mountedRef.current].filter((frameId) => frameId !== sourceFrameId && frameId !== activeRef.current);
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

	const runLive = useCallback(async <T,>(frameId: string, run: () => Promise<T>): Promise<T> => {
		// 本来就活着的话切过去只要一帧；刚挂上的 iframe 得等它把页面加载渲染出来。
		const wasLive = liveRef.current.has(frameId);
		setForced((current) => new Set(current).add(frameId));
		try {
			await nextPaint();
			if (!wasLive) await new Promise((resolve) => setTimeout(resolve, MOUNT_SETTLE_MS));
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

	const setViewport = useCallback(
		(viewport: Viewport, size: { width: number; height: number }, moving: boolean): void => {
			demandRef.current = { viewport, size, interacting: moving };
			pushDemand(systemRef.current);
		},
		[pushDemand],
	);

	const syncFrames = useCallback((frames: readonly AstraviaDesignFrameEntry[], provisional: ReadonlySet<string> = NONE): void => {
		if (framesRef.current === frames && provisionalRef.current === provisional) return;
		framesRef.current = frames;
		provisionalRef.current = provisional;
		const target = systemRef.current;
		if (target) attachFrames(target, frames, provisional);
		coverCheckRef.current?.();
	}, []);

	const setStamps = useCallback((stamps: ReadonlyMap<string, string>): void => {
		stampsRef.current = stamps;
		const target = systemRef.current;
		if (!target) return;
		target.store.setStamps(stamps);
		target.scheduler.poke();
	}, []);

	return {
		rasters: system?.view ?? null,
		isMounted: useCallback((frameId: string) => mounted.has(frameId), [mounted]),
		isLive: useCallback((frameId: string) => liveSet.has(frameId), [liveSet]),
		isParked: useCallback((frameId: string) => parkedSet.has(frameId), [parkedSet]),
		invalidate,
		runLive,
		withCaptureLock,
		refreshAll,
		reloadAll,
		storageChanged,
		reloadNonceOf,
		syncFrames,
		setViewport,
		setStamps,
		versionOf: useCallback((frameId: string) => system?.store.versionOf(frameId) ?? null, [system]),
		cachedHeightOf: useCallback((frameId: string) => system?.store.snapshot(frameId)?.height ?? null, [system]),
		subscribeCoverage,
		cachedImage: useCallback(
			(frameId: string) => systemRef.current?.store.bestImage(frameId) ?? Promise.resolve(null),
			[],
		),
	};
}
