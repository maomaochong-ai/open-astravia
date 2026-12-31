// @vitest-environment jsdom

import type { SwarmSessionDocument } from "@astravia/agent-swarm";
import { activityPanelOpenAtom, activityPanelTabByProjectAtom } from "@shared/store/activity-atoms";
import { activeSessionAtom } from "@shared/store/chat-atoms";
import { toastsAtom } from "@shared/store/toast-atoms";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({
		t: (key: string, options?: Record<string, unknown>) =>
			options ? `${key} ${JSON.stringify(options)}` : key,
		i18n: { language: "en" },
	}),
}));

const { swarmEndRequestAtom } = await import("./swarm-panel-state");
const { SwarmStages } = await import("./SwarmStages");

const store = getDefaultStore();

function swarmDocument(overrides: Partial<SwarmSessionDocument> = {}): SwarmSessionDocument {
	return {
		schemaVersion: 1,
		id: "swarm-1",
		name: "Swarm",
		cwd: "/project",
		workspaceMode: "copy",
		status: "running",
		coordinator: { id: "coordinator", sessionId: "runtime-1" },
		workers: [
			{
				id: "worker-1",
				handle: "api",
				sessionId: "w1",
				workingCopyPath: "/copy",
				state: "running",
				unlandedFiles: 3,
				unfinishedTurn: true,
			},
			{
				id: "worker-2",
				handle: "ui",
				sessionId: "w2",
				workingCopyPath: "/copy2",
				state: "paused",
				unfinishedTurn: false,
			},
		],
		tasks: [
			{
				id: "task-1",
				title: "Fix the API",
				objective: "Fix the API",
				assignedWorkerId: "worker-1",
				state: "running",
				createdAt: 1,
				updatedAt: 1,
			},
		],
		board: [],
		createdAt: 1,
		updatedAt: 2,
		...overrides,
	};
}

function restartedSwarm(pausedAt: number): SwarmSessionDocument {
	const base = swarmDocument({ status: "paused", pauseReason: "app-restart", pausedAt });
	return {
		...base,
		workers: base.workers.map((worker, index) => ({
			...worker,
			state: "paused" as const,
			unfinishedTurn: index === 0,
		})),
	};
}

const api = {
	findByCoordinator: vi.fn(),
	subscribe: vi.fn(async () => () => undefined),
	end: vi.fn(async () => swarmDocument()),
	resumeAfterRestart: vi.fn(async () => swarmDocument()),
};

function showSwarm(document: SwarmSessionDocument | null, runtimeId = "runtime-1"): void {
	api.findByCoordinator.mockResolvedValue(document);
	store.set(activeSessionAtom, { runtimeId, cwd: "/project" } as never);
}

