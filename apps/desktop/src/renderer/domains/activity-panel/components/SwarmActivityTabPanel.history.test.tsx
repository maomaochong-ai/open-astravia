// @vitest-environment jsdom
import { AGENT_SWARM_SCHEMA_VERSION, type SwarmLandingRecord, type SwarmSessionDocument } from "@astravia/agent-swarm";
import { activityPanelOpenAtom } from "@shared/store/activity-atoms";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	swarmEndRequestAtom,
	swarmFocusRequestAtom,
	swarmPanelModeAtom,
	swarmPickedIdAtom,
} from "../../agent-swarm/swarm-panel-state";

const captured = vi.hoisted(() => ({
	doc: null as SwarmSessionDocument | null,
	earlier: [] as SwarmSessionDocument[],
	push: undefined as ((session: SwarmSessionDocument) => void) | undefined,
	findByCoordinator: vi.fn(),
	subscribe: vi.fn(),
	listEarlier: vi.fn(),
	undoLand: vi.fn(),
	restoreDiscard: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => vi.fn(),
	useLocation: (options?: { select?: (location: { pathname: string }) => unknown }) => {
		const location = { pathname: "/" };
		return options?.select ? options.select(location) : location;
	},
}));
vi.mock("../../conversation/components/input-bar/editor/inputEditorHandle", () => ({
	focusInputEditor: () => undefined,
}));
vi.mock("../../conversation/services/open-subagent-record", () => ({
	prepareSubagentRecord: () => undefined,
}));
vi.mock("../../conversation/services/viewer-preview-cache", () => ({
	prefetchViewerPreview: async () => undefined,
}));
vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));
vi.mock("@shared/hooks/useWindowActive", () => ({ useWindowActive: () => true }));
vi.mock("../registry/activation-context", () => ({ useActivityTabActivation: () => true }));
vi.mock("../registry/context", () => ({ useActivityRuntimeIds: () => ["runtime-new"] }));

const { SwarmActivityTabPanel } = await import("./SwarmActivityTabPanel");

function baseSwarm(overrides: Partial<SwarmSessionDocument> = {}): SwarmSessionDocument {
	return {
		schemaVersion: AGENT_SWARM_SCHEMA_VERSION,
		id: "swarm-old",
		name: "Old swarm",
		goal: "Ship it",
		cwd: "/work",
		workspaceMode: "copy",
		status: "paused",
		coordinator: { id: "coordinator:old", sessionId: "runtime-new" },
		workers: [
			{ id: "worker-1", handle: "builder", sessionId: "worker-session-1", state: "idle" },
			{ id: "worker-2", handle: "tester", sessionId: "worker-session-2", state: "idle" },
		],
		tasks: [],
		board: [],
		landings: [
			// 旧记录：无 kind、无 verified/verdictOutdated，workerId 用 handle。
			{ id: "legacy-landed", workerId: "builder", files: ["src/a.ts"], status: "landed", at: 2 } as SwarmLandingRecord,
			{ id: "legacy-discarded", workerId: "tester", files: ["b.ts"], kind: "discarded", status: "discarded", at: 3 },
		],
		createdAt: 1,
		updatedAt: 4,
		...overrides,
	};
}

beforeEach(() => {
	const store = getDefaultStore();
	store.set(swarmPanelModeAtom, "overview");
	store.set(swarmPickedIdAtom, null);
	store.set(swarmFocusRequestAtom, null);
	store.set(swarmEndRequestAtom, null);
	store.set(activityPanelOpenAtom, true);
	localStorage.clear();
	captured.doc = baseSwarm();
	captured.earlier = [];
	captured.push = undefined;
	captured.findByCoordinator = vi.fn(async () => captured.doc);
	captured.subscribe = vi.fn(async (_id: string, handler: (session: SwarmSessionDocument) => void) => {
		captured.push = handler;
		return () => undefined;
	});
	captured.listEarlier = vi.fn(async () => captured.earlier);
	captured.undoLand = vi.fn(async () => captured.doc);
	captured.restoreDiscard = vi.fn(async () => captured.doc);
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			agentSwarm: {
				findByCoordinator: captured.findByCoordinator,
				subscribe: captured.subscribe,
				listEarlier: captured.listEarlier,
				undoLand: captured.undoLand,
				restoreDiscard: captured.restoreDiscard,
			},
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
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe("SwarmActivityTabPanel historical swarm wiring", () => {
	it("offers legacy landings for an old paused swarm, applies pushed updates and triggers undo/restore", async () => {
		render(<SwarmActivityTabPanel />);
		await waitFor(() => expect(document.querySelector("[data-swarm-panel]")).not.toBeNull());
		await waitFor(() => expect(captured.subscribe).toHaveBeenCalledWith("swarm-old", expect.any(Function)));

		fireEvent.click(screen.getByRole("button", { name: "view.landings" }));
		const legacy = document.querySelector('[data-landing="legacy-landed"]');
		expect(legacy?.textContent).toContain("@builder");
		expect(legacy?.textContent).toContain("src/a.ts");
		expect(legacy?.querySelector("[data-verdict]")).toBeNull();

		fireEvent.click(screen.getByRole("button", { name: "landingLog.undo" }));
		await waitFor(() => expect(captured.undoLand).toHaveBeenCalledWith("swarm-old", "legacy-landed"));
		await waitFor(() =>
			expect((screen.getByRole("button", { name: "landingLog.restore" }) as HTMLButtonElement).disabled).toBe(
				false,
			),
		);
		fireEvent.click(screen.getByRole("button", { name: "landingLog.restore" }));
		await waitFor(() =>
			expect(captured.restoreDiscard).toHaveBeenCalledWith("swarm-old", "legacy-discarded"),
		);

		const pushed = {
			...baseSwarm(),
			updatedAt: 10,
			landings: [
				...(baseSwarm().landings ?? []),
				{ id: "fresh", workerId: "tester", files: ["new.ts"], status: "landed", at: 9 } as SwarmLandingRecord,
			],
		};
		act(() => captured.push?.(pushed));
		await waitFor(() => expect(document.querySelector('[data-landing="fresh"]')?.textContent).toContain("new.ts"));
	});

	it("lets the user switch to an earlier historical swarm and view its landings read-only", async () => {
		const earlier = baseSwarm({
			id: "swarm-earlier",
			status: "completed",
			createdAt: 0,
			updatedAt: 2,
			goal: "Earlier run",
			landings: [{ id: "earlier-landing", workerId: "builder", files: ["old.ts"], status: "landed", at: 1 }],
		});
		captured.earlier = [earlier];
		captured.doc = baseSwarm({ status: "completed", updatedAt: 5 });
		render(<SwarmActivityTabPanel />);
		await waitFor(() => expect(captured.listEarlier).toHaveBeenCalledWith("runtime-new", "swarm-old"));
		await waitFor(() => expect(screen.getByRole("button", { name: "switcher.label" })).toBeTruthy());

		fireEvent.keyDown(screen.getByRole("button", { name: "switcher.label" }), { key: "Enter" });
		fireEvent.click(await screen.findByRole("menuitemradio", { name: /^switcher\.earlier/ }));

		fireEvent.click(screen.getByRole("button", { name: "view.landings" }));
		await waitFor(() => expect(document.querySelector('[data-landing="earlier-landing"]')).not.toBeNull());
		expect(document.querySelector('[data-landing="earlier-landing"]')?.textContent).toContain("old.ts");
		expect(screen.queryByRole("button", { name: "landingLog.undo" })).toBeNull();
	});
});
