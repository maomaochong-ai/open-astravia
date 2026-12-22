/**
 * Module-level runtime shared between the canvas UI and the agent tools
 * (tools reuse the live canvas when it shows their design, see astravia-design/design-target), plus the
 * "modifying" frame state fed by conversation tool events (index.tsx).
 */
import type { NotesStore } from "../notes/notes-store";
import { classifySource } from "../astravia-design/bundle-paths";
import { normalizeDesignPath } from "../astravia-design/path-match";
import type { DesignSession } from "../astravia-design/design-session";
import type { ElementQuery, SelectedElementPayload } from "./bridge-client";

export type FrameActivity = "reading" | "modifying" | "creating" | "updated";

export interface CanvasController {
	/** 画布所在会话的工作目录。工具据此判断画布上这份设计是不是自己会话的。 */
	cwd: string;
	session: DesignSession;
	/** 当前打开设计的备注（astravia_design_notes / astravia_design_status 都从这里读写）。 */
	notes: NotesStore;
	port: number;
	captureFrame(frameId: string): Promise<string>;
	/**
	 * 备注锚点保鲜：把 frame 拉回活体后逐条查元素（按 domPath 或坐标）。
	 * 查不到的条目返回 null，不抛错。
	 */
	resolveNoteElements(frameId: string, queries: ElementQuery[]): Promise<(SelectedElementPayload | null)[]>;
	openDesign(astraviaDesignPath: string): void;
}

type ActivityListener = (activity: ReadonlyMap<string, FrameActivity>) => void;

interface ScheduledTransition {
	readonly at: number;
	readonly action: "settle" | "clear";
	readonly kind?: Exclude<FrameActivity, "updated">;
	readonly isError?: boolean;
}

let controller: CanvasController | null = null;
let engineUsed = false;

export function markEngineUsed(): void {
	engineUsed = true;
}

export function wasEngineUsed(): boolean {
	return engineUsed;
}
const activity = new Map<string, FrameActivity>();
const activityListeners = new Set<ActivityListener>();
/**
 * 合并后的单一定时器调度表：所有帧的「最短停留落定」与「已更新淡出」共用一个
 * setTimeout，到点时一次循环处理全部到期帧并只发一次 emitActivity()。
 */
const deadlines = new Map<string, ScheduledTransition>();
let scheduleTimer: number | null = null;
let scheduleTimerAt = Number.POSITIVE_INFINITY;
/**
 * 进行中的工具调用 → 目标 frame：tool-call-end 只带 toolCallId，靠它找回目标。
 * 是复数：改共享件（components/、theme.css、frames/_layout.tsx）一次点亮所有帧。
 */
const activeCalls = new Map<
	string,
	{ frameIds: readonly string[]; kind: Exclude<FrameActivity, "updated">; startedAt: number }
>();
/**
 * 已确认与当前设计无关的工具调用：流式参数到达期间 O(1) 跳过，避免对非设计文件编辑
 * 的每一批 delta 反复做路径拼接与分类。上限 256，防止丢失 end 事件时无限增长。
 */
const ignoredCalls = new Set<string>();
const MAX_IGNORED_CALLS = 256;
/** 明确不带设计源码路径的工具名：首条事件即标为忽略。 */
const NON_FILE_TOOLS: ReadonlySet<string> = new Set([
	"bash",
	"glob",
	"grep",
	"web_fetch",
	"web_search",
	"todo_write",
	"ask_user_question",
]);

export function setCanvasController(next: CanvasController | null): void {
	controller = next;
}

export function getCanvasController(): CanvasController | null {
	return controller;
}

/**
 * 用户此刻正在看的会话（宿主 conversation-changed 推来的那一个）。画布只会出现在它的
 * 活动面板里，所以「画布上那份设计」只对这个会话算数；后台会话的工具不能拿它当目标。
 */
let displayedConversation: { readonly id: string; readonly cwd: string } | null = null;

