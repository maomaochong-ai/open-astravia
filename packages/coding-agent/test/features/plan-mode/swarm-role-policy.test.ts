import { describe, expect, it } from "vitest";
import {
	isToolVisibleForSwarmRole,
	isToolVisibleInPlanMode,
	swarmToolBlockReason,
} from "../../../src/features/plan-mode/plan-mode-tool-policy.js";
import {
	copyOfCommand,
	isPathInsideCwd,
	verifierCommandHint,
} from "../../../src/features/plan-mode/swarm-path-policy.js";

describe("swarm read-only profiles", () => {
	it("keeps swarm tools and read-only tools for the coordinator", () => {
		for (const name of ["read", "bash", "ask_user_question", "swarm_spawn", "swarm_land", "board_post"]) {
			expect(isToolVisibleInPlanMode(name, "swarm-coordinator")).toBe(true);
		}
		for (const name of ["write", "edit", "exit_plan_mode", "spawn_agent", "list_agents", "mcp_any"]) {
			expect(isToolVisibleInPlanMode(name, "swarm-coordinator")).toBe(false);
		}
	});

	it("keeps read-only workers on read, web, commands and board tools only", () => {
		for (const name of ["read", "web_search", "web_fetch", "bash", "board_post", "board_read"]) {
			expect(isToolVisibleInPlanMode(name, "swarm-reader")).toBe(true);
		}
		for (const name of ["write", "edit", "ask_user_question", "swarm_spawn", "spawn_agent", "exit_plan_mode"]) {
			expect(isToolVisibleInPlanMode(name, "swarm-reader")).toBe(false);
		}
	});
});

describe("isToolVisibleForSwarmRole", () => {
	it("offers only swarm_spawn before a swarm runs", () => {
		expect(isToolVisibleForSwarmRole(null, "swarm_spawn")).toBe(true);
		expect(isToolVisibleForSwarmRole(null, "swarm_tasks")).toBe(false);
		expect(isToolVisibleForSwarmRole(null, "board_post")).toBe(false);
		expect(isToolVisibleForSwarmRole(null, "read")).toBe(true);
	});

	it("hides coordinator tools from general workers but keeps board and claim tools", () => {
		expect(isToolVisibleForSwarmRole("worker", "swarm_spawn")).toBe(false);
		expect(isToolVisibleForSwarmRole("worker", "swarm_tasks")).toBe(false);
		expect(isToolVisibleForSwarmRole("worker", "swarm_claim")).toBe(true);
		expect(isToolVisibleForSwarmRole("worker", "board_post")).toBe(true);
		expect(isToolVisibleForSwarmRole("worker", "ask_user_question")).toBe(false);
		expect(isToolVisibleForSwarmRole("worker", "spawn_agent")).toBe(false);
		expect(isToolVisibleForSwarmRole("worker", "write")).toBe(true);
	});

	it("lets the coordinator see the running swarm tools", () => {
		expect(isToolVisibleForSwarmRole("coordinator", "swarm_tasks")).toBe(true);
		expect(isToolVisibleForSwarmRole("coordinator", "write")).toBe(false);
	});
});