describe("SwarmStages", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		store.set(toastsAtom, []);
		Object.assign(window, { astravia: { agentSwarm: api } });
		store.set(activityPanelOpenAtom, false);
		store.set(activityPanelTabByProjectAtom, new Map());
		store.set(swarmEndRequestAtom, null);
		showSwarm(null);
	});

	afterEach(cleanup);

	it("asks what to do with unlanded changes on the ending stage and lands them all", async () => {
		showSwarm(swarmDocument({ status: "ending", pausedAt: 5 }));
		render(<SwarmStages />);
		expect(await screen.findByText('stage.end.title {"count":1}')).toBeTruthy();
		expect(screen.getAllByText('stage.end.changes {"count":3}').length).toBeGreaterThan(0);
		fireEvent.click(screen.getByRole("button", { name: "stage.end.landAll" }));
		await waitFor(() =>
			expect(api.end).toHaveBeenCalledWith("swarm-1", undefined, { kind: "land-all" }),
		);
	});

	it("discards everything after a snapshot when the user chooses to", async () => {
		showSwarm(swarmDocument({ status: "ending" }));
		render(<SwarmStages />);
		fireEvent.click(await screen.findByRole("button", { name: "stage.end.discardAll" }));
		await waitFor(() =>
			expect(api.end).toHaveBeenCalledWith("swarm-1", undefined, { kind: "discard-all" }),
		);
	});

	it("keeps the swarm running when the user backs out of the ending stage", async () => {
		showSwarm(swarmDocument({ status: "ending" }));
		render(<SwarmStages />);
		fireEvent.click(await screen.findByRole("button", { name: "stage.end.keepRunning" }));
		await waitFor(() =>
			expect(api.end).toHaveBeenCalledWith("swarm-1", undefined, { kind: "continue" }),
		);
	});

	it("sends the user to the swarm tab to look at each worker", async () => {
		showSwarm(swarmDocument({ status: "ending" }));
		render(<SwarmStages />);
		fireEvent.click(await screen.findByRole("button", { name: "stage.end.reviewEach" }));
		expect(store.get(activityPanelOpenAtom)).toBe(true);
		expect(store.get(activityPanelTabByProjectAtom).get("/project")).toBe("swarm");
		expect(screen.queryByRole("button", { name: "stage.end.landAll" })).toBeNull();
	});

	it("shows the ending stage again after the swarm continues and later ends", async () => {
		showSwarm(swarmDocument({ status: "ending" }));
		render(<SwarmStages />);
		fireEvent.click(await screen.findByRole("button", { name: "stage.end.reviewEach" }));
		expect(screen.queryByRole("button", { name: "stage.end.landAll" })).toBeNull();

		showSwarm(swarmDocument({ status: "running" }), "runtime-2");
		await act(async () => {
			await Promise.resolve();
		});
		showSwarm(swarmDocument({ status: "ending" }), "runtime-3");
		expect(await screen.findByRole("button", { name: "stage.end.landAll" })).toBeTruthy();
	});

	it("opens the ending stage on an end request from the activity panel and lands all", async () => {
		showSwarm(swarmDocument({ status: "running" }));
		render(<SwarmStages />);
		expect(screen.queryByRole("button", { name: "stage.end.landAll" })).toBeNull();
		act(() => {
			store.set(swarmEndRequestAtom, { coordinatorSessionId: "runtime-1", swarmId: "swarm-1" });
		});
		fireEvent.click(await screen.findByRole("button", { name: "stage.end.landAll" }));
		await waitFor(() =>
			expect(api.end).toHaveBeenCalledWith("swarm-1", undefined, { kind: "land-all" }),
		);
		await waitFor(() => expect(store.get(swarmEndRequestAtom)).toBeNull());
	});

	it("offers to continue or end after a restart, listing the workers cut short", async () => {
		showSwarm(restartedSwarm(7));
		render(<SwarmStages />);
		expect(await screen.findByText('stage.restart.unfinished {"count":1}')).toBeTruthy();
		expect(screen.getByText("Fix the API")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "stage.restart.continue" }));
		await waitFor(() => expect(api.resumeAfterRestart).toHaveBeenCalledWith("swarm-1", "continue"));
		fireEvent.click(screen.getByRole("button", { name: "stage.restart.end" }));
		await waitFor(() =>
			expect(api.resumeAfterRestart.mock.calls).toEqual([
				["swarm-1", "continue"],
				["swarm-1", "end"],
			]),
		);
	});

	it("leaves the swarm paused when the user picks later, until it pauses again", async () => {
		showSwarm(restartedSwarm(7));
		render(<SwarmStages />);
		fireEvent.click(await screen.findByRole("button", { name: "stage.restart.later" }));
		expect(screen.queryByRole("button", { name: "stage.restart.continue" })).toBeNull();
		showSwarm(restartedSwarm(9), "runtime-2");
		await act(async () => {
			await Promise.resolve();
		});
		expect(await screen.findByRole("button", { name: "stage.restart.continue" })).toBeTruthy();
	});

	it("keeps a dismissed restart stage closed across polling reloads of the same pause", async () => {
		showSwarm(restartedSwarm(7));
		render(<SwarmStages />);
		fireEvent.click(await screen.findByRole("button", { name: "stage.restart.later" }));
		expect(screen.queryByRole("button", { name: "stage.restart.continue" })).toBeNull();
		// 重新加载或轮询时会话可能短暂缺席，再读回同一阶段的暂停状态。
		showSwarm(null, "runtime-2");
		await waitFor(() => expect(screen.queryByRole("button", { name: "stage.restart.continue" })).toBeNull());
		showSwarm(restartedSwarm(7), "runtime-1");
		await act(async () => {
			await Promise.resolve();
		});
		expect(screen.queryByRole("button", { name: "stage.restart.continue" })).toBeNull();
	});

	it("can still be closed while a slow action is pending, and does not stay disabled", async () => {
		let resolve!: (value: SwarmSessionDocument) => void;
		api.resumeAfterRestart.mockImplementationOnce(
			() =>
				new Promise<SwarmSessionDocument>((done) => {
					resolve = done;
				}),
		);
		showSwarm(restartedSwarm(7));
		render(<SwarmStages />);
		fireEvent.click(await screen.findByRole("button", { name: "stage.restart.continue" }));
		await waitFor(() =>
			expect((screen.getByRole("button", { name: "stage.restart.continue" }) as HTMLButtonElement).disabled).toBe(
				true,
			),
		);
		// 旧实现 busy 时把「稍后」和关闭都锁死，舞台无法退出。
		fireEvent.click(screen.getByRole("button", { name: "stage.restart.later" }));
		expect(screen.queryByRole("button", { name: "stage.restart.continue" })).toBeNull();
		await act(async () => {
			resolve(swarmDocument());
		});
	});

	it("shows a readable error and re-enables the choices when an action fails", async () => {
		api.resumeAfterRestart.mockRejectedValueOnce(new Error("Swarm is paused; it cannot accept new messages."));
		showSwarm(restartedSwarm(7));
		render(<SwarmStages />);
		fireEvent.click(await screen.findByRole("button", { name: "stage.restart.continue" }));
		await waitFor(() => expect(store.get(toastsAtom).at(-1)?.message).toBe("errors.notRunning"));
		expect(store.get(toastsAtom).at(-1)?.variant).toBe("error");
		const again = screen.getByRole("button", { name: "stage.restart.continue" }) as HTMLButtonElement;
		expect(again.disabled).toBe(false);
		expect((screen.getByRole("button", { name: "stage.restart.end" }) as HTMLButtonElement).disabled).toBe(false);
	});
});
