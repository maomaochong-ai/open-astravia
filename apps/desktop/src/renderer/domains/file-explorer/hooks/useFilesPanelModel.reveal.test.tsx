// @vitest-environment jsdom
import {
	type FsEntry,
	clearFileExplorerRevealRequestAtom,
	expandedDirsAtom,
	fileExplorerRevealRequestAtom,
	fileTreeCacheAtom,
	requestFileExplorerRevealAtom,
} from "@shared/store/atoms";
import { act, renderHook, waitFor } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { type ReactElement, isValidElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useFilesPanelModel } from "./useFilesPanelModel";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key, i18n: { language: "zh" } }),
}));

// 图标光栅化依赖 CSSOM / Image，jsdom 里没有；与定位无关，直接置空。
vi.mock("../services/rasterize-app-file-icon", () => ({
	cacheAppFileDragIcons: async () => {},
}));

const ROOT = "/ws";

function entry(name: string, path: string, isDirectory: boolean): FsEntry {
	return { name, path, isDirectory, size: 0, modifiedAt: 0 };
}

const DIRECTORIES: Record<string, FsEntry[]> = {
	[ROOT]: [entry("src", `${ROOT}/src`, true), entry("README.md", `${ROOT}/README.md`, false)],
	[`${ROOT}/src`]: [entry("main.ts", `${ROOT}/src/main.ts`, false)],
};

/** `tree` 是 FileTree 元素，选中/聚焦/展开状态都在它的 props 上。 */
function treeProps(tree: unknown): {
	expandedDirs: Set<string>;
	selectedPaths: Set<string>;
	focusedPath: string | null;
	revealNonce: number;
} {
	if (!isValidElement(tree)) throw new Error("expected a FileTree element");
	return (
		tree as ReactElement<{
			expandedDirs: Set<string>;
			selectedPaths: Set<string>;
			focusedPath: string | null;
			revealNonce: number;
		}>
	).props;
}

describe("useFilesPanelModel 消费文件树定位请求", () => {
	beforeEach(() => {
		const store = getDefaultStore();
		store.set(fileTreeCacheAtom, new Map());
		store.set(expandedDirsAtom, new Set());
		const pending = store.get(fileExplorerRevealRequestAtom);
		if (pending) store.set(clearFileExplorerRevealRequestAtom, pending.id);
		window.astravia = {
			fs: {
				readDir: vi.fn(async (path: string) => DIRECTORIES[path] ?? []),
				watchDir: vi.fn(async () => {}),
				unwatchDir: vi.fn(async () => {}),
				onDirChanged: vi.fn(() => () => {}),
			},
		} as unknown as typeof window.astravia;
	});

	it("展开祖先目录，并选中 / 聚焦到聊天里点开的那个文件", async () => {
		const store = getDefaultStore();
		const { result } = renderHook(() => useFilesPanelModel(ROOT));
		await waitFor(() => expect(treeProps(result.current.tree).expandedDirs.size).toBe(0));

		act(() => store.set(requestFileExplorerRevealAtom, `${ROOT}/src/main.ts`));

		await waitFor(() => expect(treeProps(result.current.tree).focusedPath).toBe(`${ROOT}/src/main.ts`));
		expect(treeProps(result.current.tree).expandedDirs.has(`${ROOT}/src`)).toBe(true);
		expect(treeProps(result.current.tree).selectedPaths.has(`${ROOT}/src/main.ts`)).toBe(true);
		// 请求是一次性的：消费后清空，避免重开面板又跳一次。
		expect(store.get(fileExplorerRevealRequestAtom)).toBeNull();
	});

	it("同一路径连续点开两次都会重新处理", async () => {
		const store = getDefaultStore();
		const { result } = renderHook(() => useFilesPanelModel(ROOT));
		await waitFor(() => expect(treeProps(result.current.tree).expandedDirs.size).toBe(0));

		act(() => store.set(requestFileExplorerRevealAtom, `${ROOT}/src/main.ts`));
		await waitFor(() => expect(treeProps(result.current.tree).focusedPath).toBe(`${ROOT}/src/main.ts`));
		await waitFor(() => expect(store.get(fileExplorerRevealRequestAtom)).toBeNull());
		const firstRevealNonce = treeProps(result.current.tree).revealNonce;
		const firstFocusNonce = result.current.focusNonce;

		act(() => store.set(requestFileExplorerRevealAtom, `${ROOT}/src/main.ts`));

		await waitFor(() => expect(treeProps(result.current.tree).revealNonce).toBeGreaterThan(firstRevealNonce));
		expect(result.current.focusNonce).toBeGreaterThan(firstFocusNonce);
		await waitFor(() => expect(store.get(fileExplorerRevealRequestAtom)).toBeNull());
	});

	it("别的面板留下的挂起请求不会挡住本面板的新请求", async () => {
		const store = getDefaultStore();
		const { result } = renderHook(() => useFilesPanelModel(ROOT));
		await waitFor(() => expect(treeProps(result.current.tree).expandedDirs.size).toBe(0));

		// 该路径不属于本面板：请求必须原地保留，不能被本面板吞掉。
		act(() => store.set(requestFileExplorerRevealAtom, "/elsewhere/app.ts"));
		await waitFor(() => expect(store.get(fileExplorerRevealRequestAtom)?.path).toBe("/elsewhere/app.ts"));

		act(() => store.set(requestFileExplorerRevealAtom, `${ROOT}/src/main.ts`));

		await waitFor(() => expect(treeProps(result.current.tree).focusedPath).toBe(`${ROOT}/src/main.ts`));
		expect(store.get(fileExplorerRevealRequestAtom)).toBeNull();
	});

	it("不在本面板工作区里的路径不动它，留给真正的宿主面板", async () => {
		const store = getDefaultStore();
		const { result } = renderHook(() => useFilesPanelModel(ROOT));
		await waitFor(() => expect(treeProps(result.current.tree).expandedDirs.size).toBe(0));

		act(() => store.set(requestFileExplorerRevealAtom, "/elsewhere/app.ts"));

		await waitFor(() => expect(treeProps(result.current.tree).focusedPath).toBeNull());
		expect(store.get(fileExplorerRevealRequestAtom)?.path).toBe("/elsewhere/app.ts");
	});
});

