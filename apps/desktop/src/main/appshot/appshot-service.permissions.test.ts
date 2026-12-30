// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const spawned = vi.hoisted(() => [] as FakeChild[]);
const resetCalls = vi.hoisted(() => [] as string[][]);

interface FakeChild {
	args: string[];
	finish: (payload: unknown) => void;
}

vi.mock("node:child_process", async () => {
	const { EventEmitter } = await import("node:events");
	class Child {
		readonly stdout = new EventEmitter();
		readonly stderr = new EventEmitter();
		private readonly events = new EventEmitter();
		constructor(readonly args: string[]) {
			spawned.push(this);
		}
		on(event: string, handler: (...args: unknown[]) => void): void {
			this.events.on(event, handler);
		}
		kill(): void {}
		finish(payload: unknown): void {
			this.stdout.emit("data", Buffer.from(JSON.stringify(payload), "utf8"));
			setImmediate(() => this.events.emit("close", 0));
		}
	}
	return {
		spawn: (_bin: string, args: string[]) => new Child(args),
		execFile: (_file: string, args: string[], callback?: unknown) => {
			resetCalls.push(args);
			if (typeof callback === "function") callback(null);
		},
	};
});

vi.mock("./helper-resolver.js", () => ({
	APPSHOT_HELPER_BUNDLE_ID: "com.astravia.appshot",
	clearHelperQuarantine: () => {},
	resolveAppshotHelperBinary: () => "/tmp/appshot-helper",
}));

vi.mock("../ipc/fs.js", () => ({ readDesktopConfig: async () => ({}) }));
vi.mock("../logger.js", () => ({
	getAppLogger: () => ({ info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }),
}));
vi.mock("../window-manager.js", () => ({ getMainWindow: () => null, showMainWindow: () => {} }));
vi.mock("@astravia/action-rpc", () => ({ getAstraviaHomePath: () => "/tmp/astravia" }));

const permissionsPayload = { accessibility: false, screenRecording: false };

async function finishNextCheck(payload: unknown = permissionsPayload): Promise<void> {
	await vi.waitFor(() => expect(spawned.at(-1)?.args).toEqual(["--check-permissions"]));
	spawned.at(-1)?.finish(payload);
}

describe("requestHelperPermissions", () => {
	beforeEach(() => {
		spawned.length = 0;
		resetCalls.length = 0;
		vi.resetModules();
		Object.defineProperty(process, "platform", { configurable: true, value: "darwin" });
	});

	it("clears the stale TCC record for each ungranted service before requesting it", async () => {
		const { requestHelperPermissions } = await import("./appshot-service.js");

		const first = requestHelperPermissions("accessibility");
		const second = requestHelperPermissions("screen-recording");

		// 请求前先查当前状态；未授权时清掉旧 cdhash 留下的记录，再让当前 helper 重新登记。
		await finishNextCheck();
		await vi.waitFor(() => expect(spawned.at(-1)?.args).toEqual(["--request-permissions", "accessibility"]));
		expect(resetCalls).toEqual([["reset", "Accessibility", "com.astravia.appshot"]]);

		// 同一时刻只允许一个系统授权框：第二个请求排队，不能被合流吞掉。
		spawned.at(-1)?.finish(permissionsPayload);
		await first;

		await finishNextCheck();
		await vi.waitFor(() => expect(spawned.at(-1)?.args).toEqual(["--request-permissions", "screen-recording"]));
		expect(resetCalls).toEqual([
			["reset", "Accessibility", "com.astravia.appshot"],
			["reset", "ScreenCapture", "com.astravia.appshot"],
		]);

		spawned.at(-1)?.finish(permissionsPayload);
		await second;
	});

	it("keeps an already granted service's TCC record intact", async () => {
		const { requestHelperPermissions } = await import("./appshot-service.js");

		const task = requestHelperPermissions("accessibility");
		await finishNextCheck({ accessibility: true, screenRecording: false });
		await vi.waitFor(() => expect(spawned.at(-1)?.args).toEqual(["--request-permissions", "accessibility"]));
		expect(resetCalls).toEqual([]);

		spawned.at(-1)?.finish({ accessibility: true, screenRecording: false });
		await task;
	});
});

describe("resetHelperPermissions", () => {
	beforeEach(() => {
		resetCalls.length = 0;
		vi.resetModules();
		Object.defineProperty(process, "platform", { configurable: true, value: "darwin" });
	});

	it("resets only the requested service when one is given", async () => {
		const { resetHelperPermissions } = await import("./appshot-service.js");

		await resetHelperPermissions("screen-recording");

		expect(resetCalls).toEqual([["reset", "ScreenCapture", "com.astravia.appshot"]]);
	});
});
