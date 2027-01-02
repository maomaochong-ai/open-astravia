import type { BeeState } from "../swarm/PixelBee";
import type { HostSession, HostTask, HostTaskStatus } from "../data";

/**
 * 官网蜂巢视图的本地视图模型：只用 HostSession/HostTask 推导，同时支持可选的本地扩展字段。
 * 不依赖宿主包，与 packages/theme-ui/src/swarm 的语义保持一致。
 */

export type HiveBeeState = BeeState;

export type HivePostIntent = "question" | "reply" | "inform";

export type HiveSystemEvent =
	| { readonly kind: "landed"; readonly worker: string; readonly files: number; readonly verdict: HiveLandingVerdict }
	| { readonly kind: "discarded"; readonly worker: string }
	| { readonly kind: "retired"; readonly worker: string }
	| { readonly kind: "conflict"; readonly worker: string; readonly files: number }
	| { readonly kind: "directive"; readonly worker: string; readonly excerpt: string };

export type HiveLandingVerdict = "none" | "verified" | "outdated";

export type HiveBoardPost =
	| {
			readonly kind: "message";
			readonly seq: number;
			readonly from: string;
			readonly to: readonly string[];
			readonly intent: HivePostIntent;
			readonly text: string;
			readonly time: string;
			readonly reply?: string;
	  }
	| { readonly kind: "system"; readonly seq: number; readonly event: HiveSystemEvent; readonly time: string };

export interface HiveCallout {
	readonly from: string;
	readonly to: string;
	readonly intent: "question" | "inform";
}

export interface HiveWaitingFor {
	readonly what: string;
	readonly minutes: number;
}

export type HiveBlockedCause =
	| { readonly kind: "sync-conflict"; readonly files: number }
	| { readonly kind: "request-failed" };

export type HiveTodoStatus = "pending" | "in_progress" | "done";

export interface HiveTodoItem {
	readonly content: string;
	readonly status: HiveTodoStatus;
}

export interface HiveWorkerInfo {
	readonly owner: string;
	readonly tasks: readonly HostTask[];
	readonly state: HiveBeeState;
	readonly todo: { readonly done: number; readonly total: number };
	readonly todos: readonly HiveTodoItem[];
	readonly costUsd: number;
	readonly unlandedFiles: number;
	readonly waitingFor?: HiveWaitingFor;
	readonly blockedCause?: HiveBlockedCause;
}

export type HiveLandingStatus = "pending" | "landed" | "undone" | "discarded" | "restored";

export interface HiveLandingFile {
	readonly file: string;
	readonly stat: string;
}

export interface HiveLandingRecord {
	readonly id: string;
	readonly worker: string;
	readonly at: number;
	readonly time: string;
	readonly files: readonly HiveLandingFile[];
	readonly initialStatus: HiveLandingStatus;
	readonly verified?: boolean;
	readonly verdictOutdated?: boolean;
}

/** 新增中文 key 的集中表（待 en.ts 统一补齐）；组件把值交给 t()。 */
export const HIVE_STATE_LABELS: Readonly<Record<HiveBeeState, string>> = {
	working: "工作中",
	waiting: "等待中",
	blocked: "受阻",
	queued: "排队中",
	idle: "空闲",
	retired: "已退役",
	paused: "已暂停",
};

export const HIVE_TASK_STATUS_LABELS: Readonly<Record<HostTaskStatus, string>> = {
	done: "已完成",
	doing: "进行中",
	todo: "未开始",
};

export const HIVE_INTENT_LABELS: Readonly<Record<HivePostIntent, string>> = {
	question: "问",
	reply: "回复",
	inform: "告知",
};

export const HIVE_SYSTEM_TAGS: Readonly<Record<HiveSystemEvent["kind"], string>> = {
	landed: "落地",
	discarded: "丢弃",
	retired: "退役",
	conflict: "冲突",
	directive: "指令",
};

