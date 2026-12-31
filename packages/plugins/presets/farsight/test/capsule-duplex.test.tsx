// @vitest-environment jsdom
import type { PluginSpeechApi } from "@astravia-org/plugin-sdk";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FarsightActivityStore, setFarsightActivityStore } from "../src/activity-store";
import { FarsightCapsule } from "../src/capsule";
import type { FarsightCompanion } from "../src/companion";
import { writeFarsightPrefs } from "../src/preferences";
import { setFarsightRuntime } from "../src/runtime";
import { setHostSpeechInput } from "../src/speech";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ locale: "zh", t: (key: string) => key }),
}));

vi.mock("@astravia-org/theme-ui/plugin-ui", () => ({
	SegmentedControl: () => <div data-testid="segmented" />,
}));

vi.mock("../src/duplex-client", () => ({
	AMPHION_LIVE_WS_URL: "ws://127.0.0.1:8769/ws/amphionlive",
	createDelegateQueue: () => ({ enqueue: () => undefined, clear: () => undefined }),
	startAmphionLiveSession: async () => {
		throw new Error("connection refused");
	},
}));

beforeEach(() => {
	window.localStorage.clear();
	writeFarsightPrefs({ collapsed: false, hidden: false, duplex: true, sttEngine: "duplex" });
});

afterEach(() => {
	cleanup();
	setHostSpeechInput(null);
	setFarsightRuntime(null);
	setFarsightActivityStore(null);
});

describe("FarsightCapsule full-duplex failure", () => {
	it("reports an actionable error without falling back to streaming ASR", async () => {
		const store = new FarsightActivityStore();
		setFarsightActivityStore(store);
		setFarsightRuntime({
			store,
			companion: {
				isBusy: () => false,
				cancel: () => undefined,
				handleTranscript: async () => null,
				getPermissionStatus: async () => null,
			} as unknown as FarsightCompanion,
		});
		const start = vi.fn(async () => ({ sessionId: "speech-1" }));
		setHostSpeechInput({
			getStatus: async () => ({ supported: true, phase: "ready", modelId: "zipformer" }),
			start,
			pushAudio: () => undefined,
			stop: async () => undefined,
			cancel: async () => undefined,
			onEvent: () => ({ dispose: () => undefined }),
		} as unknown as PluginSpeechApi);

		render(<FarsightCapsule />);
		fireEvent.click(screen.getByRole("button", { name: "capsule.micStart" }));

		await waitFor(() => {
			expect(store.getState().events.some((event) => event.type === "service" && event.text === "capsule.duplexUnavailable")).toBe(true);
		});
		expect(start).not.toHaveBeenCalled();
		expect(window.localStorage.getItem("astravia.farsight.stt-engine")).toBe("duplex");
	});
});

vi.mock("../src/i18n", () => ({
	useFarsightTranslation: () => ({ locale: "zh", t: (key: string) => key }),
	translateFarsight: (key: string) => key,
}));
