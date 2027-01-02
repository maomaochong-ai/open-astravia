// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginSpeechApi, PluginSpeechEvent } from "@astravia-org/plugin-sdk";
import { FarsightActivityStore, setFarsightActivityStore } from "../src/activity-store";
import { FarsightCapsule } from "../src/capsule";
import type { FarsightCompanion } from "../src/companion";
import { writeFarsightPrefs } from "../src/preferences";
import { setFarsightRuntime } from "../src/runtime";
import { FARSIGHT_SUGGESTION_CATALOG } from "../src/suggestions";
import { setHostSpeechInput } from "../src/speech";

vi.mock("@astravia-org/plugin-sdk", async () => ({
	useTranslation: () => ({ locale: "zh", t: (key: string) => key }),
}));

vi.mock("../src/host-speech-capture", () => ({
	startHostSpeechCapture: async () => ({ stop: async () => undefined }),
}));

vi.mock("@astravia-org/ui", () => ({
	Button: ({ children, variant: _variant, size: _size, ...props }: { children?: ReactNode; variant?: string; size?: string; [key: string]: unknown }) => (
		<button {...props}>{children}</button>
	),
}));

vi.mock("@astravia-org/theme-ui/plugin-ui", () => ({
	SegmentedControl: ({ items, value, onChange }: { items: readonly { key: string; label: string }[]; value: string; onChange: (key: string) => void }) => (
		<div role="tablist">
			{items.map((item) => (
				<button key={item.key} type="button" aria-pressed={item.key === value} onClick={() => onChange(item.key)}>
					{item.label}
				</button>
			))}
		</div>
	),
	MotionSelect: ({ value, onValueChange, options, ...props }: { value: string; onValueChange: (value: string) => void; options: readonly { value: string; label: string }[]; [key: string]: unknown }) => (
		<select aria-label={String(props["aria-label"] ?? "")} value={value} onChange={(event) => onValueChange(event.target.value)}>
			{options.map((option) => (
				<option key={option.value} value={option.value}>{option.label}</option>
			))}
		</select>
	),
}));


