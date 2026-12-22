import { mainT } from "../i18n/index.js";
import type { WebhookMessage } from "../webhook/index.js";
import type { BatchTaskStatus } from "./batch-task-state.js";
import { type BatchProject, type BatchTask, DEFAULT_BATCH_TIMEOUT_MINUTES } from "./batch-task-storage.js";

/**
 * Render a duration in a human-friendly form, in the app language.
 *
 * 0–59s        → "42 s"  / "42 秒"
 * 1–59min      → "3 min 42 s" / "3 分 42 秒"
 * 1h+          → "1 h 24 min" / "1 小时 24 分"
 */
function formatDuration(ms: number): string {
	if (!Number.isFinite(ms) || ms < 0) return "—";
	const totalSec = Math.round(ms / 1000);
	if (totalSec < 60) return mainT("batchTask.duration.sec", { sec: totalSec });
	const min = Math.floor(totalSec / 60);
	const sec = totalSec % 60;
	if (min < 60) {
		return sec === 0 ? mainT("batchTask.duration.min", { min }) : mainT("batchTask.duration.minSec", { min, sec });
	}
	const hr = Math.floor(min / 60);
	const m2 = min % 60;
	return m2 === 0
		? mainT("batchTask.duration.hour", { hour: hr })
		: mainT("batchTask.duration.hourMin", { hour: hr, min: m2 });
}

