import { activeSessionAtom, mountedActivityWorkspacesAtom } from "@shared/store/atoms";
import { getDefaultStore } from "jotai";

/**
 * 插件「打开活动面板」这类抢焦点请求的归属判断。
 *
 * 面板的开合与宽度是全局的，选中的标签卡按工作空间记，而同时在跑的会话可能有好几个。
 * 工具 handler 在后台会话里调用 `openActivityTab` 时，如果照常执行，用户正在看的会话
 * 会被打开面板、切走标签卡、拉宽——这就是「乱抢活动面板」。
 *
 * - `foreground`：请求来自用户正在看的会话，照常打开。
 * - `background`：来自别的会话，只上栏，打开动作记成待展示，等用户切到那个会话再补上。
 * - `unspecified`：插件没说是哪个会话（用户点击、activate 重放、老插件），沿用原行为。
 */
export type ActivityTabRequestFocus = "foreground" | "background" | "unspecified";

/**
 * 用户此刻看得见的会话标识。
 *
 * 同时收运行时 id 与会话标识：插件拿到的 `session.id` 是会话层的标识（宿主按会话
 * 分配的那个 id），与 `runtimeId` 不是同一套。只比 `runtimeId` 会把前台会话的请求
 * 误判成 background，表现就是「生成完图片，生图历史标签卡只在后台挂上、面板不切
 * 过去」，用户以为它坏了。两边都收才能把「就是当前这个会话」认出来。
 */
function readDisplayedRuntimeIds(): ReadonlySet<string> {
	const store = getDefaultStore();
	const ids = new Set<string>();
	const mounted = store.get(mountedActivityWorkspacesAtom);
	for (const workspace of mounted) {
		for (const runtimeId of workspace.runtimeIds ?? []) ids.add(runtimeId);
		// 工作空间 id 本身就是会话 cwd（普通对话）或 Team 键；插件拿到的 session.id
		// 也可能与它一致，一并收进来。
		if (workspace.id) ids.add(workspace.id);
	}
	const active = store.get(activeSessionAtom);
	if (active?.runtimeId) ids.add(active.runtimeId);
	// 会话层标识：`session.id` 在这套接口里就是它。
	if (active?.sessionPath) {
		ids.add(active.sessionPath);
		const uuid = active.sessionPath.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
		if (uuid?.[0]) ids.add(uuid[0]);
	}
	return ids;
}

export function classifyActivityTabRequest(sessionId: string | undefined): ActivityTabRequestFocus {
	if (sessionId === undefined) return "unspecified";
	return readDisplayedRuntimeIds().has(sessionId) ? "foreground" : "background";
}

export function assertActivityTabSessionId(sessionId: unknown): void {
	if (sessionId === undefined) return;
	if (typeof sessionId !== "string" || sessionId.trim().length === 0) {
		throw new Error("Activity tab sessionId must be a non-empty string");
	}
}

export interface PendingActivityTabReveal {
	readonly pluginId: string;
	/** 在请求会话变成前台时执行原本被推迟的打开。 */
	readonly reveal: () => void;
}

/**
 * 后台会话推迟的打开，按会话只留最后一次（同一会话里先开画布再开历史，切过去时
 * 看到的应当是最后要求展示的那张）。会话切到前台时逐个执行并清除。
 */
const pendingByRuntime = new Map<string, PendingActivityTabReveal>();
let unsubscribeFlush: (() => void) | null = null;

function flushPendingReveals(): void {
	if (pendingByRuntime.size === 0) return;
	const displayed = readDisplayedRuntimeIds();
	for (const [runtimeId, pending] of [...pendingByRuntime]) {
		if (!displayed.has(runtimeId)) continue;
		pendingByRuntime.delete(runtimeId);
		pending.reveal();
	}
	if (pendingByRuntime.size === 0) stopWatching();
}

function startWatching(): void {
	if (unsubscribeFlush) return;
	const store = getDefaultStore();
	const offMounted = store.sub(mountedActivityWorkspacesAtom, flushPendingReveals);
	const offActive = store.sub(activeSessionAtom, flushPendingReveals);
	unsubscribeFlush = () => {
		offMounted();
		offActive();
	};
}

function stopWatching(): void {
	unsubscribeFlush?.();
	unsubscribeFlush = null;
}

export function deferActivityTabReveal(sessionId: string, pending: PendingActivityTabReveal): void {
	pendingByRuntime.set(sessionId, pending);
	startWatching();
}

/** 插件卸载/重载时撤掉它推迟的打开，免得切会话时打开一张已不存在的标签卡。 */
export function dropPendingActivityTabReveals(pluginId: string): void {
	for (const [runtimeId, pending] of [...pendingByRuntime]) {
		if (pending.pluginId === pluginId) pendingByRuntime.delete(runtimeId);
	}
	if (pendingByRuntime.size === 0) stopWatching();
}

/** 仅测试用：清空模块级状态。 */
export function resetPendingActivityTabRevealsForTest(): void {
	pendingByRuntime.clear();
	stopWatching();
}
