import type { SwarmSessionDocument } from "@astravia/agent-swarm";
import type { RuntimeHost } from "@astravia/runtime-core";
import { describe, expect, it, vi } from "vitest";
import type { SwarmSessionStateRepository } from "./swarm-session-state-repository.js";
import { SwarmTurnCoordinator } from "./swarm-turn-coordinator.js";

const MERGE_INSTRUCTION_PREFIX = "All workers have finished their tasks.";

const session = (overrides: Partial<SwarmSessionDocument> = {}): SwarmSessionDocument => ({
	schemaVersion: 1,
	id: "swarm-1",
	name: "Swarm",
	cwd: "/work",
	workspaceMode: "shared",
	status: "running",
	coordinator: { id: "coordinator:swarm-1", sessionId: "coordinator-session" },
	workers: [{ id: "worker-1", handle: "reader", sessionId: "worker-session", state: "completed", kind: "readonly" }],
	tasks: [
		{ id: "task:1", objective: "read", assignedWorkerId: "worker-1", state: "completed", createdAt: 0, updatedAt: 0 },
	],
	board: [],
	createdAt: 0,
	updatedAt: 0,
	...overrides,
});

function harness(initial: SwarmSessionDocument) {
	let current = initial;
	let streaming = false;
	const listeners = new Set<(event: unknown) => void>();
	const deliverSessionContext = vi.fn(async (..._args: unknown[]) => undefined);
	const prompt = vi.fn();
	const runtime = {
		getState: () => ({ isStreaming: streaming }),
		subscribe: (_sessionId: string, handler: (event: unknown) => void) => {
			listeners.add(handler);
			return () => listeners.delete(handler);
		},
		deliverSessionContext,
		prompt,
		promptWhenAvailable: vi.fn(),
	} as unknown as RuntimeHost;
	const coordinator = new SwarmTurnCoordinator({
		runtime: () => runtime,
		sessionState: { get: () => current } as unknown as SwarmSessionStateRepository,
		readSession: async () => current,
	});
	return {
		coordinator,
		deliverSessionContext,
		prompt,
		setCurrent: (next: SwarmSessionDocument) => {
			current = next;
		},
		setStreaming: (next: boolean) => {
			streaming = next;
		},
		emitTurnEnd: () => {
			for (const listener of [...listeners]) {
				listener({ type: "conversation.turn.completed", turnId: "turn-1", stopReason: "stop" });
			}
		},
		waitSubscribed: async () => {
			for (let attempt = 0; attempt < 50 && listeners.size === 0; attempt += 1) {
				await new Promise((resolve) => setTimeout(resolve, 0));
			}
			expect(listeners.size).toBeGreaterThan(0);
		},
	};
}

