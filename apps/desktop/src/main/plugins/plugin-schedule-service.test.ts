import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginScheduleStatus } from "@astravia-org/plugin-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginScheduleRunEvent } from "../../shared/plugin-host-ipc.js";
import { type PluginScheduleInput, parsePluginSchedule } from "../../shared/plugin-schedule.js";
import { PluginScheduleService } from "./plugin-schedule-service.js";
import { PluginScheduleStore } from "./plugin-schedule-store.js";

const HOUR = 60 * 60_000;
const START = new Date(2026, 11, 28, 8, 0, 0).getTime();
let dir = "";
let services: PluginScheduleService[] = [];

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "vetta-schedule-"));
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: START });
});

afterEach(async () => {
	for (const service of services) service.dispose();
	services = [];
	vi.useRealTimers();
	await rm(dir, { recursive: true, force: true });
});

/** 一次应用运行：同一份状态文件上的新服务。 */
function launch() {
	const changes: PluginScheduleStatus[] = [];
	const service = new PluginScheduleService(new PluginScheduleStore(join(dir, "schedules.json")), (_id, status) =>
		changes.push(status),
	);
	services.push(service);
	return { service, changes };
}

function activate(service: PluginScheduleService, input: Partial<PluginScheduleInput>, sessionId = "session-1") {
	const runs: PluginScheduleRunEvent[] = [];
	const aborted: string[] = [];
	const task = parsePluginSchedule({ id: "refresh", label: "刷新数据", ...input });
	service.register(
		{ pluginId: "seo", sessionId, run: (event) => runs.push(event), abort: ({ runId }) => aborted.push(runId) },
		task,
	);
	const finish = (status: "success" | "failed" = "success", error?: string) =>
		service.finish(sessionId, runs.at(-1)?.runId ?? "", { status, error });
	return { runs, aborted, finish };
}

