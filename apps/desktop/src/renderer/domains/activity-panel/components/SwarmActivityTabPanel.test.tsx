// @vitest-environment jsdom
import { AGENT_SWARM_SCHEMA_VERSION, type SwarmSessionDocument } from "@astravia/agent-swarm";
import { cleanup, render, waitFor } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	swarmFocusRequestAtom,
	swarmPanelModeAtom,
	swarmPickedIdAtom,
} from "../../agent-swarm/swarm-panel-state";

const captured = vi.hoisted(() => ({ navigate: vi.fn(), session: null as SwarmSessionDocument | null }));

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => captured.navigate }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@shared/hooks/useWindowActive", () => ({ useWindowActive: () => true }));
vi.mock("../hooks/useSwarmActivity", () => ({
	useSwarmActivity: () => ({
		sessions: captured.session ? [captured.session] : [],
		session: captured.session,
		refresh: async () => undefined,
	}),
}));
vi.mock("../registry/activation-context", () => ({ useActivityTabActivation: () => true }));
vi.mock("../registry/context", () => ({ useActivityRuntimeIds: () => ["runtime-1"] }));

const { SwarmActivityTabPanel } = await import("./SwarmActivityTabPanel");

function swarm(): SwarmSessionDocument {
	return {
		schemaVersion: AGENT_SWARM_SCHEMA_VERSION,
		id: "swarm-1",
		name: "Swarm",
		goal: "Ship it",
		cwd: "/work",
		workspaceMode: "copy",
		status: "running",
		coordinator: { id: "coordinator:1", sessionId: "runtime-1" },
		workers: [
			{ id: "worker-1", handle: "builder", sessionId: "worker-session-1", state: "running" },
			{ id: "worker-2", handle: "tester", sessionId: "worker-session-2", state: "idle" },
		],
		tasks: [],
		board: [],
		createdAt: 1,
		updatedAt: 1,
	};
}

beforeEach(() => {
	captured.session = swarm();
	captured.navigate.mockReset();
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			agentSwarm: {
				listEarlier: vi.fn(async () => []),
				resolveWorkerRecordPath: vi.fn(async () => null),
			},
			session: { openViewerTail: vi.fn(async () => ({ history: [], truncated: false })) },
		},
	});
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			unobserve() {}
			disconnect() {}
		},
	);
});

afterEach(() => {
	cleanup();
	captured.session = null;
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe("SwarmActivityTabPanel focus request", () => {
	it("switches to the overview and selects the worker the conversation card was clicked on", async () => {
		const store = getDefaultStore();
		store.set(swarmPanelModeAtom, "hive");
		store.set(swarmPickedIdAtom, null);
		store.set(swarmFocusRequestAtom, {
			coordinatorSessionId: "runtime-1",
			swarmId: "swarm-1",
			memberId: "worker-1",
		});
		render(<SwarmActivityTabPanel />);
		await waitFor(() =>
			expect(document.querySelector('[data-swarm-overview="worker-1"]')).not.toBeNull(),
		);
		expect(store.get(swarmPanelModeAtom)).toBe("overview");
		expect(store.get(swarmFocusRequestAtom)).toBeNull();
		expect(document.querySelector('[data-member="worker-1"]')?.getAttribute("aria-pressed")).toBe("true");
	});

	it("drops a focus request that belongs to another coordinator's swarm", async () => {
		const store = getDefaultStore();
		store.set(swarmFocusRequestAtom, {
			coordinatorSessionId: "other-session",
			swarmId: "swarm-1",
			memberId: "worker-1",
		});
		render(<SwarmActivityTabPanel />);
		await waitFor(() => expect(store.get(swarmFocusRequestAtom)).toBeNull());
		expect(document.querySelector('[data-swarm-overview="worker-1"]')).toBeNull();
	});
});