describe("swarmToolBlockReason", () => {
	it("blocks read-only workers from mutating commands but allows read-only commands", () => {
		expect(swarmToolBlockReason("reader", "bash", { command: "ls -la" })).toBeNull();
		expect(swarmToolBlockReason("reader", "bash", { command: "rm -rf build" })).not.toBeNull();
	});

	it("lets a verifier run commands inside a worker copy but not anywhere else", () => {
		const verifier = { cwd: "/repo", copies: [{ worker: "api", cwd: "/repo/.swarm/workers/worker-1" }] };
		expect(
			swarmToolBlockReason(
				"reader",
				"bash",
				{ command: "cd /repo/.swarm/workers/worker-1 && npm test" },
				{ verifier },
			),
		).toBeNull();
		expect(swarmToolBlockReason("reader", "bash", { command: "npm test" }, { verifier })).not.toBeNull();
		expect(swarmToolBlockReason("reader", "bash", { command: "npm test" }, { verifier })).toContain("@api");
		expect(
			swarmToolBlockReason("reader", "bash", { command: "cd /repo/.swarm/workers/worker-1 && npm test" }),
		).not.toBeNull();
	});

	it("blocks a shared-directory worker from writing outside its claims", () => {
		const claims = { cwd: "/repo", paths: ["src/api"] };
		expect(swarmToolBlockReason("worker", "edit", { path: "src/api/handler.ts" }, { claims })).toBeNull();
		expect(swarmToolBlockReason("worker", "write", { path: "src/ui/page.tsx" }, { claims })).toContain(
			"write claims",
		);
		expect(swarmToolBlockReason("worker", "edit", { path: "../other/a.ts" }, { claims })).not.toBeNull();
		expect(swarmToolBlockReason("worker", "edit", { path: "/repo/src/api/handler.ts" }, { claims })).toBeNull();
	});

	it("blocks coordinator writes and worker swarm_tasks calls", () => {
		expect(swarmToolBlockReason("coordinator", "edit", {})).not.toBeNull();
		expect(swarmToolBlockReason("coordinator", "swarm_land", {})).toBeNull();
		expect(swarmToolBlockReason("worker", "swarm_tasks", {})).not.toBeNull();
		expect(swarmToolBlockReason("worker", "ask_user_question", {})).not.toBeNull();
		expect(swarmToolBlockReason(null, "swarm_tasks", {})).not.toBeNull();
		expect(swarmToolBlockReason(null, "swarm_spawn", {})).toBeNull();
	});
});

describe("copyOfCommand", () => {
	const copies = [{ worker: "api", cwd: "/repo/.swarm/workers/worker-1" }];
	it("reads the working copy from a leading cd and rejects other directories", () => {
		expect(copyOfCommand('cd "/repo/.swarm/workers/worker-1" && npm test', "/repo", copies)?.worker).toBe("api");
		expect(copyOfCommand("cd /repo/.swarm/workers/worker-1/src && npm test", "/repo", copies)?.worker).toBe("api");
		expect(copyOfCommand("cd /repo && npm test", "/repo", copies)).toBeUndefined();
		expect(copyOfCommand("cd /repo/.swarm/workers/worker-10 && npm test", "/repo", copies)).toBeUndefined();
	});
	it("explains where a verifier can run checks", () => {
		expect(verifierCommandHint([])).toContain("No worker has a working copy");
		expect(verifierCommandHint(copies)).toContain("@api: /repo/.swarm/workers/worker-1");
	});
});

describe("isPathInsideCwd", () => {
	it("accepts relative paths and absolute paths inside the worker workspace", () => {
		expect(isPathInsideCwd("/repo/.copy-w1", "src/a.ts")).toBe(true);
		expect(isPathInsideCwd("/repo/.copy-w1", "/repo/.copy-w1/src/a.ts")).toBe(true);
		expect(isPathInsideCwd("/repo/.copy-w1", "./src/../src/a.ts")).toBe(true);
	});

	it("rejects parent traversal and writes into the project directory", () => {
		expect(isPathInsideCwd("/repo/.copy-w1", "../src/a.ts")).toBe(false);
		expect(isPathInsideCwd("/repo/.copy-w1", "/repo/src/a.ts")).toBe(false);
		expect(isPathInsideCwd("/repo/.copy-w1", "/repo/.copy-w10/a.ts")).toBe(false);
	});

	it("compares Windows drive paths case-insensitively", () => {
		expect(isPathInsideCwd("C:\\Work\\copy", "c:/work/copy/src/a.ts")).toBe(true);
		expect(isPathInsideCwd("C:\\Work\\copy", "C:/Work/base/a.ts")).toBe(false);
	});
});
