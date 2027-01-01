import { describe, expect, it } from "vitest";
import { computeRms, SpeechNoiseGate } from "../src/audio-enhance";

function tone(frequency: number, amplitude: number, length = 1600, sampleRate = 16_000): Float32Array {
	const frame = new Float32Array(length);
	for (let index = 0; index < length; index += 1) {
		frame[index] = Math.sin((index / sampleRate) * 2 * Math.PI * frequency) * amplitude;
	}
	return frame;
}

function energy(frames: Float32Array[]): number {
	let total = 0;
	for (const frame of frames) total += computeRms(frame);
	return total;
}

describe("SpeechNoiseGate", () => {
	it("suppresses steady low-frequency ambient noise after calibration", () => {
		const gate = new SpeechNoiseGate({ sampleRate: 16_000, highPassHz: 90 });
		const hum = tone(50, 0.02);
		for (let index = 0; index < 3; index += 1) gate.process(hum);
		const afterCalibration: Float32Array[] = [];
		for (let index = 0; index < 6; index += 1) afterCalibration.push(...gate.process(hum));
		expect(energy(afterCalibration)).toBeLessThan(0.002);
	});

	it("keeps speech energy, preserves pre-roll and applies hangover before closing", () => {
		const gate = new SpeechNoiseGate({ sampleRate: 16_000, highPassHz: 90, hangoverFrames: 2 });
		const noise = tone(60, 0.008);
		for (let index = 0; index < 4; index += 1) gate.process(noise);
		const speech = tone(440, 0.25);
		const started = gate.process(speech);
		expect(started.length).toBeGreaterThanOrEqual(1);
		expect(Math.max(...started.flatMap((frame) => [...frame]))).toBeGreaterThan(0.15);
		const during = gate.process(speech);
		expect(Math.max(...during[0]!)).toBeGreaterThan(0.15);
		const silence = new Float32Array(1600);
		const firstHangover = gate.process(silence);
		expect(firstHangover).toHaveLength(1);
		gate.process(silence);
		const closed = gate.process(silence);
		expect(computeRms(closed[0]!)).toBeLessThan(0.002);
	});

	it("removes DC offset and treats an empty frame as empty output", () => {
		const gate = new SpeechNoiseGate({ sampleRate: 16_000, highPassHz: 90 });
		expect(gate.process(new Float32Array(0))).toEqual([]);
		const dc = new Float32Array(1600).fill(0.3);
		for (let index = 0; index < 6; index += 1) {
			for (const frame of gate.process(dc)) expect(Math.max(...frame)).toBeLessThan(0.05);
		}
	});
});