function createSpeechApi(): {
	api: PluginSpeechApi;
	emit: (event: PluginSpeechEvent) => void;
} {
	const listeners: Array<(event: PluginSpeechEvent) => void> = [];
	const api: PluginSpeechApi = {
		getStatus: async () => ({ supported: true, phase: "ready", modelId: "zipformer" }),
		start: async () => ({ sessionId: "s1" }),
		pushAudio: () => {},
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

describe("FarsightCapsule browser speech", () => {
	it("starts browser recognition, shows partial text and forwards the final transcript", async () => {
		class FakeSpeechRecognition {
			static latest: FakeSpeechRecognition | null = null;
			lang = "";
			continuous = false;
			interimResults = false;
			onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null = null;
			onerror: ((event: { error?: string }) => void) | null = null;
			onend: (() => void) | null = null;
			start(): void {
				FakeSpeechRecognition.latest = this;
			}
			stop(): void {
				this.onend?.();
			}
			abort(): void {
				this.onend?.();
			}
		}
		const scope = globalThis as unknown as { webkitSpeechRecognition?: unknown };
		const previous = scope.webkitSpeechRecognition;
		scope.webkitSpeechRecognition = FakeSpeechRecognition;
		try {
			writeFarsightPrefs({ collapsed: false, hidden: false, sttEngine: "browser", mode: "drive", ttsOn: false });
			const store = new FarsightActivityStore();
			setFarsightActivityStore(store);
			const handleTranscript = vi.fn(async () => null);
			setFarsightRuntime({
				store,
				companion: {
					isBusy: () => false,
					cancel: () => undefined,
					handleTranscript,
				} as unknown as FarsightCompanion,
			});
			render(<FarsightCapsule />);
			fireEvent.click(screen.getByRole("button", { name: "capsule.micStart" }));
			await waitFor(() => expect(FakeSpeechRecognition.latest).not.toBeNull());
			const recognition = FakeSpeechRecognition.latest!;
			expect(recognition.interimResults).toBe(true);
			act(() => {
				const result = [Object.assign([{ transcript: "打开设置" }], { isFinal: false })];
				recognition.onresult?.({ results: result });
			});
			expect(store.getState().partial).toBe("打开设置");
			act(() => {
				const result = [Object.assign([{ transcript: "打开设置" }], { isFinal: true })];
				recognition.onresult?.({ results: result });
			});
			fireEvent.click(screen.getByRole("button", { name: "capsule.micStop" }));
			await waitFor(() => expect(handleTranscript).toHaveBeenCalledWith("打开设置", "browser"));
		} finally {
			if (previous === undefined) delete scope.webkitSpeechRecognition;
			else scope.webkitSpeechRecognition = previous;
		}
	});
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
		// 展开控制面板后按钮才可见（悬浮胶囊 + 抽屉结构）。
		fireEvent.click(screen.getByRole("button", { name: "capsule.more" }));
		const button = screen.getByRole("button", { name: "capsule.controlTarget" });
		fireEvent.click(button);
		expect(window.localStorage.getItem("astravia.farsight.control-target")).toBe("frontmost");
		fireEvent.click(button);
		expect(window.localStorage.getItem("astravia.farsight.control-target")).toBe("own-window");
	});

	it("keeps a single pure voice button while executing a text command without voice", () => {
		writeFarsightPrefs({ collapsed: false, hidden: false, sttEngine: "stream", mode: "drive", ttsOn: false });
		const store = new FarsightActivityStore();
		setFarsightActivityStore(store);
		setFarsightRuntime({
			store,
			companion: {
				isBusy: () => true,
				cancel: () => undefined,
				handleTranscript: async () => null,
			} as unknown as FarsightCompanion,
		});
		render(<FarsightCapsule />);
		const mic = screen.getByRole("button", { name: "capsule.micStart" });
		expect(mic.className).toContain("is-mic");
		expect(mic.className).not.toContain("is-stop");
		expect(mic.querySelector(".icon-\\[tabler--microphone\\]")).toBeTruthy();
		expect(document.querySelector("[data-farsight-stop-execution]")).toBeNull();
		// 麦克风、播报开关、更多菜单、隐藏共 4 个按钮。
		expect(document.querySelectorAll("[data-farsight-no-drag] button")).toHaveLength(4);
		expect(document.querySelector("[data-farsight-tts-toggle]")).not.toBeNull();
	});

	it("keeps suggestion cards mounted while a suggested command becomes busy", () => {
		writeFarsightPrefs({ collapsed: false, hidden: false, sttEngine: "stream", mode: "drive", ttsOn: false });
		const store = new FarsightActivityStore();
		setFarsightActivityStore(store);
		setFarsightRuntime({
			store,
			companion: {
				isBusy: () => true,
				cancel: () => undefined,
				handleTranscript: async () => null,
			} as unknown as FarsightCompanion,
		});
		render(<FarsightCapsule />);
		fireEvent.click(screen.getByRole("button", { name: "capsule.more" }));
		const suggestion = document.querySelector("[data-farsight-suggestion]") as HTMLButtonElement | null;
		expect(suggestion).toBeTruthy();
		expect(suggestion?.disabled).toBe(false);
		const stop = document.querySelector('[data-farsight-execute="stop"]') as HTMLButtonElement | null;
		expect(stop).toBeTruthy();
		expect(stop?.textContent?.trim()).toBe("");
		expect(stop?.getAttribute("aria-label")).toBe("capsule.stop");
		fireEvent.click(suggestion!);
		expect((screen.getByRole("textbox", { name: "capsule.inputPlaceholder" }) as HTMLInputElement).value).toBe(
			"capsule.suggestion.agentCodeFix",
		);
		act(() => {
			store.beginExecution({ goal: "执行中", mode: "drive", target: "own-window", steps: [] });
		});
		expect(document.querySelectorAll("[data-farsight-suggestion]").length).toBeGreaterThanOrEqual(4);
		const mic = screen.getByRole("button", { name: "capsule.micStart" });
		expect(mic.className).toContain("is-mic");
		expect(mic.className).not.toContain("is-stop");
		expect(mic.querySelector(".icon-\\[tabler--microphone\\]")).toBeTruthy();
		act(() => {
			store.clearActive();
		});
		expect(document.querySelectorAll("[data-farsight-suggestion]").length).toBeGreaterThanOrEqual(4);
	});

	it("speaks a confirmation reply when voice playback is enabled on the capsule", () => {
		writeFarsightPrefs({ collapsed: false, hidden: false, ttsOn: false });
		const store = new FarsightActivityStore();
		const speak = vi.fn();
		setFarsightActivityStore(store);
		setFarsightRuntime({
			store,
			speak,
			companion: {
				isBusy: () => false,
				cancel: () => undefined,
				handleTranscript: async () => null,
			} as unknown as FarsightCompanion,
		});
		render(<FarsightCapsule />);
		fireEvent.click(screen.getByRole("button", { name: "capsule.more" }));
		fireEvent.click(screen.getByRole("button", { name: "capsule.tts" }));
		expect(window.localStorage.getItem("astravia.farsight.tts")).toBe("1");
		expect(speak).toHaveBeenCalledWith("capsule.ttsEnabledSample");
	});

	it("renders the three operating modes as circular pills and switches on click", () => {
		writeFarsightPrefs({ collapsed: false, hidden: false, mode: "drive", ttsOn: false });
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
		render(<FarsightCapsule />);
		fireEvent.click(screen.getByRole("button", { name: "capsule.more" }));
		const pills = [...document.querySelectorAll<HTMLButtonElement>("[data-farsight-mode]")];
		expect(pills.map((pill) => pill.dataset.farsightMode)).toEqual(["drive", "guide", "dry-run"]);
		expect(pills.every((pill) => pill.className.includes("farsight-mode-pill") && pill.className.includes("rounded-full"))).toBe(true);
		expect(pills[0]?.getAttribute("aria-pressed")).toBe("true");
		fireEvent.click(pills[2]!);
		expect(window.localStorage.getItem("astravia.farsight.mode")).toBe("dry-run");
		expect(document.querySelector("[data-farsight-mode=\"dry-run\"]")?.getAttribute("aria-pressed")).toBe("true");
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

		fireEvent.click(screen.getByRole("button", { name: "capsule.actions" }));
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

	it("opens the activity panel from the capsule and shows live recognition only in the transcript card", async () => {
		writeFarsightPrefs({ collapsed: false, hidden: false, sttEngine: "stream", mode: "drive", ttsOn: false });
		const openActivityTab = vi.fn();
		const store = new FarsightActivityStore();
		setFarsightActivityStore(store);
		setFarsightRuntime({
			store,
			openActivityTab,
			companion: {
				isBusy: () => false,
				cancel: () => undefined,
				handleTranscript: async () => null,
			} as unknown as FarsightCompanion,
		});
		const speech = createSpeechApi();
		setHostSpeechInput(speech.api);
		render(<FarsightCapsule />);

		fireEvent.click(screen.getByRole("button", { name: "capsule.actions" }));
		fireEvent.click(screen.getByRole("button", { name: "capsule.openActivity" }));
		expect(openActivityTab).toHaveBeenCalledTimes(1);

		fireEvent.click(screen.getByRole("button", { name: "capsule.more" }));
		fireEvent.click(screen.getByRole("button", { name: "capsule.micStart" }));
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 0));
			speech.emit({ type: "partial", sessionId: "s1", text: "正在识别的内容" });
		});
		await waitFor(() => {
			expect(document.querySelector("[data-farsight-transcript]")?.textContent).toContain("正在识别的内容");
		});
		expect(document.querySelector(".farsight-pill")?.textContent).not.toContain("正在识别的内容");
	});

	it("renders suggestion cards in the drawer and sends the chosen suggestion as a command", async () => {
		const submitted: Array<{ text: string; source?: string }> = [];
		writeFarsightPrefs({ collapsed: false, hidden: false, sttEngine: "stream", mode: "drive", ttsOn: false });
		const store = new FarsightActivityStore();
		setFarsightActivityStore(store);
		setFarsightRuntime({
			store,
			companion: {
				isBusy: () => false,
				cancel: () => undefined,
				handleTranscript: async (text: string, source?: string) => {
					submitted.push({ text, source });
					return null;
				},
			} as unknown as FarsightCompanion,
		});
		setHostSpeechInput(createSpeechApi().api);
		render(<FarsightCapsule />);
		fireEvent.click(screen.getByRole("button", { name: "capsule.more" }));
		// 即便已有上一条转写，空闲时仍继续提供建议卡片，方便随时快速体验。
		act(() => {
			store.pushEvent({ type: "transcript", source: "local", text: "上一条指令" });
		});
		const suggestion = document.querySelector('[data-farsight-suggestion="agent-code-fix"]') as HTMLElement | null;
		expect(suggestion).toBeTruthy();
		expect(document.querySelectorAll("[data-farsight-suggestion]").length).toBeGreaterThanOrEqual(4);
		fireEvent.click(suggestion!);
		const input = screen.getByRole("textbox", { name: "capsule.inputPlaceholder" }) as HTMLInputElement;
		expect(input.value).toBe("capsule.suggestion.agentCodeFix");
		// 点击建议卡只回填输入框供编辑，不自动提交；用户确认后再执行。
		expect(submitted).toEqual([]);
		const execute = screen.getByRole("button", { name: "capsule.submit" });
		fireEvent.click(execute);
		await waitFor(() =>
			expect(submitted).toEqual([{ text: "capsule.suggestion.agentCodeFix", source: "text" }]),
		);
		expect(execute.textContent?.trim()).toBe("");
	});

	it("switches the single execute button to a pure icon stop button and cancels without blocking", async () => {
		writeFarsightPrefs({ collapsed: false, hidden: false, sttEngine: "stream", mode: "drive", ttsOn: false });
		const store = new FarsightActivityStore();
		setFarsightActivityStore(store);
		let resolveRun: (() => void) | undefined;
		const handleTranscript = vi.fn(
			() =>
				new Promise<void>((resolve) => {
					resolveRun = resolve;
				}),
		);
		const cancel = vi.fn(() => resolveRun?.());
		setFarsightRuntime({
			store,
			companion: { isBusy: () => Boolean(store.getState().active), cancel, handleTranscript } as unknown as FarsightCompanion,
		});
		setHostSpeechInput(createSpeechApi().api);
		render(<FarsightCapsule />);
		fireEvent.click(screen.getByRole("button", { name: "capsule.more" }));
		const input = screen.getByRole("textbox", { name: "capsule.inputPlaceholder" }) as HTMLInputElement;
		fireEvent.change(input, { target: { value: "执行一个任务" } });
		fireEvent.click(screen.getByRole("button", { name: "capsule.submit" }));
		expect(handleTranscript).toHaveBeenCalledWith("执行一个任务", "text", {});
		expect(input.value).toBe("");
		act(() => {
			store.beginExecution({ goal: "执行一个任务", mode: "drive", target: "own-window", steps: [] });
		});
		const stop = screen.getByRole("button", { name: "capsule.stop" });
		expect(stop.textContent?.trim()).toBe("");
		expect(stop.querySelector(".icon-\\[tabler--player-stop-filled\\]")).toBeTruthy();
		fireEvent.click(stop);
		expect(cancel).toHaveBeenCalledTimes(1);
		await act(async () => {
			await Promise.resolve();
		});
	});

	it("keeps the command execute button independent from voice listening and voice runs", async () => {
		writeFarsightPrefs({ collapsed: false, hidden: false, sttEngine: "stream", mode: "drive", ttsOn: false });
		const store = new FarsightActivityStore();
		setFarsightActivityStore(store);
		setFarsightRuntime({
			store,
			companion: { isBusy: () => Boolean(store.getState().active), cancel: () => undefined, handleTranscript: async () => null } as unknown as FarsightCompanion,
		});
		render(<FarsightCapsule />);
		fireEvent.click(screen.getByRole("button", { name: "capsule.more" }));
		act(() => {
			store.beginExecution({ goal: "语音任务", source: "voice", mode: "drive", target: "own-window", steps: [] });
		});
		expect(document.querySelector("[data-farsight-execute]")?.getAttribute("data-farsight-execute")).toBe("send");
		expect(screen.getByRole("button", { name: "capsule.submit" })).toBeTruthy();
		act(() => store.clearActive());
		act(() => {
			store.beginExecution({ goal: "文字任务", source: "text", mode: "drive", target: "own-window", steps: [] });
		});
		expect(document.querySelector("[data-farsight-execute]")?.getAttribute("data-farsight-execute")).toBe("stop");
		expect(screen.getByRole("button", { name: "capsule.stop" })).toBeTruthy();
		act(() => store.clearActive());
	});

	it("cancels a pending speech startup instead of staying stuck in loading", async () => {
		writeFarsightPrefs({ collapsed: false, hidden: false, sttEngine: "stream", mode: "drive", ttsOn: false });
		const store = new FarsightActivityStore();
		setFarsightActivityStore(store);
		setFarsightRuntime({
			store,
			companion: { isBusy: () => false, cancel: () => undefined, handleTranscript: async () => null } as unknown as FarsightCompanion,
		});
		const speech = createSpeechApi();
		let resolveStart: ((value: { sessionId: string }) => void) | undefined;
		speech.api.start = () =>
			new Promise((resolve) => {
				resolveStart = resolve;
			});
		const cancel = vi.fn(async () => undefined);
		speech.api.cancel = cancel;
		setHostSpeechInput(speech.api);
		render(<FarsightCapsule />);
		fireEvent.click(screen.getByRole("button", { name: "capsule.more" }));
		fireEvent.click(screen.getByRole("button", { name: "capsule.micStart" }));
		const cancelBtn = await screen.findByRole("button", { name: "capsule.micCancelStarting" });
		fireEvent.click(cancelBtn);
		act(() => resolveStart?.({ sessionId: "s-cancel" }));
		await waitFor(() => expect(cancel).toHaveBeenCalledWith("s-cancel"));
		expect(await screen.findByRole("button", { name: "capsule.micStart" })).toBeTruthy();
		expect(store.getState().listening).toBe(false);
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

		const saved = JSON.parse(window.localStorage.getItem("astravia.farsight.orb-position.v2") ?? "null") as {
			x: number;
			y: number;
		} | null;
		expect(saved).not.toBeNull();
		expect(saved?.x).toBeLessThanOrEqual(window.innerWidth);
		expect(saved?.y).toBeLessThanOrEqual(window.innerHeight);
		expect(saved?.x).toBeGreaterThanOrEqual(0);
		expect(saved?.y).toBeGreaterThanOrEqual(0);
	});

	it("cleans up drag listeners when the window loses focus before pointerup", () => {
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
		const root = container.querySelector("[data-farsight-capsule]") as HTMLElement;
		const pill = container.querySelector(".farsight-pill") as Element;
		act(() => {
			pill.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 0, clientY: 0 }));
			window.dispatchEvent(new MouseEvent("pointermove", { clientX: 100, clientY: 100 }));
		});
		expect(root.style.left).toBe("100px");

		act(() => {
			window.dispatchEvent(new Event("blur"));
			window.dispatchEvent(new MouseEvent("pointermove", { clientX: 500, clientY: 500 }));
		});

		expect(root.style.left).toBe("100px");
		expect(root.style.top).toBe("100px");
	});

	it("restores a previously off-screen orb inside the viewport", () => {
		window.localStorage.setItem("astravia.farsight.orb-position.v2", JSON.stringify({ x: 99999, y: 99999 }));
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
		expect(root?.className).toContain("no-drag");
		const left = Number.parseFloat(root?.style.left ?? "0");
		const top = Number.parseFloat(root?.style.top ?? "0");
		expect(left).toBeLessThan(window.innerWidth);
		expect(top).toBeLessThan(window.innerHeight);
		expect(root?.style.transform ?? "").not.toContain("99999");
	});

	it("ignores the legacy translate-based position so upgraded orb does not stick to the top-left", () => {
		window.localStorage.setItem("astravia.farsight.orb-position", JSON.stringify({ x: 0, y: 0 }));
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
		expect(root?.style.left).toBe("");
		expect(root?.style.top).toBe("");
		expect(root?.className).toContain("right-5");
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
		writeFarsightPrefs({ sttEngine: "stream", mode: "drive", ttsOn: false, collapsed: false, hidden: false });
		const speech = createSpeechApi();
		setHostSpeechInput(speech.api);
		render(<FarsightCapsule />);
		fireEvent.click(screen.getByRole("button", { name: "capsule.micStart" }));
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 0));
		});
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
	it("drops queued incremental clauses when the user stops listening mid-execution", async () => {
		const calls: string[] = [];
		let releaseFirst: (() => void) | undefined;
		const store = new FarsightActivityStore();
		setFarsightActivityStore(store);
		setFarsightRuntime({
			store,
			companion: {
				isBusy: () => false,
				cancel: () => undefined,
				handleTranscript: async (text: string) => {
					calls.push(text);
					if (calls.length === 1) {
						await new Promise<void>((resolve) => {
							releaseFirst = resolve;
						});
					}
					return null;
				},
			} as unknown as FarsightCompanion,
		});
		writeFarsightPrefs({ sttEngine: "stream", mode: "drive", ttsOn: false, collapsed: false, hidden: false });
		const speech = createSpeechApi();
		setHostSpeechInput(speech.api);
		render(<FarsightCapsule />);
		fireEvent.click(screen.getByRole("button", { name: "capsule.micStart" }));
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 0));
		});
		await act(async () => {
			speech.emit({ type: "partial", sessionId: "s1", text: "打开设置，然后发送消息。" });
		});
		await waitFor(() => expect(calls).toEqual(["打开设置，"]));

		fireEvent.click(screen.getByRole("button", { name: "capsule.micStop" }));
		await act(async () => {
			releaseFirst?.();
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(calls).toEqual(["打开设置，"]);
	});

	it("keeps unfinished text across endpoint resets and merges the next segment before executing", async () => {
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
		writeFarsightPrefs({ sttEngine: "stream", mode: "drive", ttsOn: false, collapsed: false, hidden: false });
		const speech = createSpeechApi();
		setHostSpeechInput(speech.api);
		render(<FarsightCapsule />);
		fireEvent.click(screen.getByRole("button", { name: "capsule.micStart" }));
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 0));
		});
		await act(async () => {
			speech.emit({ type: "partial", sessionId: "s1", text: "打开记事本然后" });
		});
		await act(async () => {
			speech.emit({ type: "final", sessionId: "s1", text: "打开记事本然后" });
		});
		await waitFor(() => expect(store.getState().partial).toBe("打开记事本然后"));
		expect(calls).toEqual([]);

		await act(async () => {
			speech.emit({ type: "partial", sessionId: "s1", text: "打开设置" });
		});
		await waitFor(() => expect(store.getState().partial).toBe("打开记事本然后打开设置"));

		await act(async () => {
			speech.emit({ type: "final", sessionId: "s1", text: "打开设置。" });
		});
		await waitFor(() => {
			expect(calls).toEqual([{ text: "打开记事本然后打开设置。", source: "stream" }]);
		});
		expect(store.getState().partial).toBe("");
	});

	it("submits the visible unfinished transcript when the user stops listening manually", async () => {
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
		writeFarsightPrefs({ sttEngine: "stream", mode: "drive", ttsOn: false, collapsed: false, hidden: false });
		const speech = createSpeechApi();
		setHostSpeechInput(speech.api);
		render(<FarsightCapsule />);
		fireEvent.click(screen.getByRole("button", { name: "capsule.micStart" }));
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 0));
		});
		await act(async () => {
			speech.emit({ type: "partial", sessionId: "s1", text: "打开记事本然后" });
		});
		fireEvent.click(screen.getByRole("button", { name: "capsule.micStop" }));
		await waitFor(() => expect(calls).toEqual([{ text: "打开记事本然后", source: "stream" }]));
	});

	it("evenly distributes toggle chips and suggestion cards in two columns without orphan cells", () => {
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
		const random = vi.spyOn(Math, "random").mockReturnValue(0);
		render(<FarsightCapsule />);
		fireEvent.click(screen.getByRole("button", { name: "capsule.more" }));
		const screenControl = screen.getByRole("button", { name: "capsule.screenControl" });
		expect(screenControl.parentElement?.style.gridTemplateColumns).toBe("repeat(2, minmax(0, 1fr))");
		const parent = document.querySelector("[data-farsight-suggestions] > div.grid") as HTMLElement | null;
		expect(parent?.style.gridTemplateColumns).toBe("repeat(2, minmax(0, 1fr))");
		for (const button of Array.from(document.querySelectorAll("[data-farsight-suggestion]"))) {
			expect((button as HTMLElement).style.gridColumn).toBe("");
		}
		random.mockRestore();
	});

	it("refreshes the suggestion deck with a new random batch without orphan cells", async () => {
		writeFarsightPrefs({ collapsed: false, hidden: false });
		const store = new FarsightActivityStore();
		const handleTranscript = vi.fn(async () => null);
		setFarsightActivityStore(store);
		setFarsightRuntime({
			store,
			companion: {
				isBusy: () => false,
				cancel: () => undefined,
				handleTranscript,
			} as unknown as FarsightCompanion,
		});
		const random = vi.spyOn(Math, "random").mockReturnValue(0.25);
		render(<FarsightCapsule />);
		fireEvent.click(screen.getByRole("button", { name: "capsule.more" }));
		const initial = Array.from(document.querySelectorAll("[data-farsight-suggestion]")).map((el) =>
			el.getAttribute("data-farsight-suggestion"),
		);
		fireEvent.click(screen.getByRole("button", { name: "capsule.refreshSuggestions" }));
		const refreshed = Array.from(document.querySelectorAll("[data-farsight-suggestion]")).map((el) =>
			el.getAttribute("data-farsight-suggestion"),
		);
		expect(refreshed).toHaveLength(6);
		expect(new Set(refreshed).size).toBe(6);
		expect(refreshed.some((id) => initial.includes(id))).toBe(false);
		const grid = document.querySelector("[data-farsight-suggestions] > div.grid") as HTMLElement | null;
		expect(grid?.style.gridTemplateColumns).toBe("repeat(2, minmax(0, 1fr))");
		for (const button of Array.from(document.querySelectorAll("[data-farsight-suggestion]"))) {
			expect((button as HTMLElement).style.gridColumn).toBe("");
		}
		const firstRefreshed = document.querySelector(
			`[data-farsight-suggestion="${refreshed[0]}"]`,
		) as HTMLButtonElement | null;
		expect(firstRefreshed).not.toBeNull();
		fireEvent.click(firstRefreshed!);
		const expectedLabelKey =
			FARSIGHT_SUGGESTION_CATALOG.find((item) => item.id === refreshed[0])?.labelKey ?? "";
		const input = screen.getByRole("textbox", { name: "capsule.inputPlaceholder" }) as HTMLInputElement;
		expect(input.value).toBe(expectedLabelKey);
		expect(handleTranscript).not.toHaveBeenCalled();
		fireEvent.click(screen.getByRole("button", { name: "capsule.submit" }));
		await waitFor(() => {
			expect(handleTranscript).toHaveBeenCalledWith(expectedLabelKey, "text", {
				submissionKind: "suggestion",
			});
		});
		random.mockRestore();
	});

	it("refreshes suggestion cards through the model with current cards and seen history", async () => {
		writeFarsightPrefs({ collapsed: false, hidden: false });
		const store = new FarsightActivityStore();
		const handleTranscript = vi.fn(async () => null);
		const generateSuggestions = vi.fn(async () => [
			{
				id: "ai-open-1",
				labelKey: "",
				label: "打开终端并查看当前目录",
				icon: "icon-[tabler--terminal-2]",
			},
			{
				id: "ai-browser-2",
				labelKey: "",
				label: "用内置浏览器搜索今天的热点新闻",
				icon: "icon-[tabler--world]",
			},
		]);
		setFarsightActivityStore(store);
		setFarsightRuntime({
			store,
			companion: {
				isBusy: () => false,
				cancel: () => undefined,
				handleTranscript,
				generateSuggestions,
			} as unknown as FarsightCompanion,
		});
		render(<FarsightCapsule />);
		fireEvent.click(screen.getByRole("button", { name: "capsule.more" }));
		const refresh = screen.getByRole("button", { name: "capsule.refreshSuggestions" });
		fireEvent.click(refresh);
		await waitFor(() => {
			expect(document.querySelector('[data-farsight-suggestion="ai-open-1"]')).not.toBeNull();
		});
		expect(generateSuggestions).toHaveBeenCalledWith(
			expect.objectContaining({
				current: expect.arrayContaining(["capsule.suggestion.agentCodeFix"]),
				count: 6,
			}),
		);
		expect(screen.getByText("打开终端并查看当前目录")).toBeTruthy();
		fireEvent.click(document.querySelector('[data-farsight-suggestion="ai-open-1"]')!);
		const input = screen.getByRole("textbox", { name: "capsule.inputPlaceholder" }) as HTMLInputElement;
		expect(input.value).toBe("打开终端并查看当前目录");
		expect(handleTranscript).not.toHaveBeenCalled();
		fireEvent.click(screen.getByRole("button", { name: "capsule.submit" }));
		await waitFor(() => {
			expect(handleTranscript).toHaveBeenCalledWith("打开终端并查看当前目录", "text", {
				submissionKind: "suggestion",
			});
		});
	});

	it("falls back to the scenario catalog when model suggestion generation fails", async () => {
		writeFarsightPrefs({ collapsed: false, hidden: false });
		const store = new FarsightActivityStore();
		setFarsightActivityStore(store);
		setFarsightRuntime({
			store,
			companion: {
				isBusy: () => false,
				cancel: () => undefined,
				handleTranscript: async () => null,
				generateSuggestions: async () => {
					throw new Error("offline");
				},
			} as unknown as FarsightCompanion,
		});
		const random = vi.spyOn(Math, "random").mockReturnValue(0.5);
		render(<FarsightCapsule />);
		fireEvent.click(screen.getByRole("button", { name: "capsule.more" }));
		const before = Array.from(document.querySelectorAll("[data-farsight-suggestion]")).map((el) =>
			el.getAttribute("data-farsight-suggestion"),
		);
		fireEvent.click(screen.getByRole("button", { name: "capsule.refreshSuggestions" }));
		await waitFor(() => {
			const after = Array.from(document.querySelectorAll("[data-farsight-suggestion]")).map((el) =>
				el.getAttribute("data-farsight-suggestion"),
			);
			expect(after.some((id) => id && !before.includes(id))).toBe(true);
		});
		random.mockRestore();
	});

	it("shows pending dry-run steps on the capsule and resolves confirm or skip", async () => {
		writeFarsightPrefs({ collapsed: false, hidden: false, mode: "dry-run" });
		const store = new FarsightActivityStore();
		const resolveConfirm = vi.fn(async () => null);
		setFarsightActivityStore(store);
		setFarsightRuntime({
			store,
			companion: {
				isBusy: () => true,
				cancel: () => undefined,
				handleTranscript: async () => null,
				resolveConfirm,
			} as unknown as FarsightCompanion,
		});
		render(<FarsightCapsule />);
		act(() => {
			store.beginExecution({
				goal: "点击设置",
				mode: "dry-run",
				target: "own-window",
				steps: [{ id: "step-confirm", text: "点击「设置」", target: "#1", status: "confirm", round: 1 }],
			});
		});
		expect(document.querySelector('[data-farsight-confirm="step-confirm"]')).not.toBeNull();
		fireEvent.click(document.querySelector('[data-farsight-confirm-accept="step-confirm"]')!);
		expect(resolveConfirm).toHaveBeenCalledWith("step-confirm", true);
		fireEvent.click(document.querySelector('[data-farsight-confirm-skip="step-confirm"]')!);
		expect(resolveConfirm).toHaveBeenCalledWith("step-confirm", false);
	});
});

