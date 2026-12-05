import type { BackgroundTask } from "@shared/store/background-tasks-atoms";
import type { TFunction } from "i18next";
import { describe, expect, it } from "vitest";
import { toBashItem } from "../services/background-task-items";

const t = ((key: string, options?: Record<string, unknown>) =>
	options ? `${key}:${JSON.stringify(options)}` : key) as unknown as TFunction<"chat">;

const command: BackgroundTask = {
	id: "b1",
	command: "nohup python server.py &",
	cwd: "/workspace",
	status: "completed",
	outputFile: "/tmp/b1.log",
	exitCode: 0,
	startedAt: 0,
	endedAt: 1_000,
	tail: "",
	detachedTaskId: "b2",
};

const detached: BackgroundTask = {
	...command,
	id: "b2",
	status: "running",
	exitCode: undefined,
	endedAt: undefined,
	detachedTaskId: undefined,
	kind: "detached-process",
	processGroupId: 4242,
};

describe("background task rows", () => {
	it("keeps the bash badge for ordinary commands", () => {
		const item = toBashItem(command, 1_000, t);
		expect(item).toMatchObject({ kind: "bash", statusLabel: "activityPanel.backgroundTasks.statusCompleted" });
		expect(item).not.toHaveProperty("badgeLabel");
	});

	it("marks processes a command left running, with the process group in the hint", () => {
		const item = toBashItem(detached, 5_000, t);
		expect(item).toMatchObject({
			kind: "bash",
			status: "running",
			statusLabel: "activityPanel.backgroundTasks.statusRunning",
			badgeLabel: "activityPanel.backgroundTasks.detachedBadge",
			badgeTitle: 'activityPanel.backgroundTasks.detachedHint:{"processGroupId":4242}',
		});
	});

	it("says a detached group exited instead of completed", () => {
		const item = toBashItem({ ...detached, status: "completed", endedAt: 9_000 }, 9_000, t);
		expect(item).toMatchObject({ statusLabel: "activityPanel.backgroundTasks.statusExited" });
	});
});
