import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import { join } from "node:path";
import { ENV_AGENT_DIR } from "@astravia/coding-agent/config";
import { afterEach, expect, it, vi } from "vitest";

const home = vi.hoisted(() => ({ directory: "" }));
vi.mock("node:os", async (importOriginal) => ({
	...(await importOriginal<typeof os>()),
	homedir: () => home.directory,
}));
vi.mock("electron", () => ({
	app: { isPackaged: false, getAppPath: () => home.directory },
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

let fixtureRoot: string | undefined;
afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	if (fixtureRoot) rmSync(fixtureRoot, { recursive: true, force: true });
});

function writeSkill(root: string, name: string): void {
	const directory = join(root, name);
	const file = join(directory, "SKILL.md");
	mkdirSync(directory, { recursive: true });
	writeFileSync(file, `---\nname: ${name}\ndescription: Test skill\n---\nSkill instructions.`);
}

// 环境变量要在 skill-service 加载前设好，只能动态 import；首次转译整条依赖链在 CI 上会超过默认的 5 秒。
it("分别列出全局和项目技能，并让通用技能独立于同名安装项的启停状态", async () => {
	fixtureRoot = mkdtempSync(join(os.tmpdir(), "astravia-desktop-skills-"));
	home.directory = join(fixtureRoot, "home");
	const launchDirectory = join(fixtureRoot, "project");
	const genericDir = join(home.directory, ".agents", "skills");
	const linkedDir = join(fixtureRoot, "shared-skills");
	writeSkill(linkedDir, "shared-skill");
	mkdirSync(join(home.directory, ".agents"), { recursive: true });
	symlinkSync(linkedDir, genericDir, "junction");
	writeSkill(join(launchDirectory, ".astravia", "skills"), "shared-skill");
	const settingsDir = join(fixtureRoot, "astravia-data");
	writeSkill(join(home.directory, ".astravia", "skills"), "shared-skill");
	writeSkill(join(fixtureRoot, ".agents", "skills"), "ancestor-skill");
	writeSkill(join(settingsDir, "skills"), "shared-skill");
	vi.stubEnv("ASTRAVIA_HOME", settingsDir);
	vi.stubEnv(ENV_AGENT_DIR, join(settingsDir, "agent"));
	vi.spyOn(process, "cwd").mockReturnValue(launchDirectory);

	const { getDesktopSkillService } = await import("../skills/skill-service.js");
	const service = getDesktopSkillService();
	const manifest = join(settingsDir, "skills-manifest.json");
	writeFileSync(manifest, JSON.stringify({ "shared-skill": { enabled: false, alias: "Managed alias" } }));

	const global = await service.list();
	expect(global.find(({ name }) => name === "shared-skill")).toMatchObject({
		alias: undefined,
		description: "Test skill",
		source: "agents-user",
	});
	expect(global.map(({ name }) => name)).not.toContain("ancestor-skill");

	const workspace = await service.list(launchDirectory);
	expect(workspace.find(({ name }) => name === "shared-skill")).toMatchObject({
		source: "project",
	});

	writeFileSync(join(settingsDir, "desktop-config.json"), JSON.stringify({ experimental: { agentSkills: false } }));
	const disabled = await service.list();
	expect(disabled.map(({ name }) => name)).not.toContain("shared-skill");
}, 20_000);
