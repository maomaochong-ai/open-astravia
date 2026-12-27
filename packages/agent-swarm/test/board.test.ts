import { describe, expect, it } from "vitest";
import {
	appendBoardMessage,
	clipForCoordinator,
	formatBoardPostForModel,
	nextBoardSeq,
	queryBoard,
	SWARM_COORDINATOR_DELIVERY_LIMIT,
} from "../src/board.js";
import type { SwarmSessionDocument } from "../src/contracts.js";

const session = (overrides: Partial<SwarmSessionDocument> = {}): SwarmSessionDocument => ({
	schemaVersion: 1,
	id: "swarm-1",
	name: "Swarm",
	cwd: "/work",
	workspaceMode: "copy",
	status: "running",
	coordinator: { id: "coordinator", sessionId: "q" },
	workers: [
		{ id: "w1", handle: "builder", sessionId: "w1", state: "running" },
		{ id: "w2", handle: "researcher", sessionId: "w2", state: "idle" },
	],
	tasks: [{ id: "t1", objective: "build", assignedWorkerId: "w1", state: "running", createdAt: 0, updatedAt: 0 }],
	board: [],
	createdAt: 0,
	updatedAt: 0,
	...overrides,
});

describe("swarm board mentions and deliveries", () => {
	it("assigns monotonic sequence numbers", () => {
		const first = appendBoardMessage(session(), {
			id: "p1",
			authorWorkerId: "coordinator",
			text: "go",
			intent: "inform",
			to: ["builder"],
			timestamp: 1,
		});
		const second = appendBoardMessage(first.session, {
			id: "p2",
			authorWorkerId: "coordinator",
			text: "again",
			intent: "inform",
			to: ["builder"],
			timestamp: 2,
		});
		expect(first.post.seq).toBe(1);
		expect(second.post.seq).toBe(2);
		expect(nextBoardSeq(second.session)).toBe(3);
	});

	it("expands @all to every member except the author", () => {
		const result = appendBoardMessage(session(), {
			id: "p1",
			authorWorkerId: "coordinator",
			text: "status",
			intent: "inform",
			to: ["all"],
			timestamp: 1,
		});
		expect(result.post.deliveries?.map((delivery) => delivery.recipient)).toEqual(["builder", "researcher"]);
	});

	it("rejects unknown mentions", () => {
		expect(() =>
			appendBoardMessage(session(), {
				id: "p1",
				authorWorkerId: "coordinator",
				text: "hey",
				intent: "inform",
				to: ["ghost"],
				timestamp: 1,
			}),
		).toThrow("Unknown swarm board mention");
	});

	it("keeps retired workers out of @all and rejects mentioning them", () => {
		const withRetired = session({
			workers: [
				{ id: "w1", handle: "builder", sessionId: "w1", state: "running" },
				{ id: "w2", handle: "researcher", sessionId: "w2", state: "retired" },
			],
		});
		const all = appendBoardMessage(withRetired, {
			id: "p1",
			authorWorkerId: "coordinator",
			text: "status",
			intent: "inform",
			to: ["all"],
			timestamp: 1,
		});
		expect(all.post.deliveries?.map((delivery) => delivery.recipient)).toEqual(["builder"]);
		expect(() =>
			appendBoardMessage(withRetired, {
				id: "p2",
				authorWorkerId: "coordinator",
				text: "hey",
				intent: "question",
				to: ["researcher"],
				timestamp: 2,
			}),
		).toThrow("Swarm worker is retired: @researcher");
	});

	it("wakes question recipients and leaves inform deliveries passive", () => {
		const question = appendBoardMessage(session(), {
			id: "p1",
			authorWorkerId: "coordinator",
			text: "which file?",
			intent: "question",
			to: ["builder"],
			timestamp: 1,
		});
		expect(question.post.deliveries).toEqual([
			{ recipientId: "w1", recipient: "builder", intent: "question", status: "pending" },
		]);
		const inform = appendBoardMessage(session(), {
			id: "p2",
			authorWorkerId: "coordinator",
			text: "fyi",
			intent: "inform",
			to: ["builder"],
			timestamp: 1,
		});
		expect(inform.post.deliveries?.[0].intent).toBe("inform");
	});

	it("downgrades a worker's question back to the coordinator while it answers a task (echo cut)", () => {
		const result = appendBoardMessage(session(), {
			id: "p1",
			authorWorkerId: "w1",
			text: "please confirm",
			intent: "question",
			to: ["coordinator", "researcher"],
			timestamp: 1,
		});
		const coordinatorDelivery = result.post.deliveries?.find((delivery) => delivery.recipient === "coordinator");
		const researcherDelivery = result.post.deliveries?.find((delivery) => delivery.recipient === "researcher");
		expect(coordinatorDelivery).toMatchObject({ intent: "inform", echoCut: true });
		expect(researcherDelivery).toMatchObject({ intent: "question" });
		expect(researcherDelivery?.echoCut).toBeUndefined();
	});

	it("does not downgrade the coordinator asking a worker, or a worker with no running task", () => {
		const fromCoordinator = appendBoardMessage(session(), {
			id: "p1",
			authorWorkerId: "coordinator",
			text: "fix again",
			intent: "question",
			to: ["builder"],
			timestamp: 1,
		});
		expect(fromCoordinator.post.deliveries?.[0].intent).toBe("question");

		const idleWorker = appendBoardMessage(session(), {
			id: "p2",
			authorWorkerId: "w2",
			text: "coordinates?",
			intent: "question",
			to: ["coordinator"],
			timestamp: 1,
		});
		expect(idleWorker.post.deliveries?.[0].intent).toBe("question");
	});

	it("skips the echo cut for kernel auto-return posts", () => {
		const result = appendBoardMessage(session(), {
			id: "p1",
			authorWorkerId: "w1",
			text: "done: built module",
			intent: "question",
			to: ["coordinator"],
			source: "auto-return",
			timestamp: 1,
			skipEchoCut: true,
		});
		expect(result.post.deliveries?.[0].intent).toBe("question");
	});

	it("formats a coordinator delivery with truncation and the post number", () => {
		const long = "x".repeat(SWARM_COORDINATOR_DELIVERY_LIMIT + 50);
		const result = appendBoardMessage(session(), {
			id: "p1",
			authorWorkerId: "w1",
			text: long,
			intent: "question",
			to: ["coordinator"],
			source: "auto-return",
			timestamp: 1,
			skipEchoCut: true,
		});
		const formatted = formatBoardPostForModel(result.session, result.post, { truncate: true });
		expect(formatted).toContain("[#1 @builder intent=question]");
		expect(formatted).toContain("board_read");
		expect(formatted).toContain("seq 1");
		expect(clipForCoordinator(long, 1).length).toBeLessThan(long.length + 100);
	});

	it("queries the board by author, recipient, sequence and keyword with a bounded limit", () => {
		const first = appendBoardMessage(session(), {
			id: "p1",
			authorWorkerId: "coordinator",
			text: "build the frontend",
			intent: "question",
			to: ["builder"],
			timestamp: 1,
		});
		const second = appendBoardMessage(first.session, {
			id: "p2",
			authorWorkerId: "w1",
			text: "frontend done",
			intent: "inform",
			to: ["coordinator"],
			timestamp: 2,
		});
		const third = appendBoardMessage(second.session, {
			id: "p3",
			authorWorkerId: "coordinator",
			text: "everyone please review",
			intent: "inform",
			to: ["all"],
			timestamp: 3,
		});
		const board = third.session;
		expect(queryBoard(board, { from: "builder" }).map((post) => post.id)).toEqual(["p2"]);
		expect(queryBoard(board, { mentions: "builder" }).map((post) => post.id)).toEqual(["p1", "p3"]);
		expect(queryBoard(board, { mentions: "coordinator" }).map((post) => post.id)).toEqual(["p2"]);
		expect(queryBoard(board, { afterSeq: 1 }).map((post) => post.id)).toEqual(["p2", "p3"]);
		expect(queryBoard(board, { query: "FRONTEND" }).map((post) => post.id)).toEqual(["p1", "p2"]);
		expect(queryBoard(board, { limit: 2 }).map((post) => post.id)).toEqual(["p2", "p3"]);
	});
});
