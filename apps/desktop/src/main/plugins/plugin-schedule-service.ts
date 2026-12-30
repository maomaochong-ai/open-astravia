import { randomUUID } from "node:crypto";
import type { PluginScheduleProgress, PluginScheduleStatus } from "@astravia-org/plugin-sdk";
import type { PluginScheduleAbortEvent, PluginScheduleRunEvent } from "../../shared/plugin-host-ipc.js";
import {
	nextTriggerTime,
	type PluginScheduleDefinition,
	type PluginScheduleTrigger,
} from "../../shared/plugin-schedule.js";
import type { PluginScheduleRecord, PluginScheduleStore } from "./plugin-schedule-store.js";

/** 插件启动后先让应用忙完，再开始补跑。 */
const STARTUP_DELAY_MS = 15_000;
/** 系统睡眠时定时器不走，所以最多隔这么久就醒来核对一次真实时间。 */
const MAX_TIMER_MS = 60_000;
/** 晚于这个时长才算「错过」，否则只是定时器的正常误差。 */
const MISSED_AFTER_MS = 5 * 60_000;
const ABORT_GRACE_MS = 10_000;
const MAX_CONCURRENT_SCHEDULED_RUNS = 2;

/** 注册任务的那个插件实例；运行请求只发给它。 */
export interface PluginScheduleOwner {
	readonly pluginId: string;
	readonly sessionId: string;
	run(event: PluginScheduleRunEvent): void;
	abort(event: PluginScheduleAbortEvent): void;
}

export interface PluginScheduleRunResult {
	readonly status: "success" | "failed" | "cancelled";
	readonly error?: string;
}

interface Registration {
	readonly owner: PluginScheduleOwner;
	readonly definition: PluginScheduleDefinition;
	readonly registeredAt: number;
}

interface ActiveRun {
	readonly runId: string;
	readonly registration: Registration;
	readonly reason: "schedule" | "manual";
	readonly timeout: NodeJS.Timeout;
	progress: PluginScheduleProgress | null;
	/** 已请求中止：超过宽限期仍没有回音就按这个结果收尾。 */
	aborting?: { readonly result: PluginScheduleRunResult; readonly timer: NodeJS.Timeout };
}

/**
 * 插件定时任务的时钟（ADR-0198）。何时运行、运行记录和用户开关都在主进程，处理函数留在插件里执行。
 */
export class PluginScheduleService {
	/** 同一插件可能在多个窗口里各注册一份，最后注册的那份负责运行，它离开后由前一份接手。 */
	private readonly registrations = new Map<string, Registration[]>();
	private readonly runs = new Map<string, ActiveRun>();
	private timer: NodeJS.Timeout | undefined;

	constructor(
		private readonly store: PluginScheduleStore,
		private readonly onChanged: (pluginId: string, status: PluginScheduleStatus) => void,
	) {}

	register(owner: PluginScheduleOwner, definition: PluginScheduleDefinition): void {
		const key = taskKey(owner.pluginId, definition.id);
		const now = Date.now();
		if (!this.store.get(owner.pluginId, definition.id)) {
			this.store.update(owner.pluginId, definition.id, { since: now });
		}
		const others = (this.registrations.get(key) ?? []).filter((entry) => entry.owner.sessionId !== owner.sessionId);
		this.registrations.set(key, [...others, { owner, definition, registeredAt: now }]);
		this.publish(key);
		this.arm();
	}

	unregister(sessionId: string, taskId?: string): void {
		for (const [key, entries] of [...this.registrations]) {
			const leaving = entries.find(
				(entry) => entry.owner.sessionId === sessionId && (taskId === undefined || entry.definition.id === taskId),
			);
			if (!leaving) continue;
			const run = this.runs.get(key);
			if (run?.registration.owner.sessionId === sessionId) {
				this.dropRun(key, run);
				leaving.owner.abort({ sessionId, runId: run.runId });
			}
			const remaining = entries.filter((entry) => entry !== leaving);
			if (remaining.length > 0) this.registrations.set(key, remaining);
			else this.registrations.delete(key);
		}
		this.arm();
	}

