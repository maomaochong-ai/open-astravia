import type { Ingest } from "./ingest";
import type { RasterStore } from "./store";
import { captureRatioFor, captureRatios, inflateRect, rectsIntersect } from "./tile-grid";
import { BASE_RATIO, DERIVED_RATIOS, type FrameRaster, type TileRect } from "./types";

/**
 * 截图调度：一个任务 = 某帧某层的一块。
 *
 * 不在 React 里：视口需求从平移/缩放的绘制路径直接写进来（只存几个数、排一次泵），
 * 画布不为截图重渲染；截好的块交给摄入 Worker，再提交给 RasterStore。
 *
 * 优先级（小的先截），同级按离视口中心的距离。基础块按「这一块」而不是「它所在的帧」
 * 分级：38800 高的长图有十块基础块，露出一角时只有压在视口上的那一块是急的，整帧算可见
 * 的话另外九块会排在视口里的清晰块前面，agent 一边改稿长图就一直是糊的。
 * 0 视口内缺的基础块；1 视口内过期的基础块；2 视口内、当前缩放那一档缺或过期的块；
 * 3 一屏之内缺的基础块；4 其余缺的基础块；5 视口外过期的基础块；
 * 6 视口外一屏之内、当前那一档缺的块（滚动预取）；
 * 7 预判：停手 ANTICIPATE_IDLE_MS 后，视口中心附近几帧最高一档的前两屏——用户放大看的
 *   多半就是正在看的那几帧，放大那一刻就是清晰的。
 */

export interface CaptureDemand {
	/** 可见的世界矩形，不带预留。 */
	viewport: TileRect;
	zoom: number;
	interacting: boolean;
	activeFrameId: string | null;
}

export interface FramePlacement {
	id: string;
	x: number;
	y: number;
}

export interface CaptureJob {
	frameId: string;
	ratio: number;
	/** 截图视口覆盖 frame 的哪一片。 */
	rect: TileRect;
	/** 这次截图落到哪几块（离屏窗口一次截一块）。 */
	tiles: { index: number; rect: TileRect }[];
	frame: { width: number; height: number };
	generation: number;
	stamp: string | null;
}

export interface CaptureOutcome {
	dataUrl: string;
	/** 实际倍率；旧宿主不认 exactPixelRatio 时按显示器缩放出图，摄入时再缩。 */
	scaleFactor: number;
}

/** 截图的执行方：离屏窗口，一个槽一个窗口。 */
export interface TileCapturer {
	readonly slots: number;
	capture(job: CaptureJob, slot: number): Promise<CaptureOutcome>;
}

export interface Clock {
	now(): number;
	setTimeout(run: () => void, ms: number): unknown;
	clearTimeout(handle: unknown): void;
}

export interface CaptureSchedulerOptions {
	store: RasterStore;
	capturer: TileCapturer;
	ingest: Ingest;
	cacheKey: string;
	dpr: number;
	quality?: number;
	clock?: Clock;
	/** 构建失败的帧不截：截到的是兜底文案，会把上一张好图盖掉。 */
	isBlocked?(frameId: string): boolean;
	/**
	 * 一块截失败了。`final` 为 false 时调度器还会退避重试（离屏窗口偶尔超时，重来一次
	 * 多半就好）；为 true 时这一版内容不再试，直到帧变了。
	 */
	onFailure?(frameId: string, error: unknown, final: boolean): void;
}

export interface CaptureScheduler {
	setFrames(frames: readonly FramePlacement[]): void;
	/** 绘制路径上调用：只存数、排一次泵，不碰 React。 */
	setDemand(demand: CaptureDemand): void;
	invalidate(frameId: string): void;
	invalidateAll(): void;
	/** 外部条件变了（构建错误清掉、iframe 渲染完）：重新看一遍能不能开工。 */
	poke(): void;
	dispose(): void;
}

