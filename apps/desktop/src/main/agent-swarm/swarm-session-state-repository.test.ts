import type { SwarmSessionDocument } from "@astravia/agent-swarm";
import { SWARM_SESSION_STATE_CUSTOM_TYPE } from "@astravia/agent-swarm";
import { describe, expect, it } from "vitest";
import type { SwarmSessionConversationPort } from "./swarm-session-state-repository.js";
import { SwarmSessionStateRepository } from "./swarm-session-state-repository.js";
import type { SwarmSnapshotStore } from "./swarm-snapshot-store.js";

const session = (overrides: Partial<SwarmSessionDocument> = {}): SwarmSessionDocument => ({
	schemaVersion: 1,
	id: "swarm-1",
	name: "Swarm",
	cwd: "/work",
	workspaceMode: "copy",
	status: "running",
	coordinator: { id: "coordinator", sessionId: "coordinator-session" },
	workers: [{ id: "w1", handle: "builder", sessionId: "w1-session", state: "running" }],
	tasks: [],
	board: [],
	createdAt: 0,
	updatedAt: 0,
	...overrides,
});

function createPort(): { port: SwarmSessionConversationPort; appended: Array<{ customType: string; data?: unknown }> } {
	const entries: Array<{ type: string; customType?: string; data?: unknown }> = [];
	const appended: Array<{ customType: string; data?: unknown }> = [];
	const port: SwarmSessionConversationPort = {
		readSessionDocument: () => ({ entries }),
		appendSessionMetadataEntry: async (_id, customType, data) => {
			entries.push({ type: "custom", customType, data });
			appended.push({ customType, data });
		},
	};
	return { port, appended };
}

