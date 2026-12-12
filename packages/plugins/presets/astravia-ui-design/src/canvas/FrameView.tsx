import { useTranslation } from "@astravia-org/plugin-sdk";
import {
	type CSSProperties,
	memo,
	type PointerEvent as ReactPointerEvent,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { frameUrl } from "../astravia-design/frame-url";
import { frameRadius, type AstraviaDesignFrameEntry } from "../astravia-design/manifest-types";
import type { BridgeHub } from "./bridge-client";
import type { FrameActivity } from "./design-runtime";
import { FrameActivityOverlay } from "./FrameActivityOverlay";
import { FrameLoadingOverlay } from "./FrameLoadingOverlay";
import { FrameMenu, type FrameMenuItem } from "./FrameMenu";
import { FrameRadiusHandles } from "./FrameRadiusHandles";
import { FrameTitleInput } from "./FrameTitleInput";
import { type RasterView, tileInView, useFrameTiles } from "./raster/view";
import type { RasterLayer, TileRect } from "./raster/types";

type ResizeEdge = "nw" | "ne" | "sw" | "se" | "e" | "s";
/** 一次拖拽在改什么：整体位置，还是某条边/某个角。 */
export type FrameDragEdge = ResizeEdge | "move";

/**
 * 回调一律 frameId 优先、且由画布侧用 useCallback 固定住引用。
 *
 * 这不是风格问题：FrameView 走 memo，任何一个内联箭头函数（`() => selectFrame(frame.id)`）
 * 都会让每次画布重渲染都变成「全部 N 个 frame 重渲染」，memo 直接失效。
 */
interface FrameViewProps {
	frame: AstraviaDesignFrameEntry;
	port: number;
	/**
	 * 读当前缩放。改尺寸/移动要把指针位移换算成世界位移，需要 zoom；但不能作为 prop
	 * 下发——那样每个 wheel tick 都会重渲染所有 frame。视觉上的反向缩放走 CSS 变量
	 * `--astravia-design-lscale`（由画布在 world 层上设置）。
	 */
	getZoom(): number;
	bridge: BridgeHub;
	selected: boolean;
	/**
	 * 元素选择开着：画面区的指针事件直接交给 iframe。单独选中这个 frame 时就是 true，
	 * 所以 frame 自身的移动改走标题栏、缩放走四角手柄（手柄不随它隐藏）。
	 */
	entered: boolean;
	interactive: boolean;
	/** Resize handles show only for a lone selection — a group resize has no obvious meaning. */
	resizable: boolean;
	/**
	 * Frame Menu 的按钮（见 FrameMenu），由画布决定有哪些。null 或空表示不出现——
	 * 只有单独选中的那个 frame 拿得到，其余 frame 恒为 null，memo 不受影响。
	 */
	menuItems: readonly FrameMenuItem[] | null;
	/** Frame Menu 按钮下方的浮层挂载点（追问输入框经 portal 挂进来）。 */
	onMenuSlot(frameId: string, element: HTMLElement | null): void;
	/** false 时连 iframe 都还没挂（启动期的挂载节流），见 frame-raster.ts。 */
	mounted: boolean;
	/** false 时 iframe 收成 display:none，改用位图显示。 */
	live: boolean;
	/**
	 * 交互期临时显示位图：iframe 保持布局、只透明掉，好让从 frame 里起手的手势继续
	 * 把滚轮转发给画布。见 frame-raster.ts 的 isParked。
	 */
	parked: boolean;
	/**
	 * 位图来源（见 raster/view.ts）。FrameView 自己订阅这一帧的块：块落地只重渲染它
	 * 自己，画布不动。引用在一次打开里不变，memo 不受影响。
	 */
	rasters: RasterView | null;
	/** 变化时 iframe 的 URL 跟着变，强制它重新导航（刷新按钮走这条路）。 */
	reloadNonce: number;
	/**
	 * 该 frame 累计上报「已经画到屏幕上」的次数。位图向活体的交接必须等它自增，
	 * 不能用 iframe 的 onLoad——文档 load 远早于 React 应用渲染完（dev 下还要拉
	 * module graph、再 lazy 载入 frame chunk），那时切过去看到的是白板。
	 */
	paintTick: number;
	/** Live offset of the in-flight group move this frame takes part in. */
	moveDelta: { dx: number; dy: number } | null;
	/** 正在改尺寸时的实时矩形（由画布算出，含吸附与最小尺寸钳制）。 */
	resizeRect: { x: number; y: number; width: number; height: number } | null;
	/** 排列预览（拖 gap 期间）覆盖的位置，非 null 时压过 manifest 里的 x/y。 */
	placement: { x: number; y: number } | null;
	activity: FrameActivity | undefined;
	/** 非 null 时这一帧编译/渲染失败：盖住上一张位图，标题栏挂徽标（详情走 title）。 */
	buildError: string | null;
	/** true 时标题变成就地编辑的输入框（双击标题，或右键菜单里的重命名）。 */
	renaming: boolean;
	/**
	 * 右键「复制为图片」还在出图。离屏截图加写剪贴板要零点几秒到数秒（长图更久），
	 * 菜单一点就关，没有这个标记用户会以为没复制上、提前去粘贴或再点一次。
	 */
	copying: boolean;
	onSelect(frameId: string, additive: boolean): void;
	/** 右键：坐标是视口坐标（clientX/Y），由画布换算成容器内坐标定位菜单。 */
	onContextMenu(frameId: string, clientX: number, clientY: number): void;
	onRenameStart(frameId: string): void;
	/** 提交由画布落盘；标题没变或为空时画布自行忽略。 */
	onRenameCommit(frameId: string, title: string): void;
	onRenameCancel(): void;
	/**
	 * 拖拽的几何全归画布：移动要让整个选中集一起走，改尺寸要拿到旁边 frame 才能吸附，
	 * 两件事这一层都做不了。这里只管指针，位移原样上报（世界单位、不取整，取整与吸附
	 * 由画布决定），结果经 moveDelta / resizeRect 回来。
	 */
	onDragStart(frameId: string, edge: FrameDragEdge, additive: boolean): void;
	onDragDelta(dx: number, dy: number, bypassSnap: boolean): void;
	onDragEnd(): void;
	/** 圆角手柄松手：画布落盘。拖拽中的实时值只在本组件里，不上报。 */
	onRadiusCommit(frameId: string, radius: number): void;
}

interface DragState {
	pointerId: number;
	startX: number;
	startY: number;
	edge: FrameDragEdge;
}

/**
 * 收不到「画好了」信号时的兜底：iframe 加载完这么久之后照样交接。引擎渲染不出内容
 * （bridge 没装上、frame 抛错在边界里）时不能让位图永远盖着。
 */
const PAINT_FALLBACK_MS = 2_500;

interface TileImageView {
	/**
	 * 按「哪一层的哪一块的哪一张图」定，不随它此刻是底层还是覆盖层变：块从覆盖层转成底层时
	 * img 不重新挂载、不重新解码。重截换了图就是另一个 img，旧的按下面的规则垫到新的解码完。
	 */
	key: string;
	layer: "backdrop" | "under" | "over";
	url: string;
	rect: TileRect;
}

/** 一层里要挂 img 的块（有 URL 的）。indices 为 null 表示整层，否则只挂这几块。 */
function tileImages(
	layer: RasterLayer | null,
	kind: TileImageView["layer"],
	indices: readonly number[] | null = null,
): TileImageView[] {
	if (!layer) return [];
	const result: TileImageView[] = [];
	for (const index of indices ?? layer.grid.map((_, position) => position)) {
		const url = layer.tiles[index]?.url;
		if (url) result.push({ key: `${layer.ratio}:${index}:${url}`, layer: kind, url, rect: layer.grid[index] });
	}
	return result;
}

function sameImages(a: readonly TileImageView[], b: readonly TileImageView[]): boolean {
	return a.length === b.length && a.every((image, index) => image.key === b[index].key);
}

/** 块在 frame 里的位置，按截图时的 frame 尺寸折成百分比。 */
function tilePlacement(rect: TileRect, raster: { width: number; height: number } | null): CSSProperties {
	const width = raster?.width || rect.width;
	const height = raster?.height || rect.height;
	return {
		left: `${(rect.x / width) * 100}%`,
		top: `${(rect.y / height) * 100}%`,
		width: `${(rect.width / width) * 100}%`,
		height: `${(rect.height / height) * 100}%`,
	};
}

const ALL_HANDLES: readonly { edge: ResizeEdge; className: string }[] = [
	{ edge: "nw", className: "-left-1 -top-1 cursor-nwse-resize" },
	{ edge: "ne", className: "-right-1 -top-1 cursor-nesw-resize" },
	{ edge: "sw", className: "-bottom-1 -left-1 cursor-nesw-resize" },
	{ edge: "se", className: "-bottom-1 -right-1 cursor-nwse-resize" },
	{ edge: "e", className: "-right-1 top-1/2 -translate-y-1/2 cursor-ew-resize" },
	{ edge: "s", className: "-bottom-1 left-1/2 -translate-x-1/2 cursor-ns-resize" },
];
const EXPANDED_HANDLES: readonly { edge: ResizeEdge; className: string }[] = ALL_HANDLES.filter(
	({ edge }) => edge === "e",
);

/**
 * memo 是这层的性能前提：画布上任何一次状态变化（框选矩形、活动态、截图上报、
 * 缩放…）都会重渲染 DesignCanvas，N 个 frame 只应该做 N 次浅比较而不是 N 次
 * 重渲染。前提是 props 全都稳定——见 {@link FrameViewProps}。
 */
export const FrameView = memo(function FrameView({
	frame,
	port,
	getZoom,
	bridge,
	selected,
	entered,
	interactive,
	resizable,
	menuItems,
	onMenuSlot,
	mounted,
	live,
	parked,
	rasters,
	reloadNonce,
	paintTick,
	moveDelta,
	resizeRect,
	placement,
	activity,
	buildError,
	renaming,
	copying,
	onSelect,
	onContextMenu,
	onRenameStart,
	onRenameCommit,
	onRenameCancel,
	onDragStart,
	onDragDelta,
	onDragEnd,
	onRadiusCommit,
}: FrameViewProps) {
	const { t } = useTranslation();
	const iframeRef = useRef<HTMLIFrameElement | null>(null);
	const dragRef = useRef<DragState | null>(null);
	/**
	 * 正在拖拽。用来让遮罩在这段时间里保持可交互：从未选中态起手拖动会顺带选中这个
	 * frame，遮罩本该立刻让位给 iframe，但那样松手事件就落空了，这一次拖拽再也结束
	 * 不了。拖到松手为止都留着。
	 */
	const [dragging, setDragging] = useState(false);
	/** 当前这个 iframe 是否已经把内容画出来了——位图要盖到这一刻才撤。 */
	const [loaded, setLoaded] = useState(false);
	/** 交接只认「这一次挂载之后」的上报，所以要记下挂载时刻的计数基线。 */
	const paintTickRef = useRef(paintTick);
	paintTickRef.current = paintTick;
	const paintBaselineRef = useRef(paintTick);
	const fallbackRef = useRef<number | null>(null);

	// 卸载后再挂上是一个全新的 iframe，加载态要跟着重置，否则位图会提前撤掉。
	// 刷新（reloadNonce 变化）同理：正在重新导航的这段时间该由位图盖住。
	useEffect(() => {
		paintBaselineRef.current = paintTickRef.current;
		// 上一个 iframe 留下的兜底计时器要一起作废，否则它会在新 iframe 还空白时
		// 把 loaded 拉回 true，白闪原样回来。
		if (fallbackRef.current !== null) {
			window.clearTimeout(fallbackRef.current);
			fallbackRef.current = null;
		}
		setLoaded(false);
	}, [mounted, reloadNonce]);

	useEffect(() => {
		if (paintTick > paintBaselineRef.current) setLoaded(true);
	}, [paintTick]);

	/**
	 * 活体真的能露出来了——位图要盖到这一刻才撤。
	 *
	 * 比 `live && loaded` 多押两帧，这两帧是必须的：
	 * - paintTick 来自引擎里的 FramePainted（engine/src/main.tsx），它只证明 **iframe
	 *   自己那个渲染进程**画完了。跨源 iframe 是独立 renderer，父进程要等子帧的合成面
	 *   提交上来才有内容，在此之前那块区域是空的。位图一收到信号就开始淡出，露出的就是
	 *   容器白底——「选中画框时闪一下」正是这么来的，而且是竞态，所以时有时无。
	 * - 同一段等待也覆盖 display:none → block 这条路：iframe 还挂着、只是被收起来的
	 *   frame 重新变活体时没有任何新的 paintTick，靠 loaded 判断会当场撤位图。
	 *
	 * live / loaded 仍然同步参与 shouldShowRaster（见下），所以这里只会推迟交接、
	 * 不会让位图提前消失。
	 */
	const [revealed, setRevealed] = useState(false);
	useEffect(() => {
		if (!live || !loaded) {
			setRevealed(false);
			return;
		}
		let inner = 0;
		const outer = requestAnimationFrame(() => {
			inner = requestAnimationFrame(() => setRevealed(true));
		});
		return () => {
			cancelAnimationFrame(outer);
			cancelAnimationFrame(inner);
		};
	}, [live, loaded]);

	useEffect(() => {
		return () => {
			if (fallbackRef.current !== null) window.clearTimeout(fallbackRef.current);
		};
	}, []);

	/**
	 * 已经画得出来的位图。img 在解码完成前什么都不画，这时候把 iframe 收掉、把旧图撤掉，露出的
	 * 就是画布底色。load 不算数：它只说明图取到了，解码还要几帧到几十帧（一张 2 倍块实测能让
	 * 整帧空 450ms）。所以认的是 decode() 完成，见 {@link reveal}。
	 */
	const [paintableUrls, setPaintableUrls] = useState<ReadonlySet<string>>(() => new Set());
	const { raster, selection } = useFrameTiles(rasters, frame.id, frame);
	const wanted = tileImages(selection.under, "under").concat(tileImages(selection.over, "over", selection.overIndices));
	const wantedPainted = wanted.length > 0 && wanted.every((image) => paintableUrls.has(image.url));
	/**
	 * 上一张完整画出来的画面。换层（跨过缩放档位、一层刚截齐、重截的块落地）时新的 img 在解码完
	 * 之前什么都不画，同一次提交里把旧的摘掉就会透出画布底色；所以旧画面里新画面没有的块垫在
	 * 下面，等新画面每一块都画得出来才撤。
	 */
	const [painted, setPainted] = useState<readonly TileImageView[]>([]);
	useEffect(() => {
		if (wantedPainted) setPainted((current) => (sameImages(current, wanted) ? current : wanted));
	});
	const retired = wantedPainted ? [] : painted.filter((old) => !wanted.some((image) => image.key === old.key));
	const backdrop = tileImages(selection.backdrop, "backdrop");
	// 从最远景放大回来时，旧画面就是这张缩略层：它已经垫在最底下，不重复挂。
	const images = backdrop
		.concat(retired.filter((old) => !backdrop.some((image) => image.key === old.key)))
		.concat(wanted);
	const underUrls = wanted.filter((image) => image.layer === "under").map((image) => image.url);
	const hasPicture = images.length > 0;
	// 旧画面还垫着的话位图就是画得出来的（旧一点而已），活体不必为它多留。
	const rasterPainted = (underUrls.length > 0 && underUrls.every((url) => paintableUrls.has(url))) || retired.length > 0;
	/** 此刻挂着的 URL：画得出来的记录只留这些，不随看过的块数无限涨，也不会把挂着的忘掉。 */
	const mountedUrlsRef = useRef<ReadonlySet<string>>(new Set());
	mountedUrlsRef.current = new Set(images.map((image) => image.url));
	const markPaintable = useCallback(
		(url: string) =>
			setPaintableUrls((current) => {
				if (current.has(url)) return current;
				const next = new Set([...current].filter((known) => mountedUrlsRef.current.has(known)));
				return next.add(url);
			}),
		[],
	);
	/**
	 * 图取到之后：此刻看得见的等解码完才算画得出来，在那之前它藏着（见下面的 visibility），
	 * 合成器见不到一张没解码的图，也就不会先按空白画一遍。
	 *
	 * 看不见的块取到就算：闪不闪没人看得到，而一张 2 倍块解出来二十多兆，催它解码只是白占
	 * 解码缓存；它们滚进视口时合成器自己会解。还没有落定的视口时（刚打开）同样不催。
	 * 垫底的缩略层也是取到就算：缩到最远景时它转成 under，那时不会再有一次 load。
	 */
	const reveal = (img: HTMLImageElement, image: TileImageView): void => {
		const view = rasters?.settled() ?? null;
		if (image.layer === "backdrop" || view === null || !tileInView(view, frame, image.rect)) {
			markPaintable(image.url);
			return;
		}
		// 解码被拒（图换了地址、文档不再活动）也放行：图是取到了的，最坏只是退回到撤旧图时空一下。
		void img
			.decode()
			.catch(() => undefined)
			.then(() => markPaintable(image.url));
	};

	// live / loaded 必须同步参与：revealed 在 effect 里落下，比这两者慢一个提交，
	// 只靠它的话「活体刚被收起来」的那一帧位图已经是透明的，照样露白底。
	const shouldShowRaster = !live || !loaded || !revealed || buildError !== null;
	/** 活体要多留一会儿：位图还没画出来时它是唯一有内容的那一层。 */
	const keepLiveVisible = live || (underUrls.length > 0 && !rasterPainted);

	// mounted 必须在依赖里：iframe 是按挂载节流条件渲染的，false→true 时这个
	// effect 要重跑才能把真正的 iframe 注册进 bridge。漏了它的话，后挂上的 frame
	// 发出的 rendered / captured 消息认不出 frameId，截图队列会永远卡在原地。
	useEffect(() => {
		bridge.register(frame.id, iframeRef.current);
		return () => bridge.register(frame.id, null);
	}, [bridge, frame.id, mounted]);

	const rect = resizeRect ?? {
		x: (placement?.x ?? frame.x) + (moveDelta?.dx ?? 0),
		y: (placement?.y ?? frame.y) + (moveDelta?.dy ?? 0),
		width: frame.width,
		height: frame.height,
	};

	// 圆角手柄拖拽中的实时值；松手后清掉，回到 manifest 里落盘的值。
	const [radiusDraft, setRadiusDraft] = useState<number | null>(null);
	const maxRadius = Math.min(rect.width, rect.height) / 2;
	const radius = Math.min(radiusDraft ?? frameRadius(frame), maxRadius);

	// 圆角大时页面里的 backdrop-filter 会漏出圆角，要让页面知道（引擎据此关掉它）。
	useEffect(() => {
		bridge.setRadius(frame.id, radius);
	}, [bridge, frame.id, radius, mounted]);

	const windowDragCleanupRef = useRef<(() => void) | null>(null);
	const detachWindowDrag = useCallback((): void => {
		windowDragCleanupRef.current?.();
		windowDragCleanupRef.current = null;
	}, []);
	useEffect(() => detachWindowDrag, [detachWindowDrag]);

	const finishDrag = (pointerId: number): void => {
		const drag = dragRef.current;
		if (!drag || pointerId !== drag.pointerId) return;
		dragRef.current = null;
		detachWindowDrag();
		setDragging(false);
		onDragEnd();
	};
	const finishRef = useRef(finishDrag);
	finishRef.current = finishDrag;

	const beginDrag = (event: ReactPointerEvent, edge: DragState["edge"]): void => {
		// 只认左键：右键要留给上下文菜单，捕获指针会把后续事件都劫走。
		if (event.button !== 0) return;
		// 这里不能再拦 entered：元素选择开着时画面区已经归 iframe，标题栏和四角手柄
		// 就是移动/缩放仅剩的入口，拦掉等于选中之后 frame 再也动不了。
		if (!interactive) return;
		event.preventDefault();
		event.stopPropagation();
		onDragStart(frame.id, edge, event.shiftKey);
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
		setDragging(true);
		dragRef.current = {
			pointerId: event.pointerId,
			startX: event.clientX,
			startY: event.clientY,
			edge,
		};
		// 只在拖拽进行期间挂 window 兜底收尾：拖拽起手的元素若中途让位给 iframe，
		// pointerup 会绕过它，靠这里保证收尾，空闲 frame 不常驻全局监听。
		detachWindowDrag();
		const onWindowUp = (up: PointerEvent): void => finishRef.current(up.pointerId);
		window.addEventListener("pointerup", onWindowUp);
		window.addEventListener("pointercancel", onWindowUp);
		windowDragCleanupRef.current = () => {
			window.removeEventListener("pointerup", onWindowUp);
			window.removeEventListener("pointercancel", onWindowUp);
		};
	};

	const moveDrag = (event: ReactPointerEvent): void => {
		const drag = dragRef.current;
		if (!drag || event.pointerId !== drag.pointerId) return;
		// 按键早就松开了却还在收到移动，说明那次 pointerup 落到了别处（跨源 iframe 里
		// 松手、起手的元素中途没了…）。就地收尾，别让 frame 继续跟着指针跑。
		if (event.buttons === 0) {
			finishDrag(event.pointerId);
			return;
		}
		const zoom = getZoom();
		// 不取整：整数化与吸附都在画布侧，命中吸附时结果可能带小数（中线对齐）。
		onDragDelta(
			(event.clientX - drag.startX) / zoom,
			(event.clientY - drag.startY) / zoom,
			event.metaKey || event.ctrlKey,
		);
	};

	const endDrag = (event: ReactPointerEvent): void => finishDrag(event.pointerId);

	/**
	 * 标题栏与手柄的反向缩放。取值由画布在 world 层上写成 CSS 变量，这里只是引用
	 * 它——所以缩放画布不会让这个组件重渲染，浏览器自己重算 transform。
	 */
	const labelScale = "var(--astravia-design-lscale, 1)";
	// ref 回调必须稳定：每次渲染换一个函数，React 就会先拿 null 再拿元素各调一遍，
	// 画布那边的挂载点状态跟着来回翻。
	const menuSlot = useCallback((element: HTMLElement | null) => onMenuSlot(frame.id, element), [onMenuSlot, frame.id]);
	const handleRadiusCommit = useCallback((value: number) => onRadiusCommit(frame.id, value), [onRadiusCommit, frame.id]);
	// 展开着的 frame 显示的是内容高度：只留横向手柄，要改标准高度先收缩。
	const handles = frame.expanded === true ? EXPANDED_HANDLES : ALL_HANDLES;

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: canvas manipulation surface
		<div
			className="absolute"
			// will-change 让每个 frame 常驻为独立合成层：缩放时 GPU 直接拉伸已画好的纹理，
			// 不再按每一档新比例重新栅格化、重新解码位图（12-04 trace：缩放途中提交被解码挡
			// 90ms 的长帧由每趟四五次降到零）。必须常驻、不随缩放开关——起手加、停下撤的
			// 话每次开关都要整层重画，实测比不加还卡。contain 隔离内部样式/布局重算。
			// will-change 同时让根节点自成层叠上下文，里面的 z-index 出不去：选中时整个
			// frame 抬到 z-10，伸在左边的 Frame Menu 才不会被 DOM 上排在后面的 frame 盖住。
			// 不超过 SnapGuides / GapHandles 的 z-20。
			style={{
				left: rect.x,
				top: rect.y,
				width: rect.width,
				height: rect.height,
				zIndex: selected ? 10 : undefined,
				willChange: "transform",
				contain: "layout style",
			}}
			data-astravia-design-frame={frame.id}
			// 标题栏、遮罩、手柄都在这层里，右键落在 frame 任意处都算命中。检查态下
			// 事件被跨源 iframe 吃掉，那时本来就该用 iframe 自己的菜单。
			onContextMenu={(event) => {
				if (!interactive) return;
				event.preventDefault();
				event.stopPropagation();
				onContextMenu(frame.id, event.clientX, event.clientY);
			}}
		>
			{/* Title bar (inverse-scaled so it stays readable at any zoom). */}
			<div
				className="absolute left-0 flex items-center gap-1.5 overflow-hidden whitespace-nowrap text-xs"
				style={{
					// 用纯 GPU transform translateY(-4px) 代替 marginBottom: calc(4px * lscale)，
					// 视觉间隙完全一致且避免缩放时触发布局重算。
					transform: `scale(${labelScale}) translateY(-4px)`,
					transformOrigin: "left bottom",
					bottom: "100%",
					// 标题栏永远不超出 frame 自身的宽度（Figma 行为）：缩小时相邻 frame 的
					// 标题就不会横着叠到一起，超出的部分由标题的 ellipsis 收掉。
					// 除以 labelScale 是换算到反向缩放前的坐标系——缩放后正好等于 rect.width。
					// 重命名时不限宽：输入框被裁掉会打不完字。
					maxWidth: renaming ? undefined : `calc(${rect.width}px / ${labelScale})`,
				}}
			>
				{renaming ? (
					<FrameTitleInput
						initial={frame.title || frame.id}
						onCommit={(title) => onRenameCommit(frame.id, title)}
						onCancel={onRenameCancel}
					/>
				) : (
					<button
						type="button"
						// min-w-0：flex item 默认 min-width:auto，不给 0 的话 truncate 永远不会触发。
						className={`min-w-0 cursor-pointer truncate font-medium ${
							selected ? "text-[var(--astravia-design-selected)]" : "text-muted-foreground"
						}`}
						onPointerDown={(event) => beginDrag(event, "move")}
						onPointerMove={moveDrag}
						onPointerUp={endDrag}
						// 双击标题是重命名（Figma 行为）；要进 frame 检查态请双击画面本身。
						onDoubleClick={() => {
							if (interactive) onRenameStart(frame.id);
						}}
						title={frame.title || frame.id}
					>
						{frame.title || frame.id}
					</button>
				)}
				{buildError ? (
					<span
						className="flex shrink-0 items-center gap-1 rounded-full bg-red-500/15 px-1.5 py-0.5 text-red-600"
						title={buildError}
					>
						<span className="size-1.5 rounded-full bg-red-500" />
						{t("canvas.frame.buildError")}
					</span>
				) : null}
				{activity === "reading" ? (
					<span className="flex shrink-0 items-center gap-1 rounded-full bg-sky-500/15 px-1.5 py-0.5 text-sky-600">
						<span className="size-1.5 animate-pulse rounded-full bg-sky-500" />
						{t("canvas.frame.reading")}
					</span>
				) : null}
				{activity === "modifying" ? (
					<span className="flex shrink-0 items-center gap-1 rounded-full bg-primary/15 px-1.5 py-0.5 text-primary">
						<span className="size-1.5 animate-pulse rounded-full bg-primary" />
						{t("canvas.frame.modifying")}
					</span>
				) : null}
				{activity === "creating" ? (
					<span className="flex shrink-0 items-center gap-1 rounded-full bg-fuchsia-500/15 px-1.5 py-0.5 text-fuchsia-600">
						<span className="size-1.5 animate-pulse rounded-full bg-fuchsia-500" />
						{t("canvas.frame.creating")}
					</span>
				) : null}
				{copying ? (
					<span className="flex shrink-0 items-center gap-1 rounded-full bg-muted px-1.5 py-0.5 text-muted-foreground">
						<span className="size-1.5 animate-pulse rounded-full bg-muted-foreground" />
						{t("canvas.frame.copyImage.copying")}
					</span>
				) : null}
				{activity === "updated" ? (
					<span className="shrink-0 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-emerald-600">
						{t("canvas.frame.updated")}
					</span>
				) : null}
			</div>

			{/* 四角圆角（默认 12px，可在选中时拖四角的圆点调，见 FrameRadiusHandles），不铺底色：
			    - 底色（原来是白）在缩放到非整数像素时，会在抗锯齿的那一行里透出来，
			      深色稿子上就是一圈亮边（c79223c8d）。空白期由启动占位/位图盖住，不需要这层底。
			    - 圆角会让 overflow 裁剪走带遮罩的合成路径，那次也一并去掉过（当时是 2px）。
			      这次是产品上要的（直角太生硬）；若又见到四边发糊，先查这一层的圆角。
			    选中的 ring 是 box-shadow，会跟着圆角走。 */}
			<div
				className={`relative h-full w-full overflow-hidden ring-offset-0 ${
					selected ? "ring-2 ring-[var(--astravia-design-selected)]" : ""
				}`}
				style={{ borderRadius: radius }}
			>
				{/* 位图态下 iframe 根本不挂：留着 display:none 的 iframe 等于把整个
				    React 应用连同大图留在内存里，合成器照样吃不消。 */}
				{mounted ? (
					<iframe
						ref={iframeRef}
						title={frame.title || frame.id}
						src={frameUrl(port, frame.id, reloadNonce)}
						className="h-full w-full border-0"
						style={{
							pointerEvents: entered ? "auto" : "none",
							display: keepLiveVisible || parked ? "block" : "none",
							opacity: keepLiveVisible || !parked ? undefined : 0,
						}}
						// 文档 load 只用来起兜底计时：真正的交接信号是 paintTick。
						onLoad={() => {
							if (fallbackRef.current !== null) window.clearTimeout(fallbackRef.current);
							fallbackRef.current = window.setTimeout(() => setLoaded(true), PAINT_FALLBACK_MS);
						}}
					/>
				) : null}
				{/* 位图盖在 iframe 上，等它真的把内容画出来再淡出：刚挂载的 iframe 有一段
				    空白期，直接切过去就是肉眼可见的白闪。
				    只要有位图就一直挂着、单纯用 opacity 收放，两个理由：按「该不该显示」卸载
				    的话 opacity 过渡根本没机会执行，交接又变回硬切；而且活体期间摘掉 img，
				    新位图到达时收不到 onLoad，也就无从知道它已经画得出来了。
				    构建失败时也留着：iframe 里此刻只有兜底文案，上一张好图才是用户要看的。
				    pointer-events-none 是必须的：opacity 归零的元素照样是命中目标，这张图
				    盖在 iframe 上就会把点击全吃掉，元素选择直接失效。它只是一层画面。 */}
				{images.map((image) => (
					<img
						key={image.key}
						src={image.url}
						alt=""
						aria-hidden
						// 缩略层一块解出来不到 400KB，随光栅同步解码：它必须在第一次画的时候就在，否则垫不住。
						decoding={image.layer === "backdrop" ? "sync" : "async"}
						draggable={false}
						className="pointer-events-none absolute transition-opacity"
						// 两个方向必须不对称。
						// 位图→活体：位图淡出，底下一直垫着已经画好的 iframe，200ms 过渡看不出交接。
						// 活体→位图：iframe 在同一次提交里就被收起，淡入的这 200ms 底下什么都没有，
						// 露出的是容器白底。位图此刻已解码、内容与活体一致，硬切反而完全看不出来。
						// 位置按百分比：改尺寸拖拽途中块跟着 frame 伸缩，不会错位。
						style={{
							...tilePlacement(image.rect, raster),
							opacity: shouldShowRaster ? 1 : 0,
							transitionDuration: shouldShowRaster ? "0ms" : "200ms",
							visibility: image.layer === "backdrop" || paintableUrls.has(image.url) ? undefined : "hidden",
						}}
						onLoad={(event) => reveal(event.currentTarget, image)}
					/>
				))}
				{!hasPicture && !loaded && !buildError ? <FrameLoadingOverlay frameWidth={rect.width} /> : null}
				{/* 遮罩：还没单独选中它时，画面区的点击只作用在 frame 这一层（选中/拖动）。
				    单独选中之后遮罩让位给 iframe，里面的元素直接可选。
				    注意是把指针事件关掉而不是把元素卸掉：起手拖动会顺带选中这个 frame，
				    卸掉的话这一次拖拽的 pointerup 就丢了，dragRef 泄漏，之后鼠标飘过标题栏
				    frame 就跟着指针跑。拖拽期间（dragging）无论如何都保持可交互。 */}
				{
					// biome-ignore lint/a11y/noStaticElementInteractions: canvas manipulation surface
					<div
						className="absolute inset-0"
						style={{
							cursor: interactive ? "default" : "inherit",
							pointerEvents: entered && !dragging ? "none" : "auto",
						}}
						onPointerDown={(event) => beginDrag(event, "move")}
						onPointerMove={moveDrag}
						onPointerUp={endDrag}
						// 多选态下双击某一个 frame：收敛成只选它，也就直接开了元素选择。
						onDoubleClick={(event) => {
							event.stopPropagation();
							if (interactive) onSelect(frame.id, false);
						}}
					/>
				}
				{/* 活动态浮层放最后：DOM 顺序就是叠放顺序，放前面会被位图/遮罩盖住。
				    自身 pointer-events-none，压在遮罩上也不影响选中/拖拽。
				    无条件渲染：渐出发生在 activity 清空之后，组件得留着把过渡走完。 */}
				<FrameActivityOverlay activity={activity} frameWidth={rect.width} frameHeight={rect.height} />
			</div>

			{/* 尺寸标签（Figma 行为）：只在选中时出现在 frame 正下方，平时不占视觉噪音。
			    和标题栏一样反向缩放，任何缩放下都是同样大小。静态 marginTop: 4 配合
			    transformOrigin: "center -4px"（落在 frame 底边中点）与 calc(4px * lscale)
			    视觉位置完全等价，且不在布局属性里引用 --astravia-design-lscale。 */}
			{selected ? (
				<div
					className="pointer-events-none absolute left-1/2 whitespace-nowrap rounded-[4px] bg-primary px-1.5 py-0.5 text-[10px] font-medium leading-none text-primary-foreground"
					style={{
						top: "100%",
						marginTop: 4,
						transform: `translateX(-50%) scale(${labelScale})`,
						transformOrigin: "center -4px",
					}}
				>
					{Math.round(rect.width)}×{Math.round(rect.height)}
				</div>
			) : null}

			{/* Frame Menu：左侧外部、与顶边对齐，只对单独选中的 frame 出现。 */}
			{selected && resizable && menuItems && menuItems.length > 0 ? (
				<FrameMenu items={menuItems} onSlot={menuSlot} />
			) : null}

			{/* 圆角手柄：和缩放手柄一样只对单独选中的 frame 出现，落在角的内侧。 */}
			{selected && resizable && interactive ? (
				<FrameRadiusHandles
					radius={radius}
					max={maxRadius}
					getZoom={getZoom}
					onDraft={setRadiusDraft}
					onCommit={handleRadiusCommit}
				/>
			) : null}

			{/* 手柄在元素选择开着时也要留：画面区已经归 iframe 了，缩放只剩这一条路。 */}
			{selected && resizable
				? handles.map(({ edge, className }) => (
						// biome-ignore lint/a11y/noStaticElementInteractions: resize handle
						<div
							key={edge}
							className={`absolute z-10 size-2 rounded-full border border-[var(--astravia-design-selected)] bg-white ${className}`}
							style={{ transform: `scale(${labelScale})` }}
							onPointerDown={(event) => beginDrag(event, edge)}
							onPointerMove={moveDrag}
							onPointerUp={endDrag}
						/>
					))
				: null}
		</div>
	);
});