export function setDisplayedConversation(next: { readonly id: string; readonly cwd: string } | null): void {
	displayedConversation = next;
}

export function getDisplayedConversation(): { readonly id: string; readonly cwd: string } | null {
	return displayedConversation;
}

/**
 * 画布此刻是否在用户眼前：面板开着且选中的正是画布（或画布浮出来了）。只看组件挂没挂
 * 不够——画布切到别的标签卡后仍会保活挂着。值是画布所在面板的 cwd，看不见时为 null。
 */
let visibleCanvasCwd: string | null = null;
const canvasVisibilityListeners = new Set<() => void>();

export function setCanvasVisibility(cwd: string | null, visible: boolean): void {
	const next = visible ? cwd : visibleCanvasCwd === cwd ? null : visibleCanvasCwd;
	if (next === visibleCanvasCwd) return;
	visibleCanvasCwd = next;
	for (const listener of canvasVisibilityListeners) listener();
}

export function getVisibleCanvasCwd(): string | null {
	return visibleCanvasCwd;
}

export function onCanvasVisibility(listener: () => void): () => void {
	canvasVisibilityListeners.add(listener);
	return () => canvasVisibilityListeners.delete(listener);
}

/** Hand-off from tools (astravia_design_create) to the canvas: open this design when the matching cwd mounts/refreshes. */
let pendingDesignPath: string | null = null;
const pendingDesignPathsByCwd = new Map<string, string>();
/**
 * 已挂载的画布在这里等「打开这份设计」。只存不喊的话，画布开着时的请求要等它下次
 * 挂载才被取走——同 cwd 里新建或点开第二份设计，画布停在原来那份、下拉也还是旧列表。
 */
const pendingDesignListeners = new Set<() => void>();

export function setPendingDesignPath(astraviaDesignPath: string | null, cwd?: string): void {
	if (cwd) {
		const scope = normalizeDesignPath(cwd);
		if (astraviaDesignPath) pendingDesignPathsByCwd.set(scope, astraviaDesignPath);
		else pendingDesignPathsByCwd.delete(scope);
	} else {
		pendingDesignPath = astraviaDesignPath;
	}
	if (astraviaDesignPath) for (const listener of pendingDesignListeners) listener();
}

/** 画布挂载期间订阅：有新请求时由画布自己按 cwd 去 take，不属于它的留给别的画布。 */
export function onPendingDesignPath(listener: () => void): () => void {
	pendingDesignListeners.add(listener);
	return () => pendingDesignListeners.delete(listener);
}

export function takePendingDesignPath(cwd?: string): string | null {
	if (cwd) {
		const scope = normalizeDesignPath(cwd);
		const scoped = pendingDesignPathsByCwd.get(scope);
		if (scoped !== undefined) {
			pendingDesignPathsByCwd.delete(scope);
			return scoped;
		}
	}
	const value = pendingDesignPath;
	pendingDesignPath = null;
	return value;
}

/**
 * Bridge from the canvas (activity tab) to the export dialog (global slot).
 * Both live in the same Module Federation instance, so a module-level channel
 * is all it takes — the canvas keeps owning the frames and their capture path.
 */
export interface MockupExportRequest {
	session: DesignSession;
	/**
	 * 打开工作台时预先放进渲染区的画框（画布顺序）。可以是空的——顶栏入口不要求
	 * 先选中任何东西，用户在工作台里自己往里加。
	 */
	initialFrameIds: string[];
	/**
	 * 画布已有的这一帧整图（最清晰的单块层），没有就 null。工作台的预览先用它：它就是
	 * 画布上看到的样子，而逐帧重截要排进画布的串行截图锁、每帧还得临时拉起一个活体
	 * iframe。最终导出仍按需要的倍率走 capture。
	 */
	cachedImage?(frameId: string): Promise<Blob | null>;
	/** signal 中止后，还在排队的这次截图不再执行（已经开始的截完为止）。 */
	capture(frameId: string, pixelRatio: number, signal?: AbortSignal): Promise<string>;
}

