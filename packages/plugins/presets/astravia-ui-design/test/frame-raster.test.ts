/**
 * 画布位图的 React 外壳：截图怎么排、哪些帧挂活体、什么时候拿位图顶替活体。
 *
 * 只从 useFrameRasters 的公开面观察：宿主的离屏截图被怎么调，以及位图库里这一帧有没有
 * 画面。IndexedDB 与 Worker 在测试环境里都没有，
 * 位图子系统走「无缓存 + 主线程摄入」的退路。
 */
import type { PluginContext } from "@astravia-org/plugin-sdk";
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearFrameErrors, setFrameError } from "../src/canvas/design-runtime";
import { type FrameRasterState, useFrameRasters } from "../src/canvas/frame-raster";
import type { AstraviaDesignFrameEntry } from "../src/astravia-design/manifest-types";
import { setPluginCtx } from "../src/plugin-context";

/** 一段「什么都没发生」的时间：比调度器的空闲门槛长就行。 */
const SETTLE = 500;
const JPEG = "data:image/jpeg;base64,AA==";

interface OffscreenCall {
	options: { sessionKey: string; height: number; pixelRatio: number; prepareScript: string };
	resolve(value: { dataUrl: string; scaleFactor: number }): void;
	reject(error: unknown): void;
}

let offscreenCalls: OffscreenCall[];
let latest: FrameRasterState;
let root: Root;
let container: HTMLElement;

function frame(id: string, x = 0, height = 844): AstraviaDesignFrameEntry {
	return { id, file: `frames/${id}.tsx`, title: id, x, y: 0, width: 390, height, meta: { width: 390, height, title: id } };
}

interface HarnessProps {
	frames: readonly AstraviaDesignFrameEntry[];
	activeFrameId: string | null;
	interacting?: boolean;
	offscreen?: { port: number; onUnavailable?(error: unknown): void };
}

/** 照画布的接法：显示尺寸、源码指纹、视口（一屏装下所有帧）都推给 hook。 */
function Harness(props: HarnessProps): null {
	const state = useFrameRasters({
		cacheKey: "/design/demo.astd",
		activeFrameId: props.activeFrameId,
		interacting: props.interacting ?? false,
		offscreen: props.offscreen ?? { port: 5173 },
	});
	latest = state;
	const { syncFrames, setStamps, setViewport } = state;
	useEffect(() => syncFrames(props.frames), [syncFrames, props.frames]);
	useEffect(() => setStamps(new Map(props.frames.map((entry) => [entry.id, "s1"]))), [setStamps, props.frames]);
	useEffect(
		() => setViewport({ x: 0, y: 0, zoom: 0.25 }, { width: 1600, height: 1000 }, props.interacting ?? false),
		[setViewport, props.interacting],
	);
	return null;
}

async function flushMicrotasks(): Promise<void> {
	await act(async () => {
		for (let i = 0; i < 20; i += 1) await Promise.resolve();
	});
}

async function advance(ms: number): Promise<void> {
	await act(async () => {
		await vi.advanceTimersByTimeAsync(ms);
	});
	await flushMicrotasks();
}

async function render(props: HarnessProps): Promise<void> {
	await act(async () => {
		root.render(createElement(Harness, props));
	});
	await flushMicrotasks();
}

async function mount(props: HarnessProps): Promise<void> {
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
	await render(props);
}

function covered(frameId: string): boolean {
	return latest.rasters?.store.snapshot(frameId)?.covered === true;
}

/** 宿主支持离屏截图；每次截图挂起，由测试决定何时交图。 */
function installOffscreenHost(): void {
	setPluginCtx({
		capture: {
			offscreen: (options: OffscreenCall["options"]) =>
				new Promise((resolve, reject) => offscreenCalls.push({ options, resolve, reject })),
			releaseOffscreen: () => Promise.resolve(),
		},
	} as unknown as PluginContext);
}

async function finishOffscreen(): Promise<void> {
	for (const call of offscreenCalls.splice(0)) call.resolve({ dataUrl: JPEG, scaleFactor: call.options.pixelRatio });
	await flushMicrotasks();
}

