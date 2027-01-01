import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	spawn: vi.fn(),
	resolveCli: vi.fn(() => "C:/plugin/node_modules/@astravia-org/plugin-vite/dist/cli.js"),
	setLink: vi.fn(),
	setServer: vi.fn(),
	setStatus: vi.fn(),
	deactivateLink: vi.fn(),
	clearLink: vi.fn(),
	refreshLink: vi.fn(),
	reconfigureAgentPlugins: vi.fn(),
}));

vi.mock("node:child_process", () => ({ spawn: mocks.spawn }));
vi.mock("./plugin-dev-cli.js", () => ({ resolvePluginDevCliPath: mocks.resolveCli }));
vi.mock("./plugin-catalog.js", () => ({
	pluginDevLinkService: {
		clear: mocks.clearLink,
		deactivate: mocks.deactivateLink,
		refresh: mocks.refreshLink,
		set: mocks.setLink,
		setServer: mocks.setServer,
		setStatus: mocks.setStatus,
	},
}));
vi.mock("./plugin-runtime-service.js", () => ({ refreshAgentPlugins: mocks.reconfigureAgentPlugins }));
vi.mock("../logger.js", () => ({
	getAppLogger: () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn() }),
}));

import { startPluginDevWatch, stopAllPluginDevWatches } from "./plugin-dev-watch.js";

class FakeChildProcess extends EventEmitter {
	stdout = new EventEmitter();
	stderr = new EventEmitter();
	killed = false;

	kill(): boolean {
		this.killed = true;
		this.emit("exit", 0, null);
		return true;
	}
}

beforeEach(() => {
	stopAllPluginDevWatches();
	vi.clearAllMocks();
	mocks.setLink.mockReturnValue({
		id: "demo",
		devWatch: { projectDir: "C:/plugin", status: "starting" },
	});
	mocks.setServer.mockReturnValue({
		id: "demo",
		devWatch: { projectDir: "C:/plugin", status: "running" },
	});
});

describe("plugin development watch lifecycle", () => {
	it("resolves only after the compatible development server reports ready", async () => {
		const child = new FakeChildProcess();
		mocks.spawn.mockReturnValue(child);

		const started = startPluginDevWatch("demo", "C:/plugin");
		let settled = false;
		void started.finally(() => {
			settled = true;
		});
		await Promise.resolve();
		expect(settled).toBe(false);

		child.stdout.emit(
			"data",
			Buffer.from(
				`${JSON.stringify({
					type: "ready",
					protocolVersion: 1,
					pluginId: "demo",
					entryUrl: "http://127.0.0.1:4100/mf-manifest.json",
					origin: "http://127.0.0.1:4100",
				})}\n`,
			),
		);

		await expect(started).resolves.toMatchObject({ devWatch: { status: "running" } });
		expect(mocks.setServer).toHaveBeenCalledWith(
			"demo",
			"http://127.0.0.1:4100/mf-manifest.json",
			"http://127.0.0.1:4100",
		);
	});

	it("allows slow cold-start plugin dev servers more than 15 seconds before timing out", async () => {
		vi.useFakeTimers();
		try {
			const child = new FakeChildProcess();
			mocks.spawn.mockReturnValue(child);
			const outcome = startPluginDevWatch("demo", "C:/plugin").then(
				() => null,
				(error: unknown) => error,
			);

			await vi.advanceTimersByTimeAsync(20_000);
			expect(child.killed).toBe(false);
			let settled = false;
			void outcome.then(() => {
				settled = true;
			});
			await Promise.resolve();
			expect(settled).toBe(false);

			await vi.advanceTimersByTimeAsync(25_000);
			const error = await outcome;
			expect(error).toBeInstanceOf(Error);
			expect((error as Error).message).toContain("did not become ready within 45s");
			expect(child.killed).toBe(true);
		} finally {
			stopAllPluginDevWatches();
			vi.useRealTimers();
		}
	});

	it("rejects when the development server exits before ready", async () => {
		const child = new FakeChildProcess();
		mocks.spawn.mockReturnValue(child);

		const started = startPluginDevWatch("demo", "C:/plugin");
		child.emit("exit", 1, null);

		await expect(started).rejects.toThrow("plugin dev server exited");
		expect(mocks.setServer).not.toHaveBeenCalled();
		expect(mocks.setStatus).toHaveBeenCalledWith("demo", "error", expect.stringContaining("exited"));
	});

	it("falls back to the stable plugin and schedules a restart when a running server exits", async () => {
		vi.useFakeTimers();
		try {
			const child = new FakeChildProcess();
			const restartedChild = new FakeChildProcess();
			mocks.spawn.mockReturnValueOnce(child).mockReturnValueOnce(restartedChild);

			const started = startPluginDevWatch("demo", "C:/plugin");
			child.stdout.emit(
				"data",
				Buffer.from(
					`${JSON.stringify({
						type: "ready",
						protocolVersion: 1,
						pluginId: "demo",
						entryUrl: "http://127.0.0.1:4100/mf-manifest.json",
						origin: "http://127.0.0.1:4100",
					})}\n`,
				),
			);
			await started;

			child.emit("exit", 1, null);
			expect(mocks.deactivateLink).toHaveBeenCalledWith("demo", expect.stringContaining("exited"));
			expect(mocks.spawn).toHaveBeenCalledTimes(1);

			await vi.advanceTimersByTimeAsync(250);
			expect(mocks.spawn).toHaveBeenCalledTimes(2);
		} finally {
			stopAllPluginDevWatches();
			vi.useRealTimers();
		}
	});

	it("forces a runtime refresh and preserves the development update reason", async () => {
		vi.useFakeTimers();
		try {
			const child = new FakeChildProcess();
			mocks.spawn.mockReturnValue(child);
			const started = startPluginDevWatch("demo", "C:/plugin");
			child.stdout.emit(
				"data",
				Buffer.from(
					`${JSON.stringify({
						type: "ready",
						protocolVersion: 1,
						pluginId: "demo",
						entryUrl: "http://127.0.0.1:4100/mf-manifest.json",
						origin: "http://127.0.0.1:4100",
					})}\n`,
				),
			);
			await started;
			vi.clearAllMocks();

			child.stdout.emit(
				"data",
				Buffer.from(
					`${JSON.stringify({
						type: "update",
						pluginId: "demo",
						reason: "full-reload",
						path: "*",
						triggeredBy: "/src/router.ts",
					})}\n`,
				),
			);
			await vi.advanceTimersByTimeAsync(80);

			expect(mocks.refreshLink).toHaveBeenCalledWith("demo");
			expect(mocks.reconfigureAgentPlugins).toHaveBeenCalledWith({
				reason: "plugin-dev:full-reload",
				pluginId: "demo",
				force: true,
			});
		} finally {
			stopAllPluginDevWatches();
			vi.useRealTimers();
		}
	});

	it("rejects and stops an incompatible project development server", async () => {
		const child = new FakeChildProcess();
		mocks.spawn.mockReturnValue(child);

		const started = startPluginDevWatch("demo", "C:/plugin");
		child.stdout.emit(
			"data",
			Buffer.from(
				`${JSON.stringify({
					type: "ready",
					protocolVersion: 0,
					pluginId: "demo",
					entryUrl: "http://127.0.0.1:4100/mf-manifest.json",
					origin: "http://127.0.0.1:4100",
				})}\n`,
			),
		);

		await expect(started).rejects.toThrow("Incompatible plugin-vite development protocol");
		expect(child.killed).toBe(true);
	});
});