/** 留言板与蜂巢图共用的时间线：旧 → 新。 */
export const HIVE_POSTS: readonly HiveBoardPost[] = [
	{
		kind: "message",
		seq: 1,
		from: "scout",
		to: ["queen"],
		intent: "inform",
		text: "同类周报的订阅入口都放在首页顶部。",
		time: "9 分钟前",
		reply: "收到，我按这个结论调整表单位置。",
	},
	{
		kind: "message",
		seq: 2,
		from: "cover",
		to: ["queen"],
		intent: "inform",
		text: "封面结构已搭好，等窗口组件合入。",
		time: "7 分钟前",
		reply: "好，我这边等窗口组件合入后再检查间距。",
	},
	{
		kind: "system",
		seq: 3,
		event: { kind: "landed", worker: "cover", files: 2, verdict: "verified" },
		time: "6 分钟前",
	},
	{
		kind: "message",
		seq: 4,
		from: "window",
		to: ["queen"],
		intent: "reply",
		text: "窗口组件已完成，待移动端检查。",
		time: "5 分钟前",
		reply: "移动端布局我来接，稍后同步结果。",
	},
	{
		kind: "message",
		seq: 5,
		from: "i18n",
		to: ["queen"],
		intent: "inform",
		text: "中英文案已同步，还剩两条待校对。",
		time: "3 分钟前",
		reply: "剩下两条我来补，完成后回复在这里。",
	},
	{
		kind: "system",
		seq: 6,
		event: { kind: "directive", worker: "window", excerpt: "先别合入，等移动端检查完再说" },
		time: "2 分钟前",
	},
	{
		kind: "message",
		seq: 7,
		from: "window",
		to: ["mobile"],
		intent: "question",
		text: "移动端布局谁来接？@mobile 看完麻烦回复。",
		time: "刚刚",
		reply: "移动端布局我来接，稍后同步结果。",
	},
	{
		kind: "system",
		seq: 8,
		event: { kind: "conflict", worker: "i18n", files: 2 },
		time: "刚刚",
	},
	{
		kind: "system",
		seq: 9,
		event: { kind: "discarded", worker: "mobile" },
		time: "刚刚",
	},
	{
		kind: "system",
		seq: 10,
		event: { kind: "retired", worker: "scout" },
		time: "刚刚",
	},
];

/** 蜂巢图上的流线：提问连线会在目标格子上闪烁提示环。 */
export const HIVE_CALLOUTS: readonly HiveCallout[] = [
	{ from: "window", to: "mobile", intent: "question" },
	{ from: "queen", to: "scout", intent: "inform" },
	{ from: "cover", to: "window", intent: "inform" },
];

/** 落地记录：新的在前。 */
export const HIVE_LANDINGS: readonly HiveLandingRecord[] = [
	{
		id: "land-i18n",
		worker: "i18n",
		at: 5,
		time: "刚刚",
		initialStatus: "pending",
		files: [
			{ file: "website/src/i18n/en/swarm.json", stat: "+12 −2" },
			{ file: "website/src/i18n/zh/swarm.json", stat: "+12 −2" },
			{ file: "website/src/i18n/zh/proofread.md", stat: "+4 −1" },
		],
	},
	{
		id: "land-window",
		worker: "window",
		at: 4,
		time: "3 分钟前",
		initialStatus: "landed",
		verdictOutdated: true,
		files: [
			{ file: "website/src/routes/api/subscribe.ts", stat: "+52 −3" },
			{ file: "website/src/routes/api/subscribe.test.ts", stat: "+21 −0" },
		],
	},
	{
		id: "land-cover",
		worker: "cover",
		at: 3,
		time: "5 分钟前",
		initialStatus: "landed",
		verified: true,
		files: [
			{ file: "website/src/components/SubscribeForm.tsx", stat: "+64 −0" },
			{ file: "website/src/components/subscribe.css", stat: "+38 −0" },
			{ file: "website/src/components/SubscribeForm.test.tsx", stat: "+18 −0" },
		],
	},
	{
		id: "land-mobile",
		worker: "mobile",
		at: 2,
		time: "7 分钟前",
		initialStatus: "discarded",
		files: [{ file: "website/src/components/SubscribeForm.mobile.tsx", stat: "+24 −0" }],
	},
	{
		id: "land-scout",
		worker: "scout",
		at: 1,
		time: "9 分钟前",
		initialStatus: "landed",
		verified: true,
		files: [{ file: "website/src/content/subscribe-research.md", stat: "+33 −0" }],
	},
];

