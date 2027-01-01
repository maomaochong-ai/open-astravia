// @vitest-environment jsdom
import type { PluginSpeechApi } from "@astravia-org/plugin-sdk";
import type { ReactNode } from "react";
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

vi.mock("@astravia-org/ui/button", () => ({
	Button: ({ children, variant: _variant, size: _size, ...props }: { children?: ReactNode; variant?: string; size?: string; [key: string]: unknown }) => (
		<button {...props}>{children}</button>
	),
}));

vi.mock("@astravia-org/theme-ui/plugin-ui", () => ({
	SegmentedControl: () => <div data-testid="segmented" />,
	MotionSelect: ({ value, onValueChange, options, ...props }: { value: string; onValueChange: (value: string) => void; options: readonly { value: string; label: string }[]; [key: string]: unknown }) => (
		<select aria-label={String(props["aria-label"] ?? "")} value={value} onChange={(event) => onValueChange(event.target.value)}>
			{options.map((option) => (
				<option key={option.value} value={option.value}>{option.label}</option>
			))}
		</select>
	),
}));

vi.mock("../src/duplex-client", () => ({
	AMPHION_LIVE_WS_URL: "ws://127.0.0.1:8769/ws/amphionlive",
	createDelegateQueue: () => ({ enqueue: () => undefined, clear: () => undefined }),
	startAmphionLiveSession: async () => {
		throw new Error("connection refused");
	},
}));

vi.mock("../src/host-speech-capture", () => ({
	startHostSpeechCapture: async () => ({ stop: async () => undefined }),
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
	it("automatically falls back to streaming ASR and keeps listening when full-duplex is unavailable", async () => {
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
			expect(store.getState().events.some((event) => event.type === "service" && event.text === "capsule.duplexFallback")).toBe(true);
		});
		await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
		expect(window.localStorage.getItem("astravia.farsight.stt-engine")).toBe("stream");
		expect(window.localStorage.getItem("astravia.farsight.duplex")).toBe("0");
	});
});

vi.mock("../src/i18n", () => ({
	useFarsightTranslation: () => ({ locale: "zh", t: (key: string) => key }),
	translateFarsight: (key: string) => key,
}));