/** 停手多久后才截比基础层更清晰的块：它们的编码会卡宿主 UI 线程最多 30ms。 */
export const IDLE_MS = 200;
export const ANTICIPATE_IDLE_MS = 1_500;
/**
 * 5 级及以后（屏外重截、预取、预判）合用的槽位数：agent 每几秒改一次共享文件时，全量重截
 * 不能占满 CPU。4 级（远处的基础块头一次截）不受限：只在冷启动时有一回，停手后用满全部
 * 槽位，铺满整张画布不能因此变慢。
 */
const FAR_SLOTS = 1;
const FAR_CLASS = 5;
/**
 * 两个槽位换倍率之间至少隔这么久。换一次就是主进程里销毁、新建一个窗口，实测放大后三块
 * 清晰块同时排上、三个槽位一起换时主进程停了 82–116ms，画布跟着掉了一个同样长的帧；
 * 隔开后每次只有一个窗口的开销，其余的块先排在已经换好的那个槽位上。
 */
export const SWITCH_SPACING_MS = 1_000;
/** 手势进行中最多这么频繁地看一次队列：那时只放行视口内缺的基础块。 */
const INTERACTING_PUMP_MS = 100;
/** 预判只做视口中心附近的这几帧：全局视图下几十帧全做一遍高倍图是几百次截图。 */
const ANTICIPATE_MAX_FRAMES = 6;
const ANTICIPATE_SCREENS = 2;
const DEFAULT_QUALITY = 0.9;
/**
 * 同一版内容的一块最多试几次。离屏窗口在重页面（几万个节点的长图、超宽全景）上偶尔
 * 等不到就绪，压力过去再来一次多半就好；一直不行的（页面本身坏了）不能无限重来。
 */
export const MAX_CAPTURE_ATTEMPTS = 3;
/**
 * 第 n 次失败后等 n 倍这么久再试：给正在忙的宿主和引擎让路。视口里的块（0–2 级）不等：
 * 用户正看着它，退避的几秒就是几秒的糊图。
 */
export const RETRY_BACKOFF_MS = 3_000;

interface Candidate {
	frameId: string;
	ratio: number;
	tiles: { index: number; rect: TileRect }[];
	rect: TileRect;
	cls: number;
	distance: number;
	snap: FrameRaster;
}

/** 0–2 级都压在视口上。 */
const ON_SCREEN_CLASS = 2;
/**
 * 帧的源码变了之后这么久之内开始的截图不作数：指纹是开工时读的，离屏页面那时可能还没
 * 收到热更新，截到的是改之前的样子，却按新指纹存下、重启后照样被当成新的。在 agent 连续
 * 改稿的压测里，截完能稳定复现的帧上，这类截图 54 张里有 11 张安静后重截结果不同。
 * 这样的块在帧安静这么久之后再截一次确认（视口里的按 2 级，其余按 5 级）。
 */
export const SETTLE_AFTER_CHANGE_MS = 1_500;

