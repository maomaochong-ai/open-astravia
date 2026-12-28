import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";

type FakeChild = EventEmitter & { stdin: PassThrough; stdout: PassThrough; stderr: PassThrough };

const spawnedChildren: FakeChild[] = [];

vi.mock("node:child_process", () => ({
	spawn: () => {
		const child = new EventEmitter() as FakeChild & Record<string, unknown>;
		const stdin = new PassThrough();
		child.pid = 4321;
		child.stdout = new PassThrough();
		child.stderr = new PassThrough();
		child.stdin = stdin;
		child.kill = () => {
			setImmediate(() => child.emit("exit", 0, null));
			return true;
		};
		stdin.on("finish", () => setImmediate(() => child.emit("exit", 0, null)));
		child.exitCode = null;
		spawnedChildren.push(child);
		return child;
	},
}));

const { SidecarManager } = await import("./sidecar-manager.js");

function emitFromSidecar(child: FakeChild, event: Record<string, unknown>): void {
	child.stdout.write(`${JSON.stringify(event)}\n`);
}

function framesWrittenTo(child: FakeChild): Array<Record<string, unknown>> {
	const frames: Array<Record<string, unknown>> = [];
	child.stdin.on("data", (chunk: Buffer) => {
		for (const line of chunk.toString("utf-8").split("\n")) {
			if (line.trim()) frames.push(JSON.parse(line) as Record<string, unknown>);
		}
	});
	return frames;
}

function baseConfig(allowedUserIds?: string[]) {
	return {
		binaryPath: "/tmp/im-gateway",
		conversationCwd: "/tmp/conversation",
		state: [],
		wechat: { enabled: true, statePath: "/tmp/wechat-state.json", allowedUserIds },
	};
}

afterEach(() => {
	spawnedChildren.length = 0;
});

describe("运行中更新 sidecar 配置", () => {
	it("把新的微信白名单作为 config_update 帧发出且不重启进程", async () => {
		const manager = new SidecarManager({ readyTimeoutMs: 5_000, shutdownGraceMs: 50, backoffMs: [60_000] });
		await manager.start(baseConfig());
		const child = spawnedChildren.at(-1) as FakeChild;
		const frames = framesWrittenTo(child);
		const ready = new Promise<void>((resolve) => child.stdout.once("data", () => setImmediate(resolve)));
		emitFromSidecar(child, { type: "ready", version: "test", transport: "wechat" });
		await ready;

		manager.updateConfig(baseConfig(["wx-user-1"]));

		await vi.waitFor(() => expect(frames.some((frame) => frame.type === "config_update")).toBe(true));
		const update = frames.find((frame) => frame.type === "config_update") as Record<string, unknown>;
		expect(update).toMatchObject({
			type: "config_update",
			wechat: { enabled: true, statePath: "/tmp/wechat-state.json", allowedUserIds: ["wx-user-1"] },
		});
		expect(spawnedChildren).toHaveLength(1);
		await manager.stop();
	});

	it("进程未运行时只保存配置，下次启动的 init 帧带上新白名单", async () => {
		const manager = new SidecarManager({ readyTimeoutMs: 5_000, shutdownGraceMs: 50, backoffMs: [60_000] });

		manager.updateConfig(baseConfig(["wx-user-2"]));
		expect(spawnedChildren).toHaveLength(0);

		await manager.restart();
		const child = spawnedChildren.at(-1) as FakeChild;
		const frames = framesWrittenTo(child);
		await vi.waitFor(() => expect(frames.some((frame) => frame.type === "init")).toBe(true));
		const init = frames.find((frame) => frame.type === "init") as Record<string, unknown>;
		expect(init).toMatchObject({
			wechat: { enabled: true, statePath: "/tmp/wechat-state.json", allowedUserIds: ["wx-user-2"] },
		});
		expect(frames.some((frame) => frame.type === "config_update")).toBe(false);
		await manager.stop();
	});
});