type UnknownRecord = Readonly<Record<string, unknown>>;

function asRecord(value: unknown): UnknownRecord | null {
	return value !== null && typeof value === "object" && !Array.isArray(value)
		? (value as UnknownRecord)
		: null;
}

function readString(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}

function readNumber(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function isBeeState(value: string): value is HiveBeeState {
	return (
		value === "working" ||
		value === "waiting" ||
		value === "blocked" ||
		value === "queued" ||
		value === "idle" ||
		value === "retired" ||
		value === "paused"
	);
}

function sessionExtension(session: HostSession): UnknownRecord | null {
	return asRecord((session as unknown as UnknownRecord).hive);
}

function readWorkerExtension(
	session: HostSession,
	owner: string,
): {
	readonly state?: HiveBeeState;
	readonly waitingFor?: HiveWaitingFor;
	readonly blockedCause?: HiveBlockedCause;
	readonly todo?: { readonly done: number; readonly total: number };
	readonly todos?: readonly HiveTodoItem[];
	readonly costUsd?: number;
	readonly unlandedFiles?: number;
} {
	const workers = asRecord(sessionExtension(session)?.workers);
	const raw = asRecord(workers?.[owner]);
	if (!raw) return {};
	const rawState = readString(raw.state);
	const state = rawState && isBeeState(rawState) ? rawState : undefined;

	const waitingRaw = asRecord(raw.waitingFor);
	const waitingWhat = waitingRaw ? readString(waitingRaw.what) : undefined;
	const waitingMinutes = waitingRaw ? readNumber(waitingRaw.minutes) : undefined;
	const waitingFor =
		waitingWhat !== undefined && waitingMinutes !== undefined
			? { what: waitingWhat, minutes: Math.max(0, Math.floor(waitingMinutes)) }
			: undefined;

	const blockedRaw = asRecord(raw.blockedCause);
	let blockedCause: HiveBlockedCause | undefined;
	if (blockedRaw?.kind === "sync-conflict") {
		blockedCause = { kind: "sync-conflict", files: Math.max(0, Math.floor(readNumber(blockedRaw.files) ?? 0)) };
	} else if (blockedRaw?.kind === "request-failed") {
		blockedCause = { kind: "request-failed" };
	}

	const todoRaw = asRecord(raw.todo);
	const todoDone = todoRaw ? readNumber(todoRaw.done) : undefined;
	const todoTotal = todoRaw ? readNumber(todoRaw.total) : undefined;
	const todo =
		todoDone !== undefined && todoTotal !== undefined && todoTotal >= 0
			? { done: Math.min(Math.max(0, Math.floor(todoDone)), Math.floor(todoTotal)), total: Math.floor(todoTotal) }
			: undefined;

	let todos: readonly HiveTodoItem[] | undefined;
	if (Array.isArray(raw.todos)) {
		const parsed: HiveTodoItem[] = [];
		for (const entry of raw.todos) {
			const item = asRecord(entry);
			const content = item ? readString(item.content) : undefined;
			const status = item ? readString(item.status) : undefined;
			if (content !== undefined && (status === "pending" || status === "in_progress" || status === "done")) {
				parsed.push({ content, status });
			}
		}
		todos = parsed;
	}

	const costUsd = readNumber(raw.costUsd);
	const unlandedFiles = readNumber(raw.unlandedFiles);
	return {
		state,
		waitingFor,
		blockedCause,
		todo,
		todos,
		costUsd: costUsd !== undefined && costUsd >= 0 ? costUsd : undefined,
		unlandedFiles: unlandedFiles !== undefined && unlandedFiles >= 0 ? Math.floor(unlandedFiles) : undefined,
	};
}

function baseTaskStatus(tasks: readonly HostTask[]): HostTaskStatus {
	if (tasks.some((task) => task.status === "doing")) return "doing";
	if (tasks.length > 0 && tasks.every((task) => task.status === "done")) return "done";
	return "todo";
}

function derivedCost(tasks: readonly HostTask[]): number {
	let total = 0;
	for (const task of tasks) {
		if (task.status === "done") total += 0.18;
		else if (task.status === "doing") total += 0.26;
		else total += 0.03;
	}
	return Math.round(total * 100) / 100;
}

export function hiveOwners(session: HostSession): string[] {
	return [...new Set(session.tasks.map((task) => task.owner))];
}

export function hiveWorkerInfo(
	session: HostSession,
	owner: string,
	paused: boolean,
	ended: boolean,
): HiveWorkerInfo {
	const tasks = session.tasks.filter((task) => task.owner === owner);
	const ext = readWorkerExtension(session, owner);
	const taskStatus = baseTaskStatus(tasks);
	const derivedState: HiveBeeState = ext.state
		? ext.state
		: ext.blockedCause
			? "blocked"
			: ext.waitingFor
				? "waiting"
				: taskStatus === "doing"
					? "working"
					: taskStatus === "done"
						? "idle"
						: "queued";
	const state: HiveBeeState = ended
		? "retired"
		: paused && derivedState !== "retired"
			? "paused"
			: derivedState;
	const todo = ext.todo ?? {
		done: tasks.filter((task) => task.status === "done").length,
		total: tasks.length,
	};
	const todos: readonly HiveTodoItem[] =
		ext.todos ??
		tasks.map((task) => ({
			content: task.label,
			status: task.status === "done" ? "done" : task.status === "doing" ? "in_progress" : "pending",
		}));
	return {
		owner,
		tasks,
		state,
		todo,
		todos,
		costUsd: ext.costUsd ?? derivedCost(tasks),
		unlandedFiles: ext.unlandedFiles ?? tasks.filter((task) => task.status !== "done").length,
		waitingFor: ext.waitingFor,
		blockedCause: ext.blockedCause,
	};
}

export function hiveStateLabel(state: HiveBeeState, tr: (key: string) => string): string {
	return tr(HIVE_STATE_LABELS[state]);
}

export function hiveStatusDetail(info: HiveWorkerInfo, tr: (key: string) => string): string | null {
	if (info.state === "paused" || info.state === "retired") return null;
	if (info.state === "waiting" && info.waitingFor) {
		return tr("{what} · {n} 分")
			.replace("{what}", info.waitingFor.what)
			.replace("{n}", String(info.waitingFor.minutes));
	}
	if (info.state === "blocked" && info.blockedCause) {
		return info.blockedCause.kind === "sync-conflict"
			? tr("同步冲突 · {n} 个文件").replace("{n}", String(info.blockedCause.files))
			: tr("请求失败");
	}
	return null;
}

export function formatHiveCost(usd: number): string {
	return `$${usd.toFixed(2)}`;
}

export function hiveTotalCost(session: HostSession, paused: boolean, ended: boolean): number {
	return hiveOwners(session).reduce(
		(sum, owner) => sum + hiveWorkerInfo(session, owner, paused, ended).costUsd,
		0,
	);
}

export function hivePostWorker(post: HiveBoardPost): string {
	return post.kind === "message" ? post.from : post.event.worker;
}

export function hivePostMentions(post: HiveBoardPost): readonly string[] {
	if (post.kind === "message") return post.to;
	const event = post.event;
	if (event.kind === "conflict") return [event.worker];
	return [];
}

export function hiveSystemText(event: HiveSystemEvent, tr: (key: string) => string): string {
	switch (event.kind) {
		case "landed": {
			const base =
				event.verdict === "verified"
					? tr("蜂后落地了 @{worker} 的改动 · {n} 个文件 · 已核验")
					: event.verdict === "outdated"
						? tr("蜂后落地了 @{worker} 的改动 · {n} 个文件 · 已过期")
						: tr("蜂后落地了 @{worker} 的改动 · {n} 个文件");
			return base.replace("{worker}", event.worker).replace("{n}", String(event.files));
		}
		case "discarded":
			return tr("@{worker} 的改动已丢弃，可在落地记录中恢复").replace("{worker}", event.worker);
		case "retired":
			return tr("@{worker} 已退役").replace("{worker}", event.worker);
		case "conflict":
			return tr("@{worker} 同步冲突 · {n} 个文件")
				.replace("{worker}", event.worker)
				.replace("{n}", String(event.files));
		case "directive":
			return tr("你私下给 @{worker} 下了指示：{excerpt}")
				.replace("{worker}", event.worker)
				.replace("{excerpt}", event.excerpt);
	}
}
