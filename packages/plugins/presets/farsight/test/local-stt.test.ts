import { afterEach, describe, expect, it, vi } from "vitest";
import {
	cleanTranscript,
	encodeWav,
	LocalUtteranceCapture,
	type LocalRecorderEnv,
	SENSEVOICE_TRANSCRIBE_URL,
	transcribeLocally,
	WHISPER_TRANSCRIBE_URL,
} from "../src/local-stt";

interface FakeProcessor {
	onaudioprocess: ((event: { inputBuffer: { getChannelData(channel: number): Float32Array } }) => void) | null;
	connect(destination: unknown): void;
	disconnect(): void;
}

function createFakeEnv(): {
	env: LocalRecorderEnv;
	getProcessor: () => FakeProcessor | null;
	tracksStopped: () => number;
	closed: () => boolean;
} {
	let processor: FakeProcessor | null = null;
	let stopped = 0;
	let closed = false;
	const env: LocalRecorderEnv = {
		requestStream: async () => ({
			getTracks: () => [
				{
					stop: () => {
						stopped += 1;
					},
				},
			],
		}),
		createAudioContext: () => ({
			sampleRate: 16_000,
			destination: {},
			createMediaStreamSource: () => ({ connect: () => undefined, disconnect: () => undefined }),
			createScriptProcessor: () => {
				processor = {
					onaudioprocess: null,
					connect: () => undefined,
					disconnect: () => undefined,
				};
				return processor;
			},
			close: async () => {
				closed = true;
			},
		}),
	};
	return {
		env,
		getProcessor: () => processor,
		tracksStopped: () => stopped,
		closed: () => closed,
	};
}

afterEach(() => {
	vi.useRealTimers();
});

describe("cleanTranscript", () => {
	it("collapses whitespace and filters noise hallucinations while keeping stop", () => {
		expect(cleanTranscript("  打开   设置 ")).toBe("打开 设置");
		expect(cleanTranscript("谢谢观看")).toBe("");
		expect(cleanTranscript("嗯")).toBe("");
		expect(cleanTranscript("a")).toBe("");
		expect(cleanTranscript("停")).toBe("停");
		expect(cleanTranscript("Thank you!")).toBe("");
		expect(cleanTranscript("")).toBe("");
	});
});

describe("encodeWav", () => {
	it("writes a 16kHz mono PCM16 RIFF header and sample data", () => {
		const pcm = new Int16Array([0, 1024, -1024, 32767]);
		const wav = encodeWav(pcm);
		const view = new DataView(wav);
		expect(wav.byteLength).toBe(44 + pcm.length * 2);
		expect(String.fromCharCode(...new Uint8Array(wav, 0, 4))).toBe("RIFF");
		expect(String.fromCharCode(...new Uint8Array(wav, 8, 4))).toBe("WAVE");
		expect(view.getUint16(20, true)).toBe(1);
		expect(view.getUint16(22, true)).toBe(1);
		expect(view.getUint32(24, true)).toBe(16_000);
		expect(view.getUint16(34, true)).toBe(16);
		expect(view.getUint32(40, true)).toBe(pcm.length * 2);
		expect(view.getInt16(44, true)).toBe(0);
		expect(view.getInt16(46, true)).toBe(1024);
	});
});

describe("transcribeLocally", () => {
	it("prefers SenseVoice and cleans the returned transcript", async () => {
		const calls: Array<{ url: string; init?: RequestInit }> = [];
		const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
			calls.push({ url: String(url), init });
			return new Response(JSON.stringify({ text: "  打开 设置  " }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		}) as typeof fetch;
		const wav = encodeWav(new Int16Array(1600));
		const result = await transcribeLocally(wav, { fetchImpl });
		expect(result).toMatchObject({ text: "打开 设置", engine: "sensevoice" });
		expect(calls).toHaveLength(1);
		expect(calls[0]?.url).toBe(SENSEVOICE_TRANSCRIBE_URL);
		expect(calls[0]?.init?.headers).toMatchObject({ "content-type": "audio/wav" });
	});

	it("falls back to Whisper multipart when SenseVoice is unavailable", async () => {
		const calls: Array<{ url: string; init?: RequestInit }> = [];
		const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
			calls.push({ url: String(url), init });
			if (String(url) === SENSEVOICE_TRANSCRIBE_URL) return new Response("no", { status: 503 });
			return new Response(JSON.stringify({ text: "hello world" }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		}) as typeof fetch;
		const wav = encodeWav(new Int16Array(1600));
		const result = await transcribeLocally(wav, { fetchImpl });
		expect(result).toMatchObject({ text: "hello world", engine: "whisper" });
		expect(calls.map((call) => call.url)).toEqual([SENSEVOICE_TRANSCRIBE_URL, WHISPER_TRANSCRIBE_URL]);
		const body = calls[1]?.init?.body as FormData;
		expect(body).toBeInstanceOf(FormData);
		expect(body.get("model")).toBe("whisper-1");
		expect(body.get("file")).toBeInstanceOf(Blob);
	});

	it("returns null when no local engine answers", async () => {
		const failing = (async () => {
			throw new Error("connection refused");
		}) as unknown as typeof fetch;
		const wav = encodeWav(new Int16Array(1600));
		await expect(transcribeLocally(wav, { fetchImpl: failing })).resolves.toBeNull();
		await expect(transcribeLocally(new ArrayBuffer(10), { fetchImpl: failing })).resolves.toBeNull();
	});
});

describe("LocalUtteranceCapture", () => {
	it("detects end of speech, stops tracks and returns a WAV buffer", async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
		const fake = createFakeEnv();
		let silenceCalls = 0;
		const capture = new LocalUtteranceCapture({
			env: fake.env,
			silenceMs: 900,
			speechThreshold: 0.02,
			maxUtteranceMs: 5000,
			onSilence: () => {
				silenceCalls += 1;
			},
		});
		await capture.start();
		const processor = fake.getProcessor();
		expect(processor).not.toBeNull();
		const loud = new Float32Array(2000).fill(0.2);
		const quiet = new Float32Array(2000);
		processor?.onaudioprocess?.({ inputBuffer: { getChannelData: () => loud } });
		vi.advanceTimersByTime(100);
		processor?.onaudioprocess?.({ inputBuffer: { getChannelData: () => quiet } });
		expect(silenceCalls).toBe(0);

		vi.advanceTimersByTime(950);
		processor?.onaudioprocess?.({ inputBuffer: { getChannelData: () => quiet } });
		expect(silenceCalls).toBe(1);
		// 静音判定只触发一次，避免重复提交。
		processor?.onaudioprocess?.({ inputBuffer: { getChannelData: () => quiet } });
		expect(silenceCalls).toBe(1);

		const wav = await capture.stop();
		expect(wav).not.toBeNull();
		expect(fake.tracksStopped()).toBe(1);
		expect(fake.closed()).toBe(true);
		const view = new DataView(wav as ArrayBuffer);
		expect(view.getUint32(24, true)).toBe(16_000);
		expect(view.getUint32(40, true)).toBeGreaterThan(0);
	});

	it("returns null for too-short recordings and cancels cleanly", async () => {
		const fake = createFakeEnv();
		const capture = new LocalUtteranceCapture({ env: fake.env });
		await capture.start();
		const wav = await capture.stop();
		expect(wav).toBeNull();
		expect(fake.tracksStopped()).toBe(1);

		const second = createFakeEnv();
		const cancelled = new LocalUtteranceCapture({ env: second.env });
		await cancelled.start();
		cancelled.cancel();
		expect(second.tracksStopped()).toBe(1);
		expect(second.closed()).toBe(true);
	});
});