describe("SwarmSessionStateRepository", () => {
	it("persists a session as a custom record in the coordinator conversation", async () => {
		const { port, appended } = createPort();
		const repository = new SwarmSessionStateRepository(port);
		await repository.persist(session());
		expect(appended).toHaveLength(1);
		expect(appended[0].customType).toBe(SWARM_SESSION_STATE_CUSTOM_TYPE);
		expect(repository.get("swarm-1")?.status).toBe("running");
	});

	it("does not rewrite an unchanged session", async () => {
		const { port, appended } = createPort();
		const repository = new SwarmSessionStateRepository(port);
		await repository.persist(session());
		await repository.persist(session());
		expect(appended).toHaveLength(1);
	});

	it("rewrites when the session changes", async () => {
		const { port, appended } = createPort();
		const repository = new SwarmSessionStateRepository(port);
		await repository.persist(session());
		await repository.persist(session({ status: "paused" }));
		expect(appended).toHaveLength(2);
	});

	it("loads the latest record back from the coordinator conversation", async () => {
		const { port } = createPort();
		const repository = new SwarmSessionStateRepository(port);
		await repository.persist(session({ status: "completed" }));
		const loaded = repository.loadFrom("coordinator-session");
		expect(loaded?.status).toBe("completed");
		expect(repository.get("swarm-1")?.status).toBe("completed");
	});

	it("skips an unparseable latest record and falls back to the previous valid state", () => {
		const entries: Array<{ type: string; customType?: string; data?: unknown }> = [
			{
				type: "custom",
				customType: SWARM_SESSION_STATE_CUSTOM_TYPE,
				data: { customType: SWARM_SESSION_STATE_CUSTOM_TYPE, session: session({ status: "paused" }) },
			},
			{
				type: "custom",
				customType: SWARM_SESSION_STATE_CUSTOM_TYPE,
				data: { customType: SWARM_SESSION_STATE_CUSTOM_TYPE, session: { ...session(), status: "not-a-status" } },
			},
		];
		const issues: string[] = [];
		const repository = new SwarmSessionStateRepository(
			{
				readSessionDocument: () => ({ entries }),
				appendSessionMetadataEntry: async () => undefined,
			},
			{ onIssue: (message) => issues.push(message) },
		);
		const loaded = repository.loadFrom("coordinator-session");
		expect(loaded?.status).toBe("paused");
		expect(issues).toHaveLength(1);
	});

	it("stores tree snapshots outside the conversation record and restores them on load", async () => {
		const { port, appended } = createPort();
		const stored = new Map<string, { files: Record<string, string> }>();
		const refs = new Map<string, string>();
		const snapshots: SwarmSnapshotStore = {
			save: async (snapshot) => {
				const key = JSON.stringify(snapshot.files);
				const existing = refs.get(key);
				if (existing) return existing;
				const ref = `snapshot-${stored.size + 1}`;
				refs.set(key, ref);
				stored.set(ref, { files: { ...snapshot.files } });
				return ref;
			},
			load: (ref) => stored.get(ref),
		};
		const repository = new SwarmSessionStateRepository(port, { snapshots });
		const snapshot = { files: { "a.txt": "A".repeat(10_000) } };
		const document = session({
			workers: [{ id: "w1", handle: "builder", sessionId: "w1-session", state: "running", baseSnapshot: snapshot }],
			landings: [
				{
					id: "landing-1",
					rev: 3,
					workerId: "w1",
					files: ["a.txt"],
					kind: "discarded",
					status: "discarded",
					discardSnapshot: { files: { "a.txt": "A2" } },
					at: 1,
				},
			],
		});
		await repository.persist(document);
		const persisted = JSON.stringify(appended[0]?.data);
		expect(persisted).not.toContain("A".repeat(100));
		expect(persisted).not.toContain('"baseSnapshot"');
		expect(persisted).not.toContain('"discardSnapshot"');
		expect(persisted).toContain("baseSnapshotRef");
		expect(persisted).toContain("discardSnapshotRef");

		// 同一会话再次持久化时按外置后的形态比较，不产生新记录。
		await repository.persist(document);
		expect(appended).toHaveLength(1);

		const reloaded = new SwarmSessionStateRepository(port, { snapshots });
		const loaded = reloaded.loadFrom("coordinator-session");
		expect(loaded?.workers[0]?.baseSnapshot?.files).toEqual(snapshot.files);
		expect(loaded?.landings?.[0]).toMatchObject({
			id: "landing-1",
			rev: 3,
			kind: "discarded",
			status: "discarded",
			files: ["a.txt"],
		});
		expect(loaded?.landings?.[0]?.discardSnapshot?.files).toEqual({ "a.txt": "A2" });
	});

	it("keeps landing records even when their external snapshot refs cannot be resolved", () => {
		const entries = [
			{
				type: "custom",
				customType: SWARM_SESSION_STATE_CUSTOM_TYPE,
				data: {
					customType: SWARM_SESSION_STATE_CUSTOM_TYPE,
					session: session({
						status: "completed",
						landings: [
							{
								id: "landing-old",
								workerId: "builder",
								files: ["a.txt"],
								status: "landed",
								undoSnapshotRef: "missing-snapshot-ref",
								at: 1,
							},
						],
					}),
				},
			},
		];
		const repository = new SwarmSessionStateRepository(
			{ readSessionDocument: () => ({ entries }), appendSessionMetadataEntry: async () => undefined },
			{ snapshots: { save: async () => "unused", load: () => undefined } },
		);
		const loaded = repository.loadFrom("coordinator-session");
		expect(loaded?.landings).toEqual([
			{
				id: "landing-old",
				workerId: "builder",
				files: ["a.txt"],
				status: "landed",
				undoSnapshotRef: "missing-snapshot-ref",
				at: 1,
			},
		]);
	});

	it("serializes concurrent writes per session", async () => {
		const { port } = createPort();
		const repository = new SwarmSessionStateRepository(port);
		const base = session();
		await repository.persist(base);
		await Promise.all([
			repository.coordinateLoaded("swarm-1", async () => repository.persist(session({ status: "paused" }))),
			repository.coordinateLoaded("swarm-1", async () => repository.persist(session({ status: "completed" }))),
		]);
		// 串行化保证最后一次落盘是完成态。
		expect(repository.get("swarm-1")?.status).toBe("completed");
	});
});
