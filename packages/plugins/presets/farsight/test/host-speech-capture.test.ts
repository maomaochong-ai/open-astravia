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

		const block = new Float32Array(4096).fill(0.25);
		context?.processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => block } });

		expect(chunks).toHaveLength(2);
		expect(chunks.every((chunk) => chunk.length === 1600)).toBe(true);
		expect(chunks[0]?.[0]).toBeCloseTo(0.25);
		expect(chunks[1]?.[0]).toBeCloseTo(0.25);

		await capture.stop();
		expect(context?.processor.onaudioprocess).toBeNull();
		expect(context?.close).toHaveBeenCalledTimes(1);
		expect(trackStop).toHaveBeenCalledTimes(1);
	});
});
