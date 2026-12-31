// @vitest-environment jsdom

import type { PluginScheduleRunContext } from "@astravia-org/plugin-sdk";
import type { InstalledPlugin } from "@preload/api";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginScheduleAbortEvent, PluginScheduleRunEvent } from "../../../../shared/plugin-host-ipc";
import { createPluginScheduleApi } from "./plugin-schedule-api";

const SESSION = "session-1";
let startRun: (event: PluginScheduleRunEvent) => void;
let abortRun: (event: PluginScheduleAbortEvent) => void;
let finished: Array<{ runId: string; status: string; error?: string }>;
let progress: unknown[];
/** 主进程里登记着的任务。 */
let registered: Map<string, { label: string }>;

function createApi(permissions = ["schedule.register"]) {
	const disposers: Array<() => void> = [];
	const plugin = {
		id: "seo",
		activeVersion: "1.0.0",
		permissions,
		grantedPermissions: permissions,
		locales: { zh: { "task.refresh": "刷新数据" } },
		defaultLocale: "zh",
	} as unknown as InstalledPlugin;
	return { schedule: createPluginScheduleApi(plugin, SESSION, disposers, []), disposers };
}

function trigger(runId = "run-1", sessionId = SESSION): void {
	startRun({ sessionId, taskId: "refresh", runId, reason: "schedule", lastRunAt: 5 });
}

beforeEach(() => {
	vi.spyOn(console, "error").mockImplementation(() => undefined);
	finished = [];
	progress = [];
	registered = new Map();
	Object.assign(window, {
		astravia: {
			pluginHost: {
				registerSchedule: async (_session: string, task: { id: string; label: string }) => {
					registered.set(task.id, task);
				},
				unregisterSchedule: async (_session: string, taskId: string) => registered.delete(taskId),
				onScheduleRun: (handler: typeof startRun) => {
					startRun = handler;
					return () => undefined;
				},
				onScheduleAbort: (handler: typeof abortRun) => {
					abortRun = handler;
					return () => undefined;
				},
				reportScheduleProgress: async (_session: string, _run: string, value: unknown) => progress.push(value),
				finishScheduleRun: async (_session: string, runId: string, result: { status: string; error?: string }) =>
					finished.push({ runId, ...result }),
			},
		},
	});
});

describe("ctx.schedule", () => {
	it("runs the handler when the host asks and reports progress and success", async () => {
		const { schedule } = createApi();
		const contexts: PluginScheduleRunContext[] = [];
		schedule.register({
			id: "refresh",
			label: "%task.refresh%",
			every: { hours: 6 },
			run: async (context) => {
				contexts.push(context);
				context.reportProgress({ fraction: 0.5 });
			},
		});
		expect(registered.get("refresh")?.label).toBe("刷新数据");

		trigger("other", "session-of-another-window");
		trigger();
		await vi.waitFor(() => expect(finished).toEqual([{ runId: "run-1", status: "success" }]));
		expect(contexts).toMatchObject([{ reason: "schedule", lastRunAt: 5, attempt: 1 }]);
		expect(progress).toEqual([{ fraction: 0.5 }]);
	});

	it("retries before reporting the failure", async () => {
		const { schedule } = createApi();
		const attempts: number[] = [];
		schedule.register({
			id: "refresh",
			label: "Refresh",
			retry: { attempts: 2, delayMs: 0 },
			run: ({ attempt }) => {
				attempts.push(attempt);
				throw new Error(`HTTP 50${attempt}`);
			},
		});
		trigger();
		await vi.waitFor(() => expect(finished).toEqual([{ runId: "run-1", status: "failed", error: "HTTP 503" }]));
		expect(attempts).toEqual([1, 2, 3]);
	});

	it("aborts the handler and does not retry a cancelled run", async () => {
		const { schedule } = createApi();
		const attempts: number[] = [];
		const run = ({ signal, attempt }: PluginScheduleRunContext) => {
			attempts.push(attempt);
			return new Promise<void>((_resolve, reject) => {
				signal.addEventListener("abort", () => reject(new Error("aborted")));
			});
		};
		schedule.register({ id: "refresh", label: "Refresh", retry: { attempts: 3, delayMs: 0 }, run });
		trigger();
		abortRun({ sessionId: SESSION, runId: "run-1" });
		await vi.waitFor(() => expect(finished).toEqual([{ runId: "run-1", status: "cancelled" }]));
		expect(attempts).toEqual([1]);
	});

	it("ends as cancelled without running the task again when aborted during the retry wait", async () => {
		const { schedule } = createApi();
		const attempts: number[] = [];
		schedule.register({
			id: "refresh",
			label: "Refresh",
			retry: { attempts: 3, delayMs: 60_000 },
			run: ({ attempt }) => {
				attempts.push(attempt);
				throw new Error(`HTTP 50${attempt}`);
			},
		});
		trigger();
		await vi.waitFor(() => expect(attempts).toEqual([1]));
		await new Promise((resolve) => setTimeout(resolve, 0));
		abortRun({ sessionId: SESSION, runId: "run-1" });
		await vi.waitFor(() => expect(finished).toEqual([{ runId: "run-1", status: "cancelled" }]));
		expect(attempts).toEqual([1]);
	});

	it("aborts a pending retry and stops the task when its registration is disposed", async () => {
		const { schedule } = createApi();
		const attempts: number[] = [];
		const handle = schedule.register({
			id: "refresh",
			label: "Refresh",
			retry: { attempts: 3, delayMs: 60_000 },
			run: ({ attempt }) => {
				attempts.push(attempt);
				throw new Error(`HTTP 50${attempt}`);
			},
		});
		trigger();
		await vi.waitFor(() => expect(attempts).toEqual([1]));
		await new Promise((resolve) => setTimeout(resolve, 0));
		handle.dispose();
		await vi.waitFor(() => expect(finished).toEqual([{ runId: "run-1", status: "cancelled" }]));
		expect(attempts).toEqual([1]);
	});

	it("rejects mistakes on the register line and requires permission", () => {
		const run = () => undefined;
		const { schedule } = createApi();
		expect(() => schedule.register({ id: "refresh", label: "Refresh", every: { minutes: 1 }, run })).toThrow(
			"5 minutes",
		);
		schedule.register({ id: "refresh", label: "Refresh", run });
		expect(() => schedule.register({ id: "refresh", label: "Refresh", run })).toThrow("already registered");
		expect(() => createApi([]).schedule.register({ id: "a", label: "A", run })).toThrow("schedule.register");
	});

	it("unregisters on dispose, and keeps a task registered again under the same id", async () => {
		const { schedule } = createApi();
		const run = () => undefined;
		schedule.register({ id: "refresh", label: "Refresh", run }).dispose();
		schedule.register({ id: "refresh", label: "Refresh", run });
		await Promise.resolve();
		await Promise.resolve();
		expect([...registered.keys()]).toEqual(["refresh"]);

		schedule.register({ id: "other", label: "Other", run }).dispose();
		await vi.waitFor(() => expect([...registered.keys()]).toEqual(["refresh"]));
	});
});