describe("useFilesPanelModel 消费本面板局部定位请求", () => {
	beforeEach(() => {
		const store = getDefaultStore();
		store.set(fileTreeCacheAtom, new Map());
		store.set(expandedDirsAtom, new Set());
		const pending = store.get(fileExplorerRevealRequestAtom);
		if (pending) store.set(clearFileExplorerRevealRequestAtom, pending.id);
		window.astravia = {
			fs: {
				readDir: vi.fn(async (path: string) => DIRECTORIES[path] ?? []),
				watchDir: vi.fn(async () => {}),
				unwatchDir: vi.fn(async () => {}),
				onDirChanged: vi.fn(() => () => {}),
			},
		} as unknown as typeof window.astravia;
	});

	it("局部请求展开祖先、选中聚焦并递增滚动与聚焦信号，不读写全局请求", async () => {
		const store = getDefaultStore();
		const { result, rerender } = renderHook(
			({ request }: { request: { path: string; id: number } | null }) =>
				useFilesPanelModel(ROOT, { revealRequest: request }),
			{ initialProps: { request: null as { path: string; id: number } | null } },
		);
		await waitFor(() => expect(treeProps(result.current.tree).expandedDirs.size).toBe(0));
		const initialNonce = treeProps(result.current.tree).revealNonce;

		act(() => rerender({ request: { path: `${ROOT}/src/main.ts`, id: 1 } }));

		await waitFor(() => expect(treeProps(result.current.tree).focusedPath).toBe(`${ROOT}/src/main.ts`));
		expect(treeProps(result.current.tree).expandedDirs.has(`${ROOT}/src`)).toBe(true);
		expect(treeProps(result.current.tree).selectedPaths.has(`${ROOT}/src/main.ts`)).toBe(true);
		expect(treeProps(result.current.tree).revealNonce).toBeGreaterThan(initialNonce);
		expect(result.current.focusNonce).toBeGreaterThan(0);
		expect(store.get(fileExplorerRevealRequestAtom)).toBeNull();

		// 同一请求对象重渲染不重复处理；新 id 指向同一路径也必须重新滚动/聚焦。
		const firstRevealNonce = treeProps(result.current.tree).revealNonce;
		const firstFocusNonce = result.current.focusNonce;
		act(() => rerender({ request: { path: `${ROOT}/src/main.ts`, id: 1 } }));
		expect(treeProps(result.current.tree).revealNonce).toBe(firstRevealNonce);
		act(() => rerender({ request: { path: `${ROOT}/src/main.ts`, id: 2 } }));
		await waitFor(() => expect(treeProps(result.current.tree).revealNonce).toBeGreaterThan(firstRevealNonce));
		expect(result.current.focusNonce).toBeGreaterThan(firstFocusNonce);
	});

	it("关闭全局消费的独立树保留全局请求，但仍消费自己的局部请求", async () => {
		const store = getDefaultStore();
		const { result, rerender } = renderHook(
			({ request }: { request: { path: string; id: number } | null }) =>
				useFilesPanelModel(ROOT, { revealRequest: request, consumeGlobalRevealRequests: false }),
			{ initialProps: { request: null as { path: string; id: number } | null } },
		);
		await waitFor(() => expect(treeProps(result.current.tree).expandedDirs.size).toBe(0));

		act(() => store.set(requestFileExplorerRevealAtom, `${ROOT}/src/main.ts`));
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(treeProps(result.current.tree).focusedPath).toBeNull();
		expect(store.get(fileExplorerRevealRequestAtom)?.path).toBe(`${ROOT}/src/main.ts`);

		act(() => rerender({ request: { path: `${ROOT}/src/main.ts`, id: 7 } }));
		await waitFor(() => expect(treeProps(result.current.tree).focusedPath).toBe(`${ROOT}/src/main.ts`));
		expect(store.get(fileExplorerRevealRequestAtom)?.path).toBe(`${ROOT}/src/main.ts`);
	});
});
