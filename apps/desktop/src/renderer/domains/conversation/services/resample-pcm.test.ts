import { describe, expect, it } from "vitest";
import { CHUNK_SAMPLES, PcmResampler, rms, TARGET_SAMPLE_RATE } from "./resample-pcm.js";

/**
 * Windows 上语音输入「点了但一个字都不出」的根因在采样率：设备跑 44.1/48 kHz，而识别器
 * 只吃 16 kHz。这里锁住重采样的三个可观察性质——块长、总时长、幅度不变。
 */
describe("PcmResampler", () => {
	it("passes 16 kHz input through with the same block length", () => {
		const resampler = new PcmResampler(TARGET_SAMPLE_RATE);
		const input = new Float32Array(CHUNK_SAMPLES).fill(0.5);

		const blocks = resampler.push(input);

		expect(blocks).toHaveLength(1);
		expect(blocks[0]).toBeInstanceOf(Float32Array);
		expect(blocks[0].length).toBe(CHUNK_SAMPLES);
		expect(blocks[0][0]).toBeCloseTo(0.5, 5);
	});

	it("keeps 100 ms blocks when the device runs at 48 kHz", () => {
		const resampler = new PcmResampler(48_000);
		// 1 秒的 48 kHz 输入 = 48000 样本；16 kHz 应得到 10 块 × 1600。
		const blocks = resampler.push(new Float32Array(48_000).fill(0.25));

		expect(blocks.length).toBe(10);
		expect(blocks.every((block) => block.length === CHUNK_SAMPLES)).toBe(true);
		// 幅度不因插值而衰减：直流信号重采样后仍是同一直流。
		expect(blocks[0][800]).toBeCloseTo(0.25, 3);
	});

	it("carries phase across pushes so no input is dropped or doubled", () => {
		const resampler = new PcmResampler(44_100);
		const total = new Float32Array(44_100).fill(0.1);
		let produced = 0;
		for (let offset = 0; offset < total.length; offset += 1_600) {
			for (const block of resampler.push(total.subarray(offset, offset + 1_600))) produced += block.length;
		}

		// 44.1 kHz 1 秒 → 16 kHz 约 16000 样本（允许插值边界 ±1 块）。
		expect(produced).toBeGreaterThanOrEqual(15_000);
		expect(produced).toBeLessThanOrEqual(17_600);
	});

	it("flushes the tail instead of dropping the last half second", () => {
		const resampler = new PcmResampler(TARGET_SAMPLE_RATE);
		resampler.push(new Float32Array(800).fill(1));

		const tail = resampler.flush();

		expect(tail?.length).toBe(800);
		expect(resampler.flush()).toBeUndefined();
	});

	it("measures silence below the warning threshold and speech above it", () => {
		expect(rms(new Float32Array(CHUNK_SAMPLES))).toBe(0);
		expect(rms(new Float32Array(CHUNK_SAMPLES).fill(0.05))).toBeGreaterThan(0.0008);
	});
});