describe("FarsightCapsule listening state and transcript copy", () => {
	it("keeps the activity store listening flag in sync and copies recognized text", async () => {
		writeFarsightPrefs({ sttEngine: "stream", mode: "drive", ttsOn: false, collapsed: false, hidden: false });
		const speech = createSpeechApi();
		setHostSpeechInput(speech.api);
		const store = new FarsightActivityStore();
		setFarsightActivityStore(store);
		const writeText = vi.fn(async () => undefined);
		Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
		setFarsightRuntime({
			store,
			companion: {
				isBusy: () => false,
				cancel: () => undefined,
				handleTranscript: async () => null,
				getPermissionStatus: async () => ({
					supported: true,
					microphone: true,
					accessibility: true,
					screenRecording: true,
				}),
			} as unknown as FarsightCompanion,
		});
		render(<FarsightCapsule />);
		fireEvent.click(screen.getByRole("button", { name: "capsule.more" }));
		fireEvent.click(screen.getByRole("button", { name: "capsule.micStart" }));
		await waitFor(() => expect(store.getState().listening).toBe(true));
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 0));
			speech.emit({ type: "partial", sessionId: "s1", text: "写一段放烟花的代码" });
		});
		await waitFor(() => {
			expect(document.querySelector("[data-farsight-transcript]")?.textContent).toContain("写一段放烟花的代码");
		});
		const copy = document.querySelector<HTMLButtonElement>("[data-farsight-copy-transcript]");
		expect(copy).not.toBeNull();
		await act(async () => {
			fireEvent.click(copy!);
			await Promise.resolve();
		});
		expect(writeText).toHaveBeenCalledWith("写一段放烟花的代码");
		fireEvent.click(screen.getByRole("button", { name: "capsule.micStop" }));
		await waitFor(() => expect(store.getState().listening).toBe(false));
	});
});

vi.mock("../src/i18n", () => ({
	useFarsightTranslation: () => ({ locale: "zh", t: (key: string) => key }),
	translateFarsight: (key: string) => key,
}));
