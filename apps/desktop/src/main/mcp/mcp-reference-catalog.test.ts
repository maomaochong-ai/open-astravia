import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSessionMcpConfigSource, listReferenceableMcpServers } from "./mcp-reference-catalog.js";

vi.mock("../config/desktop-config-store.js", () => ({ DEFAULT_CONVERSATION_CWD: "/workspace" }));

describe("listReferenceableMcpServers", () => {
	const directories: string[] = [];

	afterEach(async () => {
		await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })));
	});

	async function fixture() {
		const root = await mkdtemp(join(tmpdir(), "astravia-mcp-reference-"));
		directories.push(root);
		const agentDir = join(root, "agent");
		const project = join(root, "project");
		await mkdir(agentDir, { recursive: true });
		await mkdir(join(project, ".astravia"), { recursive: true });
		await writeFile(
			join(agentDir, "mcp.json"),
			JSON.stringify({
				mcpServers: {
					docs: { command: "global-docs" },
					github: { type: "http", url: "https://example.com/mcp" },
					off: { command: "node", disabled: true },
				},
			}),
		);
		await writeFile(
			join(project, ".astravia", "mcp.json"),
			JSON.stringify({ mcpServers: { docs: { command: "project-docs" }, local: { command: "local-mcp" } } }),
		);
		await writeFile(
			join(project, ".mcp.json"),
			JSON.stringify({ mcpServers: { compat: { command: "compat-mcp" } } }),
		);
		return { agentDir, project };
	}

	it("项目里的服务会列出来，同名时覆盖全局的那一份", async () => {
		const { agentDir, project } = await fixture();

		const servers = listReferenceableMcpServers({
			source: createSessionMcpConfigSource(agentDir, project),
			builtinNames: ["astravia"],
		});

		expect(servers.map(({ name, origin, disabled }) => ({ name, origin, disabled }))).toEqual([
			{ name: "astravia", origin: "builtin", disabled: false },
			{ name: "docs", origin: "project", disabled: false },
			{ name: "github", origin: "global", disabled: false },
			{ name: "off", origin: "global", disabled: true },
			{ name: "compat", origin: "project", disabled: false },
			{ name: "local", origin: "project", disabled: false },
		]);
		expect(servers.find((server) => server.name === "docs")?.config).toMatchObject({ command: "project-docs" });
	});

	it("没有 cwd 或远程项目时只列全局与内置", async () => {
		const { agentDir } = await fixture();

		for (const cwd of [undefined, "ssh://dev@host/srv/app"]) {
			const names = listReferenceableMcpServers({
				source: createSessionMcpConfigSource(agentDir, cwd),
				builtinNames: [],
			}).map((server) => server.name);
			expect(names).toEqual(["docs", "github", "off"]);
		}
	});
});
