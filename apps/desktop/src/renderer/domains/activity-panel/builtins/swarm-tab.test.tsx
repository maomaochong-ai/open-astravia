// @vitest-environment jsdom
import { AGENT_SWARM_SCHEMA_VERSION, type SwarmSessionDocument } from "@astravia/agent-swarm";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActivityPanelContextProvider } from "../registry/context";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

const { swarmTabDefinition } = await import("./swarm-tab.js");

function oldSwarm(overrides: Partial<SwarmSessionDocument> = {}): SwarmSessionDocument {
	return {
		schemaVersion: AGENT_SWARM_SCHEMA_VERSION,
		id: "swarm-old",
		name: "Old swarm",
		goal: "Ship the feature",
		cwd: "/work",
		workspaceMode: "copy",
		status: "paused",
		coordinator: { id: "coordinator:old", sessionId: "runtime-new" },
		workers: [{ id: "worker-1", handle: "builder", sessionId: "worker-session-1", state: "idle" }],
		tasks: [],
		board: [],
		landings: [
			{ id: "landing-1", workerId: "builder", files: ["a.ts"], status: "landed", at: 2 },
		],
		createdAt: 1,
		updatedAt: 3,
		...overrides,
	};
}

function wrapper({ children }: { children: ReactNode }) {
	return (
		<ActivityPanelContextProvider
			value={{ workspace: { id: "workspace", cwd: "/work", runtimeIds: ["runtime-new"] }, knowledgeHistory: false }}
		>
			{children}
		</ActivityPanelContextProvider>
	);
}

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe("activity panel swarm tab from history", () => {
	it("appears for a swarm read back after restart, including its landings", async () => {
		const doc = oldSwarm();
		const findByCoordinator = vi.fn(async () => doc);
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: { agentSwarm: { findByCoordinator, subscribe: vi.fn(async () => () => {}) } },
		});
		const meta = renderHook(() => swarmTabDefinition.useMeta(), { wrapper });
		expect(meta.result.current).toBeNull();
		await waitFor(() => expect(meta.result.current).toMatchObject({ label: "tab" }));
		expect(meta.result.current?.badge).toBeUndefined();
		expect(findByCoordinator).toHaveBeenCalledWith("runtime-new");
	});

	it("badges a running historical swarm with its busy worker count", async () => {
		const doc = oldSwarm({ status: "running", workers: [{ id: "worker-1", handle: "builder", sessionId: "w1", state: "running" }] });
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: { agentSwarm: { findByCoordinator: vi.fn(async () => doc), subscribe: vi.fn(async () => () => {}) } },
		});
		const meta = renderHook(() => swarmTabDefinition.useMeta(), { wrapper });
		await waitFor(() => expect(meta.result.current).toMatchObject({ label: "tab", badge: 1 }));
	});

	it("does not rerender the tab badge when only a board post arrives", async () => {
		let push: ((session: SwarmSessionDocument) => void) | undefined;
		const doc = oldSwarm({
			status: "running",
			workers: [{ id: "worker-1", handle: "builder", sessionId: "w1", state: "running" }],
		});
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: {
				agentSwarm: {
					findByCoordinator: vi.fn(async () => doc),
					subscribe: vi.fn(async (_id: string, handler: (session: SwarmSessionDocument) => void) => {
						push = handler;
						return () => undefined;
					}),
					subscribeCoordinator: vi.fn(async () => () => undefined),
				},
			},
		});
		let renders = 0;
		const meta = renderHook(
			() => {
				renders += 1;
				return swarmTabDefinition.useMeta();
			},
			{ wrapper },
		);
		await waitFor(() => expect(meta.result.current).toMatchObject({ label: "tab", badge: 1 }));
		const before = renders;
		act(() =>
			push?.({
				...doc,
				updatedAt: 9,
				board: [
					{
						id: "post-1",
						seq: 1,
						authorWorkerId: "worker-1",
						text: "progress update",
						intent: "inform",
						to: ["coordinator"],
						source: "model",
						timestamp: 5,
					},
				],
			}),
		);
		expect(renders).toBe(before);
		expect(meta.result.current).toMatchObject({ label: "tab", badge: 1 });
	});

	it("stays hidden when the session has no swarm", async () => {
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: { agentSwarm: { findByCoordinator: vi.fn(async () => null), subscribe: vi.fn(async () => () => {}) } },
		});
		const meta = renderHook(() => swarmTabDefinition.useMeta(), { wrapper });
		await waitFor(() => expect(meta.result.current).toBeNull());
	});
});
