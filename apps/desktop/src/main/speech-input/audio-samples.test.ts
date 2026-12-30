import { describe, expect, it } from "vitest";
import { normalizeAudioSamples } from "./audio-samples.js";

describe("normalizeAudioSamples", () => {
	it("keeps Float32Array payloads", () => {
		const samples = new Float32Array([0.25, -0.5]);
		expect(normalizeAudioSamples(samples)).toBe(samples);
	});

	it("converts byte views and ArrayBuffers into Float32Array", () => {
		const source = new Float32Array([0.25, -0.5, 0.75]);
		const bytes = new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
		expect(Array.from(normalizeAudioSamples(bytes) ?? [])).toEqual([0.25, -0.5, 0.75]);
		expect(Array.from(normalizeAudioSamples(source.buffer) ?? [])).toEqual([0.25, -0.5, 0.75]);
	});

	it("accepts number arrays and array-like objects from structured clone", () => {
		const fromArray = normalizeAudioSamples([0.1, 0.2]);
		expect(fromArray).not.toBeNull();
		expect(fromArray?.[0]).toBeCloseTo(0.1, 6);
		expect(fromArray?.[1]).toBeCloseTo(0.2, 6);
		const arrayLike = Object.assign({ length: 2 }, { 0: 0.5, 1: -0.25 });
		expect(Array.from(normalizeAudioSamples(arrayLike) ?? [])).toEqual([0.5, -0.25]);
	});

	it("rejects malformed payloads instead of forwarding garbage", () => {
		expect(normalizeAudioSamples(null)).toBeNull();
		expect(normalizeAudioSamples("audio")).toBeNull();
		expect(normalizeAudioSamples(new Uint8Array([1, 2, 3]))).toBeNull();
		expect(normalizeAudioSamples([0.1, "x"])).toBeNull();
		expect(normalizeAudioSamples({ length: 2, 0: 0.1 })).toBeNull();
	});
});