/** Format a Date as `YYYY-MM-DD HH:mm:ss` in local time. */
function formatTimestamp(ms: number): string {
	const d = new Date(ms);
	const pad = (n: number): string => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/**
 * ASCII progress bar — 20 cells of `█` / `░`. The chosen cell chars render
 * with predictable width across Feishu and DingTalk's markdown renderers and
 * stay aligned in mobile.
 */
function progressBar(done: number, total: number, width = 20): string {
	if (total <= 0) return "░".repeat(width);
	const ratio = Math.max(0, Math.min(1, done / total));
	const filled = Math.round(ratio * width);
	return "█".repeat(filled) + "░".repeat(width - filled);
}

interface StatusCounts {
	pending: number;
	running: number;
	completed: number;
	failed: number;
	paused: number;
	total: number;
}

function countStatuses(tasks: BatchTask[]): StatusCounts {
	const counts: StatusCounts = {
		pending: 0,
		running: 0,
		completed: 0,
		failed: 0,
		paused: 0,
		total: tasks.length,
	};
	for (const t of tasks) {
		counts[t.status as BatchTaskStatus] = (counts[t.status as BatchTaskStatus] ?? 0) + 1;
	}
	return counts;
}

const STATUS_ROWS: readonly (keyof Omit<StatusCounts, "total" | "paused">)[] = [
	"completed",
	"failed",
	"running",
	"pending",
];

/**
 * Render the status breakdown as a bullet list. Feishu's `lark_md` and
 * DingTalk's markdown both ignore GFM table syntax (the user reported seeing
 * raw `|`-separated rows in the Feishu card), so we use a list instead — both
 * renderers handle `- ` lists and inline bold/code correctly.
 */
function buildStatusList(counts: StatusCounts): string {
	return STATUS_ROWS.map((key) =>
		mainT("batchTask.statusLine", { label: mainT(`batchTask.status.${key}`), count: counts[key] }),
	).join("\n");
}

/** Strip newlines from error messages so they don't break table rows. */
function sanitizeError(err: string | undefined): string {
	if (!err) return mainT("batchTask.unknownError");
	return err.replace(/\s+/g, " ").trim().slice(0, 200);
}

// =============================================================================
// Per-task message
// =============================================================================

export type TaskOutcome =
	| { kind: "completed" }
	| { kind: "failed"; error: string }
	| { kind: "timeout" }
	| { kind: "artifact-missing"; missing: string[] };

interface TaskFinishedContext {
	project: BatchProject;
	task: BatchTask;
	outcome: TaskOutcome;
	startedAt: number | undefined;
	finishedAt: number;
	modelKey: string | undefined;
}

export function buildTaskFinishedMessage(ctx: TaskFinishedContext): WebhookMessage {
	const { project, task, outcome, startedAt, finishedAt, modelKey } = ctx;
	// `project` 是 saveTaskState 之后才读的，本次刚结束的子任务**已经**反映在快照里
	// （completed / failed 已经记账）。所以直接用 counts 即可，不要再手动 +1。
	const counts = countStatuses(project.tasks);
	const runningCount = project.tasks.filter((t) => t.status === "running" && t.id !== task.id).length;
	const duration = startedAt ? formatDuration(finishedAt - startedAt) : "—";

	const success = outcome.kind === "completed";
	const title = mainT(success ? "batchTask.task.titleCompleted" : "batchTask.task.titleFailed", {
		project: project.name,
	});

	const resultLine = (() => {
		switch (outcome.kind) {
			case "completed":
				return mainT("batchTask.task.resultCompleted");
			case "failed":
				return mainT("batchTask.task.resultFailed");
			case "timeout":
				return mainT("batchTask.task.resultTimeout");
			case "artifact-missing":
				return mainT("batchTask.task.resultArtifactMissing");
		}
	})();

	const errorLine = (() => {
		switch (outcome.kind) {
			case "completed":
				return null;
			case "failed":
				return mainT("batchTask.task.errorFailed", { message: sanitizeError(outcome.error) });
			case "timeout":
				return mainT("batchTask.task.errorTimeout", {
					minutes: project.timeoutMinutes ?? DEFAULT_BATCH_TIMEOUT_MINUTES,
				});
			case "artifact-missing":
				return mainT("batchTask.task.errorArtifactMissing", {
					files: outcome.missing.join(mainT("batchTask.task.listSeparator")),
				});
		}
	})();

	const finishedSoFar = counts.completed + counts.failed;
	const pct = counts.total > 0 ? Math.round((finishedSoFar / counts.total) * 100) : 0;

	const lines: string[] = [
		mainT("batchTask.task.subtask"),
		mainT("batchTask.task.result", { result: resultLine }),
		...(errorLine ? [errorLine] : []),
		mainT("batchTask.task.duration", { value: duration }),
		mainT("batchTask.task.model", { value: modelKey ?? "—" }),
		"",
		"---",
		"",
		mainT("batchTask.task.progress", {
			bar: progressBar(finishedSoFar, counts.total),
			done: finishedSoFar,
			total: counts.total,
			pct,
		}),
		"",
		buildStatusList(counts),
		"",
		mainT("batchTask.task.running", { count: runningCount }),
		mainT("batchTask.task.queue", { count: counts.pending }),
		"",
		"---",
		"",
		mainT("batchTask.footer.project", { name: project.name }),
		mainT("batchTask.footer.finishedAt", { time: formatTimestamp(finishedAt) }),
	];

	return {
		title,
		text: lines.join("\n"),
		level: success ? "success" : "error",
	};
}

// =============================================================================
// Project summary message
// =============================================================================

interface ProjectSummaryContext {
	project: BatchProject;
	finishedAt: number;
}

/**
 * Decide whether the project as a whole has reached a terminal state. We
 * consider the project "done" when there is at least one finished task AND no
 * tasks are still pending / running.
 */
export function isProjectFinished(tasks: BatchTask[]): boolean {
	const counts = countStatuses(tasks);
	if (counts.total === 0) return false;
	if (counts.pending + counts.running > 0) return false;
	return counts.completed + counts.failed > 0;
}

export function buildProjectSummaryMessage(ctx: ProjectSummaryContext): WebhookMessage {
	const { project, finishedAt } = ctx;
	const counts = countStatuses(project.tasks);

	const failed = project.tasks.filter((t) => t.status === "failed");
	const completed = counts.completed;
	const allSuccess = counts.failed === 0 && completed > 0;
	const allFailed = completed === 0 && counts.failed > 0;
	const level: WebhookMessage["level"] = allSuccess ? "success" : allFailed ? "error" : "warn";

	const titleEmoji = allSuccess ? "🎉" : allFailed ? "💥" : "⚠️";
	const title = mainT("batchTask.summary.title", {
		emoji: titleEmoji,
		name: project.name,
		completed,
		failed: counts.failed,
	});

	// 总耗时 = 最早 startedAt → 最晚 completedAt（基于 task-states.json 的 lastModified 近似，
	// 准确性已足够汇报；不强求秒级精确）。
	const startTimes = project.tasks
		.map((t) => (t as { startedAt?: number }).startedAt)
		.filter((v): v is number => typeof v === "number");
	const earliestStart = startTimes.length > 0 ? Math.min(...startTimes) : undefined;
	const endTimes = project.tasks.map(
		(t) => (t as { completedAt?: number; updatedAt: number }).completedAt ?? t.updatedAt,
	);
	const latestEnd = endTimes.length > 0 ? Math.max(...endTimes) : finishedAt;
	const totalMs = earliestStart !== undefined ? latestEnd - earliestStart : undefined;
	const avgMs = totalMs !== undefined && counts.total > 0 ? totalMs / counts.total : undefined;

	const failureList = (() => {
		const max = 10;
		const shown = failed
			.slice(0, max)
			.map((t) => mainT("batchTask.summary.failureItem", { error: sanitizeError(t.error) }));
		if (failed.length > max) {
			shown.push(mainT("batchTask.summary.more", { count: failed.length - max }));
		}
		return shown;
	})();

	const summaryList = [
		mainT("batchTask.summary.succeeded", { count: completed }),
		mainT("batchTask.summary.failed", { count: counts.failed }),
		mainT("batchTask.summary.total", { count: counts.total }),
	].join("\n");

	const lines: string[] = [
		mainT("batchTask.summary.heading", { emoji: titleEmoji }),
		"",
		summaryList,
		"",
		mainT("batchTask.summary.totalTime", { value: totalMs !== undefined ? formatDuration(totalMs) : "—" }),
		mainT("batchTask.summary.avgTime", { value: avgMs !== undefined ? formatDuration(avgMs) : "—" }),
		mainT("batchTask.summary.concurrency", { value: project.concurrency }),
	];

	if (failed.length > 0) {
		lines.push("", mainT("batchTask.summary.failureList"), ...failureList);
	}

	lines.push(
		"",
		"---",
		"",
		mainT("batchTask.footer.project", { name: project.name }),
		mainT("batchTask.footer.finishedAt", { time: formatTimestamp(finishedAt) }),
	);

	return {
		title,
		text: lines.join("\n"),
		level,
	};
}
