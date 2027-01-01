// @vitest-environment jsdom
import type { SwarmSessionDocument } from "@astravia/agent-swarm";
import { AGENT_SWARM_SCHEMA_VERSION } from "@astravia/agent-swarm";
import { swarmWorkerColor } from "@astravia-org/theme-ui/swarm";
import { activityPanelOpenAtom, activityPanelTabByProjectAtom } from "@shared/store/activity-atoms";
import { swarmFocusRequestAtom } from "../../../agent-swarm/swarm-panel-state";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SwarmConversationCard } from "./SwarmConversationCard";

const captured = vi.hoisted(() => ({ navigate: vi.fn(), prepareSubagentRecord: vi.fn() }));

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => captured.navigate }));
vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string, options?: Record<string, unknown>) => `${key}` }),
}));
vi.mock("@domains/conversation/services/open-subagent-record", () => ({
	prepareSubagentRecord: (path: string) => captured.prepareSubagentRecord(path),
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
	subscribeCoordinator: vi.fn(),
	pause: vi.fn(),
	resume: vi.fn(),
	land: vi.fn(),
	end: vi.fn(),
	resolveWorkerRecordPath: vi.fn(),
};

beforeEach(() => {
	captured.navigate.mockReset();
	captured.prepareSubagentRecord.mockReset();
	api.findByCoordinator.mockReset().mockResolvedValue(makeSwarm());
	api.subscribe.mockReset().mockResolvedValue(() => {});
	api.subscribeCoordinator.mockReset().mockResolvedValue(() => {});
	api.pause.mockReset().mockResolvedValue(makeSwarm({ status: "paused", updatedAt: 3 }));
	api.resume.mockReset().mockResolvedValue(makeSwarm({ updatedAt: 4 }));
	api.land.mockReset().mockResolvedValue(makeSwarm({ updatedAt: 4 }));
	api.end.mockReset().mockResolvedValue(makeSwarm({ status: "completed", updatedAt: 4 }));
	api.resolveWorkerRecordPath.mockReset().mockResolvedValue(null);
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
		const avatar = document.querySelector<HTMLElement>('[data-task-owner="w1"] [role="img"]')!;
		expect(avatar.getAttribute("aria-label")).toBeTruthy();
		expect(avatar.style.getPropertyValue("--pixel-bee-color")).toBe(swarmWorkerColor(0));

		const card = screen.getByText("Ship the feature").closest("[data-card-open]");
		expect(card).not.toBeNull();
		card!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		expect(store.get(activityPanelOpenAtom)).toBe(true);
		expect(store.get(activityPanelTabByProjectAtom).get("/workspace/demo")).toBe("swarm");
	});

	it("opens a worker's subagent record instead of only focusing the swarm panel", async () => {
		const store = getDefaultStore();
		store.set(activityPanelOpenAtom, false);
		store.set(activityPanelTabByProjectAtom, new Map());
		store.set(swarmFocusRequestAtom, null);
		api.findByCoordinator.mockResolvedValue(
			makeSwarm({
				workers: [
					{
						id: "w1",
						handle: "builder",
						sessionId: "worker-1",
						sessionPath: "/sessions/w1.jsonl",
						state: "running",
					},
					{ id: "w2", handle: "tester", sessionId: "worker-2", state: "idle" },
					{ id: "w3", handle: "old", sessionId: "worker-3", state: "retired" },
				],
			}),
		);
		render(<SwarmConversationCard runtimeId="session-1" />);
		expect(await screen.findByText("Ship the feature")).toBeTruthy();

		document.querySelector<HTMLElement>('[data-task-owner="w1"]')!.click();
		expect(captured.prepareSubagentRecord).toHaveBeenCalledWith("/sessions/w1.jsonl");
		expect(captured.navigate).toHaveBeenCalledWith({
			to: "/viewer/$path",
			params: { path: encodeURIComponent("/sessions/w1.jsonl") },
			search: { origin: "subagent", title: "@builder" },
		});
		expect(store.get(swarmFocusRequestAtom)).toBeNull();
		expect(store.get(activityPanelOpenAtom)).toBe(false);

		captured.navigate.mockClear();
		api.resolveWorkerRecordPath.mockResolvedValueOnce("/sessions/w2.jsonl");
		document.querySelector<HTMLElement>('[data-card-worker="w2"]')!.click();
		await waitFor(() =>
			expect(captured.navigate).toHaveBeenCalledWith({
				to: "/viewer/$path",
				params: { path: encodeURIComponent("/sessions/w2.jsonl") },
				search: { origin: "subagent", title: "@tester" },
			}),
		);
		expect(api.resolveWorkerRecordPath).toHaveBeenCalledWith("swarm-1", "w2");
		expect(store.get(activityPanelOpenAtom)).toBe(false);
	});

	it("falls back to opening the swarm panel on the worker when its record cannot be found", async () => {
		const store = getDefaultStore();
		store.set(activityPanelOpenAtom, false);
		store.set(activityPanelTabByProjectAtom, new Map());
		store.set(swarmFocusRequestAtom, null);
		render(<SwarmConversationCard runtimeId="session-1" />);
		expect(await screen.findByText("Ship the feature")).toBeTruthy();

		document.querySelector<HTMLElement>('[data-card-worker="w2"]')!.click();
		await waitFor(() => expect(store.get(activityPanelOpenAtom)).toBe(true));
		expect(store.get(swarmFocusRequestAtom)).toEqual({
			coordinatorSessionId: "session-1",
			swarmId: "swarm-1",
			memberId: "w2",
		});
		expect(store.get(activityPanelTabByProjectAtom).get("/workspace/demo")).toBe("swarm");
		expect(captured.navigate).not.toHaveBeenCalled();
	});

	it("freezes the card animation while the swarm is paused or ended", async () => {
		api.findByCoordinator.mockResolvedValue(makeSwarm({ status: "paused", updatedAt: 3 }));
		const paused = render(<SwarmConversationCard runtimeId="session-1" />);
		expect(await screen.findByText("Ship the feature")).toBeTruthy();
		expect(paused.container.querySelector(".swarm-motion-paused")).not.toBeNull();
		paused.unmount();

		api.findByCoordinator.mockResolvedValue(makeSwarm({ status: "completed", updatedAt: 4 }));
		const ended = render(<SwarmConversationCard runtimeId="session-1" />);
		expect(await screen.findByText("Ship the feature")).toBeTruthy();
		expect(ended.container.querySelector(".swarm-motion-paused")).not.toBeNull();
	});

	it("leaves pause, resume and end to the swarm panel", async () => {
		render(<SwarmConversationCard runtimeId="session-1" />);
		expect(await screen.findByText("Ship the feature")).toBeTruthy();
		expect(screen.queryByRole("button", { name: "pauseSwarm" })).toBeNull();
		expect(screen.queryByRole("button", { name: "resumeSwarm" })).toBeNull();
		expect(screen.queryByRole("button", { name: "endSwarm" })).toBeNull();
		expect(screen.queryByRole("button", { name: "landSwarm" })).toBeNull();
	});

	it("appears as soon as a lazily created swarm is pushed to the coordinator subscription", async () => {
		let push: ((session: SwarmSessionDocument) => void) | undefined;
		api.findByCoordinator.mockResolvedValue(null);
		api.subscribeCoordinator.mockImplementation(async (_id: string, handler: (session: SwarmSessionDocument) => void) => {
			push = handler;
			return () => {};
		});
		const { container } = render(<SwarmConversationCard runtimeId="session-1" />);
		await waitFor(() => expect(api.subscribeCoordinator).toHaveBeenCalledWith("session-1", expect.any(Function)));
		expect(container.firstChild).toBeNull();

		act(() => push?.(makeSwarm()));
		expect(await screen.findByText("Ship the feature")).toBeTruthy();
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
