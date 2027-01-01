import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import { join } from "node:path";
import { ENV_AGENT_DIR } from "@astravia/coding-agent/config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const testState = vi.hoisted(() => ({
	home: "",
	pluginConfig: undefined as { skillPathContributions: Array<{ pluginId: string; paths: string[] }> } | undefined,
	factoryCalls: 0,
	reloadCalls: 0,
	refreshCalls: 0,
}));

vi.mock("node:os", async (importOriginal) => ({
	...(await importOriginal<typeof os>()),
	homedir: () => testState.home,
}));
vi.mock("electron", () => ({
	app: { isPackaged: false, getAppPath: () => testState.home },
	safeStorage: {},
	webContents: {},
}));
vi.mock("../logger.js", () => ({
	getAppLogger: () => ({ debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }),
}));
vi.mock("../ssh/ssh-runtime.js", () => ({
	getSshConnection: () => {
		throw new Error("Unexpected SSH resource access");
	},
}));
vi.mock("../plugins/plugin-catalog.js", () => ({
	listPlugins: () => [],
	onPluginsChanged: () => () => undefined,
	pluginAgentContributionService: {
		buildRuntimeConfig: () => testState.pluginConfig,
	},
}));
vi.mock("../agent-runtime/resource-runtime.js", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../agent-runtime/resource-runtime.js")>();
	return {
		...actual,
		createDesktopSkillResourceRuntime: (options: Parameters<typeof actual.createDesktopSkillResourceRuntime>[0]) => {
			testState.factoryCalls += 1;
			const runtime = actual.createDesktopSkillResourceRuntime(options);
			const reload = runtime.reload.bind(runtime);
			runtime.reload = async (signal) => {
				testState.reloadCalls += 1;
				return reload(signal);
			};
			const refresh = runtime.refreshSkillsIfChanged.bind(runtime);
			runtime.refreshSkillsIfChanged = async (signal) => {
				testState.refreshCalls += 1;
				return refresh(signal);
			};
			return runtime;
		},
	};
});

let fixtureRoot: string | undefined;

beforeEach(() => {
	vi.resetModules();
	testState.pluginConfig = undefined;
	testState.factoryCalls = 0;
	testState.reloadCalls = 0;
	testState.refreshCalls = 0;
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	if (fixtureRoot) {
		rmSync(fixtureRoot, { recursive: true, force: true });
		fixtureRoot = undefined;
	}
});

function writeSkill(directory: string, name: string): void {
	const skillDir = join(directory, name);
	mkdirSync(skillDir, { recursive: true });
	writeFileSync(
		join(skillDir, "SKILL.md"),
		`---\nname: ${name}\ndescription: Test skill ${name}\n---\nSkill instructions for ${name}.`,
	);
}

function setupFixture() {
	fixtureRoot = mkdtempSync(join(os.tmpdir(), "astravia-skill-service-cache-"));
	const root = fixtureRoot;
	testState.home = join(root, "home");
	const settingsDir = join(root, "astravia-data");
	mkdirSync(testState.home, { recursive: true });
	mkdirSync(settingsDir, { recursive: true });
	vi.stubEnv("ASTRAVIA_HOME", settingsDir);
	vi.stubEnv(ENV_AGENT_DIR, join(settingsDir, "agent"));
	vi.spyOn(process, "cwd").mockReturnValue(testState.home);
	return { root, settingsDir, userSkillsDir: join(testState.home, ".agents", "skills") };
}

describe("SkillService runtime cache", () => {
	it("reuses the runtime for repeated list calls and still sees new skill files", async () => {
		const { userSkillsDir } = setupFixture();
		writeSkill(userSkillsDir, "user-skill");
		const { SkillService } = await import("./skill-service.js");
		const service = new SkillService();

		const first = await service.list();
		expect(first.map((skill) => skill.name)).toContain("user-skill");
		expect(testState).toMatchObject({ factoryCalls: 1, reloadCalls: 1, refreshCalls: 0 });

		const second = await service.list();
		expect(second.map((skill) => skill.name)).toEqual(first.map((skill) => skill.name));
		expect(testState).toMatchObject({ factoryCalls: 1, reloadCalls: 1, refreshCalls: 1 });

		writeSkill(userSkillsDir, "added-later");
		const third = await service.list();
		expect(third.map((skill) => skill.name)).toContain("added-later");
		expect(testState).toMatchObject({ factoryCalls: 1, reloadCalls: 1, refreshCalls: 2 });
	}, 60_000);

	it("isolates cached runtimes by cwd and reloads when plugin skill paths change", async () => {
		const { root } = setupFixture();
		const projectA = join(root, "project-a");
		const projectB = join(root, "project-b");
		writeSkill(join(projectA, ".astravia", "skills"), "project-a-skill");
		writeSkill(join(projectB, ".astravia", "skills"), "project-b-skill");
		const { SkillService } = await import("./skill-service.js");
		const service = new SkillService();

		const a = await service.list(projectA);
		expect(a.map((skill) => skill.name)).toContain("project-a-skill");
		expect(a.map((skill) => skill.name)).not.toContain("project-b-skill");
		const b = await service.list(projectB);
		expect(b.map((skill) => skill.name)).toContain("project-b-skill");
		expect(b.map((skill) => skill.name)).not.toContain("project-a-skill");
		expect(testState.factoryCalls).toBe(2);
		expect(testState.reloadCalls).toBe(2);

		const aAgain = await service.list(projectA);
		expect(aAgain.map((skill) => skill.name)).toContain("project-a-skill");
		expect(testState.factoryCalls).toBe(2);

		const pluginSkillsDir = join(root, "plugin-skills");
		writeSkill(pluginSkillsDir, "plugin-skill");
		testState.pluginConfig = {
			skillPathContributions: [{ pluginId: "demo-plugin", paths: [pluginSkillsDir] }],
		};
		const withPlugin = await service.list(projectA);
		expect(withPlugin.map((skill) => skill.name)).toContain("plugin-skill");
		expect(testState.factoryCalls).toBe(3);
		expect(testState.reloadCalls).toBe(3);
	}, 60_000);

	it("invalidates cached runtimes when skill enabled state changes", async () => {
		const { settingsDir, userSkillsDir } = setupFixture();
		writeSkill(userSkillsDir, "toggle-skill");
		writeFileSync(
			join(settingsDir, "skills-manifest.json"),
			JSON.stringify({
				"toggle-skill": {
					name: "toggle-skill",
					version: "1.0.0",
					installedAt: "2027-01-01T00:00:00.000Z",
					source: "custom",
					enabled: true,
					type: "skill",
					description: "Toggle skill",
				},
			}),
		);
		const { SkillService } = await import("./skill-service.js");
		const service = new SkillService();

		expect((await service.list()).map((skill) => skill.name)).toContain("toggle-skill");
		expect(testState).toMatchObject({ factoryCalls: 1, reloadCalls: 1 });

		service.setEnabled("toggle-skill", false);
		expect((await service.list()).map((skill) => skill.name)).not.toContain("toggle-skill");
		expect(testState).toMatchObject({ factoryCalls: 2, reloadCalls: 2 });

		service.setEnabled("toggle-skill", true);
		expect((await service.list()).map((skill) => skill.name)).toContain("toggle-skill");
		expect(testState).toMatchObject({ factoryCalls: 3, reloadCalls: 3 });
	}, 60_000);
});
