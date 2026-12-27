import type { SwarmBoardPost, SwarmSessionDocument } from "@astravia/agent-swarm";
import { describe, expect, it } from "vitest";
import { swarmDirectExchanges } from "./swarm-timeline";

function session(board: readonly SwarmBoardPost[]): SwarmSessionDocument {
	return {
		schemaVersion: 1,
		id: "swarm-1",
		name: "Swarm",
		cwd: "/project",
		workspaceMode: "copy",
		status: "running",
		coordinator: { id: "coordinator:swarm-1", sessionId: "runtime-coordinator" },
		workers: [
			{ id: "worker-1", handle: "api", sessionId: "w1", state: "running" },
			{ id: "worker-2", handle: "ui", sessionId: "w2", state: "running" },
		],
		tasks: [],
		board,
		createdAt: 1,
		updatedAt: 2,
	};
}

function post(seq: number, overrides: Partial<SwarmBoardPost>): SwarmBoardPost {
	return {
		id: `post-${seq}`,
		seq,
		authorWorkerId: "coordinator:swarm-1",
		text: "text",
		intent: "question",
		timestamp: seq,
		...overrides,
	};
}

describe("swarmDirectExchanges", () => {
	it("pairs user directives with the worker's auto-return reply and keeps pending ones", () => {
		const exchanges = swarmDirectExchanges(
			session([
				post(1, {
					source: "user-directive",
					text: "Check the logs",
					to: ["api"],
					deliveries: [{ recipientId: "worker-1", recipient: "api", intent: "question", status: "pending" }],
				}),
				post(2, {
					source: "model",
					text: "coordinator's own question",
					to: ["ui"],
				}),
				post(3, {
					source: "auto-return",
					authorWorkerId: "worker-1",
					text: "Logs are clean",
					to: ["coordinator"],
				}),
				post(4, {
					source: "user-directive",
					text: "Polish the header",
					to: ["ui"],
					deliveries: [{ recipientId: "worker-2", recipient: "ui", intent: "question", status: "pending" }],
				}),
			]),
		);
		expect(exchanges).toEqual([
			{ key: "reply:post-3", worker: "api", instruction: "Check the logs", reply: "Logs are clean" },
			{ key: "directive:post-4:worker-2", worker: "ui", instruction: "Polish the header", reply: null },
		]);
	});

	it("merges multiple directives sent to one worker before its reply", () => {
		const exchanges = swarmDirectExchanges(
			session([
				post(1, { source: "user-directive", text: "First", to: ["api"] }),
				post(2, { source: "user-directive", text: "Second", to: ["api"] }),
				post(3, { source: "auto-return", authorWorkerId: "worker-1", text: "Both done", to: ["coordinator"] }),
			]),
		);
		expect(exchanges).toEqual([
			{ key: "reply:post-3", worker: "api", instruction: "First / Second", reply: "Both done" },
		]);
	});
});
