/**
 * 画布视口（平移 + 缩放）的唯一实现。
 *
 * 编辑态画布（DesignCanvas）与分享包的只读画布（preview/PreviewCanvas）用的是同
 * 一套手感：滚轮平移、Ctrl/⌘+滚轮绕光标无级缩放、托手拖拽、按钮缩放。这些规则里
 * 有几条不是随便写的（见下），两处各写一遍必然漂开，所以收在这里。
 *
 * 关键约束：
 * - 平移途中不进 React state。每个 pointermove / wheel tick 都重渲染的话，画布上
 *   N 个 iframe 的子树会把合成器饿死，整窗口高频闪烁。平移只改 world 层那一个
 *   transform，落定（松手 / 滚停）才回到 state。
 * - 因此 {@link ViewportController.viewportRef} 才是权威值，state 只是「落定后的
 *   快照」，供需要重渲染的东西（反向缩放的标题、手柄）读。
 */
import { type MutableRefObject, type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export interface Viewport {
	x: number;
	y: number;
	zoom: number;
}

/**
 * 只取滚轮事件里视口逻辑真正用到的字段。
 *
 * 不直接收 WheelEvent：编辑态画布的滚轮有一半来自跨源 iframe——事件落在 iframe 的
 * 文档上，画布层根本收不到，只能由引擎 bridge 把这几个数值转发出来。
 */
export interface ViewportWheel {
	deltaX: number;
	deltaY: number;
	clientX: number;
	clientY: number;
	ctrlKey: boolean;
	metaKey: boolean;
}

export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 4;
/** 按钮缩放的每档倍率。 */
const ZOOM_STEP = 1.2;
/**
 * 缩放/平移停下多久算「这一趟操作结束」：滚轮的视口在这时才回 state 并持久化，画布也在
 * 同一刻恢复成完整形态。
 *
 * 留 220ms 是因为触控板的惯性滚动会在停顿后再补几个 tick，收得太急的话，一次连续操作里
 * 动画层会亮灭好几回，比不拍平还晃眼。视口落定与「操作结束」必须是同一刻：两者错开的话，
 * 每趟手势末尾整棵画布树要连着重渲染两次，后一次还撞在活体 frame 恢复上。
 */
const INTERACT_SETTLE_MS = 220;

export function clampZoom(zoom: number): number {
	return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

/**
 * world 层上的 `--astravia-design-lscale`：画框标题、手柄、浮层按它反向缩放，任何缩放下都是屏幕上
 * 同样的大小。上限 8 是为了画布缩到很小时那些装饰件不至于比画框本身还大。
 *
 * 只此一处定义：它既由 React 写进 worldStyle（落定后的快照），也在缩放途中由
 * paintViewport 直接写 DOM，两边漂开的话缩放中途标题会一跳。
 */
export function inverseScale(zoom: number): number {
	return Math.min(1 / zoom, 8);
}

/**
 * 单个滚轮事件折算成缩放倍率时，delta 的上限。
 *
 * 触控板捏合每个事件只给 1–10 的小 delta，指数换算刚好顺滑；但 Windows 上鼠标滚轮
 * 一格就是 deltaY=100，按 e^(delta×0.01) 一格就乘 e≈2.7——37% 一下跳到 100%。
 * 封顶 20 后一格约 1.22 倍，与缩放按钮的一档（ZOOM_STEP）相当，捏合不受影响。
 */
const WHEEL_ZOOM_MAX_DELTA = 20;

/** 一个 Ctrl/⌘ + 滚轮事件对应的缩放倍率。 */
export function wheelZoomFactor(deltaY: number): number {
	const delta = Math.max(-WHEEL_ZOOM_MAX_DELTA, Math.min(WHEEL_ZOOM_MAX_DELTA, deltaY));
	return Math.exp(-delta * 0.01);
}

/**
 * 绕定点缩放：`anchor` 是容器内坐标，缩放前后它对应的世界点保持不动。
 * 光标缩放与按钮缩放（锚点取容器中心）共用它。
 */
export function zoomAround(current: Viewport, nextZoom: number, anchorX: number, anchorY: number): Viewport {
	const zoom = clampZoom(nextZoom);
	const scale = zoom / current.zoom;
	return {
		zoom,
		x: anchorX - (anchorX - current.x) * scale,
		y: anchorY - (anchorY - current.y) * scale,
	};
}

/**
 * 让一组内容在容器里「完整可见」的视口。`padding` 是四周留白（屏幕像素）。
 * 内容为空或容器还没量到尺寸时返回 null，调用方保持现状。
 */
export function fitViewport(
	content: { x: number; y: number; width: number; height: number } | null,
	size: { width: number; height: number },
	padding: number,
	maxZoom = 1,
): Viewport | null {
	if (!content || content.width <= 0 || content.height <= 0) return null;
	if (size.width <= 0 || size.height <= 0) return null;
	const usableWidth = Math.max(size.width - padding * 2, 1);
	const usableHeight = Math.max(size.height - padding * 2, 1);
	const zoom = clampZoom(Math.min(usableWidth / content.width, usableHeight / content.height, maxZoom));
	return {
		zoom,
		x: (size.width - content.width * zoom) / 2 - content.x * zoom,
		y: (size.height - content.height * zoom) / 2 - content.y * zoom,
	};
}

interface UseViewportOptions {
	/** 初始视口（编辑态从 manifest.canvas 读回，只读画布进来时 fit 一次）。 */
	initial: Viewport;
	/**
	 * 视口落定时调用一次（松手、滚停、缩放、直接落值）。编辑态用它写回 manifest；
	 * 只读画布不传——分享包不该被预览改写。
	 */
	onCommit?: (viewport: Viewport) => void;
	/**
	 * 实时绘制之后、以及容器尺寸变化之后调用，参数是此刻的权威视口与容器尺寸。
	 * 用于更新按可见范围推导的东西（画布的视口裁剪），这条路不经过 state。
	 *
	 * 尺寸随参数下发而不是让调用方去读 `sizeRef`：那样回调就要依赖本 hook 的返回值，
	 * 而它本身是 hook 的入参，绕不开。`interacting` 同理：手势途中 state 里那份领先
	 * 不了 ref，按需截图要知道这一帧是不是还在手势里。
	 */
	onPaint?: (viewport: Viewport, size: { width: number; height: number }, interacting: boolean) => void;
}

export interface ViewportController {
	/** 落定后的视口快照，需要重渲染的东西读它。 */
	viewport: Viewport;
	/** 权威值，平移途中领先于 state。高频回调（拖拽、吸附换算）读它。 */
	viewportRef: MutableRefObject<Viewport>;
	/** 挂到滚动/指针容器上，视口坐标换算以它的 bounding rect 为基准。 */
	containerRef: RefObject<HTMLDivElement | null>;
	/** 挂到被 transform 的那一层上。 */
	worldRef: RefObject<HTMLDivElement | null>;
	/** 容器像素尺寸，随 ResizeObserver 更新。 */
	sizeRef: MutableRefObject<{ width: number; height: number }>;
	applyWheel: (wheel: ViewportWheel) => void;
	beginPan: (pointerId: number, clientX: number, clientY: number) => void;
	/** 返回 true 表示这次移动被平移消费，调用方不必再做别的。 */
	panMove: (pointerId: number, clientX: number, clientY: number) => boolean;
	endPan: (pointerId: number) => boolean;
	/** 平移进行中（含滚轮平移还没落定）。 */
	isPanning: () => boolean;
	/**
	 * 这一趟缩放/平移还在进行（末尾带 {@link INTERACT_SETTLE_MS} 的静置）。
	 *
	 * 调用方据它把画布「拍平」：关掉逐帧重新光栅化的那些层（模糊流体、无限动画、
	 * 活体 iframe），操作结束再恢复。一趟操作只翻两次，不是每个 tick 都翻。
	 */
	interacting: boolean;
	/** 订阅缩放变化（含缩放途中的每一帧）。只给需要实时读数的小组件用。 */
	subscribeZoom: (listener: () => void) => () => void;
	zoomBy: (direction: 1 | -1) => void;
	/** 直接落一个视口（复位、居中、fit）。 */
	commitViewport: (next: Viewport) => void;
	/** 视口坐标 → 世界坐标。 */
	toWorld: (clientX: number, clientY: number) => { x: number; y: number };
	/** world 层的 transform 与反向缩放变量，供调用方拼进 style。 */
	worldTransform: string;
}

export function useViewport({ initial, onCommit, onPaint }: UseViewportOptions): ViewportController {
	const containerRef = useRef<HTMLDivElement | null>(null);
	const worldRef = useRef<HTMLDivElement | null>(null);
	const sizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });
	/** 缓存容器边界，避免每次 wheel / pointermove 触发同步强制回流（getBoundingClientRect）。 */
	const boundsRef = useRef<{ left: number; top: number; width: number; height: number } | null>(null);
	const [viewport, setViewport] = useState<Viewport>(initial);
	const viewportRef = useRef(viewport);
	/** 平移进行中的实时视口。非 null 时 DOM 上的 transform 由它驱动，state 落后一步。 */
	const panLiveRef = useRef<Viewport | null>(null);
	// 平移途中 viewportRef 才是权威值（滚轮/拖拽逐帧写它、不进 state）。这里无条件回写
	// 会把它打回上一次提交的 state：滚动途中只要有一次重渲染（裁剪范围重算、frame 上报
	// 渲染完成…），下一个滚轮 tick 就从旧位置重算，画布随机弹回起点。
	if (!panLiveRef.current) viewportRef.current = viewport;

	const dragRef = useRef<{ pointerId: number; startX: number; startY: number; origin: Viewport } | null>(null);
	const rafRef = useRef<number | null>(null);
	const lastNotifiedZoomRef = useRef(initial.zoom);
	const lastLscaleZoomRef = useRef<number | null>(null);

	/**
	 * 这一趟操作还在进行。走 state 是因为调用方要据它换类名/换渲染形态，但翻转只发生
	 * 在一趟操作的头尾各一次——中间每个 tick 仍然只碰 DOM，不进 React。
	 */
	const [interacting, setInteracting] = useState(false);
	const interactingRef = useRef(false);
	const interactSettleRef = useRef<number | null>(null);

	// 回调按 ref 取用：调用方给的是内联函数时，不该让每次渲染都重建整套 handler
	// （applyWheel 会被挂进原生 wheel 监听，重建就是一次解绑重绑）。
	const commitRef = useRef(onCommit);
	commitRef.current = onCommit;
	const paintRef = useRef(onPaint);
	paintRef.current = onPaint;

	const readBounds = useCallback((): { left: number; top: number; width: number; height: number } | null => {
		const cached = boundsRef.current;
		if (cached && (cached.width > 0 || cached.height > 0)) return cached;
		const container = containerRef.current;
		if (!container) return null;
		const rect = container.getBoundingClientRect();
		const next = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
		boundsRef.current = next.width > 0 || next.height > 0 ? next : null;
		return next;
	}, []);

	/**
	 * 缩放读数（ControlBar 的百分比）的订阅者。
	 *
	 * 缩放途中权威值只在 DOM 和 ref 里走，画布整棵树不重渲染——但那个百分比必须实时
	 * 跟手，否则捏合时它会僵在原地、松手才跳一下。所以单独开一条订阅：只有那一个
	 * 小组件跟着 tick 重渲染。
	 */
	const zoomListenersRef = useRef<Set<() => void>>(new Set());
	const subscribeZoom = useCallback((listener: () => void): (() => void) => {
		zoomListenersRef.current.add(listener);
		return () => {
			zoomListenersRef.current.delete(listener);
		};
	}, []);
	const notifyZoomIfChanged = useCallback((zoom: number): void => {
		if (lastNotifiedZoomRef.current === zoom) return;
		lastNotifiedZoomRef.current = zoom;
		for (const listener of zoomListenersRef.current) listener();
	}, []);

	const commit = useCallback(
		(next: Viewport): void => {
			setViewport(next);
			commitRef.current?.(next);
			notifyZoomIfChanged(next.zoom);
		},
		[notifyZoomIfChanged],
	);

	const paintViewport = useCallback(
		(next: Viewport, forceLscale = false): void => {
			const world = worldRef.current;
			if (world) {
				world.style.transform = `translate(${next.x}px, ${next.y}px) scale(${next.zoom})`;
				// 纯平移不改 zoom 时不要碰 --astravia-design-lscale，避免触发整棵世界树自定义属性级联重算。
				if (forceLscale || lastLscaleZoomRef.current !== next.zoom) {
					lastLscaleZoomRef.current = next.zoom;
					world.style.setProperty("--astravia-design-lscale", String(inverseScale(next.zoom)));
				}
			}
			notifyZoomIfChanged(next.zoom);
		},
		[notifyZoomIfChanged],
	);

	/** 把高频 pointermove 折叠到每帧一次实际绘制。 */
	const schedulePaint = useCallback((): void => {
		if (rafRef.current !== null) return;
		rafRef.current = window.requestAnimationFrame(() => {
			rafRef.current = null;
			const live = panLiveRef.current;
			if (!live) return;
			paintViewport(live);
			paintRef.current?.(live, sizeRef.current, interactingRef.current);
		});
	}, [paintViewport]);

	useEffect(() => {
		const container = containerRef.current;
		if (!container) return;
		const invalidateBounds = (): void => {
			boundsRef.current = null;
		};
		const observer = new ResizeObserver(() => {
			boundsRef.current = null;
			sizeRef.current = { width: container.clientWidth, height: container.clientHeight };
			paintRef.current?.(panLiveRef.current ?? viewportRef.current, sizeRef.current, interactingRef.current);
		});
		observer.observe(container);
		window.addEventListener("resize", invalidateBounds, { passive: true });
		window.addEventListener("scroll", invalidateBounds, { passive: true, capture: true });
		return () => {
			observer.disconnect();
			window.removeEventListener("resize", invalidateBounds);
			window.removeEventListener("scroll", invalidateBounds, true);
		};
	}, []);

	// 平移途中若因别的原因（内容变化、活动态更新）触发了渲染，React 会用落后的 state
	// 覆盖 transform 把画布弹回去；这里在提交后、绘制前再抹一次实时值。
	useLayoutEffect(() => {
		if (panLiveRef.current) paintViewport(panLiveRef.current, true);
	});

	useEffect(
		() => () => {
			if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
			if (interactSettleRef.current !== null) window.clearTimeout(interactSettleRef.current);
		},
		[],
	);

	/**
	 * 标记这一趟操作还在进行，并把收尾推到最后一个 tick 之后 {@link INTERACT_SETTLE_MS}。
	 *
	 * 收尾在同一个任务里做两件事：实时视口回 state、`interacting` 落回 false。
	 * React 把同一任务里的两次 setState 批成一次渲染。拖手平移松手后同样走这个收尾，
	 * 避免松手和恢复完整形态错开造成两次整树重渲染；还在拖着时不收，等 endPan 放行。
	 */
	const markInteracting = useCallback((): void => {
		if (!interactingRef.current) {
			interactingRef.current = true;
			setInteracting(true);
		}
		if (interactSettleRef.current !== null) window.clearTimeout(interactSettleRef.current);
		interactSettleRef.current = window.setTimeout(() => {
			interactSettleRef.current = null;
			if (dragRef.current) return;
			const settled = panLiveRef.current;
			if (settled) {
				panLiveRef.current = null;
				commit(settled);
			}
			interactingRef.current = false;
			setInteracting(false);
		}, INTERACT_SETTLE_MS);
	}, [commit]);

	const commitViewport = useCallback(
		(next: Viewport): void => {
			panLiveRef.current = null;
			viewportRef.current = next;
			lastLscaleZoomRef.current = next.zoom;
			commit(next);
		},
		[commit],
	);

	/** Ctrl/⌘ + wheel → 绕光标无级缩放；普通滚轮 → 平移。 */
	const applyWheel = useCallback(
		(wheel: ViewportWheel): void => {
			if (!containerRef.current) return;
			markInteracting();
			const current = viewportRef.current;
			// 缩放与平移走同一条路：逐 tick 只碰 DOM，这一趟操作收尾时再落 state 与磁盘（见 markInteracting）。
			// 普通滚轮平移根本不需要容器坐标，不触碰 getBoundingClientRect / boundsRef。
			let next: Viewport;
			if (wheel.ctrlKey || wheel.metaKey) {
				const bounds = readBounds();
				next = zoomAround(
					current,
					current.zoom * wheelZoomFactor(wheel.deltaY),
					wheel.clientX - (bounds?.left ?? 0),
					wheel.clientY - (bounds?.top ?? 0),
				);
			} else {
				next = { ...current, x: current.x - wheel.deltaX, y: current.y - wheel.deltaY };
			}
			viewportRef.current = next;
			panLiveRef.current = next;
			schedulePaint();
		},
		[markInteracting, readBounds, schedulePaint],
	);

	const beginPan = useCallback(
		(pointerId: number, clientX: number, clientY: number): void => {
			markInteracting();
			dragRef.current = { pointerId, startX: clientX, startY: clientY, origin: viewportRef.current };
		},
		[markInteracting],
	);

	const panMove = useCallback(
		(pointerId: number, clientX: number, clientY: number): boolean => {
			const drag = dragRef.current;
			if (!drag || drag.pointerId !== pointerId) return false;
			markInteracting();
			const next = {
				...drag.origin,
				x: drag.origin.x + (clientX - drag.startX),
				y: drag.origin.y + (clientY - drag.startY),
			};
			viewportRef.current = next;
			panLiveRef.current = next;
			schedulePaint();
			return true;
		},
		[markInteracting, schedulePaint],
	);

	const endPan = useCallback(
		(pointerId: number): boolean => {
			const drag = dragRef.current;
			if (!drag || drag.pointerId !== pointerId) return false;
			dragRef.current = null;
			if (rafRef.current !== null) {
				window.cancelAnimationFrame(rafRef.current);
				rafRef.current = null;
				if (panLiveRef.current) {
					paintViewport(panLiveRef.current);
					paintRef.current?.(panLiveRef.current, sizeRef.current, interactingRef.current);
				}
			}
			// 与 interacting 落回合并到同一个收尾任务，松手后只触发一次 React 提交。
			markInteracting();
			return true;
		},
		[markInteracting, paintViewport],
	);

	const isPanning = useCallback((): boolean => dragRef.current !== null || panLiveRef.current !== null, []);

	const zoomBy = useCallback(
		(direction: 1 | -1): void => {
			const bounds = readBounds();
			const current = viewportRef.current;
			const nextZoom = direction === 1 ? current.zoom * ZOOM_STEP : current.zoom / ZOOM_STEP;
			commitViewport(zoomAround(current, nextZoom, (bounds?.width ?? 0) / 2, (bounds?.height ?? 0) / 2));
		},
		[commitViewport, readBounds],
	);

	const toWorld = useCallback(
		(clientX: number, clientY: number): { x: number; y: number } => {
			const bounds = readBounds();
			const current = viewportRef.current;
			const localX = clientX - (bounds?.left ?? 0);
			const localY = clientY - (bounds?.top ?? 0);
			return { x: (localX - current.x) / current.zoom, y: (localY - current.y) / current.zoom };
		},
		[readBounds],
	);

	return {
		viewport,
		viewportRef,
		containerRef,
		worldRef,
		sizeRef,
		applyWheel,
		beginPan,
		panMove,
		endPan,
		isPanning,
		interacting,
		subscribeZoom,
		zoomBy,
		commitViewport,
		toWorld,
		worldTransform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`,
	};
}
