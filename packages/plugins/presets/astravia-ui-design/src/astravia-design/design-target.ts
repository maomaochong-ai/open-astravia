/**
 * 设计工具的「目标设计」：这次调用操作哪一份 `.astd`，以及用活体画布还是无画布执行。
 *
 * 画布在活动面板里，只会挂在用户正在看的那个会话上；而同时在跑的会话可能有好几个，
 * 还可能在同一个项目里各做各的设计。工具若一律去拿「画布上那份」，后台会话就会改到
 * 别人的设计，或者因为画布没开而一直重试。这里把两件事分开：
 *
 * - 目标按会话解析（见 {@link resolveAstraviaDesignPathForSession}），不看谁的画布开着；
 * - 画布正好开着这份设计就复用它（manifest 的唯一写者、实时帧错误、锚点保鲜都在那边），
 *   否则读一份只读快照，截图走离屏、引擎按租用启动（{@link withDesignPort}）。
 */
import type { PluginContext } from "@astravia-org/plugin-sdk";
import {
	type CanvasController,
	getCanvasController,
	getDisplayedConversation,
	getFrameError,
	markEngineUsed,
} from "../canvas/design-runtime";
import { getPluginCtx } from "../plugin-context";
import { type DesignNote, parseNotesFile } from "../notes/types";
import { cachedDesignPaths } from "./design-presence";
import { matchDesignPath, sameDesignPath } from "./path-match";
import type { DesignSession } from "./design-session";
import { findAstraviaDesignFiles } from "./discover";
import { manifestPathOf } from "./manifest-types";

/** 工具共用的 `design` 参数：同一项目里有好几份设计、或会话还没认领过设计时用来指定。 */
export const DESIGN_PARAMETER = {
	type: "string",
	description:
		"Path to the `x.astd/` directory to work on. Defaults to the design this conversation is working on (the one it created, or the one open on the canvas). Pass it when the workspace has several designs.",
} as const;

/** 触发工具的会话（工具 handler 上下文里的 `session`）。 */
export interface DesignToolSession {
	readonly id: string;
	readonly cwd: string;
}

export interface DesignTarget {
	readonly astraviaDesignPath: string;
	readonly dirPath: string;
	/** 活体画布的会话，或无画布时的只读快照。 */
	readonly session: DesignSession;
	/** 画布此刻正开着这份设计时才有。 */
	readonly live: CanvasController | null;
}

/** 会话 id → 它在做的那份设计。astravia_design_create、显式 `design`、前台跟随画布时记下。 */
const designBySession = new Map<string, string>();

export function rememberSessionDesign(sessionId: string, astraviaDesignPath: string): void {
	designBySession.set(sessionId, astraviaDesignPath);
}

/** 这个会话在做的那份设计；切换会话时画布据此跟过去。 */
export function sessionDesignOf(sessionId: string): string | null {
	return designBySession.get(sessionId) ?? null;
}

/**
 * 画布打开了一份设计（用户在下拉里换、点开画廊、或切会话时跟过来）：记到用户正在看的
 * 那个会话名下。用户眼前是哪份，前台会话的工具就操作哪份。
 */
export function noteCanvasOpened(cwd: string, astraviaDesignPath: string): void {
	const displayed = getDisplayedConversation();
	if (displayed && sameDesignPath(displayed.cwd, cwd)) rememberSessionDesign(displayed.id, astraviaDesignPath);
}

/** 仅测试用。 */
export function resetSessionDesignsForTest(): void {
	designBySession.clear();
}

/**
 * 这个会话此刻是否在用户眼前。以宿主的判断为准（团队会话里任一成员都算）；旧宿主
 * 没有这个查询时退回按插件收到的会话 id 比较，普通会话两者一致。
 */
export function isSessionInView(sessionId: string): boolean {
	if (typeof sessionId !== "string" || sessionId.length === 0) return false;
	try {
		const query = getPluginCtx().ui.isSessionInView;
		if (typeof query === "function") return query(sessionId);
	} catch {
		// 插件上下文未就绪（测试、热更新间隙）：按插件自己记下的前台会话判断。
	}
	return getDisplayedConversation()?.id === sessionId;
}

/** 画布开着、在同一项目里、且这个会话在用户眼前。 */
function canvasDesignForDisplayedSession(toolSession: DesignToolSession): string | null {
	const controller = getCanvasController();
	if (!controller || controller.cwd !== toolSession.cwd) return null;
	if (!isSessionInView(toolSession.id)) return null;
	return controller.session.astraviaDesignPath;
}

/**
 * 这次调用的目标设计：
 *
 * 1. 显式 `design`；
 * 2. 这个会话在做的那份（astravia_design_create 建的、之前解析过的、或它在前台时画布打开的）；
 * 3. 用户正在看这个会话、同项目的画布开着 → 画布上那份；
 * 4. 项目里只有一份。
 *
 * 会话记下的设计排在画布前面：画布按项目只有一块，用户从 A 切到同项目的 B 时，画布要等
 * 切到 B 的设计才换过来，这段时间里画布上还是 A 的。用户在下拉里换设计则由
 * {@link noteCanvasOpened} 改写记录，所以前台会话依然跟着用户眼前那份走。
 *
 * 都不成立就报错让 agent 传 `design`，而不是猜画布上别的会话的设计。解析结果记到会话名下，
 * 这样会话转到后台后仍然操作同一份。
 */
