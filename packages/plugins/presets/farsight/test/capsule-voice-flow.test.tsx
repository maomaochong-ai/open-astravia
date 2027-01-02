// @vitest-environment jsdom
import type { PluginSpeechApi, PluginSpeechEvent } from "@astravia-org/plugin-sdk";
import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
	createDelegateQueue: () => ({ enqueue: () => undefined, clear: () => undefined }),
	startAmphionLiveSession: async () => {
		throw new Error("connection refused");
	},
}));

vi.mock("../src/host-speech-capture", () => ({
	startHostSpeechCapture: async () => ({ stop: async () => undefined }),
}));

// 让 EOU 判定恒为「未说完」，验证待定文本的超时提交。
vi.mock("../src/eou", async () => {
	const actual = await vi.importActual<typeof import("../src/eou")>("../src/eou");
	return {
		...actual,
		decideTurnComplete: vi.fn(async () => false),
	};
});

vi.mock("../src/i18n", () => ({
	useFarsightTranslation: () => ({ locale: "zh", t: (key: string) => key }),
	translateFarsight: (key: string) => key,
}));

function setupSpeech() {
	let emit: (event: PluginSpeechEvent) => void = () => undefined;
	const speech = {
		getStatus: vi.fn(async () => ({ supported: true, phase: "ready" as const, modelId: "zipformer" })),
		start: vi.fn(async () => ({ sessionId: "speech-1" })),
		pushAudio: vi.fn(),
		stop: vi.fn(async () => undefined),
		cancel: vi.fn(async () => undefined),
		onEvent: vi.fn((handler: (event: PluginSpeechEvent) => void) => {
			emit = handler;
			return { dispose: () => undefined };
		}),
	};
	return { speech, emit: (event: PluginSpeechEvent) => emit(event) };
}

function setupRuntime(handleTranscript: ReturnType<typeof vi.fn>) {
	const store = new FarsightActivityStore();
	setFarsightActivityStore(store);
	setFarsightRuntime({
		store,
		companion: {
			isBusy: () => false,
			cancel: () => undefined,
			pauseForHuman: () => false,
			handleTranscript,
			getPermissionStatus: async () => null,
		} as unknown as FarsightCompanion,
	});
	return store;
}

beforeEach(() => {
	window.localStorage.clear();
	writeFarsightPrefs({
		collapsed: false,
		hidden: false,
		duplex: false,
		sttEngine: "stream",
		mode: "drive",
		ttsOn: false,
	});
});

afterEach(() => {
	cleanup();
	setHostSpeechInput(null);
	setFarsightRuntime(null);
	setFarsightActivityStore(null);
});

describe("FarsightCapsule streaming speech handling", () => {
	it("flushes pending transcript after a quiet period instead of waiting forever for another final", async () => {
		const handleTranscript = vi.fn(async () => null);
		setupRuntime(handleTranscript);
		const { speech, emit } = setupSpeech();
		setHostSpeechInput(speech as unknown as PluginSpeechApi);

		render(<FarsightCapsule />);
		fireEvent.click(screen.getByRole("button", { name: "capsule.micStart" }));
		await waitFor(() => expect(speech.start).toHaveBeenCalledTimes(1));

		act(() => emit({ type: "status", status: { supported: true, phase: "listening", modelId: "zipformer" } }));
		act(() => emit({ type: "final", sessionId: "speech-1", text: "打开设置然后" }));
		await act(async () => {
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(handleTranscript).not.toHaveBeenCalled();

		await waitFor(
			() => expect(handleTranscript).toHaveBeenCalledWith("打开设置然后", "stream"),
			{ timeout: 3500 },
		);
	});

	it("turns spoken replies off from the capsule and stops ongoing playback immediately", async () => {
		writeFarsightPrefs({ collapsed: false, hidden: false, duplex: false, sttEngine: "stream", mode: "drive", ttsOn: true });
		const stopSpeaking = vi.fn();
		const speak = vi.fn();
		const handleTranscript = vi.fn(async () => null);
		const store = new FarsightActivityStore();
		setFarsightActivityStore(store);
		setFarsightRuntime({
			store,
			speak,
			stopSpeaking,
			companion: {
				isBusy: () => false,
				cancel: () => undefined,
				pauseForHuman: () => false,
				handleTranscript,
				getPermissionStatus: async () => null,
			} as unknown as FarsightCompanion,
		});
		const { speech } = setupSpeech();
		setHostSpeechInput(speech as unknown as PluginSpeechApi);

		render(<FarsightCapsule />);
		const toggle = screen.getByRole("button", { name: "capsule.ttsTurnOff" });
		expect(toggle.getAttribute("aria-pressed")).toBe("true");
		fireEvent.click(toggle);
		expect(stopSpeaking).toHaveBeenCalledTimes(1);
		expect(window.localStorage.getItem("astravia.farsight.tts")).toBe("0");
		expect(screen.getByRole("button", { name: "capsule.ttsTurnOn" }).getAttribute("aria-pressed")).toBe("false");
		expect(store.getState().events.some((event) => event.type === "service" && event.text === "capsule.ttsOffNotice")).toBe(true);

		fireEvent.click(screen.getByRole("button", { name: "capsule.ttsTurnOn" }));
		expect(speak).toHaveBeenCalledWith("capsule.ttsEnabledSample");
		expect(window.localStorage.getItem("astravia.farsight.tts")).toBe("1");
		expect(screen.queryByText("capsule.ttsOffNotice")).toBeNull();
	});

	it("cancels the host speech session when the capsule unmounts", async () => {
		const handleTranscript = vi.fn(async () => null);
		setupRuntime(handleTranscript);
		const { speech } = setupSpeech();
		setHostSpeechInput(speech as unknown as PluginSpeechApi);

		const view = render(<FarsightCapsule />);
		fireEvent.click(screen.getByRole("button", { name: "capsule.micStart" }));
		await waitFor(() => expect(speech.start).toHaveBeenCalledTimes(1));

		view.unmount();
		await waitFor(() => expect(speech.cancel).toHaveBeenCalledWith("speech-1"));
	});
});