	/** 已经在运行时返回 false。用户关掉自动运行后仍可手动运行。 */
	runNow(pluginId: string, taskId: string): boolean {
		const key = taskKey(pluginId, taskId);
		return this.start(key, this.require(key), "manual");
	}

	cancel(pluginId: string, taskId: string): void {
		this.abort(taskKey(pluginId, taskId), { status: "cancelled" });
	}

	reportProgress(sessionId: string, runId: string, progress: PluginScheduleProgress): void {
		const entry = this.findRun(sessionId, runId);
		if (!entry) return;
		entry.run.progress = progress;
		this.publish(entry.key);
	}

	finish(sessionId: string, runId: string, result: PluginScheduleRunResult): void {
		const entry = this.findRun(sessionId, runId);
		if (!entry) return;
		// 中止之后处理函数怎么收尾都不改变原因，但抢先成功的算成功。
		this.complete(
			entry.key,
			entry.run,
			result.status === "success" ? result : (entry.run.aborting?.result ?? result),
		);
	}

	status(pluginId: string, taskId: string): PluginScheduleStatus {
		const key = taskKey(pluginId, taskId);
		return this.toStatus(key, this.require(key));
	}

	/** 会自动运行的任务；只能手动触发的不列，它们没有可关的东西。 */
	list(pluginId: string): PluginScheduleStatus[] {
		return [...this.registrations].flatMap(([key, entries]) => {
			const current = entries.at(-1);
			return current && current.owner.pluginId === pluginId && current.definition.trigger
				? [this.toStatus(key, current)]
				: [];
		});
	}

	setDisabled(pluginId: string, taskId: string, disabled: boolean): void {
		const key = taskKey(pluginId, taskId);
		this.require(key);
		this.store.update(pluginId, taskId, { disabled });
		this.publish(key);
		this.arm();
	}

	clear(pluginId: string): void {
		this.store.clear(pluginId);
	}

	dispose(): void {
		clearTimeout(this.timer);
		for (const [key, run] of [...this.runs]) this.dropRun(key, run);
		this.registrations.clear();
	}

	private tick(): void {
		const now = Date.now();
		const due = [...this.registrations.keys()]
			.flatMap((key) => {
				const registration = this.registrations.get(key)?.at(-1);
				const at = registration ? this.nextRunAt(registration, now) : null;
				return registration && at !== null && at <= now && !this.runs.has(key) ? [{ key, registration, at }] : [];
			})
			.sort((left, right) => left.at - right.at);
		for (const { key, registration } of due) {
			const scheduled = [...this.runs.values()].filter((run) => run.reason === "schedule").length;
			if (scheduled >= MAX_CONCURRENT_SCHEDULED_RUNS) break;
			this.start(key, registration, "schedule");
		}
		this.arm();
	}

	private arm(): void {
		clearTimeout(this.timer);
		this.timer = undefined;
		const now = Date.now();
		const times = [...this.registrations].flatMap(([key, entries]) => {
			const current = entries.at(-1);
			const at = current && !this.runs.has(key) ? this.nextRunAt(current, now) : null;
			return at === null ? [] : [at];
		});
		if (times.length === 0) return;
		// 已到期却没启动的在等名额，有任务结束时会立刻重新核对，这里不需要抢着醒。
		const wait = Math.min(...times) - now;
		this.timer = setTimeout(() => this.tick(), Math.min(MAX_TIMER_MS, Math.max(1_000, wait)));
		this.timer.unref();
	}

	private start(key: string, registration: Registration, reason: "schedule" | "manual"): boolean {
		if (this.runs.has(key)) return false;
		const { owner, definition } = registration;
		const lastRunAt = this.store.get(owner.pluginId, definition.id)?.lastStartedAt ?? null;
		const run: ActiveRun = {
			runId: randomUUID(),
			registration,
			reason,
			progress: null,
			timeout: setTimeout(() => this.abort(key, { status: "failed", error: "Timed out" }), definition.timeoutMs),
		};
		run.timeout.unref();
		this.runs.set(key, run);
		// 先记开始时间再运行：另一个 Astravia 进程看到后就不会重复跑同一次。
		this.store.update(owner.pluginId, definition.id, { lastStartedAt: Date.now() });
		owner.run({ sessionId: owner.sessionId, taskId: definition.id, runId: run.runId, reason, lastRunAt });
		this.publish(key);
		return true;
	}

