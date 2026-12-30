import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, sep } from "node:path";
import { ipcMain } from "electron";
import { getBuiltinSkillPaths } from "../builtin-skills.js";
import { mainT } from "../i18n/index.js";
import { pluginAgentContributionService } from "../plugins/plugin-catalog.js";
import { importSkillArchive } from "../skills/skill-import.js";
import { installSkillFromMarketArchive, installSkillFromMarketSlug } from "../skills/skill-market-install.js";
import { getDesktopSkillService, getSkillBaseDir } from "../skills/skill-service.js";
import {
	convertRegularSkillToSwarm,
	convertSwarmSkillToRegular,
	createSwarmSkill,
	deleteSwarmSkill,
	readSwarmSkill,
	updateSwarmSkill,
} from "../skills/swarm-skill-service.js";
import { allowProjectRoot } from "./fs.js";

function assertNonEmptyString(value: unknown, fieldName: string): asserts value is string {
	if (typeof value !== "string" || value.trim().length === 0) {
		throw new Error(`Invalid ${fieldName}`);
	}
}

export function registerSkillsIpc(): () => void {
	const skills = getDesktopSkillService();
	// 允许通用 fs IPC 读取技能目录下的文件（用于 SKILL.md 预览等）
	allowProjectRoot(getSkillBaseDir());
	// 通用 Agent Skill（只读）预览：放行全局 ~/.agents/skills。
	allowProjectRoot(join(homedir(), ".agents", "skills"));
	for (const root of getBuiltinSkillPaths()) {
		allowProjectRoot(root);
	}

	ipcMain.handle("astravia:skills:list", async (_event, cwd: unknown) => {
		const resolvedCwd = typeof cwd === "string" && cwd.trim().length > 0 ? cwd : undefined;
		// Plugin skill packages live under system-plugins / ~/.astravia/plugins; allow
		// roots so slash/detail previews can read SKILL.md via fs IPC if needed.
		const pluginSkillPaths =
			pluginAgentContributionService.buildRuntimeConfig()?.skillPathContributions?.flatMap((c) => c.paths) ?? [];
		for (const root of pluginSkillPaths) {
			try {
				allowProjectRoot(root);
			} catch {
				// ignore invalid roots
			}
		}
		return skills.list(resolvedCwd);
	});

	ipcMain.handle(
		"astravia:skills:install-from-market",
		async (_event, name: unknown, archiveBuffer: unknown, _type: unknown, meta: unknown) => {
			assertNonEmptyString(name, "name");
			if (!(archiveBuffer instanceof ArrayBuffer) && !Buffer.isBuffer(archiveBuffer)) {
				throw new Error("Invalid archive buffer");
			}
			const metaObj = (meta != null && typeof meta === "object" ? meta : {}) as {
				alias?: string;
				marketDescription?: string;
				version?: string;
				sha256?: string;
			};
			const buffer = Buffer.isBuffer(archiveBuffer) ? archiveBuffer : Buffer.from(archiveBuffer as ArrayBuffer);
			await installSkillFromMarketArchive(name, "skill", buffer, metaObj);
		},
	);

	/** Action / 官方插件：按市场 slug 下载并安装能力（skill）。 */
	ipcMain.handle("astravia:skills:install-from-market-slug", async (_event, _type: unknown, slug: unknown) => {
		assertNonEmptyString(slug, "slug");
		return installSkillFromMarketSlug("skill", slug);
	});

	ipcMain.handle("astravia:skills:uninstall", async (_event, name: unknown) => {
		assertNonEmptyString(name, "name");
		await skills.uninstall(name);
	});

	ipcMain.handle("astravia:skills:toggle", async (_event, name: unknown) => {
		assertNonEmptyString(name, "name");
		return skills.toggle(name);
	});

	ipcMain.handle("astravia:skills:get-market-manifest", async () => {
		return skills.getManifest();
	});

	ipcMain.handle("astravia:skills:get-skill-md-path", async (_event, name: unknown) => {
		assertNonEmptyString(name, "name");
		const skillMd = join(getSkillBaseDir(), name, "SKILL.md");
		if (existsSync(skillMd)) {
			return skillMd;
		}
		// 通用 Agent Skill（只读）预览：回退到全局 ~/.agents/skills/<name>/SKILL.md。
		const agentSkillMd = join(homedir(), ".agents", "skills", name, "SKILL.md");
		if (existsSync(agentSkillMd)) {
			return agentSkillMd;
		}
		for (const builtinSkillDir of getBuiltinSkillPaths()) {
			const builtinSkillMd = join(builtinSkillDir, "SKILL.md");
			if (builtinSkillDir.endsWith(`${sep}${name}`) && existsSync(builtinSkillMd)) {
				return builtinSkillMd;
			}
		}
		throw new Error(`SKILL.md 不存在：${skillMd}`);
	});

	ipcMain.handle("astravia:skills:swarm-read", async (_event, name: unknown) => {
		assertNonEmptyString(name, "name");
		return readSwarmSkill(name);
	});

	ipcMain.handle("astravia:skills:swarm-create", async (_event, draft: unknown) => {
		return createSwarmSkill(draft as { name: string; description: string; color?: number; body: string });
	});

	ipcMain.handle("astravia:skills:swarm-update", async (_event, name: unknown, patch: unknown) => {
		assertNonEmptyString(name, "name");
		return updateSwarmSkill(name, patch as { description?: string; color?: number; body?: string });
	});

	ipcMain.handle("astravia:skills:swarm-convert-to-swarm", async (_event, name: unknown) => {
		assertNonEmptyString(name, "name");
		return convertRegularSkillToSwarm(name);
	});

	ipcMain.handle("astravia:skills:swarm-convert-to-regular", async (_event, name: unknown) => {
		assertNonEmptyString(name, "name");
		await convertSwarmSkillToRegular(name);
	});

	ipcMain.handle("astravia:skills:swarm-delete", async (_event, name: unknown) => {
		assertNonEmptyString(name, "name");
		return deleteSwarmSkill(name);
	});

	ipcMain.handle("astravia:skills:import-custom", async (_event, archiveBuffer: unknown) => {
		if (!(archiveBuffer instanceof ArrayBuffer) && !Buffer.isBuffer(archiveBuffer)) {
			throw new Error("Invalid archive buffer");
		}
		const buffer = Buffer.isBuffer(archiveBuffer) ? archiveBuffer : Buffer.from(archiveBuffer as ArrayBuffer);
		if (buffer.length < 2) throw new Error(mainT("skillImport.emptyArchive"));

		const { name } = await importSkillArchive(buffer);
		return { name, type: "skill" as const };
	});

	return () => {
		ipcMain.removeHandler("astravia:skills:list");
		ipcMain.removeHandler("astravia:skills:install-from-market");
		ipcMain.removeHandler("astravia:skills:install-from-market-slug");
		ipcMain.removeHandler("astravia:skills:uninstall");
		ipcMain.removeHandler("astravia:skills:toggle");
		ipcMain.removeHandler("astravia:skills:get-market-manifest");
		ipcMain.removeHandler("astravia:skills:get-skill-md-path");
		ipcMain.removeHandler("astravia:skills:swarm-read");
		ipcMain.removeHandler("astravia:skills:swarm-create");
		ipcMain.removeHandler("astravia:skills:swarm-update");
		ipcMain.removeHandler("astravia:skills:swarm-convert-to-swarm");
		ipcMain.removeHandler("astravia:skills:swarm-convert-to-regular");
		ipcMain.removeHandler("astravia:skills:swarm-delete");
		ipcMain.removeHandler("astravia:skills:import-custom");
	};
}
