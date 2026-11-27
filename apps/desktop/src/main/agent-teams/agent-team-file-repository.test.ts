import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAgentTeamFixture } from "@astravia/agent-team";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentBlueprintRegistry, resolveAgentBlueprint } from "./agent-blueprint-registry.js";
import { createAgentTeamFileRepository } from "./agent-team-file-repository.js";
import {
	createAgentTeamStorageKey,
	memberAssignmentFileName,
	readAgentTeamStorageIndex,
} from "./agent-team-storage-layout.js";
import { registerPresetPluginBlueprints } from "./preset-plugin-blueprints.testing.js";

vi.mock("../logger.js", () => ({
	getAppLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

const temporaryDirectories: string[] = [];

// 注册表是进程级单例：默认清空，需要提供方的用例自己注册，免得互相渗透。
beforeEach(() => {
	agentBlueprintRegistry.replacePluginPresets([], [], []);
});

afterEach(async () => {
	for (const directory of temporaryDirectories.splice(0)) {
		await rm(directory, { recursive: true, force: true });
	}
});

async function createRepository(): Promise<{
	readonly repository: ReturnType<typeof createAgentTeamFileRepository>;
	readonly root: string;
}> {
	const root = await mkdtemp(join(tmpdir(), "astravia-agent-teams-"));
	temporaryDirectories.push(root);
	return { repository: createAgentTeamFileRepository({ root }), root };
}

function storedAgentRoot(root: string, agent: { readonly id: string; readonly name: string }): string {
	return join(root, "agents", createAgentTeamStorageKey(agent.name, agent.id));
}

function storedTeamRoot(root: string, team: { readonly id: string; readonly name: string }): string {
	return join(root, "teams", createAgentTeamStorageKey(team.name, team.id));
}

describe("Agent Team file repository", () => {
	it("writes metadata and long descriptions as separate files and reloads them", async () => {
		const { repository, root } = await createRepository();
		const document = createAgentTeamFixture();

		await repository.write(document);
		const loaded = await repository.read();

		// 团队按目录名排序读回，与 fixture 的书写顺序无关。
		expect(loaded.teams).toEqual(expect.arrayContaining([...document.teams]));
		expect(loaded.teams).toHaveLength(document.teams.length);
		expect(loaded.agents.map(({ systemPrompt: _prompt, ...agent }) => agent)).toEqual(
			expect.arrayContaining(document.agents.map(({ systemPrompt: _prompt, ...agent }) => agent)),
		);
		expect(loaded.agents).toHaveLength(document.agents.length);
		expect(loaded.revision).toBe(document.revision);
		const firstAgent = document.agents[0];
		if (!firstAgent) throw new Error("Expected an initial agent");
		const metadata = JSON.parse(
			await readFile(join(storedAgentRoot(root, firstAgent), "agent.json"), "utf8"),
		) as Record<string, unknown>;
		expect(metadata).not.toHaveProperty("description");
		expect(metadata).not.toHaveProperty("systemPrompt");
		expect(metadata).not.toHaveProperty("presetId");
		expect(await readFile(join(storedAgentRoot(root, firstAgent), "description.md"), "utf8")).toBe(
			document.agents[0]?.description,
		);
		// 没有显式覆盖就不落 system-prompt.md，人格继续跟随 blueprint。
		expect(await readdir(storedAgentRoot(root, firstAgent))).not.toContain("system-prompt.md");
		const index = await readAgentTeamStorageIndex(root);
		expect(index.layoutVersion).toBe(2);
		expect(index.agents[firstAgent.id]).toBe(createAgentTeamStorageKey(firstAgent.name, firstAgent.id));
	});

	it("drops a stored prompt that merely repeats the blueprint default", async () => {
		const { repository, root } = await createRepository();
		const document = createAgentTeamFixture();
		const firstAgent = document.agents[0];
		if (!firstAgent) throw new Error("Expected an initial agent");
		// 人设由提供方给：注册预设插件后，夹具里的历史 id 才解析得到 blueprint。
		registerPresetPluginBlueprints();
		const blueprint = resolveAgentBlueprint(firstAgent.blueprintId);
		if (!blueprint) throw new Error("Expected the profile blueprint");

		await repository.write(document);
		const agentRoot = storedAgentRoot(root, firstAgent);
		// 旧实现把 blueprint 默认提示词物化成了文件，读回来会变成显式覆盖并冻结后续修订。
		await writeFile(join(agentRoot, "system-prompt.md"), `${blueprint.systemPrompt}\n`, "utf8");

		const loaded = await repository.read();
		expect(loaded.agents.find((agent) => agent.id === firstAgent.id)?.systemPrompt).toBeUndefined();

		await repository.write(loaded);
		expect(await readdir(agentRoot)).not.toContain("system-prompt.md");
	});

	it("treats an emptied prompt file as no override", async () => {
		const { repository, root } = await createRepository();
		const document = createAgentTeamFixture();
		const firstAgent = document.agents[0];
		if (!firstAgent) throw new Error("Expected an initial agent");

		await repository.write(document);
		const agentRoot = storedAgentRoot(root, firstAgent);
		await writeFile(join(agentRoot, "system-prompt.md"), "   \n", "utf8");

		const loaded = await repository.read();
		expect(loaded.agents.find((agent) => agent.id === firstAgent.id)?.systemPrompt).toBeUndefined();
	});

	it("loads a user-edited system prompt from its content file", async () => {
		const { repository, root } = await createRepository();
		const document = createAgentTeamFixture();
		const firstAgent = document.agents[0];
		if (!firstAgent) throw new Error("Expected an initial agent");

		await repository.write(document);
		const promptPath = join(storedAgentRoot(root, firstAgent), "system-prompt.md");
		await writeFile(promptPath, "Custom long system prompt\n", "utf8");

		const loaded = await repository.read();
		expect(loaded.agents.find((agent) => agent.id === firstAgent.id)?.systemPrompt).toBe(
			"Custom long system prompt\n",
		);
	});

	it("keeps library agents when the last team is deleted", async () => {
		const { repository } = await createRepository();
		const document = createAgentTeamFixture();

		await repository.write({ ...document, teams: [] });

		const loaded = await repository.read();
		expect(loaded.agents).toHaveLength(document.agents.length);
		expect(loaded.teams).toHaveLength(0);
		expect(loaded.revision).toBe(document.revision);
	});

	it("skips an unreadable agent directory instead of reporting an empty library", async () => {
		const { repository, root } = await createRepository();
		const document = createAgentTeamFixture();
		await repository.write(document);
		// 半个目录：写入中途崩溃、同步工具残留或用户手工新建都会长这样。
		await mkdir(join(root, "agents", "half-written"), { recursive: true });
		await writeFile(join(root, "agents", "half-written", "agent.json"), "{}", "utf8");

		const loaded = await repository.read();

		expect(loaded.agents).toHaveLength(document.agents.length);
	});

	it("keeps an unreadable agent directory when writing back", async () => {
		const { repository, root } = await createRepository();
		const document = createAgentTeamFixture();
		await repository.write(document);
		await mkdir(join(root, "agents", "half-written"), { recursive: true });
		await writeFile(join(root, "agents", "half-written", "agent.json"), "{}", "utf8");

		// 读不出来只说明这份数据坏了，不代表用户删掉了这个 Agent：清理必须放过它。
		await repository.write(await repository.read());

		expect(await readdir(join(root, "agents"))).toContain("half-written");
	});

	it("splits a member assignment between team.json and its own markdown file", async () => {
		const { repository, root } = await createRepository();
		const document = createAgentTeamFixture();
		const team = document.teams[0];
		if (!team) throw new Error("Expected an initial team");
		const member = team.members[0];
		if (!member) throw new Error("Expected a team member");
		const members = [
			{
				...member,
				assignment: { responsibility: "Owns the release checklist.", instructions: "Escalate schema changes." },
			},
			...team.members.slice(1),
		];

		await repository.write({ ...document, teams: [{ ...team, members }] });

		const teamRoot = storedTeamRoot(root, team);
		const manifest = JSON.parse(await readFile(join(teamRoot, "team.json"), "utf8")) as {
			members: readonly { assignment?: Record<string, unknown> }[];
		};
		expect(manifest.members[0]?.assignment).toEqual({ responsibility: "Owns the release checklist." });
		expect(
			await readFile(join(teamRoot, "members", memberAssignmentFileName(member.id, member.handle)), "utf8"),
		).toBe("Escalate schema changes.");

		const loaded = await repository.read();
		expect(loaded.teams[0]?.members[0]?.assignment).toEqual({
			responsibility: "Owns the release checklist.",
			instructions: "Escalate schema changes.",
		});
	});

	it("removes the assignment file once the team clears it", async () => {
		const { repository, root } = await createRepository();
		const document = createAgentTeamFixture();
		const team = document.teams[0];
		if (!team) throw new Error("Expected an initial team");
		const member = team.members[0];
		if (!member) throw new Error("Expected a team member");
		const membersRoot = join(storedTeamRoot(root, team), "members");

		await repository.write({
			...document,
			teams: [
				{ ...team, members: [{ ...member, assignment: { instructions: "Old brief." } }, ...team.members.slice(1)] },
			],
		});
		expect(await readdir(membersRoot)).toHaveLength(1);

		// 孤儿文件留着，成员重新入团就会读到上一任的交待。
		await repository.write({
			...document,
			teams: [{ ...team, members: [{ ...member, assignment: undefined }, ...team.members.slice(1)] }],
		});

		expect(await readdir(membersRoot)).toEqual([]);
		expect((await repository.read()).teams[0]?.members[0]?.assignment).toBeUndefined();
	});

	it("drops a retired profile field instead of failing the whole configuration", async () => {
		const { repository, root } = await createRepository();
		const document = createAgentTeamFixture();
		await repository.write(document);
		const agent = document.agents[0];
		if (!agent) throw new Error("Expected an initial agent");
		const agentFile = join(storedAgentRoot(root, agent), "agent.json");
		const stored = JSON.parse(await readFile(agentFile, "utf8")) as Record<string, unknown>;
		await writeFile(agentFile, JSON.stringify({ ...stored, avatarBackground: "tint:coral" }), "utf8");

		const loaded = await repository.read();

		expect(loaded.agents).toHaveLength(document.agents.length);
		expect(loaded.agents[0]).not.toHaveProperty("avatarBackground");
	});

	it("preserves extension-owned directories beside team resources", async () => {
		const { repository, root } = await createRepository();
		await mkdir(join(root, "assets"), { recursive: true });
		await writeFile(join(root, "assets", "README.md"), "owned by an extension", "utf8");

		await repository.write(createAgentTeamFixture());

		expect(await readFile(join(root, "assets", "README.md"), "utf8")).toBe("owned by an extension");
	});

	it("ignores legacy team workspace directories while reading definitions", async () => {
		const { repository, root } = await createRepository();
		const document = createAgentTeamFixture();
		await repository.write(document);
		await mkdir(join(root, "legacy-team-workspace", "workspace"), { recursive: true });

		const loaded = await repository.read();

		expect(loaded.teams).toHaveLength(document.teams.length);
		expect(loaded.teams.every((team) => !team.id.includes(":"))).toBe(true);
		expect(loaded.agents.every((agent) => !agent.id.includes(":"))).toBe(true);
		expect(await readFile(join(root, "index.json"), "utf8")).toContain('"revision"');
		expect(await readdir(join(root, "legacy-team-workspace", "workspace"))).toEqual([]);
	});

	it("starts empty and lets providers lay down what the user sees first", async () => {
		// 宿主不带装机资源：第一次打开是空的，智能体与团队都等提供方铺。
		const { repository } = await createRepository();

		const loaded = await repository.read();

		expect(loaded.agents).toEqual([]);
		expect(loaded.teams).toEqual([]);
	});

	it("falls back to the stored configuration when preset reconcile fails", async () => {
		const { repository, root } = await createRepository();
		const fixture = createAgentTeamFixture();
		await repository.write(fixture);
		const indexBefore = await readFile(join(root, "index.json"), "utf8");
		vi.spyOn(agentBlueprintRegistry, "listPluginAgents").mockImplementationOnce(() => {
			throw new Error("Duplicate library agent handle: master");
		});

		const loaded = await createAgentTeamFileRepository({ root }).read();

		// 一轮重铺失败不该让用户失去全部智能体与团队，也不该改写磁盘。
		expect(loaded.agents.map((agent) => agent.id).sort()).toEqual(fixture.agents.map((agent) => agent.id).sort());
		expect(loaded.teams.map((team) => team.id).sort()).toEqual(fixture.teams.map((team) => team.id).sort());
		expect(await readFile(join(root, "index.json"), "utf8")).toBe(indexBefore);
	});
});