type MockupListener = (request: MockupExportRequest | null) => void;

let mockupRequest: MockupExportRequest | null = null;
const mockupListeners = new Set<MockupListener>();

export function requestMockupExport(request: MockupExportRequest | null): void {
	mockupRequest = request;
	for (const listener of mockupListeners) listener(mockupRequest);
}

export function onMockupExport(listener: MockupListener): () => void {
	mockupListeners.add(listener);
	listener(mockupRequest);
	return () => mockupListeners.delete(listener);
}

export function onFrameActivity(listener: ActivityListener): () => void {
	activityListeners.add(listener);
	listener(activity);
	return () => activityListeners.delete(listener);
}

function emitActivity(): void {
	for (const listener of activityListeners) listener(activity);
}

/**
 * 这次工具调用该点亮哪些 frame：改某一帧的源码就是它自己，改共享件就是全部。
 * 判定规则与画布的位图刷新共用（见 astravia-design/bundle-paths），不在这里另立一套。
 */
function activityTargets(path: string): readonly string[] {
	const session = controller?.session;
	if (!session) return [];
	const prefix = `${session.dirPath}/`;
	if (!path.startsWith(prefix)) return [];
	const impact = classifySource(path.slice(prefix.length));
	if (impact.kind === "none") return [];
	if (impact.kind === "frame") return [impact.frameId];
	return session.manifest.frames.map((frame) => frame.id);
}

/**
 * 工具参数里的路径换成绝对路径。agent 常常传相对于会话 cwd 的路径（`demo.astd/frames/home.tsx`），
 * 只认绝对路径的话，这类调用一个 frame 都点不亮——边框和标题栏徽标全程不出现。
 */
function isAbsolutePath(path: string): boolean {
	if (path.charCodeAt(0) === 47 /* '/' */) return true;
	if (path.length >= 3 && path.charCodeAt(1) === 58 /* ':' */) {
		const drive = path.charCodeAt(0);
		const sep = path.charCodeAt(2);
		const isAlpha = (drive >= 65 && drive <= 90) || (drive >= 97 && drive <= 122);
		return isAlpha && (sep === 47 /* '/' */ || sep === 92 /* '\\' */);
	}
	return false;
}

function absoluteToolPath(path: string, cwd: string | null): string | null {
	if (isAbsolutePath(path)) return path;
	if (!cwd) return null;
	let end = cwd.length;
	while (end > 0 && (cwd.charCodeAt(end - 1) === 47 || cwd.charCodeAt(end - 1) === 92)) end -= 1;
	const cleanCwd = end === cwd.length ? cwd : cwd.slice(0, end);
	const cleanPath = path.startsWith("./") ? path.slice(2) : path;
	return `${cleanCwd}/${cleanPath}`;
}

/**
 * 工具调用常常不到 1 秒就返回，动画一闪而过；结束后至少挂满这么久再落定。
 * 渐入渐出各吃掉 FADE_MS（300ms），所以这个值要明显大于「够看清」的时长本身。
 */
const MIN_ACTIVE_MS = 2_500;
const UPDATED_CLEAR_MS = 2_000;

/** 工具名 → 活动态。带 frame 路径但叫不出名字的工具按「修改中」兜底（与旧行为一致）。 */
const TOOL_ACTIVITY: Record<string, Exclude<FrameActivity, "updated">> = {
	read: "reading",
	edit: "modifying",
	write: "creating",
};

function markIgnored(toolCallId: string): void {
	if (ignoredCalls.size >= MAX_IGNORED_CALLS) ignoredCalls.clear();
	ignoredCalls.add(toolCallId);
}

function busyFrames(): Set<string> {
	const busy = new Set<string>();
	for (const call of activeCalls.values()) {
		for (const frameId of call.frameIds) busy.add(frameId);
	}
	return busy;
}

