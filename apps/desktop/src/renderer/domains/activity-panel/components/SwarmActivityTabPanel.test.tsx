// @vitest-environment jsdom
import { AGENT_SWARM_SCHEMA_VERSION, type SwarmSessionDocument } from "@astravia/agent-swarm";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { filePreviewContextReadonlyAtom, filePreviewAtom } from "@shared/store/atoms";
import { getDefaultStore } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	swarmEndRequestAtom,
	swarmFocusRequestAtom,
	swarmPanelModeAtom,
	swarmPickedIdAtom,
} from "../../agent-swarm/swarm-panel-state";

const captured = vi.hoisted(() => ({
	navigate: vi.fn(),
	pathname: "/",
	session: null as SwarmSessionDocument | null,
	resolveWorkerRecordPath: vi.fn(async (_swarmId: string, _workerId: string): Promise<string | null> => null),
	prepareSubagentRecord: vi.fn(),
	focusInputEditor: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => captured.navigate,
	useLocation: (options?: { select?: (location: { pathname: string }) => unknown }) => {
		const location = { pathname: captured.pathname };
		return options?.select ? options.select(location) : location;
	},
}));
vi.mock("../../conversation/components/input-bar/editor/inputEditorHandle", () => ({
	focusInputEditor: () => captured.focusInputEditor(),
}));
vi.mock("../../conversation/services/open-subagent-record", () => ({
	prepareSubagentRecord: (path: string) => captured.prepareSubagentRecord(path),
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }) }));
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
	captured.pathname = "/";
	captured.resolveWorkerRecordPath.mockReset();
	captured.resolveWorkerRecordPath.mockResolvedValue(null);
	captured.prepareSubagentRecord.mockReset();
	captured.focusInputEditor.mockReset();
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			agentSwarm: {
				listEarlier: vi.fn(async () => []),
				resolveWorkerRecordPath: captured.resolveWorkerRecordPath,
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

describe("SwarmActivityTabPanel member navigation", () => {
	function showHive(): void {
		const store = getDefaultStore();
		store.set(swarmPanelModeAtom, "hive");
		store.set(swarmPickedIdAtom, null);
		store.set(swarmFocusRequestAtom, null);
	}

	const memberCell = (id: string): HTMLElement =>
		document.querySelector<HTMLElement>(`[data-member="${id}"]`)!;

	it("opens a worker's subagent record from its persisted session path", () => {
		showHive();
		const base = swarm();
		captured.session = {
			...base,
			workers: [
				{ ...base.workers[0]!, sessionPath: "/sessions/w1.jsonl" },
				base.workers[1]!,
			],
		};
		render(<SwarmActivityTabPanel />);

		fireEvent.click(memberCell("worker-1"));
		fireEvent.click(memberCell("worker-1"));

		expect(captured.prepareSubagentRecord).toHaveBeenCalledWith("/sessions/w1.jsonl");
		expect(captured.navigate).toHaveBeenCalledWith({
			to: "/viewer/$path",
			params: { path: encodeURIComponent("/sessions/w1.jsonl") },
			search: { origin: "subagent", title: "@builder" },
		});
		expect(captured.resolveWorkerRecordPath).not.toHaveBeenCalled();
	});

	it("resolves a runtime-only worker, and selects it instead of navigating when no record exists", async () => {
		showHive();
		captured.resolveWorkerRecordPath.mockResolvedValueOnce("/sessions/w2.jsonl");
		render(<SwarmActivityTabPanel />);

		fireEvent.click(memberCell("worker-2"));
		fireEvent.click(memberCell("worker-2"));
		await waitFor(() =>
			expect(captured.navigate).toHaveBeenCalledWith({
				to: "/viewer/$path",
				params: { path: encodeURIComponent("/sessions/w2.jsonl") },
				search: { origin: "subagent", title: "@tester" },
			}),
		);
		expect(captured.resolveWorkerRecordPath).toHaveBeenCalledWith("swarm-1", "worker-2");
		cleanup();

		captured.navigate.mockClear();
		captured.resolveWorkerRecordPath.mockResolvedValue(null);
		showHive();
		render(<SwarmActivityTabPanel />);
		fireEvent.click(memberCell("worker-2"));
		fireEvent.click(memberCell("worker-2"));
		await waitFor(() =>
			expect(memberCell("worker-2").getAttribute("aria-pressed")).toBe("true"),
		);
		expect(captured.navigate).not.toHaveBeenCalled();
	});

	it("returns to the current conversation and focuses its input when the queen is opened from a record", async () => {
		showHive();
		captured.pathname = `/viewer/${encodeURIComponent("/sessions/w1.jsonl")}`;
		const view = render(<SwarmActivityTabPanel />);

		fireEvent.click(memberCell("coordinator"));
		fireEvent.click(memberCell("coordinator"));
		expect(captured.navigate).toHaveBeenCalledWith({ to: "/" });
		expect(captured.focusInputEditor).not.toHaveBeenCalled();

		captured.pathname = "/";
		view.rerender(<SwarmActivityTabPanel />);
		await waitFor(() => expect(captured.focusInputEditor).toHaveBeenCalledTimes(1));

		fireEvent.click(memberCell("coordinator"));
		expect(captured.focusInputEditor).toHaveBeenCalledTimes(2);
		expect(captured.navigate).toHaveBeenCalledTimes(1);
	});

	it("freezes panel motion while the swarm is ending or finished", () => {
		const base = swarm();
		captured.session = { ...base, status: "ending" };
		const view = render(<SwarmActivityTabPanel />);
		expect(view.container.querySelector(".swarm-motion-paused")).not.toBeNull();
		view.unmount();

		captured.session = { ...base, status: "completed" };
		render(<SwarmActivityTabPanel />);
		expect(document.querySelector(".swarm-motion-paused")).not.toBeNull();
	});
});

describe("SwarmActivityTabPanel landing log", () => {
	beforeEach(() => {
		getDefaultStore().set(filePreviewAtom, null);
		getDefaultStore().set(swarmPanelModeAtom, "overview");
		getDefaultStore().set(swarmPickedIdAtom, null);
		getDefaultStore().set(swarmFocusRequestAtom, null);
	});

	it("offers the landings view when there are records, names workers and verdicts, and opens a file", () => {
		const base = swarm();
		captured.session = {
			...base,
			landings: [
				{
					id: "l1",
					workerId: "worker-1",
					files: ["src/a.ts", "b.ts"],
					kind: "landed",
					status: "landed",
					verified: true,
					at: 2,
				},
				{
					id: "l2",
					workerId: "worker-2",
					files: ["c.ts"],
					kind: "landed",
					status: "landed",
					verdictOutdated: true,
					at: 3,
				},
				{ id: "l3", workerId: "worker-2", files: [], kind: "discarded", status: "discarded", at: 4 },
			],
		};
		render(<SwarmActivityTabPanel />);
		fireEvent.click(screen.getByRole("button", { name: "view.landings" }));
		expect(screen.getByText("@builder")).toBeTruthy();
		expect(screen.getAllByText("@tester").length).toBeGreaterThan(0);
		expect(document.querySelector('[data-landing="l1"] [data-verdict="verified"]')).not.toBeNull();
		expect(document.querySelector('[data-landing="l2"] [data-verdict="outdated"]')).not.toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "b.ts" }));
		expect(getDefaultStore().get(filePreviewContextReadonlyAtom)).toEqual({
			items: [
				{ name: "a.ts", path: "/work/src/a.ts" },
				{ name: "b.ts", path: "/work/b.ts" },
			],
			index: 1,
		});
	});

	it("hides the landings view when the swarm has no landing records", () => {
		render(<SwarmActivityTabPanel />);
		expect(screen.queryByRole("button", { name: "view.landings" })).toBeNull();
	});
});