const realClock: Clock = {
	now: () => performance.now(),
	setTimeout: (run, ms) => setTimeout(run, ms),
	clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

function keyOf(frameId: string, ratio: number, index: number): string {
	return `${frameId}\u0000${ratio}\u0000${index}`;
}

function distanceTo(rect: TileRect, x: number, y: number): number {
	const dx = Math.max(rect.x - x, 0, x - (rect.x + rect.width));
	const dy = Math.max(rect.y - y, 0, y - (rect.y + rect.height));
	return Math.hypot(dx, dy);
}

export function createCaptureScheduler(options: CaptureSchedulerOptions): CaptureScheduler {
	const { store, capturer, ingest, cacheKey, dpr } = options;
	const clock = options.clock ?? realClock;
	const quality = options.quality ?? DEFAULT_QUALITY;
	const ratios = captureRatios(dpr);
	const topRatio = ratios[ratios.length - 1];

	let frames: readonly FramePlacement[] = [];
	let demand: CaptureDemand | null = null;
	/** 打开画布算一次「刚操作过」：高倍块等用户先看一眼再说，不和冷启动的基础层抢。 */
	let lastInteraction = clock.now();
	let timer: unknown = null;
	let timerDue = Number.POSITIVE_INFINITY;
	let disposed = false;
	/** 正在截（含摄入）的块，防止同一块排两次。 */
	const inflight = new Set<string>();
	/** 占着离屏窗口的槽位 → 是否是「远处」的任务。 */
	const busy = new Map<number, boolean>();
	/** 槽位上一次截的帧：同一帧的下一块优先给它，离屏窗口不用切路由。 */
	const slotFrame = new Map<number, string>();
	const slotRatio = new Map<number, number>();
	let lastSwitchAt = Number.NEGATIVE_INFINITY;
	/**
	 * 宿主的截图窗口换倍率就得换一个新窗口、重新加载页面（换过缩放的窗口出的字不准），所以
	 * 槽位尽量不换倍率：先挑上次就截这个倍率的，其次是还没用过的。都没有、又已经有槽位在截
	 * 这个倍率时（它正忙）：
	 * - 屏外的重截与预取（5 级起）等它空出来；
	 * - 视口里的块、头一次铺的远处基础块再让一个槽位换过来（用户正看着，铺满整张画布也不能
	 *   因此变慢），但两次换之间隔开 SWITCH_SPACING_MS，见那里。
	 * 同样合适的槽位里再挑刚截过这一帧的：离屏窗口不必切路由。交回 null 表示这一轮先不截。
	 */
	const pickSlot = (free: number[], candidate: Candidate): number | null => {
		const matching = free.filter((slot) => slotRatio.get(slot) === candidate.ratio);
		const fresh = matching.length > 0 ? matching : free.filter((slot) => !slotRatio.has(slot));
		if (fresh.length === 0 && [...slotRatio.values()].includes(candidate.ratio)) {
			if (candidate.cls >= FAR_CLASS || clock.now() - lastSwitchAt < SWITCH_SPACING_MS) return null;
		}
		const usable = fresh.length > 0 ? fresh : free;
		return usable.find((slot) => slotFrame.get(slot) === candidate.frameId) ?? usable[0];
	};
	/**
	 * 截失败的块 → 失败时的代数、已试次数、下次能试的时刻。同一版内容退避着重试几次，
	 * 仍不行就停到内容变了（代数变了）为止，免得死循环烧 CPU。
	 */
	const failed = new Map<string, { generation: number; attempts: number; retryAt: number }>();
	/** 各帧内容最近一次变（代数变）的时刻。第一次见到的帧算「早就是这样」。 */
	const changes = new Map<string, { generation: number; at: number }>();
	const changedAt = (frameId: string, generation: number): number => {
		const known = changes.get(frameId);
		if (known?.generation === generation) return known.at;
		const at = known ? clock.now() : Number.NEGATIVE_INFINITY;
		changes.set(frameId, { generation, at });
		return at;
	};
	/** 截得太早、等帧安静下来要再截一次确认的块（见 SETTLE_AFTER_CHANGE_MS），按帧分。 */
	const unconfirmed = new Map<string, Map<string, { ratio: number; index: number; rect: TileRect; generation: number }>>();
	/** 这一块此刻因为截失败而不该排：试满了，或还在退避期（到点叫醒一次）。 */
	const held = (key: string, generation: number, cls: number): boolean => {
		const failure = failed.get(key);
		if (!failure || failure.generation !== generation) return false;
		if (failure.attempts >= MAX_CAPTURE_ATTEMPTS) return true;
		if (cls <= ON_SCREEN_CLASS) return false;
		const wait = failure.retryAt - clock.now();
		if (wait <= 0) return false;
		schedule(wait);
		return true;
	};

	const schedule = (delay: number): void => {
		if (disposed) return;
		const due = clock.now() + delay;
		if (timer !== null && timerDue <= due) return;
		if (timer !== null) clock.clearTimeout(timer);
		timerDue = due;
		timer = clock.setTimeout(pump, delay);
	};

	const collect = (): Candidate[] => {
		const viewport = demand?.viewport ?? null;
		const near = viewport ? inflateRect(viewport, viewport.width, viewport.height) : null;
		const cx = viewport ? viewport.x + viewport.width / 2 : 0;
		const cy = viewport ? viewport.y + viewport.height / 2 : 0;
		const ratioNow = demand ? captureRatioFor(demand.zoom, dpr) : BASE_RATIO;
		const screenHeight = viewport && demand ? viewport.height * demand.zoom : 0;
		const candidates: Candidate[] = [];
		const worldOf = (frame: FramePlacement, snap: FrameRaster): TileRect => ({
			x: frame.x,
			y: frame.y,
			width: snap.width,
			height: snap.height,
		});

		const anticipated = new Set<string>();
		if (viewport && topRatio > BASE_RATIO) {
			const visible: { id: string; distance: number }[] = [];
			for (const frame of frames) {
				const snap = store.snapshot(frame.id);
				if (snap && rectsIntersect(viewport, worldOf(frame, snap))) {
					visible.push({ id: frame.id, distance: distanceTo(worldOf(frame, snap), cx, cy) });
				}
			}
			visible.sort((a, b) => a.distance - b.distance);
			for (const item of visible.slice(0, ANTICIPATE_MAX_FRAMES)) anticipated.add(item.id);
		}

		for (const frame of frames) {
			const snap = store.snapshot(frame.id);
			if (!snap || options.isBlocked?.(frame.id)) continue;
			const active = frame.id === demand?.activeFrameId;
			const tileWorldOf = (rect: TileRect): TileRect => ({
				x: frame.x + rect.x,
				y: frame.y + rect.y,
				width: rect.width,
				height: rect.height,
			});
			const baseClass = (missing: boolean, rect: TileRect): number => {
				const tileWorld = tileWorldOf(rect);
				if (viewport !== null && rectsIntersect(viewport, tileWorld)) return missing ? 0 : 1;
				if (!missing) return 5;
				return near !== null && rectsIntersect(near, tileWorld) ? 3 : 4;
			};
			const push = (ratio: number, index: number, rect: TileRect, cls: number): void => {
				const key = keyOf(frame.id, ratio, index);
				if (inflight.has(key) || held(key, snap.generation, cls)) return;
				const tileWorld = tileWorldOf(rect);
				candidates.push({
					frameId: frame.id,
					ratio,
					tiles: [{ index, rect }],
					rect,
					cls,
					distance: distanceTo(tileWorld, cx, cy),
					snap,
				});
			};

			const changed = changedAt(frame.id, snap.generation);
			const base = snap.layers.find((layer) => layer.ratio === BASE_RATIO);
			base?.grid.forEach((rect, index) => {
				const tile = base.tiles[index];
				// 在操作的那一帧显示的是活体，只补缺的（改了尺寸之后交互期要拿位图顶替它）。
				if (tile !== null && (active || tile.generation >= snap.generation)) return;
				push(BASE_RATIO, index, rect, baseClass(tile === null, rect));
			});
			const pendingConfirm = unconfirmed.get(frame.id);
			if (pendingConfirm && !active) {
				const quietFor = clock.now() - changed;
				for (const [key, tile] of pendingConfirm) {
					// 帧又变了：新内容本来就要重截，这一张不用再确认。
					if (tile.generation !== snap.generation) pendingConfirm.delete(key);
					else if (quietFor < SETTLE_AFTER_CHANGE_MS) schedule(SETTLE_AFTER_CHANGE_MS - quietFor);
					else {
						const visible = viewport !== null && rectsIntersect(viewport, tileWorldOf(tile.rect));
						push(tile.ratio, tile.index, tile.rect, visible ? ON_SCREEN_CLASS : FAR_CLASS);
					}
				}
				if (pendingConfirm.size === 0) unconfirmed.delete(frame.id);
			}
			if (active || !viewport || !near) continue;

			const sharp = ratioNow > BASE_RATIO ? snap.layers.find((layer) => layer.ratio === ratioNow) : undefined;
			const taken = new Set<number>();
			sharp?.grid.forEach((rect, index) => {
				const tile = sharp.tiles[index];
				const tileWorld = tileWorldOf(rect);
				if (rectsIntersect(viewport, tileWorld)) {
					if (tile === null || tile.generation < snap.generation) push(ratioNow, index, rect, 2);
					taken.add(index);
				} else if (tile === null && rectsIntersect(near, tileWorld)) {
					push(ratioNow, index, rect, 6);
					taken.add(index);
				}
			});

			if (!anticipated.has(frame.id)) continue;
			const top = snap.layers.find((layer) => layer.ratio === topRatio);
			top?.grid.forEach((rect, index) => {
				if (top.tiles[index] !== null || rect.y >= ANTICIPATE_SCREENS * screenHeight) return;
				if (top === sharp && taken.has(index)) return;
				push(topRatio, index, rect, 7);
			});
		}
		candidates.sort((a, b) => a.cls - b.cls || a.distance - b.distance);
		return candidates;
	};

	const run = async (candidate: Candidate, slot: number, far: boolean): Promise<void> => {
		const key = keyOf(candidate.frameId, candidate.ratio, candidate.tiles[0].index);
		inflight.add(key);
		busy.set(slot, far);
		slotFrame.set(slot, candidate.frameId);
		if (slotRatio.has(slot) && slotRatio.get(slot) !== candidate.ratio) lastSwitchAt = clock.now();
		slotRatio.set(slot, candidate.ratio);
		const job: CaptureJob = {
			frameId: candidate.frameId,
			ratio: candidate.ratio,
			rect: candidate.rect,
			tiles: candidate.tiles,
			frame: { width: candidate.snap.width, height: candidate.snap.height },
			generation: candidate.snap.generation,
			stamp: store.stampOf(candidate.frameId),
		};
		const early = clock.now() - changedAt(job.frameId, job.generation) < SETTLE_AFTER_CHANGE_MS;
		let slotFree = false;
		const freeSlot = (): void => {
			if (slotFree) return;
			slotFree = true;
			busy.delete(slot);
			schedule(0);
		};
		try {
			const outcome = await capturer.capture(job, slot);
			// 窗口一空出来就能截下一块，摄入在 Worker 里并行跑。
			freeSlot();
			if (disposed) return;
			const usedAt = Date.now();
			const record = (index: number, rect: TileRect, ratio: number) => ({
				frameId: job.frameId,
				ratio,
				index,
				rect,
				frameWidth: job.frame.width,
				frameHeight: job.frame.height,
				stamp: job.stamp,
				usedAt,
			});
			const ingested = await ingest({
				cacheKey,
				dataUrl: outcome.dataUrl,
				sourceRatio: outcome.scaleFactor > 0 ? outcome.scaleFactor : job.ratio,
				sourceRect: job.rect,
				targetRatio: job.ratio,
				quality,
				tiles: job.tiles.map((tile) => ({
					rect: tile.rect,
					record: record(tile.index, tile.rect, job.ratio),
					derived: job.ratio === BASE_RATIO ? DERIVED_RATIOS.map((ratio) => record(tile.index, tile.rect, ratio)) : [],
				})),
			});
			if (disposed) return;
			job.tiles.forEach((tile, position) => {
				const result = ingested[position];
				if (!result) return;
				const commit = {
					frameId: job.frameId,
					index: tile.index,
					generation: job.generation,
					stamp: job.stamp,
					rect: tile.rect,
					persisted: result.persisted,
				};
				// 派生块先落：基础块一落地帧就算「截齐」，远景要用的低倍层那时也该在。
				result.derived.forEach((blob, level) => store.commit({ ...commit, ratio: DERIVED_RATIOS[level], blob }));
				store.commit({ ...commit, ratio: job.ratio, blob: result.blob });
			});
			// 截成了就清掉这块的失败记录：以后同一版内容要重截（读不回来、被挤出内存）时从头算次数，
			// 而不是接着上一轮的失败，一次超时就判死。
			failed.delete(key);
			const pendingConfirm = unconfirmed.get(job.frameId) ?? new Map();
			if (early) {
				const [tile] = job.tiles;
				pendingConfirm.set(key, { ratio: job.ratio, index: tile.index, rect: tile.rect, generation: job.generation });
				unconfirmed.set(job.frameId, pendingConfirm);
			} else pendingConfirm.delete(key);
		} catch (error) {
			if (disposed) return;
			const previous = failed.get(key);
			const attempts = previous && previous.generation === job.generation ? previous.attempts + 1 : 1;
			failed.set(key, { generation: job.generation, attempts, retryAt: clock.now() + RETRY_BACKOFF_MS * attempts });
			options.onFailure?.(job.frameId, error, attempts >= MAX_CAPTURE_ATTEMPTS);
		} finally {
			freeSlot();
			inflight.delete(key);
			schedule(0);
		}
	};

	function pump(): void {
		timer = null;
		timerDue = Number.POSITIVE_INFINITY;
		if (disposed || !store.isReady()) return;
		const candidates = collect();
		const interacting = demand?.interacting ?? false;
		const idleFor = interacting ? 0 : clock.now() - lastInteraction;
		const freeSlots = (): number[] => {
			const free: number[] = [];
			for (let slot = 0; slot < capturer.slots; slot += 1) if (!busy.has(slot)) free.push(slot);
			return free;
		};
		// 槽位刚截完 F 的一块：同级里 F 的下一块提到最前，离屏窗口不必切路由。
		for (const slot of freeSlots()) {
			const last = slotFrame.get(slot);
			const index = last === undefined ? -1 : candidates.findIndex((candidate) => candidate.frameId === last);
			if (index > 0 && candidates[index].cls === candidates[0].cls) candidates.unshift(...candidates.splice(index, 1));
		}
		let wake = Number.POSITIVE_INFINITY;
		for (const candidate of candidates) {
			const free = freeSlots();
			if (free.length === 0) break;
			if (interacting) {
				// 手势进行中只放行视口内缺的基础块，且只占一个槽：其余的编码都会卡输入。
				if (candidate.cls !== 0 || busy.size > 0) continue;
			} else {
				const need = candidate.cls >= 7 ? ANTICIPATE_IDLE_MS : candidate.cls >= 2 ? IDLE_MS : 0;
				if (idleFor < need) {
					wake = Math.min(wake, need - idleFor);
					continue;
				}
			}
			const far = candidate.cls >= FAR_CLASS;
			if (far && [...busy.values()].filter(Boolean).length >= FAR_SLOTS) continue;
			const slot = pickSlot(free, candidate);
			if (slot !== null) void run(candidate, slot, far);
			// 等的可能是「离上次换倍率够久」：到点再看一遍，那时没有槽位空出来也要能放行。
			else wake = Math.min(wake, Math.max(lastSwitchAt + SWITCH_SPACING_MS - clock.now(), INTERACTING_PUMP_MS));
		}
		if (wake < Number.POSITIVE_INFINITY) schedule(wake);
	}

	return {
		setFrames(next) {
			frames = next;
			schedule(0);
		},
		setDemand(next) {
			demand = next;
			if (next.interacting) lastInteraction = clock.now();
			schedule(next.interacting ? INTERACTING_PUMP_MS : 0);
		},
		invalidate(frameId) {
			store.invalidate(frameId);
			schedule(0);
		},
		invalidateAll() {
			failed.clear();
			for (const frame of frames) store.invalidate(frame.id);
			schedule(0);
		},
		poke() {
			schedule(0);
		},
		dispose() {
			disposed = true;
			if (timer !== null) clock.clearTimeout(timer);
			timer = null;
		},
	};
}
