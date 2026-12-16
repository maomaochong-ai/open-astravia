import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ScheduledTask } from "../../shared/automation.js";

const stored = vi.hoisted(() => ({ tasks: [] as ScheduledTask[] }));

vi.mock("../app-monitor/app-monitor-service.js", () => ({ recordAutomationTaskCreated: vi.fn() }));
vi.mock("./task-executor.js", () => ({
	abortTask: vi.fn(),
	AutomationAlreadyRunningError: class extends Error {},
	executeTask: vi.fn(),
	isTaskRunning: () => false,
}));
vi.mock("./task-storage.js", () => ({
	deleteRecordsBySessionPaths: vi.fn(async () => []),
	deleteTaskRecords: vi.fn(),
	generateId: () => "task-1",
	loadAutomationSessionLinks: vi.fn(async () => []),
	loadRecords: vi.fn(async () => []),
	loadTasks: async () => stored.tasks,
	mutateTasks: async <T>(mutate: (tasks: ScheduledTask[]) => T) => mutate(stored.tasks),
}));

import { SchedulerService } from "./scheduler-service.js";

function service() {
	return new SchedulerService({
		getRuntime: vi.fn(),
		syncTask: vi.fn(),
		unscheduleTask: vi.fn(),
		isKnownProject: async () => true,
		sameProjectPath: (a, b) => a === b,
		conversationCwd: "C:/home/.astravia/conversation",
	});
}

describe("SchedulerService", () => {
	beforeEach(() => {
		stored.tasks = [];
	});

	it("puts automations without a project into the default conversation", async () => {
		const task = await service().createTask({
			name: "Daily",
			prompt: "Summarize",
			schedule: { kind: "daily", hour: 9, minute: 0 },
			runTarget: { mode: "same-session", sessionPath: null },
			enabled: true,
		});

		expect(task.runTarget).toEqual({
			mode: "same-session",
			projectCwd: "C:/home/.astravia/conversation",
			sessionPath: null,
		});
	});

	it("keeps the stored agent when a patch does not mention it, and leaves it alone after a rejected update", async () => {
		const svc = service();
		const created = await svc.createTask({
			name: "Daily",
			prompt: "Summarize",
			schedule: { kind: "daily", hour: 9, minute: 0 },
			runTarget: { mode: "new-session", projectCwd: "C:/repo" },
			agentProfileId: "agent-7",
			enabled: true,
		});
		expect(stored.tasks.map((task) => task.agentProfileId)).toEqual(["agent-7"]);

		await svc.updateTask(created.id, { name: "Renamed" });
		expect(stored.tasks[0]).toMatchObject({ name: "Renamed", agentProfileId: "agent-7" });

		for (const bad of ["", "  ", " agent-7 ", 7]) {
			await expect(svc.updateTask(created.id, { agentProfileId: bad as never })).rejects.toThrow(
				"Invalid agent selection.",
			);
		}
		expect(stored.tasks[0]).toMatchObject({ name: "Renamed", agentProfileId: "agent-7" });

		await svc.updateTask(created.id, { agentProfileId: null });
		expect(stored.tasks[0]).not.toHaveProperty("agentProfileId");
	});

	it("stores the chosen agent, rejects a blank one, and clears it with null", async () => {
		const input = {
			name: "Daily",
			prompt: "Summarize",
			schedule: { kind: "daily", hour: 9, minute: 0 } as const,
			runTarget: { mode: "new-session", projectCwd: "C:/repo" } as const,
			enabled: true,
		};
		const svc = service();
		const created = await svc.createTask({ ...input, agentProfileId: "agent-7" });
		expect(created.agentProfileId).toBe("agent-7");

		await expect(svc.updateTask("task-1", { agentProfileId: "  " })).rejects.toThrow("Invalid agent selection.");

		const cleared = await svc.updateTask("task-1", { agentProfileId: null });
		expect(cleared).not.toHaveProperty("agentProfileId");
	});

	it("rejects null when creating a task instead of persisting an empty agent field", async () => {
		const svc = service();
		await expect(
			svc.createTask({
				name: "Daily",
				prompt: "Summarize",
				schedule: { kind: "daily", hour: 9, minute: 0 },
				runTarget: { mode: "new-session", projectCwd: "C:/repo" },
				agentProfileId: null as never,
				enabled: true,
			}),
		).rejects.toThrow("Invalid agent selection.");
		expect(stored.tasks).toEqual([]);
	});

	it("clears a suspension once the target changes and keeps explicit projects as given", async () => {
		stored.tasks = [
			{
				id: "task-1",
				name: "Daily",
				prompt: "Summarize",
				schedule: { kind: "daily", hour: 9, minute: 0 },
				runTarget: { mode: "new-session", projectCwd: "C:/gone" },
				enabled: false,
				suspendedReason: "project-removed",
				createdAt: 1,
				updatedAt: 1,
				lastRunAt: null,
				lastRunStatus: null,
			},
		];

		const task = await service().updateTask("task-1", { runTarget: { mode: "new-session", projectCwd: "C:/repo" } });

		expect(task.runTarget).toEqual({ mode: "new-session", projectCwd: "C:/repo" });
		expect(task.suspendedReason).toBeUndefined();
	});
});
