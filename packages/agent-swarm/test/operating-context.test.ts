import { describe, expect, it } from "vitest";
import type { SwarmSessionDocument } from "../src/contracts.js";
import {
	buildSwarmCoordinatorOperatingContext,
	buildSwarmOperatingContext,
	buildSwarmSharedOperatingContext,
	buildSwarmWorkerOperatingContext,
} from "../src/operating-context.js";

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
	tasks: [],
	board: [],
	createdAt: 0,
	updatedAt: 0,
	...overrides,
});

describe("swarm operating context", () => {
	it("lists the coordinator and workers in the shared context", () => {
		const shared = buildSwarmSharedOperatingContext(session());
		expect(shared).toContain("Coordinator participant: coordinator");
		expect(shared).toContain("@builder");
		expect(shared).toContain("@researcher");
		expect(shared).toContain("file-level three-way merge");
		expect(shared).toContain("web_search and web_fetch");
	});

	it("teaches the coordinator the aligned lifecycle tools", () => {
		const coordinator = buildSwarmCoordinatorOperatingContext(session());
		expect(coordinator).toContain("swarm_spawn");
		expect(coordinator).toContain("swarm_tasks");
		expect(coordinator).toContain("swarm_land");
		expect(coordinator).toContain("swarm_end");
		expect(coordinator).toContain("swarm_undo_land");
	});

	it("teaches a worker to stay in its own copy and use the board", () => {
		const worker = buildSwarmWorkerOperatingContext(session(), "w1");
		expect(worker).toContain("You are @builder");
		expect(worker).toContain("isolated working copy");
		expect(worker).toContain("board_post");
		expect(worker).toContain("echo cut");
	});

	it("describes readonly and verifier workers as non-editing", () => {
		const readonly = buildSwarmWorkerOperatingContext(
			session({
				workers: [
					{ id: "w1", handle: "builder", sessionId: "w1", kind: "readonly", state: "idle" },
					{ id: "w2", handle: "researcher", sessionId: "w2", kind: "verifier", state: "idle" },
				],
			}),
			"w1",
		);
		expect(readonly).toContain("read-only worker");
		expect(readonly).not.toContain("isolated working copy");
		const verifier = buildSwarmWorkerOperatingContext(
			session({
				workers: [{ id: "w2", handle: "researcher", sessionId: "w2", kind: "verifier", state: "idle" }],
			}),
			"w2",
		);
		expect(verifier).toContain("verifier");
	});

	it("teaches mention-based delivery and automatic reply return", () => {
		const shared = buildSwarmSharedOperatingContext(session());
		expect(shared).toContain("intent=question wakes standby recipients");
		expect(shared).toContain("posted back to the coordinator automatically");
		expect(shared).toContain("swarm_land");
	});

	it("describes shared-directory mode instead of isolated copies", () => {
		const shared = buildSwarmSharedOperatingContext(session({ workspaceMode: "shared" }));
		expect(shared).toContain("share the project directory");
		expect(shared).not.toContain("isolated working copy");
	});

	it("dispatches coordinator vs worker identity by participant id", () => {
		expect(buildSwarmOperatingContext(session(), "coordinator")).toContain("swarm coordinator");
		expect(buildSwarmOperatingContext(session(), "w2")).toContain("You are @researcher");
		expect(() => buildSwarmWorkerOperatingContext(session(), "ghost")).toThrow("Swarm worker not found");
	});
});
