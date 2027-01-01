import type { SwarmSessionDocument, TreeSnapshot } from "@astravia/agent-swarm";
import { describe, expect, it } from "vitest";
import { landSwarmWorker, undoSwarmLanding } from "./swarm-landing.js";

function setup(overrides: Partial<SwarmSessionDocument> = {}) {
	const trees = new Map<string, TreeSnapshot>([
		["/base", { files: { "a.txt": "A", "b.txt": "B" } }],
		["/w1", { files: { "a.txt": "A", "b.txt": "B" } }],
	]);
	const deps = {
		snapshotTree: async (dir: string) => {
			const tree = trees.get(dir);
			if (!tree) throw new Error(`missing tree: ${dir}`);
			return tree;
		},
		applyTree: async (dir: string, snapshot: TreeSnapshot) => {
			trees.set(dir, snapshot);
		},
	};
	const session: SwarmSessionDocument = {
		schemaVersion: 1,
		id: "swarm-1",
		name: "Swarm",
		cwd: "/base",
		workspaceMode: "copy",
		status: "running",
		coordinator: { id: "coordinator", sessionId: "coordinator-session" },
		workers: [
			{
				id: "w1",
				handle: "builder",
				sessionId: "w1-session",
				workingCopyPath: "/w1",
				workingCopyKind: "clone",
				baseSnapshot: { files: { "a.txt": "A", "b.txt": "B" } },
				state: "running",
			},
		],
		tasks: [],
		board: [],
		createdAt: 0,
		updatedAt: 0,
		...overrides,
	};
	return { trees, deps, session };
}

describe("landSwarmWorker", () => {
	it("lands only the worker's changes and records an undo snapshot", async () => {
		const { trees, deps, session } = setup();
		trees.set("/w1", { files: { "a.txt": "A", "b.txt": "B1", "c.txt": "C" } });
		const outcome = await landSwarmWorker(deps, session, "w1", { landingId: "land:1", now: 10 });
		expect(outcome.status).toBe("landed");
		expect(outcome.files).toEqual(["b.txt", "c.txt"]);
		expect(trees.get("/base")?.files).toEqual({ "a.txt": "A", "b.txt": "B1", "c.txt": "C" });
		expect(outcome.session.workers[0]?.baseSnapshot?.files).toEqual({ "a.txt": "A", "b.txt": "B1", "c.txt": "C" });
		expect(outcome.session.landings).toHaveLength(1);
		expect(outcome.session.landings?.[0]).toMatchObject({ id: "land:1", workerId: "w1", files: ["b.txt", "c.txt"] });
	});

	it("records rev 1 on a new landing and does not record a no-change landing", async () => {
		const { trees, deps, session } = setup();
		trees.set("/w1", { files: { "a.txt": "A", "b.txt": "B1" } });
		const landed = await landSwarmWorker(deps, session, "w1", { landingId: "land:1", now: 10 });
		expect(landed.session.landings?.[0]).toMatchObject({ id: "land:1", rev: 1 });

		const empty = await landSwarmWorker(deps, landed.session, "w1", { landingId: "land:2", now: 20 });
		expect(empty.status).toBe("landed");
		expect(empty.files).toEqual([]);
		expect(empty.landing).toBeUndefined();
		expect(empty.session.landings).toHaveLength(1);
		expect(empty.session.landings?.[0]?.id).toBe("land:1");
		expect(empty.session.workers[0]?.baseSnapshot?.files).toEqual({ "a.txt": "A", "b.txt": "B1" });
	});

	it("does not record a landing when the copy matches the coordinator state", async () => {
		const { deps, session } = setup();
		const outcome = await landSwarmWorker(deps, session, "w1", { landingId: "land:1", now: 10 });
		expect(outcome.status).toBe("landed");
		expect(outcome.files).toEqual([]);
		expect(outcome.landing).toBeUndefined();
		expect(outcome.session.landings).toBeUndefined();
		expect(outcome.session.workers[0]?.unlandedFiles).toBe(0);
	});

	it("syncs coordinator changes into the worker copy before landing", async () => {
		const { trees, deps, session } = setup();
		trees.set("/base", { files: { "a.txt": "A2", "b.txt": "B" } });
		trees.set("/w1", { files: { "a.txt": "A", "b.txt": "B1" } });
		const outcome = await landSwarmWorker(deps, session, "w1", { landingId: "land:1", now: 10 });
		expect(outcome.status).toBe("landed");
		expect(trees.get("/base")?.files).toEqual({ "a.txt": "A2", "b.txt": "B1" });
		expect(trees.get("/w1")?.files).toEqual({ "a.txt": "A2", "b.txt": "B1" });
	});

	it("stops on sync conflicts without touching the coordinator directory", async () => {
		const { trees, deps, session } = setup();
		trees.set("/base", { files: { "a.txt": "A2", "b.txt": "B" } });
		trees.set("/w1", { files: { "a.txt": "A1", "b.txt": "B" } });
		const outcome = await landSwarmWorker(deps, session, "w1", { landingId: "land:1", now: 10 });
		expect(outcome.status).toBe("conflicted");
		expect(outcome.files).toEqual(["a.txt"]);
		expect(outcome.conflicts[0]).toMatchObject({
			path: "a.txt",
			contenders: [
				{ handle: "coordinator", deleted: false },
				{ handle: "builder", deleted: false },
			],
		});
		expect(trees.get("/base")?.files).toEqual({ "a.txt": "A2", "b.txt": "B" });
		// 蜂后版本留在副本里，让工蜂在副本内解决。
		expect(trees.get("/w1")?.files["a.txt"]).toBe("A2");
		expect(outcome.session.landings).toBeUndefined();
	});

	it("reports no-working-copy for shared mode or workers without a copy", async () => {
		const shared = setup({ workspaceMode: "shared" });
		const outcome = await landSwarmWorker(shared.deps, shared.session, "w1", { landingId: "l", now: 1 });
		expect(outcome.status).toBe("no-working-copy");
		expect(shared.trees.get("/base")?.files).toEqual({ "a.txt": "A", "b.txt": "B" });
	});
});

