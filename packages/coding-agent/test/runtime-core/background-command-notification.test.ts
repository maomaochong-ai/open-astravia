import type { BackgroundCommandSnapshot } from "@astravia/runtime-tools";
import { describe, expect, it } from "vitest";
import {
	buildCodingAgentBackgroundCommandNotification,
	readCodingAgentBackgroundTaskNotification,
} from "../../src/execution/background/notification.js";

function task(overrides: Partial<BackgroundCommandSnapshot>): BackgroundCommandSnapshot {
	return {
		id: "b1",
		command: "npm run build",
		cwd: "/workspace",
		status: "completed",
		outputFile: "/tmp/task.log",
		exitCode: 0,
		startedAt: 1,
		endedAt: 2,
		tail: "",
		...overrides,
	};
}

const completed: BackgroundCommandSnapshot = {
	id: "b1",
	command: "echo done",
	cwd: "C:/workspace",
	status: "completed",
	outputFile: "C:/tmp/task.log",
	exitCode: 0,
	startedAt: 1,
	endedAt: 2,
	toolCallId: "tool-call-1",
	tail: "done",
};

describe("Coding Agent background command notification", () => {
	it("formats a completed command for model context", () => {
		expect(buildCodingAgentBackgroundCommandNotification(completed)).toContain("<status>completed</status>");
	});

	it("carries the exit code and the tail of the output so the result cannot be lost", () => {
		const notification = buildCodingAgentBackgroundCommandNotification(completed);
		expect(notification).toContain("<exit-code>0</exit-code>");
		expect(notification).toContain("<output-tail>\ndone</output-tail>");
		expect(notification).toContain("Use the task_output tool to read more.");
	});

	it("reports an unavailable result explicitly when no output was captured", () => {
		const notification = buildCodingAgentBackgroundCommandNotification({
			...completed,
			exitCode: undefined,
			tail: "",
		});
		expect(notification).toContain("<exit-code>unknown</exit-code>");
		expect(notification).toContain("<output-tail>(no output captured)</output-tail>");
		expect(notification).toContain("No output was captured for this command.");
	});

	it("bounds the inlined output tail", () => {
		const notification = buildCodingAgentBackgroundCommandNotification({
			...completed,
			tail: "x".repeat(5000),
		});
		const tail = /<output-tail>\n([\s\S]*?)<\/output-tail>/.exec(notification)?.[1];
		expect(tail).toHaveLength(2000);
	});

	it("retains caller cancellation guidance in the product layer", () => {
		const stopped: BackgroundCommandSnapshot = {
			id: "b2",
			command: "server",
			cwd: "C:/workspace",
			status: "killed",
			outputFile: "C:/tmp/task.log",
			exitCode: undefined,
			startedAt: 1,
			endedBy: "caller",
			tail: "",
		};
		const notification = buildCodingAgentBackgroundCommandNotification(stopped);
		expect(notification).toContain("The user manually stopped");
		expect(notification).toContain("<status>killed</status>");
	});

	it.each([
		["a completed command", task({}), { command: "npm run build", outcome: "completed", exitCode: 0 }],
		["a failed command", task({ status: "failed", exitCode: 2 }), { outcome: "failed", exitCode: 2 }],
		[
			"a command the user stopped",
			task({ status: "killed", exitCode: undefined, endedBy: "caller" }),
			{ outcome: "stopped" },
		],
		[
			"a command that was killed",
			task({ status: "killed", exitCode: undefined, endedBy: "agent" }),
			{ outcome: "killed" },
		],
		[
			"leftover processes that exited",
			task({ kind: "detached-process", exitCode: undefined, command: "nohup server &" }),
			{ command: "nohup server &", outcome: "completed" },
		],
		[
			"a command with quotes in it",
			task({ command: 'echo "a" && echo "b"' }),
			{ command: 'echo "a" && echo "b"', outcome: "completed", exitCode: 0 },
		],
	] as const)("reads back which command ended and how for %s", (_label, snapshot, expected) => {
		const read = readCodingAgentBackgroundTaskNotification(buildCodingAgentBackgroundCommandNotification(snapshot));
		expect(read).toMatchObject(expected);
		if (!("exitCode" in expected)) expect(read?.exitCode).toBeUndefined();
	});

	it("does not read text that is not a background task notice", () => {
		expect(readCodingAgentBackgroundTaskNotification("Subagent finished")).toBeUndefined();
	});
});
