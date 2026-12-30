// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginSpeechApi, PluginSpeechEvent } from "@astravia-org/plugin-sdk";
import { FarsightActivityStore, setFarsightActivityStore } from "../src/activity-store";
import { FarsightCapsule } from "../src/capsule";
import type { FarsightCompanion } from "../src/companion";
import { writeFarsightPrefs } from "../src/preferences";
import { setFarsightRuntime } from "../src/runtime";
import { setHostSpeechInput } from "../src/speech";

vi.mock("@astravia-org/plugin-sdk", async () => ({
	useTranslation: () => ({ locale: "zh", t: (key: string) => key }),
}));

function createSpeechApi(): {
	api: PluginSpeechApi;
	emit: (event: PluginSpeechEvent) => void;
} {
	const listeners: Array<(event: PluginSpeechEvent) => void> = [];
	const api: PluginSpeechApi = {
		getStatus: async () => ({ supported: true, phase: "ready", modelId: "zipformer" }),
		start: async () => ({ sessionId: "s1" }),
		stop: async () => {},
		cancel: async () => {},
		onEvent: (listener) => {
			listeners.push(listener);
			return {
				dispose: () => {
					const index = listeners.indexOf(listener);
					if (index >= 0) listeners.splice(index, 1);
				},
			};
		},
	};
	return {
		api,
		emit: (event) => {
			for (const listener of [...listeners]) listener(event);
		},
	};
}

const originalFetch = globalThis.fetch;

beforeEach(() => {
	window.localStorage.clear();
	writeFarsightPrefs({ sttEngine: "stream", mode: "drive", ttsOn: false });
	globalThis.fetch = (async () => {
		throw new Error("offline");
	}) as typeof fetch;
});

afterEach(() => {
	cleanup();
	setHostSpeechInput(null);
	setFarsightRuntime(null);
	setFarsightActivityStore(null);
	globalThis.fetch = originalFetch;
});

