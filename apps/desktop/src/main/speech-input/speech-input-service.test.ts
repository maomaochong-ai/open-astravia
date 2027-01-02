import { describe, expect, it, vi } from "vitest";
import type { SpeechInputEvent, SpeechInputStatus } from "../../preload/api-types/speech-input.js";
import type { SpeechHostCommand, SpeechHostEvent } from "./protocol.js";
import { SpeechInputService, type SpeechModelAccess } from "./speech-input-service.js";

vi.mock("electron", () => ({ app: { isPackaged: false }, utilityProcess: { fork: vi.fn() } }));
vi.mock("../logger.js", () => ({
	getAppLogger: () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn() }),
}));

const READY_STATUS: SpeechInputStatus = {
	supported: true,
	phase: "ready",
	modelId: "test-model",
};

class FakeSpeechHostChild {
	readonly commands: SpeechHostCommand[] = [];
	readonly kill = vi.fn(() => true);
	readonly stdout = null;
	readonly stderr = null;
	ignoreStop = false;
	ignoreStart = false;
	private readonly messageListeners: Array<(message: unknown) => void> = [];
	private readonly exitListeners: Array<(code: number) => void> = [];
	private readonly spawnListeners: Array<() => void> = [];

	on(
		event: "message" | "exit" | "spawn",
		listener: ((message: unknown) => void) | ((code: number) => void) | (() => void),
	): void {
		if (event === "message") this.messageListeners.push(listener as (message: unknown) => void);
		else if (event === "exit") this.exitListeners.push(listener as (code: number) => void);
		else {
			this.spawnListeners.push(listener as () => void);
			queueMicrotask(() => {
				for (const spawnListener of this.spawnListeners) spawnListener();
				this.emit({ type: "ready" });
			});
		}
	}

	postMessage(command: SpeechHostCommand): void {
		this.commands.push(command);
		if (command.type === "initialize") {
			queueMicrotask(() => {
				this.emit({ type: "initializing" });
				this.emit({ type: "initialized" });
			});
		}
		if (command.type === "start") {
			if (this.ignoreStart) return;
			queueMicrotask(() => this.emit({ type: "started", sessionId: command.sessionId }));
		}
		if (command.type === "cancel") {
			if (this.ignoreStop) return;
			queueMicrotask(() => this.emit({ type: "stopped", sessionId: command.sessionId }));
		}
		if (command.type === "stop") {
			if (this.ignoreStop) return;
			queueMicrotask(() => {
				this.emit({ type: "final", sessionId: command.sessionId, text: "完成" });
				this.emit({ type: "stopped", sessionId: command.sessionId });
			});
		}
	}

	exit(code: number): void {
		for (const listener of this.exitListeners) listener(code);
	}

	emit(message: SpeechHostEvent): void {
		for (const listener of this.messageListeners) listener(message);
	}
}

