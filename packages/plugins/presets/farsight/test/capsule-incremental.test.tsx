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
		const button = screen.getByRole("button", { name: "capsule.controlTarget" });
		fireEvent.click(button);
		expect(window.localStorage.getItem("astravia.farsight.control-target")).toBe("frontmost");
		fireEvent.click(button);
		expect(window.localStorage.getItem("astravia.farsight.control-target")).toBe("own-window");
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