function clearTimer(frameId: string): void {
	if (!deadlines.delete(frameId)) return;
	if (deadlines.size === 0 && scheduleTimer !== null) {
		window.clearTimeout(scheduleTimer);
		scheduleTimer = null;
		scheduleTimerAt = Number.POSITIVE_INFINITY;
	}
}

function rescheduleTimers(): void {
	let earliest = Number.POSITIVE_INFINITY;
	for (const entry of deadlines.values()) {
		if (entry.at < earliest) earliest = entry.at;
	}
	if (earliest === Number.POSITIVE_INFINITY) {
		if (scheduleTimer !== null) {
			window.clearTimeout(scheduleTimer);
			scheduleTimer = null;
			scheduleTimerAt = Number.POSITIVE_INFINITY;
		}
		return;
	}
	if (scheduleTimer !== null && scheduleTimerAt === earliest) return;
	if (scheduleTimer !== null) window.clearTimeout(scheduleTimer);
	scheduleTimerAt = earliest;
	scheduleTimer = window.setTimeout(flushDeadlines, Math.max(0, earliest - Date.now()));
}

function flushDeadlines(): void {
	scheduleTimer = null;
	scheduleTimerAt = Number.POSITIVE_INFINITY;
	const now = Date.now();
	const due: [string, ScheduledTransition][] = [];
	for (const [frameId, entry] of deadlines) {
		if (entry.at <= now) due.push([frameId, entry]);
	}
	if (due.length === 0) {
		rescheduleTimers();
		return;
	}
	for (const [frameId] of due) deadlines.delete(frameId);
	let busy: Set<string> | null = null;
	let changed = false;
	for (const [frameId, entry] of due) {
		if (entry.action === "clear") {
			if (activity.get(frameId) === "updated") {
				activity.delete(frameId);
				changed = true;
			}
			continue;
		}
		if (activity.get(frameId) !== entry.kind) continue;
		if (entry.kind === "reading" || entry.isError) {
			activity.delete(frameId);
			changed = true;
			continue;
		}
		busy ??= busyFrames();
		if (busy.has(frameId)) continue;
		activity.set(frameId, "updated");
		deadlines.set(frameId, { at: now + UPDATED_CLEAR_MS, action: "clear" });
		changed = true;
	}
	rescheduleTimers();
	if (changed) emitActivity();
}

/** 某个已经开始流式传入的相对/绝对路径，是否已经不可能再通过追加后缀命中设计源码。 */
function pathCanStillBecomeDesignSource(fullPath: string, prefix: string): boolean {
	if (fullPath.length < prefix.length) return prefix.startsWith(fullPath);
	if (!fullPath.startsWith(prefix)) return false;
	const rel = fullPath.slice(prefix.length);
	if (rel.length === 0) return true;
	return (
		rel.startsWith("frames/") ||
		rel.startsWith("components/") ||
		rel === "theme.css" ||
		"frames/".startsWith(rel) ||
		"components/".startsWith(rel) ||
		"theme.css".startsWith(rel)
	);
}

/**
 * 一次工具调用点亮目标帧：浏览中 / 修改中 / 创作中。
 *
 * 两个入口共用（生成阶段的部分参数、执行阶段的全量参数），谁先解析出目标就从谁
 * 开始计时；后到的那次不再重置 `startedAt`——否则最短停留会从「活干完」重新算，
 * 提前点亮的意义全部抵消。
 */