describe("SpeechInputService", () => {
	it("preloads the recognizer before the first session", async () => {
		const child = new FakeSpeechHostChild();
		const events: SpeechInputEvent[] = [];
		const modelManager: SpeechModelAccess = {
			supported: true,
			modelDirectory: "C:/cache/model",
			getStatus: vi.fn(async () => READY_STATUS),
		};
		const service = new SpeechInputService({
			sendEvent: (event) => events.push(event),
			forkChild: () => child,
			modelManager,
		});

		await service.preload();
		expect(child.commands.map((command) => command.type)).toEqual(["initialize"]);
		expect(events.some((event) => event.type === "status" && event.status.phase === "loading")).toBe(false);
		expect(events.at(-1)).toMatchObject({ type: "status", status: { phase: "ready" } });

		const { sessionId } = await service.start();
		expect(child.commands.map((command) => command.type)).toEqual(["initialize", "start"]);
		await service.stop(sessionId);
		service.dispose();
	});

	it("coordinates initialization, one session, audio, final text, and stop", async () => {
		const child = new FakeSpeechHostChild();
		const events: SpeechInputEvent[] = [];
		const modelManager: SpeechModelAccess = {
			supported: true,
			modelDirectory: "C:/cache/model",
			getStatus: vi.fn(async () => READY_STATUS),
		};
		const service = new SpeechInputService({
			sendEvent: (event) => events.push(event),
			forkChild: () => child,
			modelManager,
		});

		const { sessionId } = await service.start();
		service.pushAudio(sessionId, new Float32Array([0.1, -0.1]));
		await service.stop(sessionId);

		expect(child.commands.map((command) => command.type)).toEqual(["initialize", "start", "audio", "stop"]);
		expect(events).toContainEqual({ type: "final", sessionId, text: "完成" });
		expect(events.at(-1)).toMatchObject({ type: "status", status: { phase: "ready" } });
		service.dispose();
		expect(child.kill).toHaveBeenCalledOnce();
	});

	it("keeps a new recording alive when the reclaimed host exits late", async () => {
		const children: FakeSpeechHostChild[] = [];
		const events: SpeechInputEvent[] = [];
		const service = new SpeechInputService({
			sendEvent: (event) => events.push(event),
			forkChild: () => {
				const child = new FakeSpeechHostChild();
				children.push(child);
				return child;
			},
			modelManager: {
				supported: true,
				modelDirectory: "C:/cache/model",
				getStatus: vi.fn(async () => READY_STATUS),
			},
		});
		const first = await service.start();
		await service.stop(first.sessionId);
		service.reclaimIdle();

		const second = await service.start();
		children[0]?.exit(0);
		service.pushAudio(second.sessionId, new Float32Array([0.1]));
		await service.stop(second.sessionId);

		expect(events.some((event) => event.type === "error")).toBe(false);
		expect(events).toContainEqual({ type: "final", sessionId: second.sessionId, text: "完成" });
		expect(children[1]?.commands.map((command) => command.type)).toEqual(["initialize", "start", "audio", "stop"]);
		service.dispose();
	});

	it("keeps concurrent sessions isolated so host and plugin dictation do not interfere", async () => {
		const child = new FakeSpeechHostChild();
		const events: SpeechInputEvent[] = [];
		const service = new SpeechInputService({
			sendEvent: (event) => events.push(event),
			forkChild: () => child,
			modelManager: {
				supported: true,
				modelDirectory: "C:/cache/model",
				getStatus: vi.fn(async () => READY_STATUS),
			},
		});

		const host = await service.start();
		const plugin = await service.start();
		expect(plugin.sessionId).not.toBe(host.sessionId);
		expect(child.commands.filter((command) => command.type === "start")).toHaveLength(2);

		service.pushAudio(host.sessionId, new Float32Array([0.1]));
		service.pushAudio(plugin.sessionId, new Float32Array([-0.1]));
		const audio = child.commands.filter((command) => command.type === "audio");
		expect(audio.map((command) => command.sessionId)).toEqual([host.sessionId, plugin.sessionId]);

		child.emit({ type: "final", sessionId: host.sessionId, text: "宿主" });
		child.emit({ type: "final", sessionId: plugin.sessionId, text: "插件" });
		expect(events).toContainEqual({ type: "final", sessionId: host.sessionId, text: "宿主" });
		expect(events).toContainEqual({ type: "final", sessionId: plugin.sessionId, text: "插件" });

		// 结束宿主会话不影响仍在聆听的插件会话，聚合状态保持 listening。
		await service.stop(host.sessionId);
		expect(await service.getStatus()).toMatchObject({ phase: "listening" });
		// 陈旧 sessionId 不再接收音频。
		service.pushAudio(host.sessionId, new Float32Array([0.2]));
		expect(child.commands.filter((command) => command.type === "audio")).toHaveLength(2);

		await service.stop(plugin.sessionId);
		expect(await service.getStatus()).toMatchObject({ phase: "ready" });
		service.dispose();
	});

	it("cleans up a session whose stop times out so later sessions can still start", async () => {
		const child = new FakeSpeechHostChild();
		child.ignoreStop = true;
		const events: SpeechInputEvent[] = [];
		const service = new SpeechInputService({
			sendEvent: (event) => events.push(event),
			forkChild: () => child,
			sessionReplyTimeoutMs: 10,
			modelManager: {
				supported: true,
				modelDirectory: "C:/cache/model",
				getStatus: vi.fn(async () => READY_STATUS),
			},
		});

		const first = await service.start();
		await expect(service.stop(first.sessionId)).rejects.toThrow("stop timed out");
		expect(child.commands).toContainEqual({ type: "cancel", sessionId: first.sessionId });
		expect(await service.getStatus()).toMatchObject({ phase: "ready" });

		child.ignoreStop = false;
		const second = await service.start();
		expect(second.sessionId).not.toBe(first.sessionId);
		service.pushAudio(second.sessionId, new Float32Array([0.1]));
		await service.stop(second.sessionId);
		expect(await service.getStatus()).toMatchObject({ phase: "ready" });
		service.dispose();
	});

	it("cancels the host session whose start times out so native streams are not left behind", async () => {
		const child = new FakeSpeechHostChild();
		child.ignoreStart = true;
		const events: SpeechInputEvent[] = [];
		const service = new SpeechInputService({
			sendEvent: (event) => events.push(event),
			forkChild: () => child,
			sessionStartTimeoutMs: 10,
			modelManager: {
				supported: true,
				modelDirectory: "C:/cache/model",
				getStatus: vi.fn(async () => READY_STATUS),
			},
		});

		await expect(service.start()).rejects.toThrow("start timed out");
		const start = child.commands.find((command) => command.type === "start");
		expect(start).toBeDefined();
		expect(child.commands).toContainEqual({
			type: "cancel",
			sessionId: start?.type === "start" ? start.sessionId : undefined,
		});
		expect(events).toContainEqual({
			type: "status",
			status: expect.objectContaining({ phase: "error", errorCode: "recognizer-start-failed" }),
		});

		child.ignoreStart = false;
		const next = await service.start();
		expect(next.sessionId).not.toBe(start?.type === "start" ? start.sessionId : undefined);
		await service.stop(next.sessionId);
		service.dispose();
	});
});