describe("PluginScheduleService", () => {
	it("runs soon after the first registration and then once per interval", async () => {
		const { service } = launch();
		const { runs, finish } = activate(service, { every: { hours: 6 } });
		await vi.advanceTimersByTimeAsync(20_000);
		expect(runs).toMatchObject([{ reason: "schedule", lastRunAt: null }]);
		finish();

		await vi.advanceTimersByTimeAsync(5 * HOUR);
		expect(runs).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(HOUR);
		expect(runs).toHaveLength(2);
		expect(runs[1]?.lastRunAt).toBeGreaterThan(START);
	});

	it("catches up once after a long time off, or skips to the next time when asked", async () => {
		const first = launch().service;
		activate(first, { cron: "0 9 * * *" });
		first.dispose();

		vi.setSystemTime(START + 4 * 24 * HOUR + 3 * HOUR);
		const catching = launch().service;
		const caught = activate(catching, { cron: "0 9 * * *" });
		await vi.advanceTimersByTimeAsync(60_000);
		expect(caught.runs).toHaveLength(1);
		caught.finish();
		await vi.advanceTimersByTimeAsync(2 * HOUR);
		expect(caught.runs).toHaveLength(1);
		catching.dispose();

		vi.setSystemTime(START + 9 * 24 * HOUR + 3 * HOUR);
		const skipping = launch().service;
		const skipped = activate(skipping, { cron: "0 9 * * *", catchUp: false });
		await vi.advanceTimersByTimeAsync(60_000);
		expect(skipped.runs).toHaveLength(0);
		expect(new Date(skipping.status("seo", "refresh").nextRunAt ?? 0).getHours()).toBe(9);
		await vi.advanceTimersByTimeAsync(22 * HOUR);
		expect(skipped.runs).toHaveLength(1);
	}, 60_000);

	it("keeps an interval task without catch-up running after the computer slept through one", async () => {
		const { service } = launch();
		const { runs, finish } = activate(service, { every: { hours: 1 }, catchUp: false });
		await vi.advanceTimersByTimeAsync(HOUR + 60_000);
		expect(runs).toHaveLength(1);
		finish();

		vi.setSystemTime(Date.now() + 2.5 * HOUR);
		await vi.advanceTimersByTimeAsync(5 * 60_000);
		expect(runs).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(HOUR);
		expect(runs).toHaveLength(2);
	});

	it("never overlaps runs and reports progress and failures", async () => {
		const { service } = launch();
		const { runs, finish } = activate(service, { every: { minutes: 5 } });
		await vi.advanceTimersByTimeAsync(20 * 60_000);
		expect(runs).toHaveLength(1);
		expect(service.runNow("seo", "refresh")).toBe(false);

		service.reportProgress("session-1", runs[0]?.runId ?? "", { fraction: 0.5, message: "5/10" });
		expect(service.status("seo", "refresh")).toMatchObject({ state: "running", progress: { fraction: 0.5 } });
		finish("failed", "HTTP 500");
		expect(runs).toHaveLength(2);
		finish();
		expect(service.status("seo", "refresh")).toMatchObject({ state: "idle", lastStatus: "success", lastError: null });
	});

	it("aborts on timeout and gives up on a handler that ignores the signal", async () => {
		const { service } = launch();
		const { runs, aborted } = activate(service, { timeoutMs: 60_000 });
		expect(service.runNow("seo", "refresh")).toBe(true);
		await vi.advanceTimersByTimeAsync(60_000);
		expect(aborted).toEqual([runs[0]?.runId]);
		expect(service.status("seo", "refresh").state).toBe("running");
		await vi.advanceTimersByTimeAsync(10_000);
		expect(service.status("seo", "refresh")).toMatchObject({
			state: "idle",
			lastStatus: "failed",
			lastError: "Timed out",
			nextRunAt: null,
		});
	});

	it("records a cancelled run as cancelled even when the handler reports the abort as an error", () => {
		const { service } = launch();
		const { finish } = activate(service, {});
		service.runNow("seo", "refresh");
		service.cancel("seo", "refresh");
		finish("failed", "AbortError");
		expect(service.status("seo", "refresh")).toMatchObject({ lastStatus: "cancelled", lastError: null });
	});

	it("keeps the user's switch across restarts but still allows manual runs", async () => {
		const first = launch().service;
		activate(first, { every: { hours: 1 } });
		first.setDisabled("seo", "refresh", true);
		first.dispose();

		const { service } = launch();
		const { runs, finish } = activate(service, { every: { hours: 1 } });
		await vi.advanceTimersByTimeAsync(3 * HOUR);
		expect(runs).toHaveLength(0);
		expect(service.list("seo")).toMatchObject([{ disabled: true, nextRunAt: null }]);
		expect(service.runNow("seo", "refresh")).toBe(true);
		finish();

		service.setDisabled("seo", "refresh", false);
		await vi.advanceTimersByTimeAsync(HOUR);
		expect(runs).toHaveLength(2);
	});

	it("marks a run interrupted when the app quit in the middle", () => {
		const first = launch().service;
		activate(first, {});
		first.runNow("seo", "refresh");
		first.dispose();
		const { service } = launch();
		activate(service, {});
		expect(service.status("seo", "refresh")).toMatchObject({ state: "idle", lastStatus: "interrupted" });
	});

	it("hands over to another window when the newest instance goes away", () => {
		const { service } = launch();
		const first = activate(service, {}, "session-1");
		const second = activate(service, {}, "session-2");
		service.runNow("seo", "refresh");
		expect([first.runs.length, second.runs.length]).toEqual([0, 1]);

		service.unregister("session-2");
		expect(second.aborted).toHaveLength(1);
		service.runNow("seo", "refresh");
		expect(first.runs).toHaveLength(1);
		service.unregister("session-1");
		expect(() => service.runNow("seo", "refresh")).toThrow("not registered");
	});

	it("runs at most two scheduled tasks at a time", async () => {
		const { service } = launch();
		const tasks = ["a", "b", "c"].map((id) => activate(service, { id, every: { hours: 1 } }));
		await vi.advanceTimersByTimeAsync(30_000);
		expect(tasks.map((task) => task.runs.length)).toEqual([1, 1, 0]);
		tasks[0]?.finish();
		expect(tasks[2]?.runs).toHaveLength(1);
	});
});

describe("parsePluginSchedule", () => {
	it.each([
		[{ every: { minutes: 1 } }, "between 5 minutes"],
		[{ every: { hours: 1 }, cron: "0 9 * * *" }, "both"],
		[{ cron: "whenever" }, "invalid cron"],
		[{ cron: "0,1 9 * * *" }, "more often"],
		[{ id: "../x" }, "Schedule id"],
		[{ label: " " }, "label"],
		[{ timeoutMs: Number.NaN }, "timeoutMs"],
		[{ every: { minutes: "5" as unknown as number } }, "minutes"],
		[{ every: { hours: Number.NaN } }, "hours"],
		[{ every: { days: Number.POSITIVE_INFINITY } }, "days"],
		[{ every: { minutes: -5 } }, "minutes"],
		[{ every: "hourly" as unknown as { minutes: number } }, "every"],
	] satisfies [Partial<PluginScheduleInput>, string][])("rejects %j", (input, message) => {
		expect(() => parsePluginSchedule({ id: "refresh", label: "刷新", ...input })).toThrow(message);
	});
});
