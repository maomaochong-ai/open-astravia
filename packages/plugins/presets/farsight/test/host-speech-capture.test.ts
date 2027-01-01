// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startHostSpeechCapture } from "../src/host-speech-capture";

class FakeScriptProcessor {
	onaudioprocess: ((event: { inputBuffer: { getChannelData: (channel: number) => Float32Array } }) => void) | null =
		null;
	connect = vi.fn();
	disconnect = vi.fn();
}

class FakeAudioContext {
	static last: FakeAudioContext | undefined;
	state = "running";
	sampleRate = 16_000;
	destination = {};
	processor = new FakeScriptProcessor();
	close = vi.fn(async () => undefined);
	createMediaStreamSource = vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn() }));
	createScriptProcessor = vi.fn(() => this.processor);
	createGain = vi.fn(() => ({ gain: { value: 0 }, connect: vi.fn(), disconnect: vi.fn() }));

	constructor() {
		FakeAudioContext.last = this;
	}
}

const trackStop = vi.fn();

beforeEach(() => {
	FakeAudioContext.last = undefined;
	trackStop.mockClear();
	vi.stubGlobal("AudioContext", FakeAudioContext);
	Object.defineProperty(navigator, "mediaDevices", {
		configurable: true,
		value: {
			getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: trackStop }] })),
		},
	});
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("startHostSpeechCapture", () => {
	it("streams resampled 16 kHz chunks and stops tracks on cleanup", async () => {
		const chunks: Float32Array[] = [];
		const capture = await startHostSpeechCapture((samples) => chunks.push(samples));
		const context = FakeAudioContext.last;
		expect(context).toBeDefined();
		expect(context?.processor.onaudioprocess).not.toBeNull();

		const speech = new Float32Array(4096);
		for (let index = 0; index < speech.length; index += 1) {
			speech[index] = Math.sin((index / 16_000) * 2 * Math.PI * 440) * 0.25;
		}
		for (let frame = 0; frame < 4; frame += 1) {
			context?.processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => speech } });
		}

		expect(chunks.length).toBeGreaterThanOrEqual(2);
		expect(chunks.every((chunk) => chunk.length === 1600)).toBe(true);
		expect(chunks.some((chunk) => Math.max(...chunk) > 0.1)).toBe(true);

		await capture.stop();
		expect(context?.processor.onaudioprocess).toBeNull();
		expect(context?.close).toHaveBeenCalledTimes(1);
		expect(trackStop).toHaveBeenCalledTimes(1);
	});
});
