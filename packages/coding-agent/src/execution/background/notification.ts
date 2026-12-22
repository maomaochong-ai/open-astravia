import type { BackgroundCommandSnapshot } from "@astravia/runtime-tools";

/** 通知中随包回传的尾部输出上限：即使工具结果丢失，模型也能看到真实输出。 */
const OUTPUT_TAIL_MAX_CHARS = 2000;

/** Context record type of the notice that wakes the agent when a background command ends. */
export const CODING_AGENT_BACKGROUND_TASK_NOTIFICATION = "task-notification";

/** How a background command ended, as the user should read it. `stopped` means the user stopped it. */
export type CodingAgentBackgroundTaskOutcome = "completed" | "failed" | "stopped" | "killed";

export interface CodingAgentBackgroundTaskNotification {
	readonly command: string;
	readonly outcome: CodingAgentBackgroundTaskOutcome;
	readonly exitCode?: number;
}
/** 将通用后台命令快照投影为 Coding Agent 的模型上下文通知。 */
export function buildCodingAgentBackgroundCommandNotification(task: BackgroundCommandSnapshot): string {
	const statusText =
		task.kind === "detached-process" && task.status === "completed"
			? "exited (all processes it left running have ended)"
			: task.status === "completed"
				? `completed (exit code ${task.exitCode ?? 0})`
				: task.status === "killed"
					? task.endedBy === "caller"
						? "was terminated by the user from the UI"
						: task.endedBy === "timeout"
							? "was stopped after exceeding the auto-promoted background time limit"
							: "was killed"
					: `failed (exit code ${task.exitCode ?? "unknown"})`;
	const summary = `Background command "${task.command}" ${statusText}`;
	const stopNote =
		task.status === "killed" && task.endedBy === "caller"
			? "The user manually stopped this background task. Do not restart it unless the user asks."
			: task.status === "killed" && task.endedBy === "timeout"
				? "This foreground command was auto-promoted to the background and stopped automatically after reaching its time limit. If it is meant to run longer, pass an explicit timeout or run_in_background: true."
				: undefined;
	// 任务结束时的尾部输出随通知一并回传，避免只留下「结果缺失」的占位提示。
	const outputTail = task.tail.slice(-OUTPUT_TAIL_MAX_CHARS);
	const hasOutput = outputTail.trim().length > 0;
	return [
		"<task-notification>",
		`<task-id>${task.id}</task-id>`,
		...(task.toolCallId ? [`<tool-use-id>${task.toolCallId}</tool-use-id>`] : []),
		`<status>${task.status}</status>`,
		`<exit-code>${task.exitCode ?? "unknown"}</exit-code>`,
		...(task.endedBy ? [`<ended-by>${task.endedBy}</ended-by>`] : []),
		`<output-file>${task.outputFile}</output-file>`,
		`<summary>${summary}</summary>`,
		`<output-tail>${hasOutput ? `\n${outputTail}` : "(no output captured)"}</output-tail>`,
		"</task-notification>",
		"",
		...(stopNote ? [stopNote, ""] : []),
		hasOutput
			? "The output tail above is the end of the command output. Use the task_output tool to read more."
			: "No output was captured for this command. Use the task_output tool to inspect the output file if needed.",
	].join("\n");
}

const SUMMARY = /<summary>Background command "([\s\S]*)" (?:completed|exited|was|failed)\b([\s\S]*?)<\/summary>/;

/**
 * Reads a notice written by `buildCodingAgentBackgroundCommandNotification`. Sessions keep only
 * the notice's text, so this is how a conversation shows which command woke the agent.
 */
export function readCodingAgentBackgroundTaskNotification(
	text: string,
): CodingAgentBackgroundTaskNotification | undefined {
	const status = /<status>(\w+)<\/status>/.exec(text)?.[1];
	const summary = SUMMARY.exec(text);
	if (!status || !summary) return undefined;
	const command = summary[1] ?? "";
	const exitCode = /\(exit code (-?\d+)\)/.exec(summary[2] ?? "")?.[1];
	const outcome = notificationOutcome(status, /<ended-by>caller<\/ended-by>/.test(text));
	if (!outcome) return undefined;
	return { command, outcome, ...(exitCode === undefined ? {} : { exitCode: Number(exitCode) }) };
}

function notificationOutcome(status: string, stoppedByUser: boolean): CodingAgentBackgroundTaskOutcome | undefined {
	if (status === "completed" || status === "failed") return status;
	if (status === "killed") return stoppedByUser ? "stopped" : "killed";
	return undefined;
}
