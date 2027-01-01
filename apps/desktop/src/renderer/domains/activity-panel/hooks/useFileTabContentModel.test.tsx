// @vitest-environment jsdom

import {
	activityPanelWidthAtom,
	inlineFilePreviewAtom,
	openInlineFilePreviewAtom,
	setActivityPanelWidthTabAtom,
} from "@shared/store/atoms";
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import type { PropsWithChildren } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useFileTabContentModel } from "./useFileTabContentModel";

let frames: FrameRequestCallback[];

beforeEach(() => {
	frames = [];
	vi.useFakeTimers();
	vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
	Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
	Object.defineProperty(window, "innerWidth", { configurable: true, value: 1600 });
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

async function paintFrame(): Promise<void> {
	await act(async () => {
		const pending = frames.splice(0);
		for (const frame of pending) frame(performance.now());
	});
}

function setup() {
	const store = createStore();
	// 文件卡内容只在文件卡被选中时渲染，面板会把选中卡上报给宽度状态。
	store.set(setActivityPanelWidthTabAtom, "file");
	function Wrapper({ children }: PropsWithChildren) {
		return <Provider store={store}>{children}</Provider>;
	}
	return { store, ...renderHook(() => useFileTabContentModel(null), { wrapper: Wrapper }) };
}

it("opens the preview shell immediately, loads after paint, and keeps next/previous navigation ready", async () => {
	const { store, result } = setup();
	act(() => store.set(openInlineFilePreviewAtom, {
		items: [{ name: "a.ts", path: "/a.ts" }, { name: "b.ts", path: "/b.ts" }],
		index: 0,
	}));
	expect(result.current.showPreview).toBe(true);
	expect(result.current.previewPath).toBe("/a.ts");
	expect(result.current.previewMounted).toBe(false);
	await paintFrame();
	expect(result.current.previewMounted).toBe(false);
	await paintFrame();
	expect(result.current.previewMounted).toBe(true);
	act(() => result.current.goNext());
	expect(result.current.previewCtx?.index).toBe(1);
	expect(result.current.previewPath).toBe("/b.ts");
	expect(result.current.previewMounted).toBe(true);
	act(() => result.current.goPrev());
	expect(result.current.previewCtx?.index).toBe(0);
	expect(result.current.previewPath).toBe("/a.ts");
	act(() => result.current.closePreview());
	expect(result.current.showPreview).toBe(false);
	expect(result.current.previewPath).toBeNull();
});

it("does not let a closed preview's pending paint mount a newly opened preview early", async () => {
	const { store, result, unmount } = setup();
	act(() => store.set(openInlineFilePreviewAtom, { name: "a.ts", path: "/a.ts" }));
	await paintFrame();
	act(() => result.current.closePreview());
	act(() => store.set(openInlineFilePreviewAtom, { name: "b.ts", path: "/b.ts" }));
	await paintFrame();
	expect(result.current.previewMounted).toBe(false);
	await paintFrame();
	expect(result.current.previewMounted).toBe(true);
	expect(result.current.previewCtx?.items[0]?.name).toBe("b.ts");
	unmount();
	await act(async () => {});
	expect(store.get(inlineFilePreviewAtom)).toBeNull();
});

// 面板关着时点开聊天里的文件：预览先写入，文件 tab 随后才挂载。挂载后紧跟的一次卸载再挂载
// （StrictMode 双调用、面板子树重挂）不能把这份预览当成「离场」清掉，否则第一次只打开目录树。
it("keeps a preview opened before the file tab mounts when the tab remounts immediately", async () => {
	const store = createStore();
	store.set(openInlineFilePreviewAtom, { name: "a.md", path: "/a.md" });
	function Probe() {
		useFileTabContentModel(null);
		return null;
	}
	const view = render(
		<Provider store={store}>
			<Probe key="first" />
		</Provider>,
	);
	view.rerender(
		<Provider store={store}>
			<Probe key="second" />
		</Provider>,
	);
	await act(async () => {});
	expect(store.get(inlineFilePreviewAtom)?.name).toBe("a.md");
	view.unmount();
	await act(async () => {});
	expect(store.get(inlineFilePreviewAtom)).toBeNull();
});

// 挂载前已经点开的预览（聊天里点文件、文件标签随后才挂载）直接渲染内容，
// 不能先空出两帧预览区再挂上编辑器。
it("preview already open before mount renders without waiting for paint", () => {
	const store = createStore();
	store.set(setActivityPanelWidthTabAtom, "file");
	store.set(openInlineFilePreviewAtom, { name: "a.ts", path: "/pre/a.ts" });
	function Wrapper({ children }: PropsWithChildren) {
		return <Provider store={store}>{children}</Provider>;
	}
	const { result } = renderHook(() => useFileTabContentModel(null), { wrapper: Wrapper });
	expect(result.current.showPreview).toBe(true);
	expect(result.current.previewPath).toBe("/pre/a.ts");
	expect(result.current.previewMounted).toBe(true);
});

// 切走文件标签（全部卸载）后再切回同一 cwd：恢复上次预览，并且立即挂载预览内容，
// 不再先渲染两帧空白预览区。
it("restores the remembered preview on remount and mounts it without a blank paint frame", async () => {
	const store = createStore();
	store.set(setActivityPanelWidthTabAtom, "file");
	function Wrapper({ children }: PropsWithChildren) {
		return <Provider store={store}>{children}</Provider>;
	}
	const first = renderHook(() => useFileTabContentModel("/proj-restore"), { wrapper: Wrapper });
	act(() => store.set(openInlineFilePreviewAtom, { name: "saved.ts", path: "/proj-restore/saved.ts" }));
	first.unmount();
	await act(async () => {});
	expect(store.get(inlineFilePreviewAtom)).toBeNull();
	// 离场会收回临时宽度；把面板保持到预览可用宽度再切回（独立模式始终可用）。
	store.set(activityPanelWidthAtom, 700);

	const second = renderHook(() => useFileTabContentModel("/proj-restore"), { wrapper: Wrapper });
	expect(second.result.current.showPreview).toBe(true);
	expect(second.result.current.previewPath).toBe("/proj-restore/saved.ts");
	expect(second.result.current.previewMounted).toBe(true);
	second.unmount();
	await act(async () => {});
});

// 生命周期状态属于各自的 store：两个 store 各自挂着文件标签时，
// 一个 store 的文件标签全部离场仍要收起它自己的预览，不能被另一个 store 的计数挡住。
it("collapses a store's preview when its file tabs leave even if another store keeps one mounted", async () => {
	const storeA = createStore();
	const storeB = createStore();
	storeA.set(setActivityPanelWidthTabAtom, "file");
	storeB.set(setActivityPanelWidthTabAtom, "file");
	storeA.set(openInlineFilePreviewAtom, { name: "a.ts", path: "/a/a.ts" });
	const wrapperFor = (store: typeof storeA) =>
		function Wrapper({ children }: PropsWithChildren) {
			return <Provider store={store}>{children}</Provider>;
		};
	const tabA = renderHook(() => useFileTabContentModel("/a"), { wrapper: wrapperFor(storeA) });
	const tabB = renderHook(() => useFileTabContentModel("/b"), { wrapper: wrapperFor(storeB) });
	tabA.unmount();
	await act(async () => {});
	expect(storeA.get(inlineFilePreviewAtom)).toBeNull();
	expect(storeB.get(inlineFilePreviewAtom)).toBeNull();
	tabB.unmount();
	await act(async () => {});
});

// 预览顶栏「在文件树中定位」——局部请求交给同一标签的 FilesPanel，树收起时先展开再定位。
it("locate 发出局部定位请求，收起目录树时先展开，重复定位递增请求 id", () => {
	const { result } = setup();
	expect(result.current.locateRequest).toBeNull();

	act(() => result.current.locate({ name: "a.ts", path: "/a.ts" }));
	const first = result.current.locateRequest;
	expect(first?.path).toBe("/a.ts");

	act(() => result.current.toggleTree());
	expect(result.current.treeCollapsed).toBe(true);
	act(() => result.current.locate({ name: "a.ts", path: "/a.ts" }));
	expect(result.current.treeCollapsed).toBe(false);
	expect(result.current.locateRequest?.path).toBe("/a.ts");
	expect(result.current.locateRequest?.id).not.toBe(first?.id);
});

it("locate 对没有路径的条目不发请求", () => {
	const { result } = setup();
	act(() => result.current.locate({ name: "a.ts", path: "/a.ts" }));
	const before = result.current.locateRequest;
	act(() => result.current.locate({ name: "a.ts" }));
	expect(result.current.locateRequest).toBe(before);
});

// 切走工作区 / 项目时，文件 tab 卸载会按 cwd 记下当前预览；切回时挂载再恢复它，
// 而不是每次切回都落回「只有目录树」的空态。
it("切走工作区再切回时，恢复该 cwd 上次打开的预览", async () => {
	const store = createStore();
	store.set(setActivityPanelWidthTabAtom, "file");
	function Probe({ cwd }: { cwd: string | null }) {
		useFileTabContentModel(cwd);
		return null;
	}
	const view = render(
		<Provider store={store}>
			<Probe cwd="/proj-a" key="a" />
		</Provider>,
	);
	act(() => store.set(openInlineFilePreviewAtom, { name: "a.ts", path: "/proj-a/a.ts" }));
	expect(store.get(inlineFilePreviewAtom)?.path).toBe("/proj-a/a.ts");

	// 切到另一个工作区：旧 cwd 的预览被记住，全局清空。
	view.rerender(
		<Provider store={store}>
			<Probe cwd="/proj-b" key="b" />
		</Provider>,
	);
	await act(async () => {});
	expect(store.get(inlineFilePreviewAtom)).toBeNull();

	// 切回原工作区：恢复上次的预览。
	view.rerender(
		<Provider store={store}>
			<Probe cwd="/proj-a" key="a2" />
		</Provider>,
	);
	await act(async () => {});
	expect(store.get(inlineFilePreviewAtom)?.path).toBe("/proj-a/a.ts");

	view.unmount();
	await act(async () => {});
});

it("离开文件标签（全部卸载）后再切回同一工作区，恢复该工作区上次打开的预览", async () => {
	const store = createStore();
	store.set(setActivityPanelWidthTabAtom, "file");
	function Probe({ cwd }: { cwd: string | null }) {
		useFileTabContentModel(cwd);
		return null;
	}
	const first = render(
		<Provider store={store}>
			<Probe cwd="/proj-return" />
		</Provider>,
	);
	act(() => store.set(openInlineFilePreviewAtom, { name: "return.ts", path: "/proj-return/return.ts" }));
	first.unmount();
	await act(async () => {});
	expect(store.get(inlineFilePreviewAtom)).toBeNull();

	const second = render(
		<Provider store={store}>
			<Probe cwd="/proj-return" />
		</Provider>,
	);
	await act(async () => {});
	expect(store.get(inlineFilePreviewAtom)?.path).toBe("/proj-return/return.ts");

	second.unmount();
	await act(async () => {});
});
