import { usePluginShortcutScope, useTranslation } from "@astravia-org/plugin-sdk";
import {
	type CSSProperties,
	memo,
	type PointerEvent as ReactPointerEvent,
	type ReactNode,
	type RefObject,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { useNotesAutoDispatch, useNotesHandoff } from "../notes/handoff";
import type { NotesStore } from "../notes/notes-store";
import { noteWorldPosition, pendingNotes } from "../notes/types";
import { measureFullFrameHeight } from "../materials/capture-full-frame";
import { captureMaterial, type MaterialTarget } from "../materials/capture-material";
import { type CopyRange, copyFrameImage as copyFrameImageToClipboard } from "../materials/copy-frame-image";
import { loadImage } from "../mockup/load-image";
import { exportMaterials, type MaterialFrame } from "../materials/export-materials";
import { getPluginCtx, notify } from "../plugin-context";
import { type DesignSession, FRAME_GAP } from "../astravia-design/design-session";
import { entryKind, type UndoKind } from "../astravia-design/undo-history";
import { isGeneratedPath } from "../astravia-design/bundle-paths";
import type { AstraviaDesignFrameEntry, AstraviaDesignManifest } from "../astravia-design/manifest-types";
import {
	type ArrangeItem,
	type GapBand,
	gapBands,
	type GridSpec,
	inferGrid,
	layoutGrid,
	type Placement,
} from "./arrange";
import { ArrangeToolbar } from "./ArrangeToolbar";
import {
	BridgeHub,
	type BridgeHubEvents,
	type ElementQuery,
	type FrameWheel,
	type SelectedElementPayload,
} from "./bridge-client";
import { ConfirmDialog } from "./ConfirmDialog";
import { CanvasDotGlow } from "./CanvasDotGlow";
import { ControlBar, type CanvasTool } from "./ControlBar";
import {
	clearFrameErrors,
	type FrameActivity,
	getFrameError,
	notifyFrameSettled,
	onFrameActivity,
	onFrameErrors,
	requestMockupExport,
	setFrameError,
} from "./design-runtime";
import { DesignSystemDialog } from "./DesignSystemDialog";
import { BOTTOM_PANEL_LIFT, SIDE_PANEL_INSET, SIDE_PANEL_OFFSET, ToolPanel } from "./ToolPanel";
import { CanvasCornerActions } from "./CanvasCornerActions";
import type { MaterialAction, MaterialProgress } from "./ExportMenu";
import { byCanvasOrder } from "./frame-order";
import { type FrameMenuAnchor, FrameContextMenu } from "./FrameContextMenu";
import { type FrameRasterState, useFrameRasters } from "./frame-raster";
import { liveFrameIdOf, type PressHold, pressHoldOrphaned } from "./live-frame";
import { useBridgeEvents } from "./use-bridge-events";
import { displayFrames, hidesContent, isExpandable, useFrameExtents } from "./frame-extent";
import { captureDeliveryShot } from "./delivery-capture";
import { offscreenRasterSupported, setOffscreenStorageSeed } from "./offscreen-raster";
import { adoptScan, frameStamps, scanSourceMtimes } from "./raster/stamps";
import { type FrameDragEdge, FrameView } from "./FrameView";
import { GapHandles } from "./GapHandles";
import { HistoryDrawer } from "../history/HistoryDrawer";
import type { HistoryCommit } from "../history/history-client";
import { PeekBanner } from "../history/PeekBanner";
import { enterPeek, exitPeek, type PeekState } from "../history/peek";
import { restoreDesign } from "../history/restore";
import { NotesDrawer, notesPanelInset } from "./NotesDrawer";
import { type NoteDraft, NotesLayer } from "./NotesLayer";
import { resolveAskMode, selectionAfterHmr } from "./selection-ask";
import { type FrameMenuItem, frameMenuIcons } from "./FrameMenu";
import { CORNER_RESERVE, densityOf, useSizeLevel, verticalDockDensityOf } from "./responsive";
import { FrameSizePanel, sizeIcon } from "./FrameSizeUi";
import { formatSize, placeNewFrame } from "../astravia-design/size-presets";
import { NoteIntentIcon } from "./NoteSurface";
import {
	boundsOf,
	describeSnap,
	NO_SNAP,
	type SnapDecoration,
	type SnapEdge,
	type SnapRect,
	type SnapSolution,
	solveSnap,
} from "./snap";
import { inverseScale, useViewport, type Viewport } from "./use-viewport";
import { SelectionAskBadge } from "./SelectionAskBadge";
import { SnapGuides } from "./SnapGuides";
import { useSelectionPromptAttachment } from "./useSelectionPromptAttachment";

export type CanvasSelection =
	| { kind: "frames"; ids: string[] }
	| { kind: "dom"; frameId: string; payload: SelectedElementPayload }
	| null;

/** agent 侧截图入口，见 {@link DesignCanvasProps.captureRef}。 */
export type FrameCapture = (frameId: string) => Promise<string>;

interface DesignCanvasProps {
	session: DesignSession;
	/** 当前设计的备注（与 session 同生命周期，CanvasTab 创建）。 */
	notes: NotesStore;
	/** 活动面板的 cwd，备注面板的「让 Astravia 处理」会话闸口用。 */
	cwd: string | null;
	port: number;
	bridge: BridgeHub;
	/** 离屏窗口发现 localhost 预览服务失联时，请外层结束旧会话并重启引擎。 */
	onEngineUnavailable(error: unknown): void;
	/**
	 * 出口：把「先拉回活体再截」的截图函数交给 CanvasTab，astravia_design_screenshot 用它。
	 * runLive 来自 useFrameRasters，只存在于本组件里；外层若直接调 bridge.capture，
	 * 位图态（display:none）的 frame 截不出任何东西，只会卡到超时。
	 */
	captureRef: RefObject<FrameCapture | null>;
	/**
	 * 交互模式开着。画布还挂着但被盖住了：整体降为位图，没必要继续养 N 份活体
	 * React 应用与 HMR 连接，也不响应选择、撤销这些画布编辑。
	 */
	suspended: boolean;
	/**
	 * 出口：astravia_design_notes 的锚点保鲜。拉活体后按 domPath/坐标逐条查元素，
	 * 与 captureRef 同型（runLive 只存在于本组件）。
	 */
	resolveNoteElementsRef: RefObject<
		((frameId: string, queries: ElementQuery[]) => Promise<(SelectedElementPayload | null)[]>) | null
	>;
	/** 右上角开关的当前值：备注气泡在不在画布上。 */
	notesVisible: boolean;
	/** 自动显示备注（只开不关）：切到备注工具、落下一条备注、从列表定位到某条。 */
	showNotes(): void;
	/** 右上角按钮组最左端的备注显隐开关。 */
	onToggleNotes(): void;
	/**
	 * 左上角标题区（设计切换 + 色卡）。内容归 CanvasTab（设计列表、色卡开合都是
	 * 它的状态），定位与「给查看模式横幅让位」归画布——右上角按钮组同理。
	 */
	titleSlot: ReactNode;
	/** 右上角最右端的「设计 / 交互」开关（挂在角落按钮组的末尾）。 */
	modeToggle?: ReactNode;
	/** 独立模式：工具栏竖排在右侧，它的面板也从右侧展开；否则横排在底部。 */
	verticalToolbar: boolean;
	/** 「运行交互」：切到交互模式并直接进入这一帧。引用要稳定，它在 Frame Menu 的依赖里。 */
	onRunInteraction(frameId: string): void;
}

interface Rect {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** Below this the marquee counts as a click, not a drag. */
const MARQUEE_MIN = 4;
/** 交付图（复制、标注图、截图工具）的默认倍率：粘到聊天/文档里要经得起看，1 倍太糊。 */
const DELIVERY_PIXEL_RATIO = 2;
/**
 * 视口裁剪的预留量，单位是「屏」：可见区域外这么多才停止渲染 frame。
 *
 * 留一整屏是为了平移能先滑一段再需要重算列表；SLACK 是重算的触发线——可见区域
 * 逼近已裁剪范围边缘、余量不足半屏时才重新算一次，平移途中不必每帧都过一遍。
 */
const CULL_MARGIN_SCREENS = 1;
const CULL_SLACK_SCREENS = 0.5;
/** frame 的最小尺寸（世界单位），改尺寸拖过头时钳在这儿。 */
const MIN_WIDTH = 100;
const MIN_HEIGHT = 80;
/**
 * 吸附容差，单位是**屏幕**像素：换算成世界单位要除以 zoom，这样缩到 10% 还是放到
 * 400%，手感都是「鼠标移到差不多这么近就吸上」。
 */
const SNAP_THRESHOLD_PX = 8;

/** 四周同时外扩（负值即内缩）。 */
function inflate(rect: Rect, dx: number, dy: number): Rect {
	return { x: rect.x - dx, y: rect.y - dy, width: rect.width + dx * 2, height: rect.height + dy * 2 };
}

function contains(outer: Rect, inner: Rect): boolean {
	return (
		inner.x >= outer.x &&
		inner.y >= outer.y &&
		inner.x + inner.width <= outer.x + outer.width &&
		inner.y + inner.height <= outer.y + outer.height
	);
}

/** Frames the current selection covers — a DOM selection counts as its frame. */
function selectedFrameIds(selection: CanvasSelection): string[] {
	if (!selection) return [];
	return selection.kind === "frames" ? selection.ids : [selection.frameId];
}

function intersects(a: Rect, b: Rect): boolean {
	return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

/**
 * 把手柄的指针位移作用到原始矩形上（含最小尺寸钳制），结果取整。
 *
 * 注意 `edge.includes("e")`：`"ne"` 也含 "e"，右上角本来就要同时动右边和上边，
 * 靠的正是这个；南北向则由下面两个显式判断分管。
 */
function applyResize(origin: SnapRect, edge: Exclude<FrameDragEdge, "move">, dx: number, dy: number): SnapRect {
	let { x, y, width, height } = origin;
	if (edge.includes("e")) width = origin.width + dx;
	if (edge.includes("s")) height = origin.height + dy;
	if (edge.includes("w")) {
		width = origin.width - dx;
		x = origin.x + dx;
	}
	if (edge === "nw" || edge === "ne") {
		height = origin.height - dy;
		y = origin.y + dy;
	}
	if (width < MIN_WIDTH) {
		if (edge.includes("w")) x -= MIN_WIDTH - width;
		width = MIN_WIDTH;
	}
	if (height < MIN_HEIGHT) {
		if (edge === "nw" || edge === "ne") y -= MIN_HEIGHT - height;
		height = MIN_HEIGHT;
	}
	return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
}

/** 改尺寸时哪几条线参与吸附：静态查表，避免拖拽每帧分配对象和数组。 */
const RESIZE_SNAP_EDGES: Record<Exclude<FrameDragEdge, "move">, { x: readonly SnapEdge[]; y: readonly SnapEdge[] }> = {
	nw: { x: ["start"], y: ["start"] },
	ne: { x: ["end"], y: ["start"] },
	sw: { x: ["start"], y: ["end"] },
	se: { x: ["end"], y: ["end"] },
	e: { x: ["end"], y: [] },
	s: { x: [], y: ["end"] },
};

const CREATE_MARQUEE_SNAP_EDGES: { x: readonly SnapEdge[]; y: readonly SnapEdge[] } = {
	x: ["start"],
	y: ["start"],
};

const EMPTY_SET: ReadonlySet<string> = new Set();
const FS_RESCAN_DEBOUNCE_MS = 150;

function sameSnapDecoration(a: SnapDecoration | null, b: SnapDecoration | null): boolean {
	if (a === b) return true;
	if (!a || !b) return false;
	if (a.guides.length !== b.guides.length || a.gaps.length !== b.gaps.length) return false;
	for (let i = 0; i < a.guides.length; i += 1) {
		const ga = a.guides[i];
		const gb = b.guides[i];
		if (ga.axis !== gb.axis || ga.position !== gb.position || ga.from !== gb.from || ga.to !== gb.to) return false;
	}
	for (let i = 0; i < a.gaps.length; i += 1) {
		const ga = a.gaps[i];
		const gb = b.gaps[i];
		if (ga.axis !== gb.axis || ga.at !== gb.at || ga.from !== gb.from || ga.to !== gb.to) return false;
	}
	return true;
}

/**
 * 独立的备注自动派活桥接组件：隔离 `useNotesAutoDispatch` 对 notes 与 conversation 的订阅，
 * 避免备注变更触发整棵 DesignCanvas 重渲染。
 */
const NotesAutoDispatchBridge = memo(function NotesAutoDispatchBridge({
	notes,
	cwd,
}: {
	notes: NotesStore;
	cwd: string | null;
}) {
	useNotesAutoDispatch(notes, cwd);
	return null;
});

const MemoDesignSystemDialog = memo(DesignSystemDialog);

/**
 * 把吸附修正量落到改尺寸的结果上：动的是被拖的那条边，所以西/北向要同时改起点和
 * 尺寸。修正后跌破最小尺寸的轴整条放弃（连同它的引导线），宁可不吸也不缩过头。
 */
function applyResizeSnap(
	rect: SnapRect,
	edge: Exclude<FrameDragEdge, "move">,
	snap: SnapSolution,
): { rect: SnapRect; snap: SnapSolution } {
	const next = { ...rect };
	const applied: SnapSolution = { ...snap };
	if (snap.x) {
		if (edge.includes("w")) {
			next.x += snap.x.offset;
			next.width -= snap.x.offset;
		} else {
			next.width += snap.x.offset;
		}
		if (next.width < MIN_WIDTH) {
			next.x = rect.x;
			next.width = rect.width;
			applied.x = null;
		}
	}
	if (snap.y) {
		if (edge === "nw" || edge === "ne") {
			next.y += snap.y.offset;
			next.height -= snap.y.offset;
		} else {
			next.height += snap.y.offset;
		}
		if (next.height < MIN_HEIGHT) {
			next.y = rect.y;
			next.height = rect.height;
			applied.y = null;
		}
	}
	return { rect: next, snap: applied };
}

/** 查看模式横幅的高度，右上角的历史按钮与面板据此让位。 */
const PEEK_BANNER_HEIGHT = 40;
const DEFAULT_DENSITY = densityOf(1280);

function readUndoState(session: DesignSession): {
	canUndo: boolean;
	canRedo: boolean;
	undoKind: UndoKind | null;
	redoKind: UndoKind | null;
} {
	const { undoHistory } = session;
	const undoTop = undoHistory.undoTop;
	const redoTop = undoHistory.redoTop;
	return {
		canUndo: undoHistory.canUndo,
		canRedo: undoHistory.canRedo,
		undoKind: undoTop ? entryKind(undoTop) : null,
		redoKind: redoTop ? entryKind(redoTop) : null,
	};
}

export const DesignCanvas = memo(function DesignCanvas({
	session,
	notes,
	cwd,
	port,
	bridge,
	onEngineUnavailable,
	captureRef,
	suspended,
	resolveNoteElementsRef,
	notesVisible,
	showNotes,
	onToggleNotes,
	titleSlot,
	modeToggle,
	verticalToolbar,
	onRunInteraction,
}: DesignCanvasProps) {
	const { t } = useTranslation();
	/**
	 * manifest 原样（frame 是标准设计尺寸）。画布上的几何一律用下面派生的 `manifest`
	 * ——展开的 frame 在那里换成了完整内容高度（见 frame-extent）；只有写回尺寸、
	 * 判断展开状态时才看这一份。
	 */
	const [storedManifest, setManifest] = useState<AstraviaDesignManifest>(session.manifest);
	// 下面那些交给 FrameView 的回调必须引用稳定（memo 的前提），所以它们读 ref 而不是
	// 闭包捕获随渲染变化的 state。赋值在派生出显示用的 manifest 之后。
	const manifestRef = useRef(storedManifest);
	const [tool, setTool] = useState<CanvasTool>("select");
	const toolRef = useRef(tool);
	toolRef.current = tool;
	const [spaceHeld, setSpaceHeld] = useState(false);
	/** 备注放置草稿（点了画布、输入框开着）与点开的备注 thread。 */
	const [noteDraft, setNoteDraft] = useState<NoteDraft | null>(null);
	const noteDraftRef = useRef(noteDraft);
	noteDraftRef.current = noteDraft;
	const [openNoteId, setOpenNoteId] = useState<string | null>(null);
	const openNoteIdRef = useRef(openNoteId);
	openNoteIdRef.current = openNoteId;
	const [selection, setSelection] = useState<CanvasSelection>(null);
	const selectionRef = useRef(selection);
	selectionRef.current = selection;
	/** 追问 popover 开着。开着期间选中被钉住（见 onHmrUpdated），不能被热更新清掉。 */
	const [askOpen, setAskOpen] = useState(false);
	const askOpenRef = useRef(askOpen);
	askOpenRef.current = askOpen;
	const [activity, setActivity] = useState<ReadonlyMap<string, FrameActivity>>(new Map());
	/** 错误态存在 design-runtime（agent 工具也要读），这里只订阅它来渲染。 */
	const [frameErrors, setFrameErrors] = useState<ReadonlyMap<string, string>>(new Map());
	const [marquee, setMarquee] = useState<Rect | null>(null);
	/** 设计体系选择 Dialog（与会话里那张选择卡同一个宫格）。 */
	const [designDialogOpen, setDesignDialogOpen] = useState(false);
	/** 版本历史抽屉。与备注抽屉分居两侧，可以同时开着。 */
	const [historyOpen, setHistoryOpen] = useState(false);
	/** 下载素材的进度；非 null 时按钮上显示「2/5」且不再接受新的导出。 */
	const [materialProgress, setMaterialProgress] = useState<MaterialProgress | null>(null);
	const materialProgressRef = useRef(materialProgress);
	materialProgressRef.current = materialProgress;
	/** 正在查看的旧版本。非 null 时画布上装的是那一版的内容，不是最新的。 */
	const [peek, setPeek] = useState<PeekState | null>(null);
	const [peekBusy, setPeekBusy] = useState(false);

	/**
	 * 查看/退出/恢复共用的收尾：置忙、出错报到界面上。
	 *
	 * 这层 catch 不是可选的。这些动作全在异步链里，漏掉它时一次失败的表现是「点了
	 * 没有任何反应」——按钮看起来坏了，而控制台之外没有任何线索。
	 */
	/**
	 * 查看/恢复是把整份内容换掉，不能指望「按 mtime 比对 + HMR」那条增量路径：
	 * 已经挂着的 iframe src 不变、浏览器不会重新加载，位图化的那些也未必被判成变了。
	 * 实测表现就是画布纹丝不动，一直显示旧的那一版。所以走硬重载。
	 */
	const runPeekAction = async (action: () => Promise<void>): Promise<void> => {
		setPeekBusy(true);
		try {
			await action();
		} catch (error) {
			console.error("[astravia-ui-design] 查看历史版本失败", error);
			notify({ variant: "error", message: t("history.peek.failed"), error });
		} finally {
			setPeekBusy(false);
		}
	};
	const [menuAnchor, setMenuAnchor] = useState<FrameMenuAnchor | null>(null);
	/** 正在就地重命名的 frame id（标题栏变输入框）。 */
	const [renamingId, setRenamingId] = useState<string | null>(null);
	/** 正在复制为图片的 frame（标题栏挂「复制中」）。同一 frame 复制没完成前，重复点击直接忽略。 */
	const [copyingIds, setCopyingIds] = useState<ReadonlySet<string>>(() => new Set());
	const copyingRef = useRef(new Set<string>());
	/** 待确认删除的 frame id，非 null 时显示二次确认。 */
	const [deletingId, setDeletingId] = useState<string | null>(null);
	/** 指针按在某个 frame 上、还没松手（多半是拖动的起手）。松手前活体不换人，见 liveFrameIdOf。 */
	const [pressHold, setPressHold] = useState<PressHold | null>(null);
	const [moveDelta, setMoveDelta] = useState<{ dx: number; dy: number } | null>(null);
	const moveDeltaRef = useRef(moveDelta);
	moveDeltaRef.current = moveDelta;
	/** 改尺寸拖拽期间的实时矩形。提交前不落 manifest，只下发给那一个 FrameView。 */
	const [resizeRect, setResizeRect] = useState<{ frameId: string; rect: SnapRect } | null>(null);
	const resizeRectRef = useRef(resizeRect);
	resizeRectRef.current = resizeRect;
	/** 当前要画的吸附引导线与缝隙标注，只在拖拽/拉框期间非 null。 */
	const [snapView, setSnapView] = useState<SnapDecoration | null>(null);
	const updateSnapView = useCallback((next: SnapDecoration | null): void => {
		setSnapView((current) => (sameSnapDecoration(current, next) ? current : next));
	}, []);
	/**
	 * 用户在宫格里选定的列数。null 表示跟着当前摆放推断——只有明确选过才固定下来，
	 * 否则「自动排列」会把用户上一秒亲手摆出的行列关系抹掉。
	 */
	const [columnsOverride, setColumnsOverride] = useState<number | null>(null);
	/** 拖 gap 期间的实时位置预览（frameId → 新位置），松手才落盘。 */
	const [layoutOverride, setLayoutOverride] = useState<ReadonlyMap<string, Placement> | null>(null);
	/** 正在拖的那条缝，用来把手柄高亮钉住（指针早跑出命中区了）。 */
	const [activeGap, setActiveGap] = useState<{ axis: "x" | "y"; index: number } | null>(null);
	const gapDragRef = useRef<{
		band: GapBand;
		startClient: number;
		startGap: number;
		lastGap: number;
		spec: GridSpec;
		items: ArrangeItem[];
		origin: Placement;
	} | null>(null);
	const gapDragCleanupRef = useRef<(() => void) | null>(null);
	/** 拖 gap 松手时要落盘的位置，与 layoutOverride 同源（state 读不到最新值）。 */
	const layoutOverrideRef = useRef(layoutOverride);
	layoutOverrideRef.current = layoutOverride;
	const marqueeRef = useRef<{
		pointerId: number;
		startX: number;
		startY: number;
		worldStart: { x: number; y: number };
		activated: boolean;
		mode: "create" | "select";
		/** 新建拉框时的吸附候选，起手时快照一次。 */
		targets: SnapRect[];
	} | null>(null);
	const marqueeLatestRef = useRef<Rect | null>(null);
	const marqueeRafRef = useRef<number>(0);
	const pendingMarqueeMoveRef = useRef<{ clientX: number; clientY: number; bypassSnap: boolean } | null>(null);
	const dragRafRef = useRef<number>(0);
	const pendingDragDeltaRef = useRef<{ dx: number; dy: number; bypassSnap: boolean } | null>(null);
	/**
	 * 进行中的 frame 拖拽（移动或改尺寸）。几何全在这儿：origins 是起手时的原始矩形，
	 * targets 是同一时刻快照下来的吸附候选（可见视口内、不在拖动集合里的 frame）。
	 */
	const dragRef = useRef<{
		edge: FrameDragEdge;
		origins: Map<string, SnapRect>;
		/** 移动时是整组包围盒，改尺寸时就是被拖那个 frame 的原始矩形。 */
		originBounds: SnapRect;
		primaryId: string;
		targets: SnapRect[];
	} | null>(null);
	/**
	 * 当前允许渲染的世界矩形（可见区域 + CULL_MARGIN_SCREENS 屏预留）。null 表示还
	 * 没量到容器尺寸，那时不裁剪。
	 */
	const [cullRect, setCullRect] = useState<Rect | null>(null);
	const cullRectRef = useRef<Rect | null>(null);
	cullRectRef.current = cullRect;

	/**
	 * 按当前视口更新裁剪矩形。够用就原地不动——这个函数在平移的每一帧、缩放的每个
	 * wheel tick 都会被调用，每次都 setState 等于把「绕开 React」的努力还回去。
	 *
	 * 两种情况才重算：
	 * - 余量不足半屏：接着平移/缩小就要露出没渲染的区域了。
	 * - 范围比需要的大一倍以上：放大之后旧矩形还按老比例留着，会一直多渲染一堆 frame。
	 */
	const syncCullRect = useCallback((vp: Viewport, size: { width: number; height: number }): void => {
		const { width, height } = size;
		if (width === 0 || height === 0) return;
		const worldWidth = width / vp.zoom;
		const worldHeight = height / vp.zoom;
		const visible: Rect = { x: -vp.x / vp.zoom, y: -vp.y / vp.zoom, width: worldWidth, height: worldHeight };
		const next = inflate(visible, worldWidth * CULL_MARGIN_SCREENS, worldHeight * CULL_MARGIN_SCREENS);
		const current = cullRectRef.current;
		if (current) {
			const slack = inflate(current, -worldWidth * CULL_SLACK_SCREENS, -worldHeight * CULL_SLACK_SCREENS);
			const oversized = current.width > next.width * 2 || current.height > next.height * 2;
			if (contains(slack, visible) && !oversized) return;
		}
		cullRectRef.current = next;
		setCullRect(next);
	}, []);

	/**
	 * 视口（平移/缩放）全托管给共享控制器，只读预览画布用的是同一份实现。
	 * 这里额外挂 onPaint：平移的每一帧都要按新的可见范围核对裁剪矩形，并把视口直接
	 * 交给位图调度器（经 ref：useFrameRasters 在下面才建好），不经过 React。
	 */
	const setRasterViewportRef = useRef<FrameRasterState["setViewport"] | null>(null);
	const view = useViewport({
		initial: { ...session.manifest.canvas },
		onCommit: (next) => session.saveViewport(next),
		onPaint: (vp, size, moving) => {
			syncCullRect(vp, size);
			setRasterViewportRef.current?.(vp, size, moving);
		},
	});
	const { viewport, viewportRef, containerRef, worldRef, sizeRef, toWorld } = view;
	// 画布容器的宽度档位：底部工具栏、右上角按钮组、左上角标题据此收紧，免得窄时互相挤出视口。
	const density = useSizeLevel(containerRef, densityOf, DEFAULT_DENSITY);
	const verticalDockDensity = useSizeLevel(containerRef, verticalDockDensityOf, "full", "height");

	// 缩放、平移落定：都要按新的可见范围核对一次裁剪范围（尺寸变化由 onPaint 覆盖）。
	useEffect(() => {
		syncCullRect(viewport, sizeRef.current);
	}, [viewport, syncCullRect, sizeRef]);

	useEffect(() => {
		const handle = session.on((change) => {
			if (change === "frames") setManifest({ ...session.manifest });
		});
		setManifest({ ...session.manifest });
		return () => handle.dispose();
	}, [session]);

	useEffect(() => onFrameActivity((next) => setActivity(new Map(next))), []);

	// 错误态属于「当前打开的这份设计」，换设计/关画布时清掉，免得留给下一份。
	useEffect(() => {
		clearFrameErrors();
		return clearFrameErrors;
	}, [session]);

	useEffect(() => onFrameErrors((next) => setFrameErrors(new Map(next))), []);

	/** frameId → 该 frame 上报「已经画到屏幕上」的次数，见 FrameView 的 paintTick。 */
	const [paintTicks, setPaintTicks] = useState<ReadonlyMap<string, number>>(new Map());

	const panActive = tool === "hand" || spaceHeld;


	/**
	 * 「在操作」的那个 frame 保持活体：单独选中一个就够。多选不算，那是在排版，
	 * 全转活体会把合成压力又拉回来。
	 */
	const activeFrameId = useMemo(() => {
		const ids = selectedFrameIds(selection);
		return ids.length === 1 ? ids[0] : null;
	}, [selection]);

	/**
	 * 元素选择开在哪个 frame 上。
	 *
	 * 曾经要双击才「进入」frame 才能点元素，多一步且没人猜得到。现在单独选中一个
	 * frame 就直接开——选中它本来就是为了看/改它的内容。代价是画面区的指针事件全
	 * 归 iframe，frame 自身的移动改走标题栏、缩放改走四角手柄（手柄因此不再随
	 * 「进入」隐藏，见 FrameView）。
	 *
	 * 托手工具/按住空格时不开：那时整块画布都在平移，指针不该被 iframe 吃掉。
	 */
	const inspectFrameId = tool === "select" && !panActive && !suspended ? activeFrameId : null;

	const liveFrameId = liveFrameIdOf({ suspended, activeFrameId, pressHold, frames: storedManifest.frames });
	const liveFrameIdRef = useRef(liveFrameId);
	liveFrameIdRef.current = liveFrameId;
	const holdOrphaned = pressHoldOrphaned(pressHold, storedManifest.frames);
	useEffect(() => {
		if (holdOrphaned) setPressHold(null);
	}, [holdOrphaned]);

	/**
	 * 空闲 frame 用位图代替活体 iframe，画布上就不再有 N 套渲染树同时合成。位图按视口
	 * 排队截（见 raster/scheduler.ts），视口需求经 onPaint 直接送过去，不走 React。
	 */
	const {
		rasters,
		isMounted,
		isLive,
		isParked,
		invalidate: invalidateRaster,
		runLive,
		withCaptureLock,
		refreshAll,
		reloadAll,
		storageChanged,
		reloadNonceOf,
		syncFrames: syncRasterFrames,
		setViewport: setRasterViewport,
		setStamps,
		versionOf: rasterVersionOf,
		cachedHeightOf: rasterCachedHeightOf,
		subscribeCoverage: subscribeRasterCoverage,
		cachedImage,
	} = useFrameRasters({
		cacheKey: session.astraviaDesignPath,
		activeFrameId: liveFrameId,
		interacting: view.interacting,
		offscreen: { port, onUnavailable: onEngineUnavailable },
	});
	setRasterViewportRef.current = setRasterViewport;
	// 落定的视口（含手势收尾那一次）也交给调度器：它据此开始截按需层。
	useEffect(() => {
		setRasterViewport(viewport, sizeRef.current, view.interacting);
	}, [viewport, view.interacting, setRasterViewport, sizeRef]);
	/** 渲染图工作台读画布位图用，见 openExport。 */
	const cachedImageRef = useRef(cachedImage);
	cachedImageRef.current = cachedImage;

	/** 要知道内容高度的 frame：单独选中的那个（决定显不显示展开按钮），以及展开着的。 */
	const extentWanted = useMemo(() => {
		const ids = storedManifest.frames.filter((frame) => frame.expanded === true).map((frame) => frame.id);
		return activeFrameId !== null && !ids.includes(activeFrameId) ? [activeFrameId, ...ids] : ids;
	}, [storedManifest.frames, activeFrameId]);
	const measureExtent = useMemo(() => {
		if (!offscreenRasterSupported()) return null;
		return (frame: AstraviaDesignFrameEntry): Promise<number> => {
			// 构建失败的帧永远等不到「画完了」，量只会白等到超时。
			const buildError = getFrameError(frame.id);
			if (buildError) return Promise.reject(new Error(buildError));
			const capture = getPluginCtx().capture;
			if (!capture) return Promise.reject(new Error("offscreen capture unavailable"));
			return measureFullFrameHeight(
				{ capture: (options) => capture.offscreen(options), loadImage },
				{ port, frameId: frame.id, width: frame.width, height: frame.height, format: "jpeg", quality: 0.3 },
			);
		};
	}, [port]);
	/**
	 * 量内容高度以位图版本为依据：内容一变就重量。位图落地不重渲染画布，所以这里只订阅
	 * 要量的那几帧的版本，变了才换 versionOf 的引用。
	 */
	const extentVersions = useSyncExternalStore(subscribeRasterCoverage, () =>
		extentWanted.map((frameId) => `${frameId}:${rasterVersionOf(frameId) ?? "-"}`).join("|"),
	);
	// biome-ignore lint/correctness/useExhaustiveDependencies: extentVersions 代表 rasterVersionOf 结果的变化
	const extentVersionOf = useCallback((frameId: string) => rasterVersionOf(frameId), [rasterVersionOf, extentVersions]);
	const fullHeightOf = useFrameExtents({
		frames: storedManifest.frames,
		wanted: extentWanted,
		versionOf: extentVersionOf,
		measure: measureExtent,
	});
	/**
	 * 还没量出内容高度的展开帧：先按位图缓存记下的高度显示（内容高度不落盘），量出来
	 * 再换。否则每次打开设计，展开帧都先缩回标准高度、再弹开一次。
	 */
	const unmeasured = useMemo(
		() =>
			new Set(storedManifest.frames.filter((frame) => frame.expanded === true && fullHeightOf(frame.id) === null).map((frame) => frame.id)),
		[storedManifest.frames, fullHeightOf],
	);
	const cachedHeights = useSyncExternalStore(subscribeRasterCoverage, () =>
		[...unmeasured].map((frameId) => `${frameId}:${rasterCachedHeightOf(frameId) ?? "-"}`).join("|"),
	);
	// biome-ignore lint/correctness/useExhaustiveDependencies: cachedHeights 代表 rasterCachedHeightOf 结果的变化
	const manifest = useMemo(() => {
		const frames = displayFrames(storedManifest.frames, (frameId) =>
			fullHeightOf(frameId) ?? (unmeasured.has(frameId) ? rasterCachedHeightOf(frameId) : null),
		);
		return frames === storedManifest.frames ? storedManifest : { ...storedManifest, frames: frames as AstraviaDesignFrameEntry[] };
	}, [storedManifest, fullHeightOf, unmeasured, rasterCachedHeightOf, cachedHeights]);
	manifestRef.current = manifest;
	useEffect(() => syncRasterFrames(manifest.frames, unmeasured), [manifest.frames, unmeasured, syncRasterFrames]);

	/** 单独选中的 frame 上该出现哪个按钮：展开着的给收缩，装不下的给展开。 */
	const expandActionOf = (frameId: string): "expand" | "collapse" | null => {
		const stored = storedManifest.frames.find((frame) => frame.id === frameId);
		if (!stored) return null;
		if (stored.expanded === true) return "collapse";
		return isExpandable(stored, fullHeightOf(frameId)) ? "expand" : null;
	};

	const toggleExpanded = useCallback(
		(frameId: string): void => {
			const frame = session.manifest.frames.find((entry) => entry.id === frameId);
			if (frame) session.setFrameExpanded(frameId, frame.expanded !== true);
		},
		[session],
	);


	/**
	 * 备注锚定的元素查询：位图态的 frame 先经 runLive 拉回活体，再逐条问引擎 bridge。
	 * 放置时的 hit-test 与 astravia_design_notes 的锚点保鲜共用这一条。
	 */
	const resolveNoteElements = useCallback(
		(frameId: string, queries: ElementQuery[]): Promise<(SelectedElementPayload | null)[]> =>
			runLive(frameId, async () => {
				const results: (SelectedElementPayload | null)[] = [];
				for (const query of queries) results.push(await bridge.resolveElement(frameId, query));
				return results;
			}),
		[bridge, runLive],
	);

	useEffect(() => {
		resolveNoteElementsRef.current = resolveNoteElements;
		return () => {
			resolveNoteElementsRef.current = null;
		};
	}, [resolveNoteElementsRef, resolveNoteElements]);

	// 面板「定位到备注」：视口居中到气泡上，顺带打开它的 thread。
	const focusNote = useCallback(
		(noteId: string): void => {
			const note = notes.noteById(noteId);
			if (!note) return;
			const pos = noteWorldPosition(note, (frameId) => manifestRef.current.frames.find((f) => f.id === frameId));
			const { width, height } = sizeRef.current;
			const zoom = viewportRef.current.zoom;
			// 定位只由面板里的条目发起，那时面板一定开着：按它让出的可见区域（面板右边
			// 盖住的那块）居中，否则「居中」正好把气泡送到面板底下。
			const visibleWidth = Math.max(width - notesPanelInset(verticalToolbar ? SIDE_PANEL_OFFSET : undefined), width * 0.35);
			const centerX = verticalToolbar ? visibleWidth / 2 : width - visibleWidth / 2;
			view.commitViewport({ zoom, x: centerX - pos.x * zoom, y: height / 2 - pos.y * zoom });
			// 定位到一个被隐藏的气泡等于把视口挪到空白处：先把备注层拉回来。
			showNotes();
			setOpenNoteId(noteId);
		},
		[notes, view, sizeRef, viewportRef, showNotes, verticalToolbar],
	);

	/** 待处理备注数，挂在 ControlBar 备注按钮的角标上。 */
	const [pendingNoteCount, setPendingNoteCount] = useState(0);
	useEffect(() => {
		const update = (): void => setPendingNoteCount(pendingNotes(notes.notes).length);
		update();
		const handle = notes.on(update);
		return () => handle.dispose();
	}, [notes]);

	// 快捷键 c 切到备注工具。走宿主 ShortcutScopeStack（不裸挂 keydown），
	// not-editable：备注输入框里打字母 c 不能把工具切走。
	const registerShortcutScope = useMemo(() => {
		const ui = getPluginCtx().ui;
		return ui.registerShortcutScope.bind(ui);
	}, []);
	usePluginShortcutScope(registerShortcutScope, {
		id: "note-tool",
		kind: "surface",
		bindings: [{ key: "c", when: "not-editable", run: () => setTool("note") }],
	});

	// 撤销 / 重做：栈在会话里（session.undoHistory），这里只订阅「能不能撤、撤的是什么」来驱动按钮。
	const [undoState, setUndoState] = useState(() => readUndoState(session));
	useEffect(() => {
		const sync = (): void => setUndoState(readUndoState(session));
		sync();
		const handle = session.on((change) => {
			if (change === "history") sync();
		});
		return () => handle.dispose();
	}, [session]);

	const runHistory = useCallback(
		async (direction: "undo" | "redo"): Promise<void> => {
			try {
				const outcome = direction === "undo" ? await session.undo() : await session.redo();
				if (outcome.status === "conflict") {
					notify({ variant: "warning", message: t(`undo.conflict.${direction}`), durationMs: 5000 });
				} else if (outcome.status === "done" && outcome.ids.length > 0) {
					// 选中受影响的 frame：用户一眼看到「刚才那一步」落在了哪。
					setSelection({ kind: "frames", ids: outcome.ids });
				}
			} catch (error) {
				notify({ message: t(`undo.failed.${direction}`), error });
			}
		},
		[session, t],
	);
	// 只读场景（历史预览、运行预览）里画布不能改，撤销也不该动。
	usePluginShortcutScope(registerShortcutScope, {
		id: "undo-redo",
		kind: "surface",
		enabled: () => peek === null && !suspended,
		bindings: [
			{ key: "mod+z", when: "not-editable", run: () => void runHistory("undo") },
			{ key: "mod+shift+z", when: "not-editable", run: () => void runHistory("redo") },
			{ key: "mod+y", when: "not-editable", run: () => void runHistory("redo") },
		],
	});

	// 切离备注工具就收掉没提交的草稿；换设计时 thread 弹层也一并收掉。
	// 切到备注工具则自动显示备注层：这个工具下要做的每件事都得先看得见气泡。
	useEffect(() => {
		if (tool === "note") showNotes();
		else setNoteDraft(null);
	}, [tool, showNotes]);
	useEffect(() => {
		setNoteDraft(null);
		setOpenNoteId(null);
	}, [session]);

	/**
	 * 位图化后 iframe 会被卸掉，也就收不到 HMR 了；agent 改完代码画布必须自己发现。
	 *
	 * 宿主的目录监听回调拿不到具体文件——它广播的是**被监听目录**的路径，而且所有
	 * 监听共用同一个事件，所以既要按路径过滤，也没法直接知道是哪个 frame 变了。
	 * 这里收到通知后重新 stat 一遍源码，按 mtime 算出每帧的指纹（raster/stamps.ts）：
	 * 指纹变了的帧位图作废重截。外部编辑器改的、画布关着时改的也一样能感知——后者靠
	 * 位图落盘时记下的指纹，打开时对不上就重截，对得上就不截。
	 */
	const sourceMtimesRef = useRef<ReadonlyMap<string, number> | null>(null);
	const setStampsRef = useRef(setStamps);
	setStampsRef.current = setStamps;
	const stampFrameIdsRef = useRef<readonly string[]>([]);
	stampFrameIdsRef.current = storedManifest.frames.map((frame) => frame.id);
	const stampFrameKey = stampFrameIdsRef.current.join("\n");
	// 帧增删时按最近一次的 mtime 重算：新帧要有指纹，调度器才放心截它。
	// biome-ignore lint/correctness/useExhaustiveDependencies: stampFrameKey 代表帧 id 集合的变化
	useEffect(() => {
		const mtimes = sourceMtimesRef.current;
		if (mtimes) setStampsRef.current(frameStamps(mtimes, stampFrameIdsRef.current));
	}, [stampFrameKey]);
	useEffect(() => {
		const ctx = getPluginCtx();
		const root = session.dirPath;
		let disposed = false;
		const handles: { dispose(): void }[] = [];
		let rescanTimer: number | null = null;
		let rescanRunning = false;
		let rescanQueued = false;

		const runRescan = async (): Promise<void> => {
			const scanned = await scanSourceMtimes(ctx.fs, root, () => disposed);
			if (disposed) return;
			// 这一回没读到时保留上一份指纹，不让整张画布重截（见 adoptScan）。
			const mtimes = adoptScan(sourceMtimesRef.current, scanned);
			if (!mtimes) return;
			sourceMtimesRef.current = mtimes;
			// 影响面判定与活动态浮层共用（astravia-design/bundle-paths），两边不能有两套说法。
			setStampsRef.current(frameStamps(mtimes, stampFrameIdsRef.current));
		};

		const triggerRescan = (): void => {
			if (disposed) return;
			if (rescanRunning) {
				rescanQueued = true;
				return;
			}
			rescanRunning = true;
			void runRescan().finally(() => {
				rescanRunning = false;
				if (rescanQueued && !disposed) {
					rescanQueued = false;
					triggerRescan();
				}
			});
		};

		const scheduleRescan = (): void => {
			if (disposed) return;
			if (rescanTimer !== null) window.clearTimeout(rescanTimer);
			rescanTimer = window.setTimeout(() => {
				rescanTimer = null;
				triggerRescan();
			}, FS_RESCAN_DEBOUNCE_MS);
		};

		void (async () => {
			// 打开时先扫一遍：位图调度要等到指纹才开工，缓存里指纹对得上的帧就不必重截。
			await runRescan();
			if (disposed) return;
			// fs.watch 没开 recursive，只能收到目录直属文件的变动：根目录管
			// theme.css，子目录各自管自己的（frames/、components/、assets/…）。
			const entries = await ctx.fs.readDir(root).catch(() => []);
			const dirs = [
				root,
				...entries
					.filter((entry) => entry.isDirectory && !isGeneratedPath(`${entry.name}/`))
					.map((entry) => entry.path),
			];
			if (disposed) return;
			for (const dir of dirs) {
				// onDirChanged 是全局事件、所有监听共用：每个监听只认自己负责的那一个 dir，
				// 避免单次目录变化被 D 个监听重复触发 D 次 rescan。
				handles.push(
					ctx.fs.watchDirectory(dir, (changedDir) => {
						if (changedDir === dir) scheduleRescan();
					}),
				);
			}
		})();

		return () => {
			disposed = true;
			if (rescanTimer !== null) window.clearTimeout(rescanTimer);
			for (const handle of handles) handle.dispose();
		};
	}, [session]);

	/**
	 * 元素选择跟着 inspectFrameId 走：开在新的那个上，同时关掉上一个。
	 *
	 * 以前每个会改变选中的地方都得手动记着调 exitInspect（选别的 frame、右键菜单、
	 * 框选、删除、切工具…），漏一处就会出现两个 frame 同时高亮。收敛成一条派生
	 * 关系之后，选中变了模式自然跟着变，调用点一个都不用管。
	 */
	useEffect(() => {
		if (!inspectFrameId) return;
		bridge.setMode(inspectFrameId, "inspect");
		return () => bridge.setMode(inspectFrameId, "off");
	}, [bridge, inspectFrameId]);

	// 切到托手工具：清空选中（含 DOM 选中态），托手期间不产生任何选中。
	useEffect(() => {
		if (tool !== "hand") return;
		setSelection(null);
	}, [tool]);

	/**
	 * 右击 frame 弹菜单。菜单里的动作（重命名 / 复制为图片 / 导出渲染图）按当前选中执行，
	 * 所以右击一个没选中的 frame 要先把它选上——否则动作会落在别处，或者无从执行。
	 * 已在选中集合里的则保持原选中（含 DOM 选中态），多选右击不打散分组。
	 *
	 * 两个来源：画布层的 contextmenu（frame 没开元素选择时），以及元素选择期间由
	 * 引擎从 iframe 里转发出来的（那时右键落在跨源文档上，画布层根本收不到）。
	 */
	const openFrameMenu = useCallback((frameId: string, clientX: number, clientY: number): void => {
		containerRef.current?.focus();
		setSelection((current) =>
			selectedFrameIds(current).includes(frameId) ? current : { kind: "frames", ids: [frameId] },
		);
		setMenuAnchor({ frameId, x: clientX, y: clientY });
	}, []);

	const bridgeEvents = useMemo<BridgeHubEvents>(
		() => ({
			onSelected: (frameId, payload) => {
				setSelection(payload ? { kind: "dom", frameId, payload } : { kind: "frames", ids: [frameId] });
			},
			// 引擎侧 Esc 走到顶：还选着元素就只清元素（frame 仍选中，可以接着点下一个），
			// 已经什么都没选了才真的退出这个 frame。焦点在 iframe 里时画布层收不到
			// keydown，这两级都只能从引擎过来。
			onExitInspect: (frameId, hadSelection) => {
				setSelection(hadSelection ? { kind: "frames", ids: [frameId] } : null);
			},
			onHmrUpdated: (frameId) => {
				notifyFrameSettled(frameId);
				if (!frameId) return;
				invalidateRaster(frameId);
				setSelection((current) => selectionAfterHmr(current, frameId, askOpenRef.current));
			},
			onRendered: (frameId) => {
				// 位图→活体的交接：计数自增，FrameView 拿它判断「这一次挂载之后画面已经出来了」。
				setPaintTicks((current) => new Map(current).set(frameId, (current.get(frameId) ?? 0) + 1));
			},
			onFrameError: setFrameError,
			onFrameContextMenu: openFrameMenu,
			// frame 内的滚轮与空格：跨源 iframe 把事件全吃了，画布容器上的监听收不到，
			// 缩放/平移只能从这条路进来。
			onFrameWheel: view.applyWheel,
			onFrameSpace: setSpaceHeld,
			// 画布这一侧的 localStorage 才是用户看到的状态，离屏截图照它出图。只有用户
			// 操作引起的变化才重截全部位图：页面启动时自己写的那些，离屏窗口加载时同样
			// 会写，不值得为它把整块画布重截一遍。
			onStorage: (frameId, entries, byUser) => {
				const changed = setOffscreenStorageSeed(port, entries);
				if (changed && byUser) storageChanged(frameId);
			},
		}),
		[invalidateRaster, openFrameMenu, view.applyWheel, port, storageChanged],
	);
	useBridgeEvents(bridge, bridgeEvents);

	/** Click / shift-click a frame. Shift toggles membership; a plain click replaces. */
	const selectFrame = useCallback((frameId: string, additive: boolean): void => {
		setSelection((current) => {
			if (!additive) {
				if (current?.kind === "frames" && current.ids.length === 1 && current.ids[0] === frameId) return current;
				return { kind: "frames", ids: [frameId] };
			}
			const base = current ? (current.kind === "frames" ? current.ids : [current.frameId]) : [];
			if (!base.includes(frameId)) return { kind: "frames", ids: [...base, frameId] };
			const next = base.filter((id) => id !== frameId);
			return next.length > 0 ? { kind: "frames", ids: next } : null;
		});
	}, []);


	// Space → temporary hand tool; Esc at canvas level clears selection.
	useEffect(() => {
		const container = containerRef.current;
		if (!container) return;
		const onKeyDown = (event: KeyboardEvent): void => {
			// 画布里的输入框（frame 重命名）也在这个容器内，事件会冒泡上来。
			// 不放行的话空格会被 preventDefault 掉（打不出空格），Esc 也会顺带清空选中。
			const target = event.target as HTMLElement | null;
			if (target && (target.isContentEditable || target.tagName === "INPUT" || target.tagName === "TEXTAREA")) {
				return;
			}
			if (event.code === "Space" && !event.repeat) {
				event.preventDefault();
				setSpaceHeld(true);
			} else if (event.key === "Escape") {
				// 备注态优先逐级退出：草稿 → thread 弹层 → 备注工具本身。
				if (noteDraftRef.current) {
					setNoteDraft(null);
				} else if (openNoteIdRef.current) {
					setOpenNoteId(null);
				} else if (toolRef.current === "note") {
					setTool("select");
				} else {
					// 焦点在画布上时的 Esc（元素选中期间焦点在 iframe 里，那时 Esc 由引擎侧
					// 处理：逐级选父元素，到顶再发 exit-inspect 把元素选中清掉）。
					// 到这里就是最后一级：取消 frame 选中。
					setSelection(null);
				}
			}
		};
		const onKeyUp = (event: KeyboardEvent): void => {
			if (event.code === "Space") setSpaceHeld(false);
		};
		container.addEventListener("keydown", onKeyDown);
		container.addEventListener("keyup", onKeyUp);
		return () => {
			container.removeEventListener("keydown", onKeyDown);
			container.removeEventListener("keyup", onKeyUp);
		};
	}, []);

	useEffect(() => {
		const container = containerRef.current;
		if (!container) return;
		const onWheel = (event: WheelEvent): void => {
			// 工具栏和它的面板自己要能滚；捏合缩放（ctrlKey）仍归画布，否则会缩放整个页面。
			if (!event.ctrlKey && (event.target as Element | null)?.closest?.("[data-astravia-design-scrollable]")) return;
			event.preventDefault();
			view.applyWheel(event);
		};
		container.addEventListener("wheel", onWheel, { passive: false });
		return () => container.removeEventListener("wheel", onWheel);
	}, [view.applyWheel]);

	/**
	 * 吸附候选：当前可见视口内、且不在 exclude 里的 frame。
	 *
	 * 只取看得见的（不是 cullRect 那一圈预留）——被屏幕外的东西隔空拽走，用户既看不到
	 * 引导线的另一端，也不知道为什么位置跳了。拖拽期间视口不动，起手快照一次即可。
	 */
	const snapTargetsOf = useCallback((exclude: ReadonlySet<string>): SnapRect[] => {
		const vp = viewportRef.current;
		const { width, height } = sizeRef.current;
		const visible: Rect = {
			x: -vp.x / vp.zoom,
			y: -vp.y / vp.zoom,
			width: width / vp.zoom,
			height: height / vp.zoom,
		};
		return manifestRef.current.frames
			.filter((frame) => !exclude.has(frame.id) && intersects(visible, frame))
			.map((frame) => ({ x: frame.x, y: frame.y, width: frame.width, height: frame.height }));
	}, []);

	/** 世界单位的吸附容差（屏幕像素 ÷ 当前缩放）。 */
	const snapThreshold = useCallback((): number => SNAP_THRESHOLD_PX / viewportRef.current.zoom, []);

	// 切到托手（或按住空格）就是要平移画布，右键菜单与重命名编辑态都该让位。
	useEffect(() => {
		if (!panActive) return;
		setMenuAnchor(null);
		setRenamingId(null);
	}, [panActive]);

	const onBackgroundPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
		containerRef.current?.focus();
		// 右键交给上下文菜单（空白处则什么都不做），别捕获指针起手平移/框选。
		if (event.button !== 0) return;
		if (panActive) {
			(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
			view.beginPan(event.pointerId, event.clientX, event.clientY);
			return;
		}
		// 备注工具：点哪儿就在哪儿出草稿输入框（frame 上命中就锚 frame，空白处是自由
		// 备注）。frame 上的命中元素解析在后台跑，不阻塞输入；空内容提交即丢弃。
		if (tool === "note") {
			setOpenNoteId(null);
			// 备注工具下仍可手动隐藏；这一下要落的是一条新备注，落完必须看得见。
			showNotes();
			const world = toWorld(event.clientX, event.clientY);
			const hitFrame =
				[...manifestRef.current.frames]
					.reverse()
					.find(
						(frame) =>
							world.x >= frame.x &&
							world.x <= frame.x + frame.width &&
							world.y >= frame.y &&
							world.y <= frame.y + frame.height,
					) ?? null;
			if (hitFrame) {
				const fx = Math.round(world.x - hitFrame.x);
				const fy = Math.round(world.y - hitFrame.y);
				setNoteDraft({
					world: { x: Math.round(world.x), y: Math.round(world.y) },
					frameId: hitFrame.id,
					fx,
					fy,
					hit: resolveNoteElements(hitFrame.id, [{ x: fx, y: fy }])
						.then((results) => results[0] ?? null)
						.catch(() => null),
				});
			} else {
				setNoteDraft({ world: { x: Math.round(world.x), y: Math.round(world.y) }, frameId: null, fx: 0, fy: 0, hit: null });
			}
			return;
		}
		// 空白处起手（框选/新建）时点开的备注 thread 让位。
		setOpenNoteId(null);
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
		const mode = tool === "frame" ? "create" : "select";
		const world = toWorld(event.clientX, event.clientY);
		marqueeRef.current = {
			pointerId: event.pointerId,
			startX: event.clientX,
			startY: event.clientY,
			worldStart: world,
			activated: false,
			mode,
			// 框选不吸附（它不产生几何，只是选东西），只有新建才需要候选。
			targets: mode === "create" ? snapTargetsOf(EMPTY_SET) : [],
		};
		marqueeLatestRef.current = null;
		// Select tool on empty canvas: drop the current selection unless extending it.
		if (tool !== "frame" && !event.shiftKey) {
			setSelection((current) => (current === null ? current : null));
		}
	};

	const flushMarqueeMove = useCallback(
		(clientX: number, clientY: number, bypassSnap: boolean): void => {
			const mq = marqueeRef.current;
			if (!mq) return;
			const start = mq.worldStart;
			const now = toWorld(clientX, clientY);
			// 新建时吸的是跟着指针跑的那个角：把它当成 0×0 的矩形去求解，起手那个角不动。
			const snap =
				mq.mode === "create" && !bypassSnap
					? solveSnap({
							moving: { x: now.x, y: now.y, width: 0, height: 0 },
							targets: mq.targets,
							threshold: snapThreshold(),
							edges: CREATE_MARQUEE_SNAP_EDGES,
						})
					: NO_SNAP;
			const cornerX = now.x + (snap.x?.offset ?? 0);
			const cornerY = now.y + (snap.y?.offset ?? 0);
			const rect = {
				x: Math.min(start.x, cornerX),
				y: Math.min(start.y, cornerY),
				width: Math.abs(cornerX - start.x),
				height: Math.abs(cornerY - start.y),
			};
			marqueeLatestRef.current = rect;
			setMarquee(rect);
			updateSnapView(snap.x || snap.y ? describeSnap(rect, mq.targets, snap) : null);
		},
		[toWorld, snapThreshold, updateSnapView],
	);

	const onBackgroundPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
		// 平移只改外层那一个 transform，不进 state（见 use-viewport）。
		if (view.panMove(event.pointerId, event.clientX, event.clientY)) return;
		const mq = marqueeRef.current;
		if (mq && event.pointerId === mq.pointerId) {
			// 纯空白点击不挂载框选层：移动超过 2px 才进入框选态。
			if (!mq.activated && Math.abs(event.clientX - mq.startX) <= 2 && Math.abs(event.clientY - mq.startY) <= 2) {
				return;
			}
			mq.activated = true;
			const bypassSnap = event.metaKey || event.ctrlKey;
			if (marqueeRafRef.current === 0) {
				flushMarqueeMove(event.clientX, event.clientY, bypassSnap);
				marqueeRafRef.current = window.requestAnimationFrame(() => {
					marqueeRafRef.current = 0;
					const queued = pendingMarqueeMoveRef.current;
					pendingMarqueeMoveRef.current = null;
					if (queued && marqueeRef.current) {
						flushMarqueeMove(queued.clientX, queued.clientY, queued.bypassSnap);
					}
				});
			} else {
				pendingMarqueeMoveRef.current = { clientX: event.clientX, clientY: event.clientY, bypassSnap };
			}
		}
	};

	const onBackgroundPointerUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
		if (view.endPan(event.pointerId)) return;
		const mq = marqueeRef.current;
		if (!mq || event.pointerId !== mq.pointerId) return;
		if (marqueeRafRef.current !== 0) {
			window.cancelAnimationFrame(marqueeRafRef.current);
			marqueeRafRef.current = 0;
		}
		const queued = pendingMarqueeMoveRef.current;
		pendingMarqueeMoveRef.current = null;
		if (queued) flushMarqueeMove(queued.clientX, queued.clientY, queued.bypassSnap);
		marqueeRef.current = null;
		const rect = marqueeLatestRef.current;
		marqueeLatestRef.current = null;
		setMarquee((current) => (current === null ? current : null));
		updateSnapView(null);
		if (!rect) return;

		if (mq.mode === "create") {
			setTool("select");
			if (rect.width >= 40 && rect.height >= 40) {
				void session
					.createFrame(
						t("canvas.newFrame.defaultTitle"),
						Math.round(rect.width),
						Math.round(rect.height),
						Math.round(rect.x),
						Math.round(rect.y),
					)
					.then((id) => setSelection({ kind: "frames", ids: [id] }));
			}
			return;
		}

		if (rect.width < MARQUEE_MIN && rect.height < MARQUEE_MIN) return;
		const hits = manifest.frames.filter((frame) => intersects(rect, frame)).map((frame) => frame.id);
		if (hits.length === 0) return;
		setSelection((current) => {
			const base = event.shiftKey && current ? selectedFrameIds(current) : [];
			const ids = [...new Set([...base, ...hits])];
			return { kind: "frames", ids };
		});
	};

	/** Grab the placement of every frame that will travel with this drag. */
	const beginDrag = useCallback(
		(frameId: string, edge: FrameDragEdge, additive: boolean): void => {
			const already = selectedFrameIds(selectionRef.current);
			let ids: string[];
			if (edge !== "move") {
				// 手柄只对单选出现，起手先把选中收敛到它，后续的提交/引导线才有唯一主体。
				setSelection({ kind: "frames", ids: [frameId] });
				ids = [frameId];
			} else if (additive) {
				selectFrame(frameId, true);
				ids = already.includes(frameId) ? already.filter((id) => id !== frameId) : [...already, frameId];
			} else if (already.includes(frameId)) {
				// Dragging a member of the current selection moves the whole group.
				ids = already;
			} else {
				setSelection({ kind: "frames", ids: [frameId] });
				ids = [frameId];
			}
			const origins = new Map<string, SnapRect>();
			for (const id of ids) {
				const frame = manifestRef.current.frames.find((entry) => entry.id === id);
				if (frame) origins.set(id, { x: frame.x, y: frame.y, width: frame.width, height: frame.height });
			}
			const originBounds = boundsOf([...origins.values()]);
			if (!originBounds) return;
			dragRef.current = {
				edge,
				origins,
				originBounds,
				primaryId: frameId,
				targets: snapTargetsOf(new Set(origins.keys())),
			};
			// 选中没变，活体也就不会换人：不必记，免得拖已选中的 frame 起手和松手各多渲染一遍整个画布。
			const reselects = ids.length !== already.length || ids.some((id, index) => id !== already[index]);
			if (reselects) setPressHold({ frameId, liveFrameId: liveFrameIdRef.current });
		},
		[selectFrame, snapTargetsOf],
	);

	/**
	 * 拖拽进行中：把原始指针位移换算成实时几何，顺带求吸附。
	 *
	 * 没吸上的轴照旧取整（frame 坐标一向是整数），吸上的轴用精确值——中线对齐在宽度
	 * 奇偶不同时就是 .5，取整回去等于差 1px 没对上，引导线会显得在撒谎。
	 */
	const applyDragDeltaNow = useCallback(
		(dx: number, dy: number, bypassSnap: boolean): void => {
			const drag = dragRef.current;
			if (!drag) return;
			const threshold = snapThreshold();
			if (drag.edge === "move") {
				const moved = { ...drag.originBounds, x: drag.originBounds.x + dx, y: drag.originBounds.y + dy };
				const snap = bypassSnap ? NO_SNAP : solveSnap({ moving: moved, targets: drag.targets, threshold });
				const finalDx = snap.x ? dx + snap.x.offset : Math.round(dx);
				const finalDy = snap.y ? dy + snap.y.offset : Math.round(dy);
				const prev = moveDeltaRef.current;
				if (!prev || prev.dx !== finalDx || prev.dy !== finalDy) {
					const nextDelta = { dx: finalDx, dy: finalDy };
					moveDeltaRef.current = nextDelta;
					setMoveDelta(nextDelta);
				}
				const snapped = { ...drag.originBounds, x: drag.originBounds.x + finalDx, y: drag.originBounds.y + finalDy };
				updateSnapView(snap.x || snap.y ? describeSnap(snapped, drag.targets, snap) : null);
				return;
			}
			const edge = drag.edge;
			const raw = applyResize(drag.originBounds, edge, dx, dy);
			const solution = bypassSnap
				? NO_SNAP
				: solveSnap({ moving: raw, targets: drag.targets, threshold, edges: RESIZE_SNAP_EDGES[edge] });
			const { rect, snap } = applyResizeSnap(raw, edge, solution);
			const prev = resizeRectRef.current;
			if (
				!prev ||
				prev.frameId !== drag.primaryId ||
				prev.rect.x !== rect.x ||
				prev.rect.y !== rect.y ||
				prev.rect.width !== rect.width ||
				prev.rect.height !== rect.height
			) {
				const nextResize = { frameId: drag.primaryId, rect };
				resizeRectRef.current = nextResize;
				setResizeRect(nextResize);
			}
			updateSnapView(snap.x || snap.y ? describeSnap(rect, drag.targets, snap) : null);
		},
		[snapThreshold, updateSnapView],
	);

	const handleDragDelta = useCallback(
		(dx: number, dy: number, bypassSnap: boolean): void => {
			if (!dragRef.current) return;
			if (dragRafRef.current === 0) {
				applyDragDeltaNow(dx, dy, bypassSnap);
				dragRafRef.current = window.requestAnimationFrame(() => {
					dragRafRef.current = 0;
					const queued = pendingDragDeltaRef.current;
					pendingDragDeltaRef.current = null;
					if (queued && dragRef.current) applyDragDeltaNow(queued.dx, queued.dy, queued.bypassSnap);
				});
			} else {
				pendingDragDeltaRef.current = { dx, dy, bypassSnap };
			}
		},
		[applyDragDeltaNow],
	);

	const commitDrag = useCallback((): void => {
		if (dragRafRef.current !== 0) {
			window.cancelAnimationFrame(dragRafRef.current);
			dragRafRef.current = 0;
		}
		const queued = pendingDragDeltaRef.current;
		pendingDragDeltaRef.current = null;
		if (queued && dragRef.current) applyDragDeltaNow(queued.dx, queued.dy, queued.bypassSnap);

		const drag = dragRef.current;
		dragRef.current = null;
		const delta = moveDeltaRef.current;
		const resize = resizeRectRef.current;
		moveDeltaRef.current = null;
		resizeRectRef.current = null;
		setMoveDelta(null);
		setResizeRect(null);
		setPressHold(null);
		updateSnapView(null);
		if (!drag) return;
		if (drag.edge === "move") {
			if (!delta || (delta.dx === 0 && delta.dy === 0)) return;
			const patches = new Map<string, Placement>();
			for (const [id, origin] of drag.origins) patches.set(id, { x: origin.x + delta.dx, y: origin.y + delta.dy });
			session.updateFramePlacements(patches);
			return;
		}
		if (!resize) return;
		// 展开着的 frame 显示的是内容高度，不是它的标准高度：只写回横向，标准高度不动。
		const stored = session.manifest.frames.find((frame) => frame.id === resize.frameId);
		void session.updateFramePlacement(
			resize.frameId,
			stored?.expanded === true ? { x: resize.rect.x, width: resize.rect.width } : resize.rect,
		);
		// 新尺寸下排版会变（响应式、vh）：哪怕块的切法恰好没变，旧图也不能当新图用。
		// 旧图在新图落地前照常显示。
		invalidateRaster(resize.frameId);
	}, [session, invalidateRaster, applyDragDeltaNow, updateSnapView]);

	useEffect(
		() => () => {
			if (marqueeRafRef.current !== 0) window.cancelAnimationFrame(marqueeRafRef.current);
			if (dragRafRef.current !== 0) window.cancelAnimationFrame(dragRafRef.current);
			gapDragCleanupRef.current?.();
		},
		[],
	);

	/** 圆角手柄松手：只落 manifest（圆角是画布显示，不改 tsx）。 */
	const commitRadius = useCallback(
		(frameId: string, radius: number): void => {
			session.updateFramePlacement(frameId, { radius }, "radius");
		},
		[session],
	);

	/** FrameView 拖动/缩放要把指针位移换算成世界位移，但 zoom 不作为 prop 下发。 */
	const getZoom = useCallback((): number => viewportRef.current.zoom, []);
	const closeNoteDraft = useCallback((): void => setNoteDraft(null), []);

	/**
	 * 工具栏的缩放读数自己去订阅，不随画布的 state 下发。
	 *
	 * 缩放途中视口只走 DOM（见 use-viewport），画布整棵树刻意不重渲染；百分比要是当 prop
	 * 传，就得等落定后才更新。对象引用必须稳定，否则 useSyncExternalStore 每次渲染都重订阅。
	 */
	const zoomSource = useMemo(
		() => ({ get: getZoom, subscribe: view.subscribeZoom }),
		[getZoom, view.subscribeZoom],
	);

	/**
	 * 位图态的 frame 是 display:none，没有布局也就截不出东西，先经 runLive 拉回活体。
	 *
	 * 交付物这条路曾经开着 cacheBust 兜「素材缓存缺 CORS 头」，实测三条都不成立：
	 * 缺 CORS 头的图开着它照样内联不进来；html-to-image 把内联结果按*去掉 query 的*
	 * URL 缓存，cacheBust 加的随机串进不了 key，缓存在它生效前就短路了——连失败结果
	 * 都会被这么缓存住，所以拿它做重试兜底也没用。代价倒是实打实：30 张图 81ms→824ms，
	 * 80 张图 126ms→2272ms（本地服务器、单张 150ms 延迟；线上 CDN 只会更糟）。
	 * 一个从没兑现过的兜底不值这个价，关掉。
	 */
	const captureInCanvas = useCallback(
		(
			frameId: string,
			{ signal, ...options }: { keepHighlight?: boolean; pixelRatio?: number; signal?: AbortSignal } = {},
		): Promise<string> =>
			// 锁在最外层：runLive 的拉活体 + 静置也算这次截图的一部分，放进去等于让后台
			// 队列在这段时间里插一张进来，撞的还是同一个 iframe。
			// 拿到锁时先看调用方是否已经不要了（工作台关掉、画框移出渲染区）：排在锁上的
			// 废任务照跑的话，下一次打开工作台得先等上一轮整队截完。
			withCaptureLock(() => {
				if (signal?.aborted) return Promise.reject(signal.reason ?? new Error("capture aborted"));
				return runLive(frameId, () => bridge.capture(frameId, { ...options, timeoutMs: 30_000 }));
			}),
		[bridge, runLive, withCaptureLock],
	);

	/**
	 * 交付图（渲染图工作台、标注图、旧宿主上的截图工具）：有离屏就走离屏，与位图形态、
	 * 下载素材同一条真实渲染管线，Astravia 退到后台也照常出图；见 delivery-capture。
	 */
	const captureFaithfully = useCallback(
		(frameId: string, { signal, pixelRatio }: { pixelRatio?: number; signal?: AbortSignal } = {}): Promise<string> => {
			const frame = session.manifest.frames.find((entry) => entry.id === frameId);
			if (!frame) return Promise.reject(new Error(`frame not on canvas: ${frameId}`));
			const ratio = pixelRatio ?? DELIVERY_PIXEL_RATIO;
			return captureDeliveryShot(
				{ port, frame, pixelRatio: ratio, signal },
				{ captureInCanvas: () => captureInCanvas(frameId, { pixelRatio: ratio, signal }) },
			);
		},
		[session, port, captureInCanvas],
	);

	// astravia_design_screenshot 走的是 CanvasTab 注册的 controller，够不到这里的 runLive，
	// 于是把入口挂出去。卸载时清空：画布不在了，工具应立刻报错而不是截空图。
	useEffect(() => {
		captureRef.current = (frameId) => captureFaithfully(frameId);
		return () => {
			captureRef.current = null;
		};
	}, [captureRef, captureFaithfully]);

	const selectedIds = useMemo(() => selectedFrameIds(selection), [selection]);
	const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
	/** Export / ask act on canvas order, not on click order. */
	const orderedSelection = useMemo(
		() => manifest.frames.filter((frame) => selectedIdSet.has(frame.id)).sort(byCanvasOrder),
		[manifest.frames, selectedIdSet],
	);
	const orderedSelectionRef = useRef(orderedSelection);
	orderedSelectionRef.current = orderedSelection;

	/**
	 * 选中集的矩形，拖 gap 期间取预览位置——工具条与手柄都靠它定位，用 manifest 里
	 * 的旧位置会让它们在拖动中原地不动。
	 */
	const arrangeItems = useMemo<ArrangeItem[]>(
		() =>
			orderedSelection.map((frame) => {
				const placement = layoutOverride?.get(frame.id);
				return {
					id: frame.id,
					x: placement?.x ?? frame.x,
					y: placement?.y ?? frame.y,
					width: frame.width,
					height: frame.height,
				};
			}),
		[orderedSelection, layoutOverride],
	);
	const grid = useMemo(() => inferGrid(arrangeItems), [arrangeItems]);
	const arrangeColumns = columnsOverride ?? grid.columns;
	const arrangeBounds = useMemo(() => boundsOf(arrangeItems), [arrangeItems]);
	const gapHandles = useMemo(() => gapBands(arrangeItems), [arrangeItems]);

	// 选中集变了，上一次选的列数就不再适用（frame 数量都不一样了）。
	// biome-ignore lint/correctness/useExhaustiveDependencies: 只按选中集变化重置
	useEffect(() => setColumnsOverride(null), [selectedIds]);

	/** 按给定列数重排选中集：顺序与间距沿用当前推断，起点钉在原包围盒左上角。 */
	const applyArrange = useCallback(
		(columns: number): void => {
			if (!arrangeBounds || arrangeItems.length < 2) return;
			const spec: GridSpec = { ...grid, columns: Math.max(1, columns) };
			const placements = layoutGrid(arrangeItems, spec, arrangeBounds);
			session.updateFramePlacements(placements, "arrange");
		},
		[arrangeBounds, arrangeItems, grid, session],
	);

	const handleTidy = useCallback((): void => applyArrange(arrangeColumns), [applyArrange, arrangeColumns]);

	const handlePickColumns = useCallback(
		(columns: number): void => {
			setColumnsOverride(columns);
			applyArrange(columns);
		},
		[applyArrange],
	);

	/**
	 * 拖某条缝改间距：横向的统一改所有列间距，纵向的改所有行间距，然后整块按网格重排。
	 *
	 * 只改被拖的那一条缝是做不到的——画布没有布局容器，后面的 frame 不会自己跟着让位，
	 * 拉宽一条缝只会让它压到下一列身上。统一间距同时也是 Figma 里拖 gap 的语义。
	 * 只在拖拽进行期间挂 window 监听，并按帧合并重排更新，空闲时零全局监听开销。
	 */
	const startGapDrag = useCallback(
		(band: GapBand, event: ReactPointerEvent): void => {
			if (!arrangeBounds || arrangeItems.length < 2) return;
			gapDragCleanupRef.current?.();
			const spec: GridSpec = { ...grid, columns: arrangeColumns };
			const startGap = band.axis === "x" ? spec.gapX : spec.gapY;
			gapDragRef.current = {
				band,
				startClient: band.axis === "x" ? event.clientX : event.clientY,
				startGap,
				lastGap: startGap,
				spec,
				items: arrangeItems,
				origin: { x: arrangeBounds.x, y: arrangeBounds.y },
			};
			setActiveGap({ axis: band.axis, index: band.index });
			(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);

			let rafId = 0;
			let pendingGap: number | null = null;
			const applyGap = (nextGap: number): void => {
				const drag = gapDragRef.current;
				if (!drag || nextGap === drag.lastGap) return;
				drag.lastGap = nextGap;
				const nextSpec: GridSpec =
					drag.band.axis === "x" ? { ...drag.spec, gapX: nextGap } : { ...drag.spec, gapY: nextGap };
				const nextLayout = layoutGrid(drag.items, nextSpec, drag.origin);
				layoutOverrideRef.current = nextLayout;
				setLayoutOverride(nextLayout);
			};

			const cleanup = (): void => {
				if (rafId !== 0) {
					window.cancelAnimationFrame(rafId);
					rafId = 0;
				}
				window.removeEventListener("pointermove", onMove);
				window.removeEventListener("pointerup", onUp);
				window.removeEventListener("pointercancel", onUp);
				gapDragCleanupRef.current = null;
			};

			const onMove = (moveEvent: PointerEvent): void => {
				const drag = gapDragRef.current;
				if (!drag) return;
				const client = drag.band.axis === "x" ? moveEvent.clientX : moveEvent.clientY;
				const nextGap = Math.max(0, Math.round(drag.startGap + (client - drag.startClient) / viewportRef.current.zoom));
				if (nextGap === drag.lastGap && pendingGap === null) return;
				if (rafId === 0) {
					applyGap(nextGap);
					rafId = window.requestAnimationFrame(() => {
						rafId = 0;
						const queued = pendingGap;
						pendingGap = null;
						if (queued !== null) applyGap(queued);
					});
				} else {
					pendingGap = nextGap;
				}
			};

			const onUp = (): void => {
				if (pendingGap !== null) {
					const finalGap = pendingGap;
					pendingGap = null;
					applyGap(finalGap);
				}
				cleanup();
				if (!gapDragRef.current) return;
				gapDragRef.current = null;
				setActiveGap(null);
				const placements = layoutOverrideRef.current;
				layoutOverrideRef.current = null;
				setLayoutOverride(null);
				if (placements) session.updateFramePlacements(placements, "arrange");
			};

			gapDragCleanupRef.current = cleanup;
			window.addEventListener("pointermove", onMove);
			window.addEventListener("pointerup", onUp);
			window.addEventListener("pointercancel", onUp);
		},
		[arrangeBounds, arrangeItems, arrangeColumns, grid, session, viewportRef],
	);

	/**
	 * 追问徽标与备注面板共用同一套会话闸口：能发消息就直接发，发不了（agent 在跑、
	 * 没有活跃会话、会话不在这个 workspace）就落一条备注。
	 */
	const { blockedReason } = useNotesHandoff(cwd);

	const clearSelection = useCallback((): void => setSelection(null), []);
	useSelectionPromptAttachment({
		session,
		cwd,
		selection,
		frames: orderedSelection,
		active: !suspended && peek === null,
		onClearSelection: clearSelection,
	});

	// 选中变了就收起 popover：它描述的是上一次选中，留着只会发错对象。
	// biome-ignore lint/correctness/useExhaustiveDependencies: 只按选中变化收起
	useEffect(() => setAskOpen(false), [selection]);

	/**
	 * 追问提交完成，收起选中：两种提交都会在选框右上角长出一个备注气泡，也就是徽标
	 * 刚才的位置，不清掉就是两个圆叠在一起。要补充的话点那个气泡在 thread 里追加，
	 * 补充的内容还能跟原请求归在同一条线上。
	 */
	const handleAskSubmitted = useCallback((): void => {
		setAskOpen(false);
		setSelection(null);
		// 追问落的就是一条备注：刚提交完却看不到它，等于什么都没发生。
		showNotes();
	}, [showNotes]);

	/** 打开渲染图工作台。当前选中集先放进渲染区；没选中就是空工作台。 */
	const openExport = useCallback((): void => {
		requestMockupExport({
			session,
			initialFrameIds: orderedSelectionRef.current.map((frame) => frame.id),
			// 经 ref 读：引擎重启会换一套位图子系统，闭包住打开那一刻的就读不到了。
			cachedImage: (frameId) => cachedImageRef.current(frameId),
			capture: (frameId, pixelRatio, signal) => captureFaithfully(frameId, { pixelRatio, signal }),
		});
	}, [session, captureFaithfully]);

	/** 下载素材与复制共用的截图目标：整帧（含视口外的滚动空间），见 materials/capture-material。 */
	const materialTarget = useCallback(
		(frame: AstraviaDesignFrameEntry): MaterialTarget => ({
			port,
			frame,
			captureInCanvas: (frameId) => captureInCanvas(frameId, { pixelRatio: DELIVERY_PIXEL_RATIO }),
		}),
		[port, captureInCanvas],
	);

	/** 「下载素材」的四个动作：范围（选中 / 全部）按画布顺序，形态（图片 / PDF）交给导出器。 */
	const runMaterialExport = useCallback(
		(action: MaterialAction): void => {
			if (materialProgressRef.current) return;
			const scope = action.startsWith("selected")
				? orderedSelectionRef.current
				: [...manifestRef.current.frames].sort(byCanvasOrder);
			if (scope.length === 0) return;
			const byId = new Map(scope.map((frame) => [frame.id, frame]));
			const frames: MaterialFrame[] = scope.map((frame) => ({ id: frame.id, title: frame.title || frame.id }));
			setMaterialProgress({ done: 0, total: frames.length });
			void (async () => {
				try {
					const path = await exportMaterials({
						designName: session.name,
						frames,
						kind: action.endsWith("pdf") ? "pdf" : "images",
						capture: (frame, format) => {
							const entry = byId.get(frame.id);
							if (!entry) throw new Error(`frame not on canvas: ${frame.id}`);
							return captureMaterial(materialTarget(entry), format);
						},
						saveAs: (fileName, base64, options) => getPluginCtx().fs.saveAs(fileName, base64, "base64", options),
						saveTitle: t("canvas.download.save.title"),
						onProgress: (done, total) => setMaterialProgress({ done, total }),
					});
					// 用户在另存为对话框里取消：什么都没写盘，也不需要提示。
					if (path !== null) {
						notify({ message: t("canvas.download.done", { path }), variant: "success", durationMs: 6000 });
					}
				} catch (error) {
					notify({ message: t("canvas.download.failed"), error });
				} finally {
					setMaterialProgress(null);
				}
			})();
		},
		[session.name, materialTarget, t],
	);

	/** 菜单里的两种复制，见 materials/copy-frame-image。展开着的 frame 看到的就是完整内容，一律复制整页。 */
	const copyFrameImage = (frameId: string, requested: CopyRange): void => {
		setMenuAnchor(null);
		if (copyingRef.current.has(frameId)) return;
		copyingRef.current.add(frameId);
		setCopyingIds(new Set(copyingRef.current));
		void (async () => {
			try {
				const frame = session.manifest.frames.find((entry) => entry.id === frameId);
				if (!frame) throw new Error(`frame not on canvas: ${frameId}`);
				const range = frame.expanded === true ? "full" : requested;
				await copyFrameImageToClipboard({ ...materialTarget(frame), pixelRatio: DELIVERY_PIXEL_RATIO }, range);
				notify({ message: t("canvas.frame.copyImage.done"), variant: "success", durationMs: 3000 });
			} catch (error) {
				notify({ message: t("canvas.frame.copyImage.failed"), error });
			} finally {
				copyingRef.current.delete(frameId);
				setCopyingIds(new Set(copyingRef.current));
			}
		})();
	};

	/** 提交重命名。空标题/没改动由 session 自行忽略，这里只管收编辑态。 */
	const commitRename = useCallback(
		(frameId: string, title: string): void => {
			setRenamingId(null);
			void session.renameFrame(frameId, title).catch((error: unknown) => {
				notify({ message: t("canvas.frame.rename.failed"), error });
			});
		},
		[session, t],
	);

	const startRename = useCallback((frameId: string): void => {
		setMenuAnchor(null);
		setSelection({ kind: "frames", ids: [frameId] });
		setRenamingId(frameId);
	}, []);

	const cancelRename = useCallback((): void => setRenamingId(null), []);

	const deleteFrame = (frameId: string): void => {
		setDeletingId(null);
		if (renamingId === frameId) setRenamingId(null);
		setSelection((current) => {
			const ids = selectedFrameIds(current).filter((id) => id !== frameId);
			return ids.length > 0 ? { kind: "frames", ids } : null;
		});
		void session.deleteFrame(frameId).catch((error: unknown) => {
			notify({ message: t("canvas.frame.delete.failed"), error });
		});
	};

	const deletingFrame = deletingId ? manifest.frames.find((frame) => frame.id === deletingId) : undefined;

	const cursor = panActive ? "grab" : tool === "frame" || tool === "note" ? "crosshair" : "default";

	/**
	 * 整理相关的浮层出不出。拖动/改尺寸期间收起来：那时选区每帧都在动，工具条跟着
	 * 抖不说，gap 手柄还会去抢正在拖拽的指针。
	 */
	const arrangeActive =
		selectedIds.length >= 2 && tool === "select" && !panActive && moveDelta === null && resizeRect === null;

	/**
	 * 追问徽标出不出。抗噪条件与整理工具条同源：拖动/改尺寸/平移期间选框每帧都在动，
	 * 徽标跟着抖不说，还会去抢正在进行的指针。
	 */
	const askActive =
		selectedIds.length === 1 &&
		tool === "select" &&
		!panActive &&
		!suspended &&
		moveDelta === null &&
		resizeRect === null;

	// 徽标都不在了就别留一个悬空的 popover。
	useEffect(() => {
		if (!askActive) setAskOpen(false);
	}, [askActive]);

	/** Frame Menu 挂在哪个 frame 上：单独选中的那一个（选中的是它里面的元素也算）。 */
	const menuFrameId = selectedIds.length === 1 ? selectedIds[0] : null;
	/** Frame Menu 按钮下方的挂载点，追问 popover 经 portal 挂进去。 */
	const [menuSlot, setMenuSlot] = useState<{ frameId: string; element: HTMLElement } | null>(null);
	const handleMenuSlot = useCallback((frameId: string, element: HTMLElement | null): void => {
		setMenuSlot((current) => {
			if (element) return current?.element === element ? current : { frameId, element };
			return current?.frameId === frameId ? null : current;
		});
	}, []);
	/**
	 * 「改尺寸」模式：Frame Menu 的尺寸胶囊把 Frame 工具切出来、底部面板弹起，这里记着改的是哪个
	 * frame。面板里选预设就改它而不是新建——新建和修改走同一块面板。离开 Frame 工具即退出。
	 */
	const [sizeTargetId, setSizeTargetId] = useState<string | null>(null);
	useEffect(() => {
		if (tool !== "frame") setSizeTargetId(null);
	}, [tool]);
	const askMode = resolveAskMode(blockedReason);
	const askInMenu = askActive && selection?.kind === "frames";
	/** 旧宿主没有离屏截图，截不出视口外的内容，不给「复制完整长图」。 */
	const canCopyFull = (frameId: string): boolean => {
		const stored = storedManifest.frames.find((frame) => frame.id === frameId);
		return stored !== undefined && offscreenRasterSupported() && hidesContent(stored, fullHeightOf(frameId));
	};

	const expandAction = menuFrameId === null ? null : expandActionOf(menuFrameId);
	/**
	 * Frame Menu 的按钮，自上而下：让 Astravia 去做、展开/收起画布高度。
	 *
	 * 「让 Astravia 去做」只在选中整个 frame 时放这里；选中的是 frame 里的元素时，徽标仍
	 * 钉在那个元素的选框上——追问的对象是它，不是整个 frame。
	 */
	const frameMenuItems = useMemo((): FrameMenuItem[] | null => {
		if (menuFrameId === null) return null;
		const items: FrameMenuItem[] = [];
		if (askInMenu) {
			const frame = storedManifest.frames.find((entry) => entry.id === menuFrameId);
			const name = frame?.title || menuFrameId;
			items.push({
				key: "ask",
				variant: "hero",
				icon: <NoteIntentIcon intent={askMode} />,
				label: t(askMode === "ask" ? "canvas.ask.badge" : "canvas.ask.badge.note"),
				// 空闲：说清它要改的是哪个画框；忙：说清落下的是备注、不会打断它。
				caption: askMode === "ask" ? t("canvas.frameMenu.askCaption", { name }) : t("canvas.ask.note.hint"),
				active: askOpen,
				onSelect: () => setAskOpen((open) => !open),
			});
		}
		const sizeFrame = storedManifest.frames.find((entry) => entry.id === menuFrameId);
		if (sizeFrame) {
			items.push({
				key: "run",
				icon: frameMenuIcons.run,
				label: t("canvas.frame.menu.run"),
				hint: t("canvas.frameMenu.runHint"),
				onSelect: () => onRunInteraction(menuFrameId),
			});
			items.push({
				key: "size",
				icon: sizeIcon,
				label: formatSize(sizeFrame),
				hint: t("canvas.frameMenu.sizeHint"),
				active: tool === "frame" && sizeTargetId === menuFrameId,
				onSelect: () => {
					setAskOpen(false);
					if (tool === "frame" && sizeTargetId === menuFrameId) {
						setTool("select");
						return;
					}
					setSizeTargetId(menuFrameId);
					setTool("frame");
				},
			});
		}
		if (expandAction !== null) {
			items.push({
				key: "expand",
				icon: frameMenuIcons[expandAction],
				label: t(expandAction === "expand" ? "canvas.frameMenu.expand" : "canvas.frameMenu.collapse"),
				hint: t(expandAction === "expand" ? "canvas.frameMenu.expandHint" : "canvas.frameMenu.collapseHint"),
				onSelect: () => toggleExpanded(menuFrameId),
			});
		}
		return items;
	}, [menuFrameId, askInMenu, askMode, askOpen, tool, sizeTargetId, storedManifest.frames, expandAction, toggleExpanded, onRunInteraction, t]);

	const sizeTarget = useMemo(() => {
		if (sizeTargetId === null) return null;
		const frame = storedManifest.frames.find((entry) => entry.id === sizeTargetId);
		return frame ? { name: frame.title || frame.id, size: { width: frame.width, height: frame.height } } : null;
	}, [sizeTargetId, storedManifest.frames]);

	/** 改选中 frame 的尺寸：左上角不动，展开态一并收起（展开高度对新尺寸已经没有意义）。 */
	const applySize = useCallback(
		(frameId: string, size: { width: number; height: number }, radius: number): void => {
			const frame = session.manifest.frames.find((entry) => entry.id === frameId);
			if (!frame) return;
			// 收起展开 + 改尺寸 + 套圆角是一次用户动作，撤销栈里只留一条。
			session.transact("size", () => {
				if (frame.expanded === true) session.setFrameExpanded(frameId, false);
				// 预设带着设备的屏幕圆角（桌面、纸张是 0）：套用预设就是「把它变成那台设备」。
				session.updateFramePlacement(frameId, { ...size, radius }, "size");
			});
			// 位图是按旧尺寸截的，不重截就是被拉伸的糊图。
			invalidateRaster(frameId);
			// 改完回到选择工具，面板收起，Frame 仍选中。
			setTool("select");
		},
		[session, invalidateRaster],
	);

	/** 底部面板选了预设：在当前视口中心（被压着就挪到最右边）新建，建完回到选择工具并选中它。 */
	const createFromPreset = useCallback(
		(size: { width: number; height: number }, radius: number): void => {
			const bounds = containerRef.current?.getBoundingClientRect();
			if (!bounds) return;
			// 面板盖住了视口的下沿或右侧，中心取剩下的可见区域。
			const center = verticalToolbar
				? toWorld(bounds.left + (bounds.width - SIDE_PANEL_INSET) / 2, bounds.top + bounds.height / 2)
				: toWorld(bounds.left + bounds.width / 2, bounds.top + (bounds.height - BOTTOM_PANEL_LIFT) / 2);
			const at = placeNewFrame(size, center, session.manifest.frames, FRAME_GAP);
			setTool("select");
			void session
				.createFrame(t("canvas.newFrame.defaultTitle"), size.width, size.height, at.x, at.y, radius)
				.then((id) => setSelection({ kind: "frames", ids: [id] }));
		},
		[containerRef, toWorld, session, t, verticalToolbar],
	);

	const handlePickSize = useCallback(
		(size: { width: number; height: number }, radius: number): void => {
			if (sizeTargetId !== null) applySize(sizeTargetId, size, radius);
			else createFromPreset(size, radius);
		},
		[sizeTargetId, applySize, createFromPreset],
	);

	// 工具栏竖排在右侧时，版本历史与工具面板占同一块地方：后开的顶掉先开的。
	const toolPanelOpen = tool === "frame" || tool === "note";
	useEffect(() => {
		if (verticalToolbar && toolPanelOpen) setHistoryOpen(false);
	}, [verticalToolbar, toolPanelOpen]);
	const handleToggleHistory = useCallback((): void => {
		if (verticalToolbar && toolPanelOpen) setTool("select");
		setHistoryOpen((open) => !open);
	}, [verticalToolbar, toolPanelOpen]);
	const handleZoomReset = useCallback((): void => {
		view.commitViewport({ ...viewportRef.current, zoom: 1 });
	}, [view.commitViewport, viewportRef]);
	const handleToggleDesignSystems = useCallback((): void => {
		setMenuAnchor(null);
		setDesignDialogOpen((open) => !open);
	}, []);
	const handleCloseDesignDialog = useCallback((): void => setDesignDialogOpen(false), []);
	const handleUndo = useCallback((): void => {
		void runHistory("undo");
	}, [runHistory]);
	const handleRedo = useCallback((): void => {
		void runHistory("redo");
	}, [runHistory]);

	const cornerMaterials = useMemo(
		() => ({
			selectedCount: orderedSelection.length,
			totalCount: manifest.frames.length,
			progress: materialProgress,
			onPick: runMaterialExport,
		}),
		[orderedSelection.length, manifest.frames.length, materialProgress, runMaterialExport],
	);

	const canEditHistory = peek === null && !suspended;
	const controlBarHistory = useMemo(
		() => ({
			canUndo: undoState.canUndo && canEditHistory,
			canRedo: undoState.canRedo && canEditHistory,
			undoLabel: undoState.undoKind ? t(`undo.action.${undoState.undoKind}`) : null,
			redoLabel: undoState.redoKind ? t(`undo.action.${undoState.redoKind}`) : null,
			onUndo: handleUndo,
			onRedo: handleRedo,
		}),
		[undoState, canEditHistory, t, handleUndo, handleRedo],
	);

	/**
	 * 视口裁剪：看不见的 frame 连 DOM 都不建。
	 *
	 * 位图化已经把「N 个活体 iframe」降成了「N 张 img」，但 img 一样有代价：每张
	 * 2x jpeg 解码后是 width*height*4 字节的位图，几十帧就是几百 MB，低配机上不断
	 * 被丢弃再重解码，一动就卡。屏幕外的那些根本不需要存在。
	 *
	 * 两类例外必须留着：
	 * - mounted 的（挂载窗口内、检查态、截图强制拉活的）：卸掉会连 iframe 一起卸，
	 *   bridge 注册断开，位图流水线就停在那儿了。
	 * - 选中的：选框/手柄是它「被选中」的唯一反馈，多选拖动时也要跟着动。
	 */
	const renderedFrames = useMemo(() => {
		if (!cullRect) return manifest.frames;
		return manifest.frames.filter(
			(frame) => intersects(cullRect, frame) || isMounted(frame.id) || selectedIdSet.has(frame.id),
		);
	}, [manifest.frames, cullRect, isMounted, selectedIdSet]);

	const isDraggingCanvas = moveDelta !== null || resizeRect !== null || marquee !== null || activeGap !== null;

	const worldStyle = useMemo(
		() =>
			({
				transform: view.worldTransform,
				transformOrigin: "0 0",
				// frame 标题与手柄按它反向缩放。走 CSS 变量而不是 prop：否则每个 wheel
				// tick 都要重渲染全部 FrameView，而这里只是改一个元素的 style。
				"--astravia-design-lscale": inverseScale(viewport.zoom),
				// 刻意不加 will-change / translateZ：这一层的包围盒覆盖所有 frame，
				// 动辄上万像素，强行提升成合成层会超出 GPU 纹理上限，合成器降级后
				// 整窗口撕裂闪烁。让浏览器自己决定要不要提升。
			}) as CSSProperties,
		[view.worldTransform, viewport.zoom],
	);

	return (
		<div
			ref={containerRef}
			// select-none：画布外壳（frame 标题、尺寸标注等）不参与文本选择，
			// 否则拖动平移会把它们刷成蓝色高亮，看着像选中了 frame。
			// astravia-design-interacting：缩放/平移进行中把画布拍平，见 style.css 的同名段落。
			className={`relative h-full w-full select-none overflow-hidden outline-none astravia-design-canvas-bg ${
				view.interacting ? "astravia-design-interacting" : ""
			} ${isDraggingCanvas ? "astravia-design-dragging" : ""}`}
			// opacity 不是 1：逼合成器先把整块画布合成一张，再按面板的左上圆角裁一次。
			// 否则 frame 与顶部渐隐层各自成合成层、各裁各的，弧线上的半透明像素盖不严，
			// 深色主题下浅色设计稿会沿圆角透出一圈亮边。isolation 实测无效；filter 有效，
			// 但会成为 fixed 后代的包含块，右键菜单会错位。
			style={{ cursor, opacity: 0.999 }}
			tabIndex={-1}
			role="application"
			// 画布是自己的操作面，任何位置都不弹浏览器原生菜单；frame 上的右键由
			// FrameView 拦截并上报（它会 stopPropagation，到不了这里）。
			onContextMenu={(event) => {
				event.preventDefault();
				setMenuAnchor(null);
			}}
			onPointerDown={onBackgroundPointerDown}
			onPointerMove={onBackgroundPointerMove}
			onPointerUp={onBackgroundPointerUp}
		>
			<NotesAutoDispatchBridge notes={notes} cwd={cwd} />
			<CanvasDotGlow />
			<div ref={worldRef} className="absolute left-0 top-0" style={worldStyle}>
				{renderedFrames.map((frame) => {
					const isSelected = selectedIdSet.has(frame.id);
					return (
						<FrameView
							key={frame.id}
							frame={frame}
							port={port}
							getZoom={getZoom}
							bridge={bridge}
							selected={isSelected}
							entered={inspectFrameId === frame.id}
							interactive={tool === "select"}
							resizable={isSelected && selectedIds.length === 1}
							menuItems={frame.id === menuFrameId ? frameMenuItems : null}
							onMenuSlot={handleMenuSlot}
							mounted={isMounted(frame.id)}
							live={isLive(frame.id)}
							parked={isParked(frame.id)}
							rasters={rasters}
							reloadNonce={reloadNonceOf(frame.id)}
							paintTick={paintTicks.get(frame.id) ?? 0}
							moveDelta={dragRef.current?.origins.has(frame.id) ? moveDelta : null}
							resizeRect={resizeRect?.frameId === frame.id ? resizeRect.rect : null}
							placement={layoutOverride?.get(frame.id) ?? null}
							activity={activity.get(frame.id)}
							buildError={frameErrors.get(frame.id) ?? null}
							renaming={renamingId === frame.id}
							copying={copyingIds.has(frame.id)}
							onRenameStart={startRename}
							onRenameCommit={commitRename}
							onRenameCancel={cancelRename}
							onSelect={selectFrame}
							onContextMenu={openFrameMenu}
							onDragStart={beginDrag}
							onDragDelta={handleDragDelta}
							onDragEnd={commitDrag}
							onRadiusCommit={commitRadius}
						/>
					);
				})}
				{marquee ? (
					<div
						className="absolute border border-[var(--astravia-design-selected)] astravia-design-marquee-fill"
						style={{ left: marquee.x, top: marquee.y, width: marquee.width, height: marquee.height }}
					/>
				) : null}
				{snapView ? <SnapGuides guides={snapView.guides} gaps={snapView.gaps} scale={1 / viewport.zoom} /> : null}
				<NotesLayer
					store={notes}
					frames={manifest.frames}
					interactive={(tool === "select" || tool === "note") && !panActive && !suspended}
					visible={notesVisible}
					draft={noteDraft}
					blockedReason={blockedReason}
					onDraftClose={closeNoteDraft}
					openNoteId={openNoteId}
					onOpenNote={setOpenNoteId}
					getZoom={getZoom}
					cullRect={cullRect}
				/>
				{/* 选框右上角的追问徽标：单选（一个画框、或画框里的一个元素）时才有。 */}
				<SelectionAskBadge
					notes={notes}
					selection={selection}
					frames={manifest.frames}
					visible={askActive}
					blockedReason={blockedReason}
					open={askOpen}
					onOpenChange={setAskOpen}
					onSubmitted={handleAskSubmitted}
					frameMenuSlot={menuSlot !== null && menuSlot.frameId === menuFrameId ? menuSlot.element : null}
				/>
				{/* 整理工具条与 gap 手柄：多选且不在拖动/缩放中才出，免得跟正在进行的操作抢指针。 */}
				{arrangeActive && arrangeBounds ? (
					<>
						<GapHandles
							bands={gapHandles}
							scale={1 / viewport.zoom}
							active={activeGap}
							onDragStart={startGapDrag}
						/>
						<ArrangeToolbar
							bounds={arrangeBounds}
							columns={arrangeColumns}
							count={arrangeItems.length}
							onTidy={handleTidy}
							onColumns={handlePickColumns}
						/>
					</>
				) : null}
			</div>

			{/* 零 frame 引导：新建的设计稿不预置任何画框（不替用户押尺寸和品类），
			    所以画布第一眼是空的——把两条出路指出来。pointer-events-none：
			    别挡住用 Frame 工具在这片区域拖框。 */}
			{manifest.frames.length === 0 ? (
				<div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 text-center">
					<svg
						viewBox="0 0 24 24"
						className="size-8 text-muted-foreground opacity-50"
						fill="none"
						stroke="currentColor"
						strokeWidth="1.5"
						strokeDasharray="3 3"
						aria-hidden
					>
						<rect x="3" y="3" width="18" height="18" rx="2" />
					</svg>
					<span className="text-sm font-medium text-foreground">{t("canvas.frames.empty.title")}</span>
					<p className="max-w-64 text-xs text-muted-foreground">{t("canvas.frames.empty.desc")}</p>
				</div>
			) : null}

			{/* Pan shield: 托手工具或按住空格时，盖住所有 frame 接管拖动（Figma 行为），
			    frame 内起手也只平移、不选中。 */}
			{panActive ? <div className="absolute inset-0 z-10" style={{ cursor: "grab" }} /> : null}

			{menuAnchor ? (
				<FrameContextMenu
					// 换个位置右击就是一张新菜单，菜单项按新的 frame 重新定。
					key={`${menuAnchor.frameId}:${menuAnchor.x}:${menuAnchor.y}`}
					anchor={menuAnchor}
					canCopyFull={canCopyFull(menuAnchor.frameId)}
					onRun={() => {
						setMenuAnchor(null);
						onRunInteraction(menuAnchor.frameId);
					}}
					onRename={() => startRename(menuAnchor.frameId)}
					onCopyImage={(range) => copyFrameImage(menuAnchor.frameId, range)}
					onExportMockup={() => {
						setMenuAnchor(null);
						openExport();
					}}
					onDelete={() => {
						setDeletingId(menuAnchor.frameId);
						setMenuAnchor(null);
					}}
					onClose={() => setMenuAnchor(null)}
				/>
			) : null}

			{deletingFrame ? (
				<ConfirmDialog
					title={t("canvas.frame.delete.title")}
					description={t("canvas.frame.delete.desc", {
						name: deletingFrame.title || deletingFrame.id,
						file: deletingFrame.file,
					})}
					confirmLabel={t("canvas.frame.delete.confirm")}
					cancelLabel={t("canvas.frame.delete.cancel")}
					danger
					onConfirm={() => deleteFrame(deletingFrame.id)}
					onCancel={() => setDeletingId(null)}
				/>
			) : null}

			{/* 备注面板与备注工具是同一个状态：选中工具即弹出，切走即收起，
			    所以它没有独立的开关，关闭按钮做的也是「退回选择工具」。 */}
			{tool === "note" ? (
				<NotesDrawer
					store={notes}
					session={session}
					cwd={cwd}
					onLocate={focusNote}
					offsetTop={peek ? PEEK_BANNER_HEIGHT : 0}
					right={verticalToolbar ? SIDE_PANEL_OFFSET : undefined}
					onClose={() => setTool("select")}
				/>
			) : null}

			{/* 顶部沉浸层：画布内容(底) → 这层渐隐(中) → 标题区/按钮组(顶, z-40)。
			    实心底色压住从上方滚进来的画框，按钮组落在纯色上才读得清；60px 之后
			    完全透明，不影响看稿。pointer-events-none：它只是一层画面。 */}
			<div
				aria-hidden
				className="pointer-events-none absolute inset-x-0 z-30 h-[60px] bg-gradient-to-b from-background to-transparent"
				style={{ top: peek ? PEEK_BANNER_HEIGHT : 0 }}
			/>

			{/* 左上角标题区。与右上角按钮组同一套定位规则（含查看模式让位）；
			    指针事件必须截断，否则画布根会捕获指针，里面点不动。 */}
			{/* biome-ignore lint/a11y/noStaticElementInteractions: pointer-capture shield for canvas chrome */}
			<div
				style={{
					top: 12 + (peek ? PEEK_BANNER_HEIGHT : 0),
					// 给右上角按钮组留出位置（它在窄档会收成图标），标题在剩下的空间里截断，不与它打架。
					maxWidth: `calc(100% - ${CORNER_RESERVE[density.corner] + 36}px)`,
				}}
				className="pointer-events-auto absolute left-3 z-40 flex min-w-0 items-center gap-1"
				onPointerDown={(event) => event.stopPropagation()}
				onPointerMove={(event) => event.stopPropagation()}
				onPointerUp={(event) => event.stopPropagation()}
			>
				{titleSlot}
			</div>

			<CanvasCornerActions
				offsetTop={peek ? PEEK_BANNER_HEIGHT : 0}
				historyOpen={historyOpen}
				density={density.corner}
				onExport={openExport}
				materials={cornerMaterials}
				trailing={modeToggle}
				onToggleHistory={handleToggleHistory}
			/>

			{peek ? (
				<PeekBanner
					title={peek.title}
					busy={peekBusy}
					onExit={() => {
						void runPeekAction(async () => {
							await exitPeek(getPluginCtx(), session);
							setPeek(null);
							reloadAll();
						});
					}}
					onRestore={() => {
						void runPeekAction(async () => {
							// 先退出再恢复：工作区此刻装的是旧版本，直接恢复会把它当成「现场」
							// 封存下来，历史里多出一个内容等于旧版的假版本。
							await exitPeek(getPluginCtx(), session);
							await restoreDesign(getPluginCtx(), session.dirPath, { ...peek, timestamp: 0, files: [] }, { session });
							setPeek(null);
							reloadAll();
						});
					}}
				/>
			) : null}

			{historyOpen ? (
				<HistoryDrawer
					session={session}
					peekSha={peek?.sha ?? null}
					onPeek={(target: HistoryCommit) => {
						void runPeekAction(async () => {
							const state = await enterPeek(getPluginCtx(), session, target);
							if (!state) {
								// 唯一会走到这里的正常情况是「目标就是当前版本」，此时确实无事
								// 可做；但静默返回会让按钮看起来是坏的，所以说一句。
								notify({ variant: "info", message: t("history.peek.alreadyCurrent") });
								return;
							}
							setPeek(state);
							reloadAll();
						});
					}}
					onRestored={reloadAll}
					offsetTop={peek ? PEEK_BANNER_HEIGHT : 0}
					right={verticalToolbar ? SIDE_PANEL_OFFSET : undefined}
					onClose={() => setHistoryOpen(false)}
				/>
			) : null}

			{/* 底部面板：选中 Frame 工具时从底部伸起，列出常见设备 / 纸张尺寸。
			    新建模式点一下在视口中心新建；改尺寸模式（从 Frame Menu 进来）点一下改选中的那个 frame。 */}
			<ToolPanel
				open={tool === "frame"}
				side={verticalToolbar ? "right" : "bottom"}
				offsetTop={peek ? PEEK_BANNER_HEIGHT : 0}
				label={t("canvas.size.panelLabel")}
			>
				<FrameSizePanel target={sizeTarget} vertical={verticalToolbar} onPick={handlePickSize} />
			</ToolPanel>

			<ControlBar
				tool={tool}
				zoom={zoomSource}
				designSystemsActive={designDialogOpen}
				pendingNotes={pendingNoteCount}
				lift={tool === "frame" ? BOTTOM_PANEL_LIFT : 0}
				vertical={verticalToolbar}
				density={verticalToolbar ? verticalDockDensity : density.dock}
				history={controlBarHistory}
				notesVisible={notesVisible}
				onToggleNotes={onToggleNotes}
				onToolChange={setTool}
				onZoomDelta={view.zoomBy}
				onZoomReset={handleZoomReset}
				onDesignSystems={handleToggleDesignSystems}
			/>

			<MemoDesignSystemDialog
				session={session}
				open={designDialogOpen}
				onClose={handleCloseDesignDialog}
			/>
		</div>
	);
});