describe("undoSwarmLanding", () => {
	it("restores the coordinator snapshot taken before the landing", async () => {
		const { trees, deps, session } = setup();
		trees.set("/w1", { files: { "a.txt": "A", "b.txt": "B1" } });
		const landed = await landSwarmWorker(deps, session, "w1", { landingId: "land:1", now: 10 });
		expect(trees.get("/base")?.files["b.txt"]).toBe("B1");
		const undone = await undoSwarmLanding(deps, landed.session, "land:1", 20);
		expect(trees.get("/base")?.files).toEqual({ "a.txt": "A", "b.txt": "B" });
		expect(undone.session.landings?.[0].status).toBe("undone");
		expect(undone.session.landings?.[0].rev).toBe(2);
		expect(undone.session.workers[0]).toMatchObject({
			unlandedFiles: 1,
			baseSnapshot: { files: { "a.txt": "A", "b.txt": "B" } },
		});
		await expect(undoSwarmLanding(deps, undone.session, "land:1", 30)).rejects.toThrow("not active");
	});

	it("treats a legacy landing without rev as rev 1 and keeps records without an undo snapshot", async () => {
		const { deps, session } = setup();
		const legacy: SwarmSessionDocument = {
			...session,
			landings: [
				{
					id: "land:no-snapshot",
					workerId: "w1",
					files: ["b.txt"],
					status: "landed",
					at: 1,
				},
				{
					id: "land:old",
					workerId: "w1",
					files: ["b.txt"],
					status: "landed",
					undoSnapshot: { files: { "a.txt": "A", "b.txt": "B" } },
					at: 2,
				},
			],
		};
		await expect(undoSwarmLanding(deps, legacy, "land:no-snapshot", 5)).rejects.toThrow("no undo snapshot");
		expect(legacy.landings?.[0]).toMatchObject({ id: "land:no-snapshot", status: "landed" });
		expect(legacy.landings?.[0]).not.toHaveProperty("rev");
		const undone = await undoSwarmLanding(deps, legacy, "land:old", 10);
		expect(undone.session.landings?.[1]).toMatchObject({ id: "land:old", status: "undone", rev: 2 });
		expect(undone.session.landings?.[0]).toMatchObject({ id: "land:no-snapshot", status: "landed" });
	});

	it("refuses to overwrite edits made after the landing", async () => {
		const { trees, deps, session } = setup();
		trees.set("/w1", { files: { "a.txt": "A", "b.txt": "B1" } });
		const landed = await landSwarmWorker(deps, session, "w1", { landingId: "land:1", now: 10 });
		trees.set("/base", { files: { "a.txt": "A-later", "b.txt": "B1" } });
		await expect(undoSwarmLanding(deps, landed.session, "land:1", 20)).rejects.toThrow(
			"Changed since the landing: a.txt",
		);
		expect(trees.get("/base")?.files["a.txt"]).toBe("A-later");
	});

	it("refuses to undo an earlier landing while a later landing is still active", async () => {
		const { trees, deps, session } = setup();
		trees.set("/w1", { files: { "a.txt": "A", "b.txt": "B1" } });
		const first = await landSwarmWorker(deps, session, "w1", { landingId: "land:1", now: 10 });
		trees.set("/w1", { files: { "a.txt": "A", "b.txt": "B2" } });
		const second = await landSwarmWorker(deps, first.session, "w1", { landingId: "land:2", now: 20 });
		await expect(undoSwarmLanding(deps, second.session, "land:1", 30)).rejects.toThrow(
			"Only the most recent landing can be undone",
		);
	});
});
