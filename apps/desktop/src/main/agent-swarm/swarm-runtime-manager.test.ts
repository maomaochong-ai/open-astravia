import type { AgentPluginRuntimeConfig, AgentPluginToolContribution } from "@astravia/coding-agent/plugin-runtime";
import { describe, expect, it } from "vitest";
import { swarmWorkerAgentOverrides } from "./swarm-worker-policy.js";

function contribution(
	overrides: Partial<AgentPluginToolContribution> & Pick<AgentPluginToolContribution, "id" | "name" | "pluginId">,
): AgentPluginToolContribution {
	return {
		description: overrides.name,
		handlerId: `${overrides.pluginId}:${overrides.id}`,
		parameters: { type: "object", properties: {} },
		scope_use: ["project"],
		...overrides,
	};
}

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
		expect(windows.tools).not.toContain("web_search");
		expect(windows.tools).not.toContain("web_fetch");
	});

	it("also allows output reading for verifier workers", () => {
		const overrides = swarmWorkerAgentOverrides("verifier", "win32");
		expect(overrides.tools).toContain("shell");
		expect(overrides.tools).toContain("task_output");
		expect(overrides.tools).not.toContain("bash");
		expect(overrides.tools).not.toContain("write");
	});

	it("opens only installed project-scoped web read tools for readonly and verifier workers", () => {
		const agentPlugins: AgentPluginRuntimeConfig = {
			toolContributions: [
				contribution({ id: "web-search", name: "web_search", pluginId: "web-access" }),
				contribution({ id: "web-fetch", name: "web_fetch", pluginId: "web-access" }),
				contribution({ id: "other", name: "other_tool", pluginId: "web-access" }),
				contribution({ id: "notes-other", name: "notes_write", pluginId: "notes" }),
				contribution({ id: "chat-search", name: "web_search", pluginId: "chat-only", scope_use: ["conversation"] }),
				contribution({ id: "kb-fetch", name: "web_fetch", pluginId: "knowledge", requires: ["knowledge"] }),
			],
		};

		const readonly = swarmWorkerAgentOverrides("readonly", "win32", agentPlugins);
		expect(readonly.plugins).toEqual(["web-access"]);
		expect(readonly.tools).toEqual(expect.arrayContaining(["shell", "web_search", "web_fetch"]));
		expect(readonly.tools).not.toContain("other_tool");
		expect(readonly.tools).not.toContain("notes_write");
		expect(readonly.mcpServers).toEqual([]);

		const verifier = swarmWorkerAgentOverrides("verifier", "win32", agentPlugins);
		expect(verifier.plugins).toEqual(["web-access"]);
		expect(verifier.tools).toEqual(expect.arrayContaining(["web_search", "web_fetch", "task_output"]));
		expect(verifier.tools).not.toContain("other_tool");
		expect(verifier.mcpServers).toEqual([]);

		expect(swarmWorkerAgentOverrides("general", "win32", agentPlugins)).toEqual({ plugins: [] });
	});

	it("adds only the web tool names that are actually installed", () => {
		const agentPlugins: AgentPluginRuntimeConfig = {
			toolContributions: [contribution({ id: "search", name: "web_search", pluginId: "search-only" })],
		};

		const readonly = swarmWorkerAgentOverrides("readonly", "linux", agentPlugins);
		expect(readonly.plugins).toEqual(["search-only"]);
		expect(readonly.tools).toContain("web_search");
		expect(readonly.tools).not.toContain("web_fetch");
	});

	it("does not narrow general workers", () => {
		expect(swarmWorkerAgentOverrides("general", "win32")).toEqual({ plugins: [] });
	});
});