describe("SwarmActivityTabPanel ending", () => {
	beforeEach(() => {
		const store = getDefaultStore();
		store.set(swarmEndRequestAtom, null);
		store.set(swarmPanelModeAtom, "overview");
		store.set(swarmPickedIdAtom, null);
		store.set(swarmFocusRequestAtom, null);
	});

	it("ends directly when there is nothing waiting and opens the stage only for ending", async () => {
		const store = getDefaultStore();
		const end = vi.fn(async () => swarm());
		Object.assign(window.astravia.agentSwarm, { end });
		render(<SwarmActivityTabPanel />);
		fireEvent.click(await screen.findByText("endSwarm"));
		await waitFor(() => expect(end).toHaveBeenCalledWith("swarm-1"));
		expect(store.get(swarmEndRequestAtom)).toBeNull();

		end.mockResolvedValueOnce({ ...swarm(), status: "ending" });
		fireEvent.click(screen.getByText("endSwarm"));
		await waitFor(() =>
			expect(store.get(swarmEndRequestAtom)).toEqual({
				coordinatorSessionId: "runtime-1",
				swarmId: "swarm-1",
			}),
		);
	});

	it("continues a paused swarm through the resume endpoint", async () => {
		captured.session = {
			...swarm(),
			status: "paused",
			pauseReason: "user-stop",
			pausedAt: 5,
			workers: swarm().workers.map((worker) => ({ ...worker, state: "paused" as const })),
		};
		const resume = vi.fn(async () => swarm());
		const resumeAfterRestart = vi.fn(async () => swarm());
		Object.assign(window.astravia.agentSwarm, { resume, resumeAfterRestart });
		render(<SwarmActivityTabPanel />);
		fireEvent.click(await screen.findByText("resumeSwarm"));
		await waitFor(() => expect(resume).toHaveBeenCalledWith("swarm-1"));
		expect(resumeAfterRestart).not.toHaveBeenCalled();
	});
});
