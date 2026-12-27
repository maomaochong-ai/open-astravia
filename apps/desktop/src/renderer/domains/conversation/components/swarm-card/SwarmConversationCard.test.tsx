// @vitest-environment jsdom
import type { SwarmSessionDocument } from "@astravia/agent-swarm";
import { AGENT_SWARM_SCHEMA_VERSION } from "@astravia/agent-swarm";
import { activityPanelOpenAtom, activityPanelTabByProjectAtom } from "@shared/store/activity-atoms";
import { swarmFocusRequestAtom } from "../../../agent-swarm/swarm-panel-state";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SwarmConversationCard } from "./SwarmConversationCard";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string, options?: Record<string, unknown>) => `${key}` }),
}));

function makeSwarm(overrides: Partial<SwarmSessionDocument> = {}): SwarmSessionDocument {
	return {
		schemaVersion: AGENT_SWARM_SCHEMA_VERSION,
		id: "swarm-1",
		name: "swarm-1",
		goal: "Ship the feature",
		cwd: "/workspace/demo",
		workspaceMode: "copy",
		status: "running",
		coordinator: { id: "coordinator:swarm-1", sessionId: "session-1" },
		workers: [
			{ id: "w1", handle: "builder", sessionId: "worker-1", state: "running" },
			{ id: "w2", handle: "tester", sessionId: "worker-2", state: "idle" },
			{ id: "w3", handle: "old", sessionId: "worker-3", state: "retired" },
		],
		tasks: [{ id: "t1", objective: "Build module", assignedWorkerId: "w1", state: "running", createdAt: 1, updatedAt: 1 }],
		board: [],
		createdAt: 1,
		updatedAt: 2,
		...overrides,
	};
}

const api = {
	findByCoordinator: vi.fn(),
	subscribe: vi.fn(),
	pause: vi.fn(),
	resume: vi.fn(),
	land: vi.fn(),
	end: vi.fn(),
};

beforeEach(() => {
	api.findByCoordinator.mockReset().mockResolvedValue(makeSwarm());
	api.subscribe.mockReset().mockResolvedValue(() => {});
	api.pause.mockReset().mockResolvedValue(makeSwarm({ status: "paused", updatedAt: 3 }));
	api.resume.mockReset().mockResolvedValue(makeSwarm({ updatedAt: 4 }));
	api.land.mockReset().mockResolvedValue(makeSwarm({ updatedAt: 4 }));
	api.end.mockReset().mockResolvedValue(makeSwarm({ status: "completed", updatedAt: 4 }));
	Object.defineProperty(window, "astravia", { configurable: true, value: { agentSwarm: api } });
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe("SwarmConversationCard", () => {
	it("shows the swarm goal and task, and opens the activity panel on the swarm tab when clicked", async () => {
		const store = getDefaultStore();
		store.set(activityPanelOpenAtom, false);
		store.set(activityPanelTabByProjectAtom, new Map());
		render(<SwarmConversationCard runtimeId="session-1" />);
		expect(await screen.findByText("Ship the feature")).toBeTruthy();
		expect(screen.getByText("Build module")).toBeTruthy();

		const card = screen.getByText("Ship the feature").closest("[data-card-open]");
		expect(card).not.toBeNull();
		card!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		expect(store.get(activityPanelOpenAtom)).toBe(true);
		expect(store.get(activityPanelTabByProjectAtom).get("/workspace/demo")).toBe("swarm");
	});

	it("opens the swarm panel focused on the worker whose entry was clicked", async () => {
		const store = getDefaultStore();
		store.set(activityPanelOpenAtom, false);
		store.set(activityPanelTabByProjectAtom, new Map());
		store.set(swarmFocusRequestAtom, null);
		render(<SwarmConversationCard runtimeId="session-1" />);
		expect(await screen.findByText("Ship the feature")).toBeTruthy();

		document.querySelector<HTMLElement>('[data-task-owner="w1"]')!.click();
		expect(store.get(swarmFocusRequestAtom)).toEqual({
			coordinatorSessionId: "session-1",
			swarmId: "swarm-1",
			memberId: "w1",
		});
		expect(store.get(activityPanelOpenAtom)).toBe(true);
		expect(store.get(activityPanelTabByProjectAtom).get("/workspace/demo")).toBe("swarm");

		store.set(swarmFocusRequestAtom, null);
		document.querySelector<HTMLElement>('[data-card-worker="w2"]')!.click();
		expect(store.get(swarmFocusRequestAtom)?.memberId).toBe("w2");
		store.set(swarmFocusRequestAtom, null);
	});

	it("leaves pause, resume and end to the swarm panel", async () => {
		render(<SwarmConversationCard runtimeId="session-1" />);
		expect(await screen.findByText("Ship the feature")).toBeTruthy();
		expect(screen.queryByRole("button", { name: "pauseSwarm" })).toBeNull();
		expect(screen.queryByRole("button", { name: "resumeSwarm" })).toBeNull();
		expect(screen.queryByRole("button", { name: "endSwarm" })).toBeNull();
		expect(screen.queryByRole("button", { name: "landSwarm" })).toBeNull();
	});

	it("renders nothing without a session or when no swarm belongs to it", async () => {
		const { container } = render(<SwarmConversationCard runtimeId={undefined} />);
		expect(container.firstChild).toBeNull();

		api.findByCoordinator.mockResolvedValue(null);
		const second = render(<SwarmConversationCard runtimeId="session-1" />);
		await waitFor(() => expect(api.findByCoordinator).toHaveBeenCalledWith("session-1"));
		expect(second.container.firstChild).toBeNull();
	});
});