	private abort(key: string, result: PluginScheduleRunResult): void {
		const run = this.runs.get(key);
		if (!run || run.aborting) return;
		const timer = setTimeout(() => this.complete(key, run, result), ABORT_GRACE_MS);
		timer.unref();
		run.aborting = { result, timer };
		const { owner } = run.registration;
		owner.abort({ sessionId: owner.sessionId, runId: run.runId });
	}

	private complete(key: string, run: ActiveRun, result: PluginScheduleRunResult): void {
		if (this.runs.get(key) !== run) return;
		this.dropRun(key, run);
		const { owner, definition } = run.registration;
		this.store.update(owner.pluginId, definition.id, {
			lastFinishedAt: Date.now(),
			lastStatus: result.status,
			lastError: result.status === "failed" ? (result.error ?? "Unknown error") : null,
		});
		this.publish(key);
		this.tick();
	}

	private dropRun(key: string, run: ActiveRun): void {
		clearTimeout(run.timeout);
		if (run.aborting) clearTimeout(run.aborting.timer);
		this.runs.delete(key);
	}

	private nextRunAt(registration: Registration, now: number): number | null {
		const { owner, definition, registeredAt } = registration;
		const { trigger, catchUp } = definition;
		const record = this.store.get(owner.pluginId, definition.id);
		if (!trigger || record?.disabled) return null;
		const base = record?.lastStartedAt ?? null;
		const earliest = registeredAt + STARTUP_DELAY_MS;
		// 固定间隔的任务第一次注册就该有数据，不让用户先等满一个间隔。
		if (base === null && trigger.kind === "every" && catchUp) return earliest;
		const from = base ?? record?.since ?? registeredAt;
		if (!catchUp) return firstTriggerSince(trigger, from, now - MISSED_AFTER_MS);
		const due = nextTriggerTime(trigger, from);
		return due === null ? null : Math.max(due, earliest);
	}

	private toStatus(key: string, registration: Registration): PluginScheduleStatus {
		const { owner, definition } = registration;
		const record = this.store.get(owner.pluginId, definition.id);
		const run = this.runs.get(key);
		return {
			id: definition.id,
			label: definition.label,
			state: run ? "running" : "idle",
			disabled: record?.disabled ?? false,
			lastRunAt: record?.lastStartedAt ?? null,
			lastFinishedAt: record?.lastFinishedAt ?? null,
			lastStatus: !run && record && wasInterrupted(record) ? "interrupted" : (record?.lastStatus ?? null),
			lastError: record?.lastError ?? null,
			nextRunAt: this.nextRunAt(registration, Date.now()),
			progress: run?.progress ?? null,
		};
	}

	private publish(key: string): void {
		const registration = this.registrations.get(key)?.at(-1);
		if (registration) this.onChanged(registration.owner.pluginId, this.toStatus(key, registration));
	}

	private require(key: string): Registration {
		const registration = this.registrations.get(key)?.at(-1);
		if (!registration) throw new Error("Schedule is not registered");
		return registration;
	}

	private findRun(sessionId: string, runId: string): { key: string; run: ActiveRun } | undefined {
		for (const [key, run] of this.runs) {
			if (run.runId === runId && run.registration.owner.sessionId === sessionId) return { key, run };
		}
		return undefined;
	}
}

/** 从 `from` 起算的触发点里，第一个晚于 `cutoff` 的；更早的算错过，不再补。 */
function firstTriggerSince(trigger: PluginScheduleTrigger, from: number, cutoff: number): number | null {
	if (trigger.kind === "cron") return nextTriggerTime(trigger, Math.max(from, cutoff));
	const steps = Math.max(1, Math.floor((cutoff - from) / trigger.intervalMs) + 1);
	return from + steps * trigger.intervalMs;
}

/** 有开始、没有对应的结束：上次运行到一半，应用退出或插件被停用。 */
function wasInterrupted(record: PluginScheduleRecord): boolean {
	return record.lastStartedAt !== null && (record.lastFinishedAt ?? 0) < record.lastStartedAt;
}

function taskKey(pluginId: string, taskId: string): string {
	return `${pluginId}\n${taskId}`;
}