describe("FarsightCapsule target switch", () => {
	it("toggles the control target between own window and frontmost app", () => {
		writeFarsightPrefs({ collapsed: false, hidden: false, controlTarget: "own-window" });
		const store = new FarsightActivityStore();
		setFarsightActivityStore(store);
		setFarsightRuntime({
			store,
			companion: {
				isBusy: () => false,
				cancel: () => undefined,
				handleTranscript: async () => null,
			} as unknown as FarsightCompanion,
		});
		setHostSpeechInput(createSpeechApi().api);
		render(<FarsightCapsule />);
		// 展开控制面板后按钮才可见，和参考项目的悬浮胶囊 + 抽屉结构保持一致。
		fireEvent.click(screen.getByRole("button", { name: "capsule.more" }));
		const button = screen.getByRole("button", { name: "capsule.controlTarget" });
		fireEvent.click(button);
		expect(window.localStorage.getItem("astravia.farsight.control-target")).toBe("frontmost");
		fireEvent.click(button);
		expect(window.localStorage.getItem("astravia.farsight.control-target")).toBe("own-window");
	});

	it("keeps header buttons clickable and collapses/hides the capsule", () => {
		writeFarsightPrefs({ collapsed: false, hidden: false });
		const store = new FarsightActivityStore();
		setFarsightActivityStore(store);
		setFarsightRuntime({
			store,
			companion: {
				isBusy: () => false,
				cancel: () => undefined,
				handleTranscript: async () => null,
			} as unknown as FarsightCompanion,
		});
		setHostSpeechInput(createSpeechApi().api);
		render(<FarsightCapsule />);

		const collapse = screen.getByRole("button", { name: "capsule.collapse" });
		fireEvent.pointerDown(collapse, { button: 0, clientX: 10, clientY: 10, pointerId: 1 });
		fireEvent.pointerUp(collapse, { button: 0, clientX: 10, clientY: 10, pointerId: 1 });
		fireEvent.click(collapse);
		expect(window.localStorage.getItem("astravia.farsight.collapsed")).toBe("1");

		act(() => {
			writeFarsightPrefs({ collapsed: false, hidden: false });
		});
		const hide = screen.getByRole("button", { name: "capsule.hide" });
		fireEvent.pointerDown(hide, { button: 0, clientX: 10, clientY: 10, pointerId: 1 });
		fireEvent.pointerUp(hide, { button: 0, clientX: 10, clientY: 10, pointerId: 1 });
		fireEvent.click(hide);
		expect(window.localStorage.getItem("astravia.farsight.hidden")).toBe("1");
	});

	it("clamps a dragged capsule inside the viewport instead of saving it off-screen", () => {
		writeFarsightPrefs({ collapsed: false, hidden: false });
		const store = new FarsightActivityStore();
		setFarsightActivityStore(store);
		setFarsightRuntime({
			store,
			companion: {
				isBusy: () => false,
				cancel: () => undefined,
				handleTranscript: async () => null,
			} as unknown as FarsightCompanion,
		});
		setHostSpeechInput(createSpeechApi().api);
		const { container } = render(<FarsightCapsule />);
		const pill = container.querySelector(".farsight-pill");
		expect(pill).toBeTruthy();
		fireEvent.pointerDown(pill as Element, { button: 0, clientX: 0, clientY: 0, pointerId: 1 });
		fireEvent.pointerMove(window, { clientX: 5000, clientY: 5000, pointerId: 1 });
		fireEvent.pointerUp(window, { clientX: 5000, clientY: 5000, pointerId: 1 });

		const saved = JSON.parse(window.localStorage.getItem("astravia.farsight.orb-position") ?? "null") as {
			x: number;
			y: number;
		} | null;
		expect(saved).not.toBeNull();
		expect(saved?.x).toBeLessThanOrEqual(window.innerWidth);
		expect(saved?.y).toBeLessThanOrEqual(window.innerHeight);
		expect(saved?.x).toBeGreaterThanOrEqual(0);
		expect(saved?.y).toBeGreaterThanOrEqual(0);
	});

	it("restores a previously off-screen orb inside the viewport", () => {
		window.localStorage.setItem("astravia.farsight.orb-position", JSON.stringify({ x: 99999, y: 99999 }));
		writeFarsightPrefs({ collapsed: true, hidden: false });
		const store = new FarsightActivityStore();
		setFarsightActivityStore(store);
		setFarsightRuntime({
			store,
			companion: {
				isBusy: () => false,
				cancel: () => undefined,
				handleTranscript: async () => null,
			} as unknown as FarsightCompanion,
		});
		setHostSpeechInput(createSpeechApi().api);
		const { container } = render(<FarsightCapsule />);
		const root = container.querySelector("[data-farsight-capsule]") as HTMLElement | null;
		expect(root).toBeTruthy();
		const left = Number.parseFloat(root?.style.left ?? "0");
		const top = Number.parseFloat(root?.style.top ?? "0");
		expect(left).toBeLessThan(window.innerWidth);
		expect(top).toBeLessThan(window.innerHeight);
		expect(root?.style.transform ?? "").not.toContain("99999");
	});
});

describe("FarsightCapsule incremental clauses", () => {
	it("executes finished partial clauses and only submits the unconsumed final remainder", async () => {
		const calls: Array<{ text: string; source?: string }> = [];
		const store = new FarsightActivityStore();
		setFarsightActivityStore(store);
		setFarsightRuntime({
			store,
			companion: {
				isBusy: () => false,
				cancel: () => undefined,
				handleTranscript: async (text: string, source?: string) => {
					calls.push({ text, source });
					return null;
				},
			} as unknown as FarsightCompanion,
		});
		const speech = createSpeechApi();
		setHostSpeechInput(speech.api);
		render(<FarsightCapsule />);

		await act(async () => {
			speech.emit({ type: "partial", sessionId: "s1", text: "打开设置，" });
		});
		await waitFor(() => {
			expect(calls).toEqual([{ text: "打开设置，", source: "stream" }]);
		});

		// 还没有新标点的部分转写不重复提交。
		await act(async () => {
			speech.emit({ type: "partial", sessionId: "s1", text: "打开设置，然后发送" });
		});
		expect(calls).toHaveLength(1);

		await act(async () => {
			speech.emit({ type: "final", sessionId: "s1", text: "打开设置，然后发送消息。" });
		});
		await waitFor(() => {
			expect(calls).toEqual([
				{ text: "打开设置，", source: "stream" },
				{ text: "然后发送消息。", source: "stream" },
			]);
		});
	});
});
