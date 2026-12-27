import { describe, expect, it } from "vitest";
import { swarmWorkerAgentOverrides } from "./swarm-worker-policy.js";

describe("swarmWorkerAgentOverrides", () => {
	it("keeps read-only tools and the host's single command tool for readonly workers", () => {
		const windows = swarmWorkerAgentOverrides("readonly", "win32");
		expect(windows.tools).toContain("read");
		expect(windows.tools).toContain("board_post");
		expect(windows.tools).toContain("todo");
		expect(windows.tools).toContain("invoke_skill");
		expect(windows.tools).toContain("dir_tree");
		expect(windows.tools).toContain("shell");
		// Windows 只注册 shell；列上 bash 会让工蜂会话以 AGENT_CONFIGURATION_RESOURCE_UNAVAILABLE 失败。
		expect(windows.tools).not.toContain("bash");
		// On-demand tools that never appear in the default session catalog must not be selected.
		expect(windows.tools).not.toContain("ls");
		expect(windows.tools).not.toContain("find");
		expect(windows.tools).not.toContain("write");
		expect(windows.tools).not.toContain("edit");
		expect(windows.mcpServers).toEqual([]);
		expect(windows.plugins).toEqual([]);

		const posix = swarmWorkerAgentOverrides("readonly", "linux");
		expect(posix.tools).toContain("bash");
		expect(posix.tools).not.toContain("shell");
		expect(posix.tools).not.toContain("write");
		expect(posix.tools).not.toContain("edit");
	});

	it("also allows output reading for verifier workers", () => {
		const overrides = swarmWorkerAgentOverrides("verifier", "win32");
		expect(overrides.tools).toContain("shell");
		expect(overrides.tools).toContain("task_output");
		expect(overrides.tools).not.toContain("bash");
		expect(overrides.tools).not.toContain("write");
	});

	it("does not narrow general workers", () => {
		expect(swarmWorkerAgentOverrides("general", "win32")).toEqual({ plugins: [] });
	});
});