function beginActivity(
	toolCallId: string,
	toolName: string,
	args: Record<string, unknown> | undefined,
	cwd: string | null,
	isStart: boolean,
): void {
	const session = controller?.session;
	if (!session || !args) return;
	if (activeCalls.has(toolCallId) || ignoredCalls.has(toolCallId)) return;
	if (NON_FILE_TOOLS.has(toolName)) {
		markIgnored(toolCallId);
		return;
	}
	const prefix = `${session.dirPath}/`;
	let sawStringCandidate = false;
	let couldStillMatch = false;
	const c0 = args.file_path;
	const c1 = args.path;
	const c2 = args.filePath;
	const c3 = args.notebook_path;
	for (let i = 0; i < 4; i += 1) {
		const candidate = i === 0 ? c0 : i === 1 ? c1 : i === 2 ? c2 : c3;
		if (typeof candidate !== "string" || candidate.length === 0) continue;
		sawStringCandidate = true;
		const path = absoluteToolPath(candidate, cwd);
		if (!path) {
			couldStillMatch = true;
			continue;
		}
		if (!path.startsWith(prefix)) {
			if (!isStart && pathCanStillBecomeDesignSource(path, prefix)) couldStillMatch = true;
			continue;
		}
		const frameIds = activityTargets(path);
		if (frameIds.length === 0) {
			if (!isStart && pathCanStillBecomeDesignSource(path, prefix)) couldStillMatch = true;
			continue;
		}
		const kind = TOOL_ACTIVITY[toolName] ?? "modifying";
		activeCalls.set(toolCallId, { frameIds, kind, startedAt: Date.now() });
		for (const frameId of frameIds) {
			deadlines.delete(frameId);
			activity.set(frameId, kind);
		}
		rescheduleTimers();
		emitActivity();
		return;
	}
	if (isStart || (sawStringCandidate && !couldStillMatch)) {
		markIgnored(toolCallId);
	}
}

/**
 * 模型还在生成这次调用，但流式参数已经露出了目标路径。
 *
 * edit / write 的开销全在生成参数上（一整份 frame 正文，动辄几十秒），执行只要
 * 几毫秒。只听 tool-call-start 的话，浮层要等这一切结束才亮 —— 看起来就像「改完
 * 之后才闪一下」。路径通常是参数里的第一个键，这条事件能提前几秒到。
 */
export function notifyAgentToolArgs(
	toolCallId: string,
	toolName: string,
	args: Record<string, unknown> | undefined,
	/** 活跃会话的 cwd，用来解析参数里的相对路径。 */
	cwd: string | null = null,
): void {
	beginActivity(toolCallId, toolName, args, cwd, false);
}

/** 工具开始执行。生成阶段没能解析出目标时（参数键顺序不定），这里是兜底入口。 */
export function notifyAgentToolStart(
	toolCallId: string,
	toolName: string,
	args: Record<string, unknown> | undefined,
	/** 活跃会话的 cwd，用来解析参数里的相对路径。 */
	cwd: string | null = null,
): void {
	beginActivity(toolCallId, toolName, args, cwd, true);
}

/**
 * 与工具调用实时同步：tool-call-end 一到就落定，不等 HMR——edit/write 返回时
 * 文件已写盘，vite 的热更新紧随其后，等它只是让状态多挂几秒。
 * 浏览没改过东西、出错的调用没改成东西，都无痕消失；修改/创作闪「已更新」。
 * HMR / turn-end 的 notifyFrameSettled 仍在，作为 end 事件丢失时的兜底。
 */
export function notifyAgentToolEnd(toolCallId: string, isError: boolean): void {
	ignoredCalls.delete(toolCallId);
	const call = activeCalls.get(toolCallId);
	if (!call) return;
	activeCalls.delete(toolCallId);
	const { frameIds, kind, startedAt } = call;
	const now = Date.now();
	const remaining = MIN_ACTIVE_MS - (now - startedAt);
	if (remaining <= 0) {
		const busy = kind === "reading" || isError ? null : busyFrames();
		let changed = false;
		for (const frameId of frameIds) {
			if (activity.get(frameId) !== kind) continue;
			deadlines.delete(frameId);
			if (kind === "reading" || isError) {
				activity.delete(frameId);
				changed = true;
				continue;
			}
			if (busy?.has(frameId)) continue;
			activity.set(frameId, "updated");
			deadlines.set(frameId, { at: now + UPDATED_CLEAR_MS, action: "clear" });
			changed = true;
		}
		rescheduleTimers();
		if (changed) emitActivity();
		return;
	}
	const settleAt = now + remaining;
	let scheduled = false;
	for (const frameId of frameIds) {
		// 这一帧的活动态已经被别的调用接管了，收场不归这次管。
		if (activity.get(frameId) !== kind) continue;
		deadlines.set(frameId, { at: settleAt, action: "settle", kind, isError });
		scheduled = true;
	}
	if (scheduled) rescheduleTimers();
}

