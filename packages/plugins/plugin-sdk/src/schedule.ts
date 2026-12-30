import type { Disposable } from "./disposable.js";

/** Added together. Between 5 minutes and 31 days. */
export interface PluginScheduleInterval {
	readonly minutes?: number;
	readonly hours?: number;
	readonly days?: number;
}

export interface PluginScheduleProgress {
	/** 0 to 1. Omit when the total is unknown. */
	readonly fraction?: number;
	readonly message?: string;
}

export interface PluginScheduleRunContext {
	/** Aborted on cancel, on timeout, when the task is disposed and when the plugin stops. */
	readonly signal: AbortSignal;
	readonly reason: "schedule" | "manual";
	/** Start of the previous run in epoch milliseconds, also across restarts. */
	readonly lastRunAt: number | null;
	/** 1 for the first attempt; higher while retrying. */
	readonly attempt: number;
	reportProgress(progress: PluginScheduleProgress): void;
}

export interface PluginScheduleTask {
	/** Unique within the plugin and stable across versions: the run history is stored under it. */
	readonly id: string;
	/** Shown to the user on the plugin's detail page. `%key%` uses the plugin's own catalog. */
	readonly label: string;
	/** Time between two starts. Omit both `every` and `cron` for a task that only runs on `runNow()`. */
	readonly every?: PluginScheduleInterval;
	/** Five-field cron expression in the user's time zone, at most every 5 minutes. */
	readonly cron?: string;
	/**
	 * What to do about runs missed while Astravia was closed or the computer slept.
	 * `"once"` (default) runs one time soon after, however many were missed; `false` waits for the next time.
	 */
	readonly catchUp?: "once" | false;
	/** Repeat a failed run. `attempts` counts retries, up to 5. */
	readonly retry?: { readonly attempts: number; readonly delayMs?: number };
	/** Limit for one run including its retries. Defaults to 30 minutes, at most 2 hours. */
	readonly timeoutMs?: number;
	/** Throw to report a failure. */
	run(context: PluginScheduleRunContext): void | Promise<void>;
}

export interface PluginScheduleStatus {
	readonly id: string;
	readonly label: string;
	readonly state: "idle" | "running";
	/** The user turned the automatic runs off. `runNow()` still works. */
	readonly disabled: boolean;
	readonly lastRunAt: number | null;
	readonly lastFinishedAt: number | null;
	/** `"interrupted"`: the app or the plugin stopped before the run finished. */
	readonly lastStatus: "success" | "failed" | "cancelled" | "interrupted" | null;
	readonly lastError: string | null;
	/** `null` when disabled or when the task only runs on `runNow()`. */
	readonly nextRunAt: number | null;
	readonly progress: PluginScheduleProgress | null;
}

export interface PluginScheduleHandle extends Disposable {
	/** Start a run now. Resolves to `false` when one is already running; does not wait for the end. */
	runNow(): Promise<boolean>;
	/** Abort the current run, if any. */
	cancel(): Promise<void>;
	getStatus(): Promise<PluginScheduleStatus>;
	onDidChange(listener: (status: PluginScheduleStatus) => void): Disposable;
}

/** Background tasks owned by the host clock. Requires `schedule.register` and Plugin API `^2.23.0`. */
export interface PluginScheduleApi {
	/**
	 * Register a task, normally once in `activate()`. Runs while Astravia is running, also with its window
	 * closed; nothing runs after Astravia quit. Runs of one task never overlap.
	 */
	register(task: PluginScheduleTask): PluginScheduleHandle;
}
