import { describe, expect, it } from "vitest";
import type { SwarmSessionDocument } from "../src/contracts.js";
import { parseSwarmSessionDocument } from "../src/validation.js";

const valid = (overrides: Partial<SwarmSessionDocument> = {}): SwarmSessionDocument => ({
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
	tasks: [{ id: "t1", objective: "do it", assignedWorkerId: "w1", state: "queued", createdAt: 0, updatedAt: 0 }],
	board: [{ id: "p1", authorWorkerId: "w1", text: "hi", intent: "inform", timestamp: 0 }],
	createdAt: 0,
	updatedAt: 0,
	...overrides,
});

describe("parseSwarmSessionDocument", () => {
	it("accepts a well-formed document", () => {
		expect(parseSwarmSessionDocument(valid()).id).toBe("swarm-1");
	});

	it("accepts null legacy snapshot placeholders and strips them", () => {
		const parsed = parseSwarmSessionDocument({
			...valid(),
			workers: [{ ...valid().workers[0], baseSnapshot: null, baseSnapshotRef: "ref-base" }],
		});
		expect(parsed.workers[0]).toMatchObject({ id: "w1", baseSnapshotRef: "ref-base" });
		expect(parsed.workers[0]).not.toHaveProperty("baseSnapshot");
	});

	it("accepts a task with a short summary title", () => {
		const doc = parseSwarmSessionDocument(
			valid({
				tasks: [
					{
						id: "t1",
						title: "调研插件接口",
						objective: "调研插件接口并输出报告",
						assignedWorkerId: "w1",
						state: "running",
						createdAt: 0,
						updatedAt: 0,
					},
				],
			}),
		);
		expect(doc.tasks[0]?.title).toBe("调研插件接口");
	});

	it("accepts more than 64 workers so the configured total limit is not capped by validation", () => {
		const workers = Array.from({ length: 65 }, (_, index) => ({
			id: `w${index}`,
			handle: `worker-${index}`,
			sessionId: "",
			state: "idle" as const,
		}));
		expect(parseSwarmSessionDocument(valid({ workers })).workers).toHaveLength(65);
	});

	it("accepts a worker whose runtime session has not started yet", () => {
		const doc = parseSwarmSessionDocument(
			valid({ workers: [{ id: "w1", handle: "builder", sessionId: "", state: "idle" }] }),
		);
		expect(doc.workers[0]?.sessionId).toBe("");
	});

	it("rejects duplicate worker ids and handles", () => {
		expect(() =>
			parseSwarmSessionDocument(valid({ workers: [valid().workers[0], { ...valid().workers[1], id: "w1" }] })),
		).toThrow("Duplicate swarm worker id");
		expect(() =>
			parseSwarmSessionDocument(
				valid({ workers: [valid().workers[0], { ...valid().workers[1], handle: "builder" }] }),
			),
		).toThrow("Duplicate swarm worker handle");
	});

	it("rejects a coordinator that is also a worker", () => {
		expect(() =>
			parseSwarmSessionDocument(valid({ workers: [{ ...valid().workers[0], id: "coordinator" }] })),
		).toThrow("The coordinator must not also be a worker");
	});

	it("rejects tasks and board posts referencing unknown participants", () => {
		expect(() =>
			parseSwarmSessionDocument(
				valid({
					tasks: [
						{ id: "t1", objective: "x", assignedWorkerId: "ghost", state: "queued", createdAt: 0, updatedAt: 0 },
					],
				}),
			),
		).toThrow("unknown worker");
		expect(() =>
			parseSwarmSessionDocument(
				valid({ board: [{ id: "p1", authorWorkerId: "ghost", text: "hi", intent: "inform", timestamp: 0 }] }),
			),
		).toThrow("unknown participant");
	});

	it("accepts long worker replies stored on the board", () => {
		const longText = "x".repeat(16_431);
		const doc = parseSwarmSessionDocument(
			valid({
				board: [
					{
						id: "p1",
						authorWorkerId: "w1",
						text: longText,
						intent: "question",
						source: "auto-return",
						timestamp: 0,
					},
				],
			}),
		);
		expect(doc.board[0]?.text).toHaveLength(16_431);
	});

	it("lets the coordinator author a board post", () => {
		expect(
			parseSwarmSessionDocument(
				valid({
					board: [{ id: "p1", authorWorkerId: "coordinator", text: "merge", intent: "inform", timestamp: 0 }],
				}),
			).board,
		).toHaveLength(1);
	});

	it("rejects a non-literal status", () => {
		expect(() => parseSwarmSessionDocument(valid({ status: "exploding" as never }))).toThrow(
			"Invalid swarm session document",
		);
	});

	it("accepts legacy landing records that omit kind, verification, status or files", () => {
		const doc = parseSwarmSessionDocument(
			valid({
				landings: [
					{ id: "l1", workerId: "builder", files: ["a.ts"], at: 1 } as never,
					{ id: "l2", worker: "researcher", kind: "landed", status: "applied", at: 2 } as never,
					{ id: "l3", member: "builder", kind: "discarded", files: [], at: 3 } as never,
				],
			}),
		);
		expect(doc.landings).toEqual([
			{ id: "l1", workerId: "builder", files: ["a.ts"], status: "landed", at: 1 },
			{ id: "l2", workerId: "researcher", kind: "landed", status: "landed", files: [], at: 2 },
			{ id: "l3", workerId: "builder", kind: "discarded", status: "discarded", files: [], at: 3 },
		]);
	});

	it("accepts landing revisions and keeps legacy records without one untouched", () => {
		const doc = parseSwarmSessionDocument(
			valid({
				landings: [
					{ id: "l1", rev: 3, workerId: "builder", files: ["a.ts"], status: "undone", at: 1 },
					{ id: "l2", workerId: "builder", files: [], status: "landed", at: 2 },
				],
			}),
		);
		expect(doc.landings?.[0]?.rev).toBe(3);
		expect(doc.landings?.[1]).toEqual({ id: "l2", workerId: "builder", files: [], status: "landed", at: 2 });
		expect(() =>
			parseSwarmSessionDocument(
				valid({
					landings: [{ id: "l1", rev: 0, workerId: "builder", files: [], status: "landed", at: 1 }] as never,
				}),
			),
		).toThrow("Invalid swarm session document");
	});

	it("rejects duplicate landing ids", () => {
		expect(() =>
			parseSwarmSessionDocument(
				valid({
					landings: [
						{ id: "l1", workerId: "builder", files: [], status: "landed", at: 1 },
						{ id: "l1", workerId: "researcher", files: [], status: "discarded", at: 2 },
					],
				}),
			),
		).toThrow("Duplicate swarm landing id: l1");
	});

	it("still rejects a landing with an unknown status", () => {
		expect(() =>
			parseSwarmSessionDocument(
				valid({
					landings: [{ id: "l1", workerId: "builder", files: [], status: "exploding", at: 1 }] as never,
				}),
			),
		).toThrow("Invalid swarm session document");
	});

	it("defaults a missing worker sessionId to an empty string", () => {
		const doc = parseSwarmSessionDocument(
			valid({ workers: [{ id: "w1", handle: "builder", state: "idle" } as never] }),
		);
		expect(doc.workers[0]?.sessionId).toBe("");
	});

	it("does not relax schemaVersion or non-string landing aliases", () => {
		const { schemaVersion: _schemaVersion, ...withoutVersion } = valid();
		expect(() => parseSwarmSessionDocument(withoutVersion)).toThrow("Invalid swarm session document");
		expect(() => parseSwarmSessionDocument({ ...valid(), schemaVersion: 2 })).toThrow(
			"Invalid swarm session document",
		);
		expect(() =>
			parseSwarmSessionDocument(
				valid({
					landings: [{ id: "l1", worker: 7, files: [], status: "landed", at: 1 }] as never,
				}),
			),
		).toThrow("Invalid swarm session document");
	});
});
