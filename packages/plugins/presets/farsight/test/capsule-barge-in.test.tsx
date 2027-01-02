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

const mocks = vi.hoisted(() => ({
	queueClear: vi.fn(),
	stopSpeaking: vi.fn(),
	pauseForHuman: vi.fn(() => true),
	duplexOptions: null as null | { onYield: () => void; onDelegate: (text: string) => void },
}));

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ locale: "zh", t: (key: string) => key }),
}));

vi.mock("@astravia-org/ui", () => ({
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
	createDelegateQueue: () => ({ enqueue: () => undefined, clear: mocks.queueClear }),
	startAmphionLiveSession: async (options: { onReady: () => void; onYield: () => void; onDelegate: (text: string) => void }) => {
		mocks.duplexOptions = options;
		options.onReady();
		return { stop: () => undefined };
	},
}));

vi.mock("../src/host-speech-capture", () => ({
	startHostSpeechCapture: async () => ({ stop: async () => undefined }),
}));

vi.mock("../src/i18n", () => ({
	useFarsightTranslation: () => ({ locale: "zh", t: (key: string) => key }),
	translateFarsight: (key: string) => key,
}));

beforeEach(() => {
	window.localStorage.clear();
	mocks.queueClear.mockClear();
	mocks.stopSpeaking.mockClear();
	mocks.pauseForHuman.mockClear();
	mocks.duplexOptions = null;
	writeFarsightPrefs({ collapsed: false, hidden: false, duplex: true, sttEngine: "duplex", ttsOn: true });
});

afterEach(() => {
	cleanup();
	setHostSpeechInput(null);
	setFarsightRuntime(null);
	setFarsightActivityStore(null);
});

describe("FarsightCapsule full-duplex barge-in", () => {
	it("clears queued delegates, stops speech and pauses the active run when the server yields", async () => {
		const store = new FarsightActivityStore();
		setFarsightActivityStore(store);
		setFarsightRuntime({
			store,
			stopSpeaking: mocks.stopSpeaking,
			companion: {
				isBusy: () => true,
				cancel: () => undefined,
				pauseForHuman: mocks.pauseForHuman,
				handleTranscript: async () => null,
				getPermissionStatus: async () => null,
			} as unknown as FarsightCompanion,
		});
		setHostSpeechInput({
			getStatus: async () => ({ supported: true, phase: "ready", modelId: "zipformer" }),
			start: async () => ({ sessionId: "speech-1" }),
			pushAudio: () => undefined,
			stop: async () => undefined,
			cancel: async () => undefined,
			onEvent: () => ({ dispose: () => undefined }),
		} as unknown as PluginSpeechApi);

		render(<FarsightCapsule />);
		fireEvent.click(screen.getByRole("button", { name: "capsule.micStart" }));
		await waitFor(() => expect(mocks.duplexOptions).not.toBeNull());

		mocks.duplexOptions?.onDelegate("打开设置");
		mocks.duplexOptions?.onYield();

		expect(mocks.queueClear).toHaveBeenCalled();
		expect(mocks.stopSpeaking).toHaveBeenCalled();
		expect(mocks.pauseForHuman).toHaveBeenCalled();
		expect(store.getState().events.some((event) => event.type === "service" && event.text === "capsule.duplexYielded")).toBe(true);
	});
});
