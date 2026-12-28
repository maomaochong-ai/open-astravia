import { describe, expect, it } from "vitest";
import { createDelegateQueue, isLoopbackWsUrl, resampleFloatToInt16, resampleToInt16 } from "../src/duplex-client";

describe("AmphionLive duplex utilities", () => {
	it("accepts only loopback websocket endpoints", () => {
		expect(isLoopbackWsUrl("ws://127.0.0.1:8769/ws/amphionlive")).toBe(true);
		expect(isLoopbackWsUrl("ws://localhost:8769/ws")).toBe(true);
		expect(isLoopbackWsUrl("wss://example.com/ws")).toBe(false);
		expect(isLoopbackWsUrl("http://127.0.0.1:8769")).toBe(false);
		expect(isLoopbackWsUrl("not a url")).toBe(false);
	});

	it("resamples 48kHz audio into 16kHz PCM16", () => {
		const input = new Float32Array(4800).fill(0.5);
		const out = resampleFloatToInt16(input, 48_000);
		expect(out.length).toBe(1600);
		expect(out[0]).toBeGreaterThan(16000);
		expect(resampleFloatToInt16(new Float32Array(0), 16_000).length).toBe(0);
		expect(resampleToInt16([new Float32Array(320), new Float32Array(320)], 16_000).length).toBe(640);
	});

	it("serializes delegated commands and keeps running after one failure", async () => {
		const seen: string[] = [];
		const queue = createDelegateQueue(async (text) => {
			seen.push(text);
			if (text === "bad") throw new Error("boom");
			await Promise.resolve();
		});
		queue.enqueue("   ");
		queue.enqueue("first");
		queue.enqueue("bad");
		queue.enqueue("second");
		await new Promise((resolve) => setTimeout(resolve, 10));
		expect(seen).toEqual(["first", "bad", "second"]);
	});
});
