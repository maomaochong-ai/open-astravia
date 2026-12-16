// @vitest-environment jsdom

import {
	backgroundTasksBySessionAtom,
	type SubagentTask,
	subagentsBySessionAtom,
} from "@shared/store/atoms";
import type { BackgroundTask } from "@shared/store/background-tasks-atoms";
import { createActivityWorkspace } from "@shared/workspace/activity-workspace";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createStore, Provider } from "jotai";
import type { PropsWithChildren } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActivityPanelContextProvider } from "../registry/context";
import { BackgroundTasksTabPanel } from "./BackgroundTasksTabPanel";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({
		t: (key: string, options?: Record<string, unknown>) =>
			options?.count !== undefined ? `${key}(${options.count})` : key,
	}),
}));

let outputReads: Array<[string, string]> = [];
let killedTasks: Array<[string, string]> = [];

const sessionApi = {
	readBackgroundTaskOutput: async (sessionId: string, taskId: string): Promise<string> => {
		outputReads.push([sessionId, taskId]);
		return "HEADER_LINE_FROM_START\nMIDDLE_CONTENT\nTAIL_ONLY_PREVIEW_DONE";
	},
	killBackgroundTask: async (sessionId: string, taskId: string): Promise<boolean> => {
		killedTasks.push([sessionId, taskId]);
		return true;
	},
	clearFinishedBackgroundTasks: async (): Promise<number> => 1,
	clearFinishedMcpTasks: async (): Promise<number> => 0,
	interruptSubagent: async (): Promise<boolean> => true,
};

vi.stubGlobal(
	"window",
	Object.assign(globalThis.window, {
		astravia: {
			session: sessionApi,
		},
	}),
);

const BASH_RUNNING: BackgroundTask = {
	id: "b10",
	command: "bun run dev",
	cwd: "/repo",
	status: "running",
	outputFile: "/tmp/b10.log",
	exitCode: undefined,
	startedAt: 2_000,
	tail: "TAIL_ONLY_PREVIEW_RUNNING",
};

const BASH_DONE: BackgroundTask = {
	id: "b9",
	command: "bun run test",
	cwd: "/repo",
	status: "completed",
	outputFile: "/tmp/b9.log",
	exitCode: 0,
	startedAt: 1_000,
	endedAt: 3_000,
	tail: "TAIL_ONLY_PREVIEW_DONE",
};

const SUBAGENT_DONE: SubagentTask = {
	id: "sub-1",
	taskName: "audit_api",
	path: "/root/audit_api",
	agentType: "explorer",
	status: "completed",
	task: "Inspect public API boundaries",
	finalText: "FULL_SUBAGENT_REPORT_TEXT",
	parentSessionId: "runtime-1",
	startedAt: 1_500,
	endedAt: 4_000,
	generation: 1,
	usage: { input: 100, output: 200, cacheRead: 0, cacheWrite: 0, costTotal: 0.01 },
};

function renderPanel(store = createStore()) {
	const workspace = createActivityWorkspace("/repo", "/repo", ["runtime-1"]);
	const wrapper = ({ children }: PropsWithChildren): JSX.Element => (
		<Provider store={store}>
			<ActivityPanelContextProvider value={{ workspace, knowledgeHistory: false }}>
				{children}
			</ActivityPanelContextProvider>
		</Provider>
	);
	return { store, ...render(<BackgroundTasksTabPanel />, { wrapper }) };
}

beforeEach(() => {
	outputReads = [];
	killedTasks = [];
	if (typeof globalThis.ResizeObserver === "undefined") {
		class MockResizeObserver {
			observe() {}
			unobserve() {}
			disconnect() {}
		}
		vi.stubGlobal("ResizeObserver", MockResizeObserver);
	}
});

afterEach(cleanup);

describe("BackgroundTasksTabPanel user flow", () => {
	it("shows task count on top-left, hides inline output, and opens StageDialogContent with full output on click", async () => {
		const user = userEvent.setup();
		const store = createStore();
		store.set(backgroundTasksBySessionAtom, new Map([["runtime-1", [BASH_RUNNING, BASH_DONE]]]));
		store.set(subagentsBySessionAtom, new Map([["runtime-1", [SUBAGENT_DONE]]]));

		renderPanel(store);

		// Top toolbar shows total task count and clearFinished action.
		expect(screen.getByText("activityPanel.backgroundTasks.taskCount(3)")).toBeTruthy();
		expect(screen.getByRole("button", { name: /activityPanel\.backgroundTasks\.clearFinished\(2\)/ })).toBeTruthy();

		// Compact rows hide execution results inline.
		expect(screen.queryByText(/TAIL_ONLY_PREVIEW_DONE/)).toBeNull();
		expect(screen.queryByText(/FULL_SUBAGENT_REPORT_TEXT/)).toBeNull();

		// Clicking a bash row opens the stage and loads full output via IPC.
		await user.click(screen.getByRole("button", { name: /bun run test/ }));

		const dialog = await screen.findByRole("dialog");
		await waitFor(() => {
			expect(within(dialog).getByText(/HEADER_LINE_FROM_START/)).toBeTruthy();
		});
		expect(outputReads).toEqual([["runtime-1", "b9"]]);
		expect(within(dialog).getByText(/MIDDLE_CONTENT/)).toBeTruthy();
		expect(within(dialog).getByText("/repo")).toBeTruthy();

		// Closing the stage dismisses the dialog.
		await user.click(within(dialog).getByRole("button", { name: "activityPanel.backgroundTasks.stage.close" }));
		await waitFor(() => {
			expect(screen.queryByRole("dialog")).toBeNull();
		});

		// Clicking Stop on the running bash task stops it without opening the stage.
		await user.click(screen.getByRole("button", { name: "activityPanel.backgroundTasks.stop" }));
		expect(killedTasks).toEqual([["runtime-1", "b10"]]);
		expect(screen.queryByRole("dialog")).toBeNull();

		// Clicking a subagent row opens the stage showing its full output.
		await user.click(screen.getByRole("button", { name: /Inspect public API boundaries/ }));
		const subagentDialog = await screen.findByRole("dialog");
		expect(within(subagentDialog).getByText(/FULL_SUBAGENT_REPORT_TEXT/)).toBeTruthy();
	});
});
