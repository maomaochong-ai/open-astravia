import { describe, expect, it, vi } from "vitest";
import { type SpeechOutputChild, SpeechOutputService, type SpeechOutputSpawner } from "./speech-output-service.js";

function fakeChild(): SpeechOutputChild & { kill: ReturnType<typeof vi.fn> } {
	const kill = vi.fn(() => true);
	const child = {
		once: vi.fn(() => child),
		kill,
	};
	return child as unknown as SpeechOutputChild & { kill: ReturnType<typeof vi.fn> };
}

describe("SpeechOutputService", () => {
	it("speaks through Windows System.Speech without putting text on the command line", async () => {
		const calls: Array<{ command: string; args: readonly string[]; env: NodeJS.ProcessEnv }> = [];
		const child = fakeChild();
		const spawn: SpeechOutputSpawner = (command, args, options) => {
			calls.push({ command, args, env: options.env });
			return child;
		};
		const service = new SpeechOutputService(spawn, "win32");
		await service.speak("  你好，世界  ");
		expect(calls).toHaveLength(1);
		expect(calls[0]?.command).toBe("powershell.exe");
		expect(calls[0]?.args.join(" ")).not.toContain("你好，世界");
		expect(calls[0]?.env.ASTRAVIA_TTS_LANG).toBe("zh-CN");
		const encoded = calls[0]?.env.ASTRAVIA_TTS_TEXT_B64 ?? "";
		expect(Buffer.from(encoded, "base64").toString("utf8")).toBe("你好，世界");
	});

	it("interrupts the previous utterance when a new reply starts", async () => {
		const children = [fakeChild(), fakeChild()];
		let index = 0;
		const service = new SpeechOutputService(() => children[index++]!, "win32");
		await service.speak("first");
		await service.speak("second");
		expect(children[0]?.kill).toHaveBeenCalledTimes(1);
		expect(children[1]?.kill).not.toHaveBeenCalled();
	});

	it("skips empty text and rejects unsupported Linux setups", async () => {
		const spawn = vi.fn();
		const service = new SpeechOutputService(spawn as unknown as SpeechOutputSpawner, "linux");
		await service.speak("   ");
		expect(spawn).not.toHaveBeenCalled();
		await expect(service.speak("hello")).rejects.toThrow("没有可用的系统语音播报程序");
	});
});
