import type { PluginScheduleApi, PluginScheduleProgress, PluginScheduleTask } from "@astravia-org/plugin-sdk";
import type { InstalledPlugin } from "@preload/api";
import type { PluginScheduleRunEvent } from "../../../../shared/plugin-host-ipc";
import { type PluginScheduleInput, parsePluginSchedule } from "../../../../shared/plugin-schedule";
import { resolvePluginDisplayText } from "./plugin-host-apis";
import { createPluginPermissionApi } from "./plugin-permissions";
import { logPluginRuntimeError } from "./plugin-runtime-log";

const MAX_RETRIES = 5;
const DEFAULT_RETRY_DELAY_MS = 60_000;
/** 处理函数可能逐条上报；界面跟得上这个频率就够了。 */
const PROGRESS_INTERVAL_MS = 250;

/** `ctx.schedule`：时钟与记录在主进程，处理函数在插件里执行。 */
export function createPluginScheduleApi(
	plugin: InstalledPlugin,
	sessionId: string,
	disposers: Array<() => void>,
	pendingRuntimeRegistrations: Promise<void>[],
): PluginScheduleApi {
	const host = window.astravia.pluginHost;
	const permissions = createPluginPermissionApi(plugin);
	const tasks = new Map<string, PluginScheduleTask>();
	const running = new Map<string, { controller: AbortController; taskId: string }>();
	let connected = false;

	const run = async (event: PluginScheduleRunEvent): Promise<void> => {
		const task = tasks.get(event.taskId);
		if (!task) return host.finishScheduleRun(sessionId, event.runId, { status: "cancelled" });
		const controller = new AbortController();
		running.set(event.runId, { controller, taskId: task.id });
		const { signal } = controller;
		const progress = createProgressReporter((value) => {
			void host.reportScheduleProgress(sessionId, event.runId, value).catch(() => undefined);
		});
		const retries = Math.min(MAX_RETRIES, Math.max(0, Math.floor(task.retry?.attempts ?? 0)));
		try {
			for (let attempt = 1; ; attempt++) {
				if (signal.aborted) {
					return await host.finishScheduleRun(sessionId, event.runId, { status: "cancelled" });
				}
				try {
					await task.run({
						signal,
						reason: event.reason,
						lastRunAt: event.lastRunAt,
						attempt,
						reportProgress: progress.report,
					});
					if (signal.aborted) {
						return await host.finishScheduleRun(sessionId, event.runId, { status: "cancelled" });
					}
					return await host.finishScheduleRun(sessionId, event.runId, { status: "success" });
				} catch (error) {
					if (signal.aborted) {
						return await host.finishScheduleRun(sessionId, event.runId, { status: "cancelled" });
					}
					logPluginRuntimeError(
						"plugin schedule run failed",
						{ pluginId: plugin.id, pluginVersion: plugin.activeVersion, stage: `schedule:${task.id}` },
						error,
					);
					if (attempt > retries) {
						const message = error instanceof Error ? error.message : String(error);
						return await host.finishScheduleRun(sessionId, event.runId, { status: "failed", error: message });
					}
					await waitUnlessAborted(task.retry?.delayMs ?? DEFAULT_RETRY_DELAY_MS, signal);
					if (signal.aborted) {
						return await host.finishScheduleRun(sessionId, event.runId, { status: "cancelled" });
					}
				}
			}
		} finally {
			progress.stop();
			running.delete(event.runId);
		}
	};

	/** 没用到定时任务的插件不必监听。 */
	const connect = (): void => {
		if (connected) return;
		connected = true;
		disposers.push(
			host.onScheduleRun((event) => {
				if (event.sessionId !== sessionId) return;
				void run(event).catch((error: unknown) => console.warn("Plugin schedule run report failed", error));
			}),
			host.onScheduleAbort((event) => {
				if (event.sessionId === sessionId) running.get(event.runId)?.controller.abort();
			}),
			() => {
				for (const entry of running.values()) entry.controller.abort();
			},
		);
	};

	return {
		register: (task) => {
			permissions.require("schedule.register");
			if (typeof task?.run !== "function") throw new Error("schedule.register() requires a run function");
			if (tasks.has(task.id)) throw new Error(`Schedule already registered: ${task.id}`);
			const input: PluginScheduleInput = {
				id: task.id,
				label: typeof task.label === "string" ? resolvePluginDisplayText(plugin, task.label) : task.label,
				every: task.every,
				cron: task.cron,
				catchUp: task.catchUp,
				timeoutMs: task.timeoutMs,
			};
			// 写错了要在 register 这一行抛出来，而不是变成一个没人接的异步错误。
			parsePluginSchedule(input);
			connect();
			tasks.set(task.id, task);
			const registered = host.registerSchedule(sessionId, input);
			pendingRuntimeRegistrations.push(registered);
			void registered.catch(() => undefined);

			let disposed = false;
			const dispose = (): void => {
				if (disposed) return;
				disposed = true;
				// 销毁时先中止该任务正在执行/等待重试的运行，避免插件释放后仍继续 task.run。
				for (const entry of running.values()) {
					if (entry.taskId === task.id) entry.controller.abort();
				}
				tasks.delete(task.id);
				void registered
					.then(() => (tasks.has(task.id) ? undefined : host.unregisterSchedule(sessionId, task.id)))
					.catch(() => undefined);
			};
			disposers.push(dispose);
			return {
				runNow: async () => {
					await registered;
					return host.runScheduleNow(sessionId, task.id);
				},
				cancel: async () => {
					await registered;
					await host.cancelSchedule(sessionId, task.id);
				},
				getStatus: async () => {
					await registered;
					return host.getScheduleStatus(sessionId, task.id);
				},
				onDidChange: (listener) => {
					const unsubscribe = host.onScheduleChanged((event) => {
						if (event.pluginId === plugin.id && event.status.id === task.id) listener(event.status);
					});
					disposers.push(unsubscribe);
					return { dispose: unsubscribe };
				},
				dispose,
			};
		},
	};
}

/** 首个进度立即发，之后合并，最后一个一定会发出去。 */
function createProgressReporter(send: (progress: PluginScheduleProgress) => void) {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let latest: PluginScheduleProgress | undefined;
	const flush = (): void => {
		timer = undefined;
		if (!latest) return;
		send(latest);
		latest = undefined;
		timer = setTimeout(flush, PROGRESS_INTERVAL_MS);
	};
	return {
		report: (progress: PluginScheduleProgress): void => {
			latest = progress;
			if (timer === undefined) flush();
		},
		stop: (): void => {
			clearTimeout(timer);
			latest = undefined;
		},
	};
}

function waitUnlessAborted(delayMs: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		if (signal.aborted) return resolve();
		const done = (): void => {
			clearTimeout(timer);
			signal.removeEventListener("abort", done);
			resolve();
		};
		const timer = setTimeout(done, Math.max(0, delayMs));
		signal.addEventListener("abort", done);
	});
}
