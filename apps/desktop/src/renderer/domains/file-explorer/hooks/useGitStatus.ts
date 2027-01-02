import { subscribeDirChanged } from "@shared/lib/dir-change-events";
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";

const REFRESH_DEBOUNCE_MS = 500;
const EMPTY_STATUS: Map<string, string> = new Map();

interface RootGitStatusState {
	status: Map<string, string>;
	listeners: Set<() => void>;
	timer: ReturnType<typeof setTimeout> | null;
	inFlight: boolean;
	pending: boolean;
}

/**
 * 每个工作区（rootDir）一份共享 git 状态：
 *
 * - 同一工作区同时挂着默认文件树与多张文件预览标签时，每棵树都订阅同一份状态，
 *   只有第一棵树建立时跑一次 `git status`、装一个 dir-changed 监听；
 * - 目录变更事件按工作区合并 500ms 防抖，只触发一次刷新；
 * - 并发刷新合并为一次，晚到的结果不会覆盖更新的订阅状态；
 * - 最后一个订阅者离开时立刻清理定时器并释放状态，不在页面生命周期外保留数据。
 */
const rootStates = new Map<string, RootGitStatusState>();
let stopDirChangedWatch: (() => void) | null = null;

function statusEqual(left: Map<string, string>, right: Map<string, string>): boolean {
	if (left === right) return true;
	if (left.size !== right.size) return false;
	for (const [path, code] of left) {
		if (right.get(path) !== code) return false;
	}
	return true;
}

function notify(state: RootGitStatusState): void {
	for (const listener of [...state.listeners]) listener();
}

async function loadStatus(rootDir: string, state: RootGitStatusState): Promise<void> {
	if (state.inFlight) {
		state.pending = true;
		return;
	}
	state.inFlight = true;
	try {
		const result = await window.astravia.fs.gitStatus(rootDir);
		if (rootStates.get(rootDir) !== state) return;
		const next = new Map(Object.entries(result));
		if (!statusEqual(state.status, next)) {
			state.status = next;
			notify(state);
		}
	} catch {
		// 获取失败时保持上一次状态，不抛错。
	} finally {
		state.inFlight = false;
		if (state.pending) {
			state.pending = false;
			if (rootStates.get(rootDir) === state) void loadStatus(rootDir, state);
		}
	}
}

function scheduleRefresh(rootDir: string, state: RootGitStatusState): void {
	if (state.timer) clearTimeout(state.timer);
	state.timer = setTimeout(() => {
		state.timer = null;
		if (rootStates.get(rootDir) === state) void loadStatus(rootDir, state);
	}, REFRESH_DEBOUNCE_MS);
}

function ensureDirChangedWatch(): void {
	if (stopDirChangedWatch) return;
	stopDirChangedWatch = subscribeDirChanged(() => {
		for (const [rootDir, state] of rootStates) scheduleRefresh(rootDir, state);
	});
}

function releaseDirChangedWatchIfIdle(): void {
	if (rootStates.size > 0 || !stopDirChangedWatch) return;
	stopDirChangedWatch();
	stopDirChangedWatch = null;
}

function subscribeRootStatus(rootDir: string, onChange: () => void): () => void {
	let state = rootStates.get(rootDir);
	if (!state) {
		state = { status: EMPTY_STATUS, listeners: new Set(), timer: null, inFlight: false, pending: false };
		rootStates.set(rootDir, state);
		ensureDirChangedWatch();
		void loadStatus(rootDir, state);
	}
	state.listeners.add(onChange);
	const subscribed = state;
	return () => {
		if (!subscribed.listeners.delete(onChange)) return;
		if (subscribed.listeners.size > 0) return;
		if (subscribed.timer) clearTimeout(subscribed.timer);
		if (rootStates.get(rootDir) === subscribed) rootStates.delete(rootDir);
		releaseDirChangedWatchIfIdle();
	};
}

/**
 * 订阅工作区的 git 状态。
 *
 * - 同一工作区的多个树共享一份状态与一次刷新；
 * - 监听目录变更事件，收到任意目录变更后合并 500ms 刷新；
 * - `watchKey` 变化时额外刷新一次（Agent 改文件不一定触发被 watch 目录的事件）；
 * - rootDir 变化或最后一个订阅者卸载时释放。
 *
 * 返回 `Map<相对路径, 两字符状态码>`（如 `" M"`、`"??"`）。非 git 仓库时为空 Map。
 */
export function useGitStatus(rootDir: string | null, watchKey?: number): Map<string, string> {
	const subscribe = useCallback(
		(onChange: () => void) => (rootDir ? subscribeRootStatus(rootDir, onChange) : () => {}),
		[rootDir],
	);
	const getSnapshot = useCallback(
		() => (rootDir ? (rootStates.get(rootDir)?.status ?? EMPTY_STATUS) : EMPTY_STATUS),
		[rootDir],
	);
	const status = useSyncExternalStore(subscribe, getSnapshot, () => EMPTY_STATUS);

	const lastRef = useRef<{ rootDir: string | null; watchKey: number | undefined } | null>(null);
	useEffect(() => {
		const previous = lastRef.current;
		lastRef.current = { rootDir, watchKey };
		if (!rootDir) return;
		// 首次挂载由订阅建立时的初始加载负责；同一工作区的 watchKey 变化才额外刷新一次。
		if (!previous || previous.rootDir !== rootDir || previous.watchKey === watchKey) return;
		const state = rootStates.get(rootDir);
		if (state) void loadStatus(rootDir, state);
	}, [rootDir, watchKey]);

	return status;
}

/**
 * 把 git 两字符状态码映射为文件树装饰色。
 * 未跟踪/新增 → success（绿），修改/重命名 → warning（琥珀），删除 → error（红）。
 */
export function gitStatusColor(code: string): "success" | "warning" | "error" | null {
	if (code === "??" || code.includes("A")) return "success";
	if (code.includes("D")) return "error";
	if (code.includes("M") || code.includes("R") || code.includes("C")) return "warning";
	return null;
}
