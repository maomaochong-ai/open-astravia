import { execSync } from "node:child_process";
import { cpSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { getAstraviaHomePath } from "@astravia/action-rpc";
import AdmZip from "adm-zip";
import type { AbilityInstallOrigin } from "../../preload/api-types/abilities.js";
import { recordAbilityInstall } from "../abilities/ability-ledger.js";
import { mainT } from "../i18n/index.js";
import { parseFrontmatter, rewriteFrontmatterDescription } from "./skill-frontmatter.js";
import { getSkillBaseDir, readSkillsManifest, recordSkillResourceEvent, writeSkillsManifest } from "./skill-service.js";

const tmpBaseDir = join(getAstraviaHomePath(), "tmp");

function findShallowestSkillMd(rootDir: string): string | null {
	const holder: { best: { path: string; depth: number } | null } = { best: null };
	const walk = (dir: string, depth: number): void => {
		let entries: string[];
		try {
			entries = readdirSync(dir);
		} catch {
			return;
		}
		for (const entry of entries) {
			const full = join(dir, entry);
			let st: ReturnType<typeof statSync>;
			try {
				st = statSync(full);
			} catch {
				continue;
			}
			if (st.isFile() && entry === "SKILL.md") {
				if (!holder.best || depth < holder.best.depth) holder.best = { path: full, depth };
			} else if (st.isDirectory()) {
				walk(full, depth + 1);
			}
		}
	};
	walk(rootDir, 0);
	return holder.best?.path ?? null;
}

export interface SkillImportOptions {
	/** 覆盖已有的同名技能，保留启用状态与首次安装时间；缺省时遇到同名直接拒绝。 */
	replace?: boolean;
	origin?: AbilityInstallOrigin;
}

/** 从 zip 或 tar.gz 导入一个技能。 */
export async function importSkillArchive(
	buffer: Buffer,
	{ replace = false, origin }: SkillImportOptions = {},
): Promise<{ name: string; version: string }> {
	await mkdir(tmpBaseDir, { recursive: true });
	const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
	const extractDir = join(tmpBaseDir, `_import_${stamp}`);
	await mkdir(extractDir, { recursive: true });

	try {
		const isZip = buffer[0] === 0x50 && buffer[1] === 0x4b;
		const isGzip = buffer[0] === 0x1f && buffer[1] === 0x8b;

		if (isZip) {
			const zip = new AdmZip(buffer);
			zip.extractAllTo(extractDir, true);
		} else if (isGzip) {
			const tmpFile = join(tmpBaseDir, `_import_${stamp}.tar.gz`);
			try {
				await writeFile(tmpFile, buffer);
				execSync(`tar -xzf "${tmpFile}" -C "${extractDir}"`, { timeout: 30000 });
			} finally {
				await rm(tmpFile, { force: true }).catch(() => {});
			}
		} else {
			throw new Error(mainT("skillImport.unsupportedFormat"));
		}

		const skillMdPath = findShallowestSkillMd(extractDir);
		if (!skillMdPath) throw new Error(mainT("skillImport.skillMdNotFound"));

		const fm = parseFrontmatter(readFileSync(skillMdPath, "utf-8"));
		if (!fm.name) throw new Error(mainT("skillImport.missingName"));
		if (!fm.description) throw new Error(mainT("skillImport.missingDescription"));
		if (!/^[a-z0-9-]{1,64}$/.test(fm.name)) {
			throw new Error(mainT("skillImport.invalidName"));
		}

		const version = fm.version || "0.0.0";
		const skillsBaseDir = getSkillBaseDir();
		const targetDir = join(skillsBaseDir, fm.name);
		const manifest = readSkillsManifest();
		const previous = manifest[fm.name];
		if (!replace && (previous || existsSync(targetDir))) {
			throw new Error(mainT("skillImport.alreadyExists", { name: fm.name }));
		}

		await mkdir(skillsBaseDir, { recursive: true });
		if (replace) await rm(targetDir, { recursive: true, force: true });
		cpSync(dirname(skillMdPath), targetDir, { recursive: true });

		// 规范化落盘后的 SKILL.md：将 description 重写为 double-quoted，避免内含 `:` 等字符
		// 触发 agent 端 YAML 解析失败导致技能加载不出来。
		try {
			const targetSkillMd = join(targetDir, "SKILL.md");
			const original = readFileSync(targetSkillMd, "utf-8");
			const normalized = rewriteFrontmatterDescription(original, fm.description);
			if (normalized !== original) {
				writeFileSync(targetSkillMd, normalized, "utf-8");
			}
		} catch {
			// 规范化失败不阻塞导入，保留原始文件
		}

		manifest[fm.name] = {
			name: fm.name,
			version,
			installedAt: previous?.installedAt ?? new Date().toISOString(),
			source: "custom",
			enabled: previous?.enabled ?? true,
			type: "skill",
			alias: fm.alias,
			description: fm.description,
		};
		writeSkillsManifest(manifest);
		recordAbilityInstall("skill", fm.name, version, origin ? { origin } : undefined);
		recordSkillResourceEvent({
			name: fm.name,
			type: "skill",
			source: "custom",
			operation: previous ? "updated" : "imported",
		});

		return { name: fm.name, version };
	} finally {
		await rm(extractDir, { recursive: true, force: true }).catch(() => {});
	}
}
