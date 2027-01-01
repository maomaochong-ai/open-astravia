import { describe, expect, it, vi } from "vitest";
import { polishHostFinalTranscript } from "../src/host-final-polish";

const speechChunks = [new Float32Array(16_000).fill(0.05)];

describe("polishHostFinalTranscript", () => {
	it("replaces the streaming result with the local SenseVoice transcript", async () => {
		const transcribe = vi.fn(async () => ({ text: " 打开设置 ", engine: "sensevoice" as const, ms: 10 }));
		await expect(polishHostFinalTranscript("打开社置", speechChunks, { transcribe })).resolves.toBe("打开设置");
		expect(transcribe).toHaveBeenCalledWith(expect.any(ArrayBuffer), { timeoutMs: 1500 });
	});

	it("falls back to the streaming text when the local service fails, times out or audio is too short", async () => {
		const failing = vi.fn(async () => {
			throw new Error("offline");
		});
		await expect(polishHostFinalTranscript("打开设置", speechChunks, { transcribe: failing })).resolves.toBe(
			"打开设置",
		);
		const empty = vi.fn(async () => ({ text: "   ", engine: "sensevoice" as const, ms: 1 }));
		await expect(polishHostFinalTranscript("打开设置", speechChunks, { transcribe: empty })).resolves.toBe(
			"打开设置",
		);
		const shortCall = vi.fn(async () => ({ text: "不该调用", engine: "sensevoice" as const, ms: 1 }));
		await expect(
			polishHostFinalTranscript("打开设置", [new Float32Array(100)], { transcribe: shortCall }),
		).resolves.toBe("打开设置");
		expect(shortCall).not.toHaveBeenCalled();
		const slow = vi.fn(
			() =>
				new Promise<{ text: string; engine: "sensevoice"; ms: number }>((resolve) =>
					setTimeout(() => resolve({ text: "迟到", engine: "sensevoice", ms: 1 }), 1000),
				),
		);
		await expect(
			polishHostFinalTranscript("原始转写", speechChunks, { transcribe: slow, timeoutMs: 50 }),
		).resolves.toBe("原始转写");
	});
});