export async function resolveAstraviaDesignPathForSession(
	fs: PluginContext["fs"],
	toolSession: DesignToolSession,
	explicit?: string,
	/** 调用方已经扫过工作区时传进来，省一次全量列举。 */
	knownDesigns?: readonly string[],
): Promise<string> {
	const pick = (astraviaDesignPath: string): string => {
		rememberSessionDesign(toolSession.id, astraviaDesignPath);
		return astraviaDesignPath;
	};
	if (explicit) return pick(explicit);
	const remembered = designBySession.get(toolSession.id);
	let designs: readonly string[] | undefined = knownDesigns;
	if (remembered) {
		if (designs) {
			const matched = matchDesignPath(designs, remembered);
			if (matched) return matched;
		} else if (
			getCanvasController()?.session.astraviaDesignPath &&
			sameDesignPath(getCanvasController()!.session.astraviaDesignPath, remembered)
		) {
			return remembered;
		} else {
			const cached = cachedDesignPaths(toolSession.cwd);
			if (cached) {
				const matched = matchDesignPath(cached, remembered);
				if (matched) return matched;
				designs = cached;
			} else {
				const exists =
					typeof fs.stat === "function" ? await fs.stat(manifestPathOf(remembered)).catch(() => null) : null;
				if (exists !== null) return remembered;
				designs = await findAstraviaDesignFiles(fs, toolSession.cwd);
				const matched = matchDesignPath(designs, remembered);
				if (matched) return matched;
			}
		}
	}
	const onCanvas = canvasDesignForDisplayedSession(toolSession);
	if (onCanvas) return pick(onCanvas);
	if (!designs) {
		const cached = cachedDesignPaths(toolSession.cwd);
		designs = cached && cached.length > 0 ? cached : await findAstraviaDesignFiles(fs, toolSession.cwd);
	}
	if (designs.length === 1) return pick(designs[0]);
	throw new Error(
		designs.length === 0
			? "No .astd design document in the workspace. Create one with astravia_design_create first."
			: `Multiple design documents found — pass \`design\` to pick one: ${designs.join(", ")}`,
	);
}

/** 打开目标：画布开着这份就用活体，否则读只读快照（不写 design.json，不与画布抢写）。 */
export async function openDesignTarget(ctx: PluginContext, astraviaDesignPath: string): Promise<DesignTarget> {
	const controller = getCanvasController();
	if (controller && controller.session.astraviaDesignPath === astraviaDesignPath) {
		return { astraviaDesignPath, dirPath: controller.session.dirPath, session: controller.session, live: controller };
	}
	const { DesignSession } = await import("./design-session");
	const snapshot = new DesignSession(ctx, astraviaDesignPath);
	await snapshot.loadSnapshot();
	return { astraviaDesignPath, dirPath: snapshot.dirPath, session: snapshot, live: null };
}

export async function resolveDesignTarget(
	ctx: PluginContext,
	fs: PluginContext["fs"],
	toolSession: DesignToolSession,
	explicit?: string,
	knownDesigns?: readonly string[],
): Promise<DesignTarget> {
	return openDesignTarget(ctx, await resolveAstraviaDesignPathForSession(fs, toolSession, explicit, knownDesigns));
}

/**
 * 帧的构建错误只有画布能收到（引擎把错误 postMessage 给父页面，离屏窗口没有父页面），
 * 而且记录按 frameId 存、属于画布当前那份设计。别的设计不能读它，否则 A 设计里
 * `home` 的错误会报到 B 设计的 `home` 上。
 */
export function frameErrorOf(target: DesignTarget, frameId: string): string | null {
	return target.live ? getFrameError(frameId) : null;
}

/**
 * 拿到能渲染这份设计的引擎端口执行 fn：画布开着就用画布的，否则租一个，用完释放。
 */
export async function withDesignPort<T>(
	ctx: PluginContext,
	target: DesignTarget,
	fn: (port: number) => Promise<T>,
): Promise<T> {
	if (target.live) return fn(target.live.port);
	markEngineUsed();
	const { leaseDesignServer } = await import("../engine/engine-manager");
	const lease = await leaseDesignServer(ctx, target.dirPath);
	try {
		return await fn(lease.port);
	} finally {
		lease.release();
	}
}

/** 后台会话的截图、导出全靠离屏窗口；旧宿主没有这个能力时要把原因说清楚。 */
export const HEADLESS_CAPTURE_UNSUPPORTED =
	"This design is not open on the canvas, and this version of Astravia cannot render it without the canvas. Ask the user to open this conversation and the Design tab, then retry.";

/** 宿主每个插件最多 4 个离屏窗口，画布正忙着出位图时可能暂时没有空位。 */
export function describeCaptureFailure(error: unknown): string {
	const reason = error instanceof Error ? error.message : String(error);
	return /too many capture sessions/i.test(reason)
		? `${reason}. Other renders are using every capture window right now; wait a few seconds and retry.`
		: reason;
}

/** 无画布时的备注：直接读 `.notes.json`（画布开着这份设计时改用它的 NotesStore）。 */
export async function readNotesFile(fs: PluginContext["fs"], dirPath: string): Promise<DesignNote[]> {
	const raw = await fs.readFile(`${dirPath}/.notes.json`).then(
		(result) => result.content,
		() => "",
	);
	return parseNotesFile(raw).notes;
}
