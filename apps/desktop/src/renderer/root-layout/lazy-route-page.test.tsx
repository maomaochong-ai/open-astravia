// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { initialRoutePaintedAtom } from "./initial-route-paint-state";
import type { ComponentType } from "react";
import { Suspense, useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { lazyRoutePage } from "./lazy-route-page";

const abilitiesEvaluated = vi.hoisted(() => vi.fn());
vi.mock("../domains/abilities/components/AbilitiesPage", () => {
	abilitiesEvaluated();
	return { AbilitiesPage: () => null };
});

// 新会话页也在空闲预取列表里。这里只是要证明「空闲后确实拉了一个入口模块」，
// 不需要真的求值整张会话页依赖图——那会让本用例的耗时取决于无关模块的编译量，
// 并行跑全量时容易撞上 5s 超时。
vi.mock("../domains/conversation/components/NewSessionPage", () => ({ NewSessionPage: () => null }));
// 聊天页也在空闲预取列表里，依赖图同样很大，只保留模块存在这一事实。
vi.mock("../domains/conversation/components/ChatPage", () => ({ ChatPage: () => null }));
// 活动面板的文件卡同理：它自己就是一棵目录树 + 预览的依赖树，这里只需要「被预取过」
// 这个事实，不需要真的把它求值一遍。
vi.mock("../domains/activity-panel/builtins/file-tab", () => ({ preloadFileTabContent: () => Promise.resolve() }));
// 会话查看页同样加进了空闲预取列表；这里不需要真的求值它的整棵依赖图。
vi.mock("../domains/conversation/components/SessionViewerPage", () => ({ SessionViewerPage: () => null }));

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

it("loads the requested page, accepts input, then prefetches another route after paint and idle", async () => {
	vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
	const reportPaint = vi.fn();
	vi.stubGlobal("astravia", { appLifecycle: { reportRendererContentPainted: reportPaint } });
	const frames: FrameRequestCallback[] = [];
	const idle: IdleRequestCallback[] = [];
	vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => frames.push(callback));
	vi.stubGlobal("requestIdleCallback", (callback: IdleRequestCallback) => idle.push(callback));
	vi.stubGlobal("cancelIdleCallback", vi.fn());
	let finishLoading!: (page: { default: ComponentType }) => void;
	const Page = lazyRoutePage(
		() =>
			new Promise((resolve) => {
				finishLoading = resolve;
			}),
	);
	function Composer(): JSX.Element {
		const [draft, setDraft] = useState("");
		return <input aria-label="Message" value={draft} onChange={(event) => setDraft(event.currentTarget.value)} />;
	}
	const store = createStore();
	render(
		<Provider store={store}>
			<Suspense fallback={<span>Loading route</span>}>
				<Page />
			</Suspense>
		</Provider>,
	);
	expect(screen.getByText("Loading route")).toBeTruthy();
	expect(idle).toHaveLength(0);
	expect(store.get(initialRoutePaintedAtom)).toBe(false);
	expect(reportPaint).not.toHaveBeenCalled();
	expect(abilitiesEvaluated).not.toHaveBeenCalled();
	await act(async () => finishLoading({ default: Composer }));
	fireEvent.change(screen.getByRole("textbox"), { target: { value: "Draft" } });
	expect(idle).toHaveLength(0);
	expect(store.get(initialRoutePaintedAtom)).toBe(false);
	expect(reportPaint).not.toHaveBeenCalled();
	await act(async () => {
		for (const callback of frames.splice(0)) callback(0);
	});
	expect(idle).toHaveLength(0);
	expect(store.get(initialRoutePaintedAtom)).toBe(false);
	expect(reportPaint).not.toHaveBeenCalled();
	await act(async () => {
		for (const callback of frames.splice(0)) callback(0);
	});
	expect(idle).toHaveLength(1);
	expect(store.get(initialRoutePaintedAtom)).toBe(true);
	expect(reportPaint).toHaveBeenCalledOnce();
	await act(async () => {
		idle.shift()?.({ didTimeout: false, timeRemaining: () => 50 });
		await vi.dynamicImportSettled();
	});
	expect(abilitiesEvaluated).toHaveBeenCalledOnce();
	expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("Draft");
});