/** HMR arrival or turn end → flash “已更新” then clear.（浏览态没改过东西，直接消失。） */
export function notifyFrameSettled(frameId: string | null): void {
	const ids = frameId ? [frameId] : [...activity.keys()];
	// 还有工具调用在途的 frame 不能被单帧 HMR 落定：那是上一次改动触发的热更新，
	// 这一次还没写完。turn-end 的全量清扫（frameId 为 null）不受此限——不会再有
	// end 事件来了，顺带把在途表也清掉，免得丢事件后越积越多。
	const busy = frameId === null ? null : busyFrames();
	if (frameId === null) {
		activeCalls.clear();
		ignoredCalls.clear();
	}
	const now = Date.now();
	let changed = false;
	for (const id of ids) {
		if (busy?.has(id)) continue;
		const current = activity.get(id);
		if (current === undefined || current === "updated") continue;
		if (current === "reading") {
			// 单帧的 HMR 信号是别的改动触发的，正在看的这一眼不该被它打断。
			if (frameId !== null) continue;
			deadlines.delete(id);
			activity.delete(id);
			changed = true;
			continue;
		}
		activity.set(id, "updated");
		deadlines.set(id, { at: now + UPDATED_CLEAR_MS, action: "clear" });
		changed = true;
	}
	if (changed) {
		rescheduleTimers();
		emitActivity();
	}
}

/**
 * frameId → 编译/渲染错误。放在模块级而不是画布 state 里：agent 工具（astravia_design_screenshot）
 * 要在截图前就知道这一帧是坏的，否则只能发出一条没人应答的截图请求、干等到超时。
 */
const frameErrors = new Map<string, string>();
type FrameErrorListener = (errors: ReadonlyMap<string, string>) => void;
const frameErrorListeners = new Set<FrameErrorListener>();

export function onFrameErrors(listener: FrameErrorListener): () => void {
	frameErrorListeners.add(listener);
	listener(frameErrors);
	return () => frameErrorListeners.delete(listener);
}

export function getFrameError(frameId: string): string | null {
	return frameErrors.get(frameId) ?? null;
}

/** `message` 为 null 表示这一帧恢复正常。 */
export function setFrameError(frameId: string, message: string | null): void {
	if ((frameErrors.get(frameId) ?? null) === message) return;
	if (message) frameErrors.set(frameId, message);
	else frameErrors.delete(frameId);
	// 构建失败的 frame 等不到 HMR，「修改中」会一直挂着；错误徽标接管，直接收掉。
	// 也不翻成「已更新」——这一轮改动根本没生效。
	if (message && activity.has(frameId)) {
		clearTimer(frameId);
		activity.delete(frameId);
		emitActivity();
	}
	for (const listener of frameErrorListeners) listener(frameErrors);
}

export function clearFrameErrors(): void {
	if (frameErrors.size === 0) return;
	frameErrors.clear();
	for (const listener of frameErrorListeners) listener(frameErrors);
}

export function clearFrameActivity(): void {
	activity.clear();
	activeCalls.clear();
	ignoredCalls.clear();
	deadlines.clear();
	if (scheduleTimer !== null) {
		window.clearTimeout(scheduleTimer);
		scheduleTimer = null;
		scheduleTimerAt = Number.POSITIVE_INFINITY;
	}
	emitActivity();
}