describe("SwarmTurnCoordinator auto prompts", () => {
	it("never delivers the merge instruction after the swarm ended while the coordinator was busy", async () => {
		const state = harness(session());
		state.setStreaming(true);

		const pending = state.coordinator.promptCoordinatorToMergeIfReady("swarm-1");
		await state.waitSubscribed();
		expect(state.deliverSessionContext).not.toHaveBeenCalled();

		state.setCurrent(session({ status: "completed" }));
		state.coordinator.cancelQueuedPrompts("swarm-1");
		state.setStreaming(false);
		state.emitTurnEnd();
		await pending;

		expect(state.deliverSessionContext).not.toHaveBeenCalled();
		expect(state.prompt).not.toHaveBeenCalled();
	});

	it("delivers the merge instruction as hidden model context once the coordinator turn finishes", async () => {
		const state = harness(session());
		state.setStreaming(true);

		const pending = state.coordinator.promptCoordinatorToMergeIfReady("swarm-1");
		await state.waitSubscribed();
		expect(state.deliverSessionContext).not.toHaveBeenCalled();

		state.setStreaming(false);
		state.emitTurnEnd();
		await pending;

		expect(state.prompt).not.toHaveBeenCalled();
		expect(state.deliverSessionContext).toHaveBeenCalledTimes(1);
		const call = state.deliverSessionContext.mock.calls[0] as unknown as [
			string,
			readonly {
				readonly type: string;
				readonly display?: boolean;
				readonly modelVisible: boolean;
				readonly content: readonly { readonly text?: string }[];
			}[],
			string,
		];
		expect(call[0]).toBe("coordinator-session");
		expect(call[2]).toBe("triggerTurn");
		expect(call[1][0]).toMatchObject({ type: "swarm-delivery", modelVisible: true, display: false });
		expect(call[1][0]?.content[0]?.text?.startsWith(MERGE_INSTRUCTION_PREFIX)).toBe(true);
	});

	it("merges auto messages arriving while the coordinator is busy into one hidden delivery", async () => {
		const state = harness(session());
		state.setStreaming(true);

		state.coordinator.deliverToCoordinator("swarm-1", "first worker reply");
		state.coordinator.deliverToCoordinator("swarm-1", "second worker reply");
		await state.waitSubscribed();
		expect(state.deliverSessionContext).not.toHaveBeenCalled();

		state.setStreaming(false);
		state.emitTurnEnd();

		await vi.waitFor(() => expect(state.deliverSessionContext).toHaveBeenCalledTimes(1));
		await new Promise((resolve) => setTimeout(resolve, 80));
		expect(state.deliverSessionContext).toHaveBeenCalledTimes(1);
		const call = state.deliverSessionContext.mock.calls[0] as unknown as [
			string,
			readonly { readonly content: readonly { readonly text?: string }[] }[],
			string,
		];
		const text = call[1][0]?.content[0]?.text ?? "";
		expect(text).toContain("first worker reply");
		expect(text).toContain("second worker reply");
	});

	it("retries when another input takes the session before the delivery is admitted", async () => {
		const state = harness(session());
		const busy = { code: "SESSION_BUSY", message: "busy", retryable: true, origin: "runtime" };
		state.deliverSessionContext.mockRejectedValueOnce(busy);

		await state.coordinator.promptCoordinatorToMergeIfReady("swarm-1");
		expect(state.deliverSessionContext).toHaveBeenCalledTimes(2);
	});

	it("keeps retrying busy deliveries with backoff and still delivers the merged text", async () => {
		const state = harness(session());
		const busy = { code: "SESSION_BUSY", message: "busy", retryable: true, origin: "runtime" };
		state.deliverSessionContext.mockRejectedValueOnce(busy).mockRejectedValueOnce(busy).mockRejectedValueOnce(busy);

		await state.coordinator.promptCoordinatorToMergeIfReady("swarm-1");
		expect(state.deliverSessionContext).toHaveBeenCalledTimes(4);
		const call = state.deliverSessionContext.mock.calls[3] as unknown as [
			string,
			readonly { readonly content: readonly { readonly text?: string }[] }[],
			string,
		];
		expect(call[1][0]?.content[0]?.text?.startsWith(MERGE_INSTRUCTION_PREFIX)).toBe(true);
	});

	it("stops retrying when the swarm ends while a busy delivery is backing off", async () => {
		const state = harness(session());
		const busy = { code: "SESSION_BUSY", message: "busy", retryable: true, origin: "runtime" };
		state.deliverSessionContext.mockRejectedValue(busy);

		const pending = state.coordinator.promptCoordinatorToMergeIfReady("swarm-1");
		await vi.waitFor(() => expect(state.deliverSessionContext).toHaveBeenCalledTimes(1));
		state.coordinator.cancelQueuedPrompts("swarm-1");
		await pending;
		expect(state.deliverSessionContext).toHaveBeenCalledTimes(1);
	});

	it("does not start a prompt once the swarm is no longer merge-ready", async () => {
		const state = harness(session({ status: "completed" }));
		await state.coordinator.promptCoordinatorToMergeIfReady("swarm-1");
		expect(state.deliverSessionContext).not.toHaveBeenCalled();
	});

	it("stops delivering worker replies after the swarm ended", async () => {
		const state = harness(session());
		state.coordinator.cancelQueuedPrompts("swarm-1");
		state.coordinator.deliverToCoordinator("swarm-1", "late worker reply");
		await Promise.resolve();
		await Promise.resolve();
		expect(state.deliverSessionContext).not.toHaveBeenCalled();
		expect(state.prompt).not.toHaveBeenCalled();
	});
});