beforeEach(() => {
	vi.useFakeTimers();
	(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
	vi.stubGlobal("indexedDB", undefined);
	vi.stubGlobal("Worker", undefined);
	offscreenCalls = [];
});

afterEach(async () => {
	await act(async () => {
		root.unmount();
	});
	container.remove();
	clearFrameErrors();
	setPluginCtx(null as unknown as PluginContext);
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

it("离屏：不挂活体，按块截图，并发占满三个槽", async () => {
	installOffscreenHost();
	await mount({ frames: [frame("a"), frame("b", 500), frame("c", 1000), frame("d", 1500)], activeFrameId: null });
	await advance(0);
	expect(latest.isMounted("a")).toBe(false);
	// 三个槽同时在跑，各是一个离屏会话；第四个等空位。
	expect(offscreenCalls).toHaveLength(3);
	expect(new Set(offscreenCalls.map((call) => call.options.sessionKey)).size).toBe(3);
	expect(offscreenCalls[0].options.pixelRatio).toBe(1);
	expect(offscreenCalls[0].options.prepareScript).toContain("show-frame");

	const freed = offscreenCalls[0].options.sessionKey;
	offscreenCalls.shift()?.resolve({ dataUrl: JPEG, scaleFactor: 1 });
	await advance(0);
	expect(offscreenCalls).toHaveLength(3);
	// 空出来的槽位被复用，不会无限开窗口。
	expect(offscreenCalls[2].options.sessionKey).toBe(freed);
});

it("离屏：没缓存也没截好的帧显示占位，不挂活体兜底", async () => {
	installOffscreenHost();
	await mount({ frames: [frame("a")], activeFrameId: null });
	await advance(0);
	expect(latest.isMounted("a")).toBe(false);
	await finishOffscreen();
	expect(covered("a")).toBe(true);
});

it("离屏：预览端口失联时只上报一次，并抑制并发槽的重复错误日志", async () => {
	const failure = new Error("ERR_CONNECTION_REFUSED (-102) loading 'http://127.0.0.1:53114/'");
	const reported: unknown[] = [];
	const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
	installOffscreenHost();
	await mount({
		frames: [frame("a"), frame("b", 500), frame("c", 1000)],
		activeFrameId: null,
		offscreen: { port: 53114, onUnavailable: (error) => void reported.push(error) },
	});
	await advance(0);
	for (const call of offscreenCalls.splice(0)) call.reject(failure);
	await advance(0);
	// 马上通知上层重启引擎，不等重试用完。
	expect(reported).toEqual([failure]);
	expect(consoleError).not.toHaveBeenCalled();
	// 退避重试几轮都失败才算截不出来。
	for (let round = 0; round < 4; round += 1) {
		await advance(10_000);
		for (const call of offscreenCalls.splice(0)) call.reject(failure);
		await advance(0);
	}
	expect(reported).toEqual([failure]);
	expect(consoleError).toHaveBeenCalledTimes(1);
	// 截不出来又没位图的帧留活体兜底（同时挂着的有上限）。
	expect(["a", "b", "c"].filter((id) => latest.isLive(id))).toHaveLength(2);
	consoleError.mockRestore();
});

it("宿主不能离屏截图时不截位图，帧挂活体兜底", async () => {
	vi.spyOn(console, "error").mockImplementation(() => undefined);
	await mount({ frames: [frame("a")], activeFrameId: null });
	for (let round = 0; round < 4; round += 1) await advance(10_000);
	expect(covered("a")).toBe(false);
	expect(latest.isLive("a")).toBe(true);
});

/** 接管 matchMedia：返回一个函数，调用它等于所有挂着的媒体查询都报了一次变化。 */
function stubDisplayQueries(): () => void {
	const listeners = new Set<() => void>();
	vi.spyOn(window, "matchMedia").mockImplementation(
		(media: string) =>
			({
				media,
				addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
				removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
			}) as unknown as MediaQueryList,
	);
	return () => {
		for (const listener of [...listeners]) listener();
	};
}

it("窗口换到另一倍率的屏上：按新屏的倍率准备按需层", async () => {
	installOffscreenHost();
	const displayChanged = stubDisplayQueries();
	vi.stubGlobal("devicePixelRatio", 1);
	await mount({ frames: [frame("a")], activeFrameId: null });
	await advance(0);
	const ratios = () => latest.rasters?.store.snapshot("a")?.layers.map((layer) => layer.ratio) ?? [];
	expect(ratios()).not.toContain(2);

	vi.stubGlobal("devicePixelRatio", 2);
	await act(async () => displayChanged());
	await flushMicrotasks();
	expect(ratios()).toContain(2);
});

it("应用界面缩放只动了 devicePixelRatio 的小数：位图系统不重建，清晰层照旧", async () => {
	installOffscreenHost();
	const displayChanged = stubDisplayQueries();
	vi.stubGlobal("devicePixelRatio", 2);
	await mount({ frames: [frame("a")], activeFrameId: null });
	await advance(0);
	const store = latest.rasters?.store;
	expect(store).toBeDefined();

	// 2 倍屏上把界面缩到 90%。
	vi.stubGlobal("devicePixelRatio", 1.8);
	await act(async () => displayChanged());
	await flushMicrotasks();
	expect(latest.rasters?.store).toBe(store);
	expect(store?.snapshot("a")?.layers.map((layer) => layer.ratio)).toEqual([0.125, 0.5, 1, 2]);
});

it("构建失败期间跳过的帧，恢复之后会重新排进截图", async () => {
	installOffscreenHost();
	act(() => setFrameError("a", "SyntaxError"));
	await mount({ frames: [frame("a")], activeFrameId: null, offscreen: { port: 5173 } });
	await advance(SETTLE * 4);
	expect(offscreenCalls).toHaveLength(0);
	act(() => setFrameError("a", null));
	await advance(0);
	expect(offscreenCalls.filter((call) => call.options.pixelRatio === 1)).toHaveLength(1);
});

it("刚取消选中的帧保持挂载，再次选中时不用重建 iframe", async () => {
	installOffscreenHost();
	const frames = [frame("a"), frame("b", 500)];
	const offscreen = { port: 5173 };
	await mount({ frames, activeFrameId: null, offscreen });
	await advance(0);
	await finishOffscreen();
	expect(latest.isMounted("a")).toBe(false);

	await render({ frames, activeFrameId: "a", offscreen });
	expect(latest.isMounted("a")).toBe(true);
	expect(latest.isLive("a")).toBe(true);

	// 取消选中：位图接管画面，但 iframe 留着，再次选中只翻一个 display。
	await render({ frames, activeFrameId: null, offscreen });
	expect(latest.isMounted("a")).toBe(true);
	expect(latest.isLive("a")).toBe(false);
	await render({ frames, activeFrameId: "a", offscreen });
	expect(latest.isLive("a")).toBe(true);
});

/**
 * 缩放/平移途中活体 iframe 是最贵的一层。有位图的先用位图顶着，iframe 只透明掉：
 * 手势锁定在这个 iframe 上，收起来余下的滚轮全丢。
 */
it("交互期有位图的选中帧降为位图、iframe 保持挂载；没位图的继续活着", async () => {
	installOffscreenHost();
	const frames = [frame("a"), frame("b", 500)];
	const offscreen = { port: 5173 };
	await mount({ frames, activeFrameId: "a", offscreen });
	await advance(0);

	// 还没截到位图：手势期间仍是活体，那是它此刻唯一有内容的一层。
	await render({ frames, activeFrameId: "a", interacting: true, offscreen });
	expect(latest.isLive("a")).toBe(true);
	expect(latest.isParked("a")).toBe(false);

	await render({ frames, activeFrameId: "a", offscreen });
	await finishOffscreen();
	await advance(SETTLE);
	await finishOffscreen();
	expect(covered("a")).toBe(true);

	await render({ frames, activeFrameId: "a", interacting: true, offscreen });
	expect(latest.isLive("a")).toBe(false);
	expect(latest.isMounted("a")).toBe(true);
	expect(latest.isParked("a")).toBe(true);
	expect(latest.isParked("b")).toBe(false);

	await render({ frames, activeFrameId: "a", offscreen });
	expect(latest.isLive("a")).toBe(true);
	expect(latest.isParked("a")).toBe(false);
});

/**
 * 用户在一帧里切了主题（写进 localStorage）：所有位图都按旧状态截的，要全部重截；
 * 还挂着的其他 iframe 内存里也是旧状态，要重新加载。来源那一帧不能打断。
 */
it("持久化状态变化后全部重截，并重载其他还挂着的 iframe", async () => {
	installOffscreenHost();
	const frames = [frame("a"), frame("b", 500), frame("c", 1000)];
	const offscreen = { port: 5173 };
	await mount({ frames, activeFrameId: "a", offscreen });
	await advance(0);
	// b 截失败了，以活体兜底挂着。
	vi.spyOn(console, "error").mockImplementation(() => undefined);
	const idOf = (call: OffscreenCall) => /var ID = "(\w+)"/.exec(call.options.prepareScript)?.[1];
	// a、c 的基础块一直在飞；b 每次重试都失败，直到重试用完（其间的高倍预判放行）。
	let failures = 0;
	for (let round = 0; round < 10 && failures < 3; round += 1) {
		for (const call of [...offscreenCalls]) {
			if (idOf(call) === "b") {
				offscreenCalls.splice(offscreenCalls.indexOf(call), 1);
				call.reject(new Error("boom"));
				if (call.options.pixelRatio === 1) failures += 1;
			} else if (call.options.pixelRatio !== 1) {
				offscreenCalls.splice(offscreenCalls.indexOf(call), 1);
				call.resolve({ dataUrl: JPEG, scaleFactor: call.options.pixelRatio });
			}
		}
		await advance(10_000);
	}
	expect(failures).toBe(3);
	expect(latest.isMounted("b")).toBe(true);
	const before = { a: latest.reloadNonceOf("a"), b: latest.reloadNonceOf("b") };

	act(() => latest.storageChanged("a"));
	expect(latest.reloadNonceOf("a")).toBe(before.a);
	expect(latest.reloadNonceOf("b")).toBe(before.b + 1);

	// 在飞的那几张按旧状态截的：落地后重截，而不是就此收工；截失败的 b 也重试。
	// 正在操作的 a 是活体，有图顶着就不打断它（取消选中后再重截）。
	await finishOffscreen();
	await advance(0);
	const base = offscreenCalls.filter((call) => call.options.pixelRatio === 1);
	expect(base.map(idOf).sort()).toEqual(["b", "c"]);
});

/**
 * 复现的 bug：选中状态下点「展开」，显示高度变了，旧位图被拉伸进新尺寸里；一缩放
 * 交互期就拿它顶替活体，和活体对不上。
 */
it("帧的显示尺寸变了：交互期不拿旧尺寸的位图顶替，并按新尺寸重截", async () => {
	installOffscreenHost();
	const offscreen = { port: 5173 };
	await mount({ frames: [frame("a")], activeFrameId: "a", offscreen });
	await advance(0);
	await finishOffscreen();
	expect(covered("a")).toBe(true);

	const tall = [frame("a", 0, 2000)];
	await render({ frames: tall, activeFrameId: "a", interacting: true, offscreen });
	expect(covered("a")).toBe(false);
	expect(latest.isParked("a")).toBe(false);
	expect(latest.isLive("a")).toBe(true);

	await render({ frames: tall, activeFrameId: "a", offscreen });
	await advance(0);
	expect(offscreenCalls.map((call) => call.options.height)).toEqual([2000]);
	await finishOffscreen();
	await render({ frames: tall, activeFrameId: "a", interacting: true, offscreen });
	expect(latest.isParked("a")).toBe(true);
});
