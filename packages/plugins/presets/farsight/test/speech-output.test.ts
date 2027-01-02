// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cancelWithSystemVoice, prepareSpeechText, speakWithSystemVoice } from "../src/speech-output";

interface FakeSynthesis {
	speaking: boolean;
	pending: boolean;
	paused: boolean;
	getVoices: () => SpeechSynthesisVoice[];
	cancel: ReturnType<typeof vi.fn>;
	resume: ReturnType<typeof vi.fn>;
	speak: ReturnType<typeof vi.fn>;
	addEventListener: ReturnType<typeof vi.fn>;
	removeEventListener: ReturnType<typeof vi.fn>;
}

function fakeSynthesis(voices: SpeechSynthesisVoice[] = []): FakeSynthesis {
	return {
		speaking: false,
		pending: false,
		paused: false,
		getVoices: () => voices,
		cancel: vi.fn(),
		resume: vi.fn(),
		speak: vi.fn(),
		addEventListener: vi.fn(),
		removeEventListener: vi.fn(),
	};
}

function voice(lang: string, name = lang): SpeechSynthesisVoice {
	return { lang, name, default: false, localService: true, voiceURI: name } as SpeechSynthesisVoice;
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe("prepareSpeechText", () => {
	it("strips markdown syntax and truncates long replies", () => {
		expect(prepareSpeechText("# 标题\n\n**完成** `code` [链接](https://example.com)")).toBe("标题 完成 code 链接");
		const long = prepareSpeechText("字".repeat(500));
		expect(long.length).toBeLessThanOrEqual(361);
		expect(long.endsWith("…")).toBe(true);
	});
});

describe("speakWithSystemVoice", () => {
	it("speaks through the matching system voice and keeps the utterance alive", () => {
		const synthesis = fakeSynthesis([voice("en-US"), voice("zh-CN", "Microsoft Huihui")]);
		class FakeUtterance {
			text: string;
			lang = "";
			voice: SpeechSynthesisVoice | null = null;
			rate = 1;
			pitch = 1;
			volume = 1;
			onend: (() => void) | null = null;
			onerror: (() => void) | null = null;
			constructor(text: string) {
				this.text = text;
			}
		}
		vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
		speakWithSystemVoice("你好，世界", synthesis as unknown as SpeechSynthesis);
		expect(synthesis.speak).toHaveBeenCalledTimes(1);
		const spoken = synthesis.speak.mock.calls[0]?.[0] as FakeUtterance;
		expect(spoken).toBeInstanceOf(FakeUtterance);
		expect(spoken.text).toBe("你好，世界");
		expect(spoken.lang).toBe("zh-CN");
		expect(spoken.voice?.name).toBe("Microsoft Huihui");
	});

	it("cancels current speech and schedules the next utterance after a tick", () => {
		vi.useFakeTimers();
		const synthesis = fakeSynthesis([voice("zh-CN", "Microsoft Huihui")]);
		synthesis.speaking = true;
		class FakeUtterance {
			lang = "";
			voice: SpeechSynthesisVoice | null = null;
			rate = 1;
			pitch = 1;
			volume = 1;
			onend: (() => void) | null = null;
			onerror: (() => void) | null = null;
			constructor(public text: string) {}
		}
		vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
		speakWithSystemVoice("新的播报", synthesis as unknown as SpeechSynthesis);
		expect(synthesis.cancel).toHaveBeenCalledTimes(1);
		expect(synthesis.speak).not.toHaveBeenCalled();
		vi.advanceTimersByTime(60);
		expect(synthesis.speak).toHaveBeenCalledTimes(1);
		expect((synthesis.speak.mock.calls[0]?.[0] as FakeUtterance).text).toBe("新的播报");
		vi.useRealTimers();
	});

	it("cancels scheduled and active system speech immediately when muted", () => {
		vi.useFakeTimers();
		const synthesis = fakeSynthesis([voice("zh-CN", "Microsoft Huihui")]);
		synthesis.speaking = true;
		class FakeUtterance {
			lang = "";
			voice: SpeechSynthesisVoice | null = null;
			rate = 1;
			pitch = 1;
			volume = 1;
			onend: (() => void) | null = null;
			onerror: (() => void) | null = null;
			constructor(public text: string) {}
		}
		vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
		vi.spyOn(window, "clearTimeout");
		speakWithSystemVoice("稍后播放", synthesis as unknown as SpeechSynthesis);
		expect(synthesis.cancel).toHaveBeenCalledTimes(1);
		synthesis.cancel.mockClear();
		cancelWithSystemVoice(synthesis as unknown as SpeechSynthesis);
		expect(synthesis.cancel).toHaveBeenCalledTimes(1);
		vi.advanceTimersByTime(100);
		expect(synthesis.speak).not.toHaveBeenCalled();
		vi.useRealTimers();
	});

	it("does not speak after cancellation while waiting for voiceschanged", () => {
		vi.useFakeTimers();
		const synthesis = fakeSynthesis([]);
		class FakeUtterance {
			lang = "";
			voice: SpeechSynthesisVoice | null = null;
			rate = 1;
			pitch = 1;
			volume = 1;
			onend: (() => void) | null = null;
			onerror: (() => void) | null = null;
			constructor(public text: string) {}
		}
		vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
		let listener: (() => void) | undefined;
		synthesis.addEventListener.mockImplementation((_event: string, handler: () => void) => {
			listener = handler;
		});
		synthesis.removeEventListener.mockImplementation((_event: string, handler: () => void) => {
			if (listener === handler) listener = undefined;
		});
		speakWithSystemVoice("hello", synthesis as unknown as SpeechSynthesis);
		const registered = listener;
		cancelWithSystemVoice(synthesis as unknown as SpeechSynthesis);
		expect(synthesis.removeEventListener).toHaveBeenCalledWith("voiceschanged", registered);
		synthesis.getVoices = () => [voice("en-US")];
		listener?.();
		vi.advanceTimersByTime(2000);
		expect(synthesis.speak).not.toHaveBeenCalled();
		vi.useRealTimers();
	});

	it("waits for voiceschanged when the system voice list is still empty", () => {
		vi.useFakeTimers();
		const synthesis = fakeSynthesis([]);
		class FakeUtterance {
			lang = "";
			voice: SpeechSynthesisVoice | null = null;
			rate = 1;
			pitch = 1;
			volume = 1;
			onend: (() => void) | null = null;
			onerror: (() => void) | null = null;
			constructor(public text: string) {}
		}
		vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
		let listener: (() => void) | undefined;
		synthesis.addEventListener.mockImplementation((_event: string, handler: () => void) => {
			listener = handler;
		});
		speakWithSystemVoice("hello", synthesis as unknown as SpeechSynthesis);
		expect(synthesis.speak).not.toHaveBeenCalled();
		synthesis.getVoices = () => [voice("en-US")];
		listener?.();
		expect(synthesis.speak).toHaveBeenCalledTimes(1);
		const spoken = synthesis.speak.mock.calls[0]?.[0] as FakeUtterance;
		expect(spoken.voice?.lang).toBe("en-US");
		vi.useRealTimers();
	});
});
