import type { RuntimeHost } from "@astravia/runtime-core";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ monitorStops: [] as string[] }));

vi.mock("../app-monitor/app-monitor-service.js", () => ({
	stopMonitoringRuntimeSession: (sessionId: string) => {
		state.monitorStops.push(sessionId);
	},
}));
vi.mock("../logger.js", () => ({
	getAppLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

import { releaseBackgroundSession } from "./background-session-release";
import { forgetInteractiveSessionOwned, markInteractiveSessionOwned } from "./session-activity";

function fakeRuntime(options: { streaming?: boolean; missing?: boolean } = {}) {
	const disposed: string[] = [];
	const runtime = {
		getState: () => {
			if (options.missing) throw new Error("SESSION_NOT_FOUND");
			return { isStreaming: options.streaming === true };
		},
		disposeSession: async (sessionId: string) => {
			disposed.push(sessionId);
		},
	};
	return { runtime: runtime as unknown as RuntimeHost, disposed };
}

afterEach(() => {
	state.monitorStops.length = 0;
});

describe("releaseBackgroundSession", () => {
	it("disposes an idle background session and stops its monitor subscription", async () => {
		const { runtime, disposed } = fakeRuntime();
		await releaseBackgroundSession(runtime, "batch-session");
		expect(disposed).toEqual(["batch-session"]);
		expect(state.monitorStops).toEqual(["batch-session"]);
	});

	it("keeps sessions owned by the interactive UI", async () => {
		const { runtime, disposed } = fakeRuntime();
		markInteractiveSessionOwned("interactive-session");
		try {
			await releaseBackgroundSession(runtime, "interactive-session");
			expect(disposed).toEqual([]);
		} finally {
			forgetInteractiveSessionOwned("interactive-session");
		}
	});

	it("does not dispose a session that is still streaming", async () => {
		const { runtime, disposed } = fakeRuntime({ streaming: true });
		await releaseBackgroundSession(runtime, "streaming-session");
		expect(disposed).toEqual([]);
	});

	it("ignores an already-missing session without throwing", async () => {
		const { runtime, disposed } = fakeRuntime({ missing: true });
		await expect(releaseBackgroundSession(runtime, "gone-session")).resolves.toBeUndefined();
		expect(disposed).toEqual([]);
	});
});
