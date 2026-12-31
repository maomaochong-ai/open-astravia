/** 插件定时任务的定义校验与触发时刻计算；renderer 注册时先校验，主进程不信任它、再校验一遍。 */
import type { PluginScheduleTask } from "@astravia-org/plugin-sdk";
import { isValidCronExpression, nextFireTime } from "./automation-timing.js";

export const MIN_PLUGIN_SCHEDULE_INTERVAL_MS = 5 * 60_000;
const MAX_INTERVAL_MS = 31 * 24 * 60 * 60_000;
const DEFAULT_TIMEOUT_MS = 30 * 60_000;
const MAX_TIMEOUT_MS = 2 * 60 * 60_000;

/** 注册时传给主进程的部分：不含处理函数与重试（两者在 renderer 执行）。 */
export interface PluginScheduleDefinition {
	readonly id: string;
	readonly label: string;
	readonly trigger: PluginScheduleTrigger | null;
	readonly catchUp: boolean;
	readonly timeoutMs: number;
}

export type PluginScheduleTrigger =
	| { readonly kind: "every"; readonly intervalMs: number }
	| { readonly kind: "cron"; readonly expression: string };

export type PluginScheduleInput = Pick<PluginScheduleTask, "id" | "label" | "every" | "cron" | "catchUp" | "timeoutMs">;

export function parsePluginSchedule(input: PluginScheduleInput): PluginScheduleDefinition {
	if (typeof input?.id !== "string" || !/^[A-Za-z0-9][\w.-]{0,63}$/.test(input.id)) {
		throw new Error("Schedule id must be 1-64 letters, digits, '.', '_' or '-'");
	}
	const label = typeof input.label === "string" ? input.label.trim() : "";
	if (!label || label.length > 120) throw new Error(`Schedule ${input.id} needs a label of 1-120 characters`);
	if (input.every !== undefined && input.cron !== undefined) {
		throw new Error(`Schedule ${input.id} cannot use both every and cron`);
	}
	if (input.timeoutMs !== undefined && !(Number.isFinite(input.timeoutMs) && input.timeoutMs > 0)) {
		throw new Error(`Schedule ${input.id} timeoutMs must be a positive number`);
	}
	return {
		id: input.id,
		label,
		trigger: parseTrigger(input),
		catchUp: input.catchUp !== false,
		timeoutMs: Math.min(input.timeoutMs ?? DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS),
	};
}

function parseTrigger(input: PluginScheduleInput): PluginScheduleTrigger | null {
	if (input.every !== undefined) {
		const raw: unknown = input.every;
		if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
			throw new Error(`Schedule ${input.id} every must be an object with minutes, hours or days`);
		}
		const record = raw as Record<string, unknown>;
		const parts: Record<"minutes" | "hours" | "days", number> = { minutes: 0, hours: 0, days: 0 };
		for (const name of ["minutes", "hours", "days"] as const) {
			const value = record[name] ?? 0;
			if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
				throw new Error(`Schedule ${input.id} ${name} must be a non-negative finite number`);
			}
			parts[name] = value;
		}
		const intervalMs = (parts.minutes + parts.hours * 60 + parts.days * 24 * 60) * 60_000;
		if (!(intervalMs >= MIN_PLUGIN_SCHEDULE_INTERVAL_MS && intervalMs <= MAX_INTERVAL_MS)) {
			throw new Error(`Schedule ${input.id} interval must be between 5 minutes and 31 days`);
		}
		return { kind: "every", intervalMs };
	}
	if (input.cron === undefined) return null;
	const expression = typeof input.cron === "string" ? input.cron.trim() : "";
	if (!isValidCronExpression(expression)) throw new Error(`Schedule ${input.id} has an invalid cron expression`);
	const trigger = { kind: "cron", expression } as const;
	// 只看接下来的一段：`0,1 9 * * *` 这种平时很疏、个别挨得很近的也要拦下。
	let previous = nextTriggerTime(trigger, Date.now());
	for (let index = 0; index < 60 && previous !== null; index++) {
		const next = nextTriggerTime(trigger, previous);
		if (next !== null && next - previous < MIN_PLUGIN_SCHEDULE_INTERVAL_MS) {
			throw new Error(`Schedule ${input.id} must not run more often than every 5 minutes`);
		}
		previous = next;
	}
	return trigger;
}

/** `after` 之后的下一次触发。 */
export function nextTriggerTime(trigger: PluginScheduleTrigger, after: number): number | null {
	return trigger.kind === "every"
		? after + trigger.intervalMs
		: nextFireTime({ kind: "custom", cron: trigger.expression }, after);
}
