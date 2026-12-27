import { existsSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { SwarmSkillDocument, SwarmSkillDraft, SwarmSkillPatch } from "../../preload/api-types/skills.js";
import { recordAbilityInstall } from "../abilities/ability-ledger.js";
import { getBuiltinSkillsDir, readBuiltinSkillsManifest } from "../builtin-skills.js";
import {
	getDesktopSkillService,
	getSkillBaseDir,
	readSkillsManifest,
	recordSkillResourceEvent,
	writeSkillsManifest,
} from "./skill-service.js";
import {
	assertSkillName,
	type ParsedSkillFile,
	parseSkillFile,
	renderNewSwarmSkill,
	renderRegularSkill,
	renderUpdatedSwarmSkill,
} from "./swarm-skill-document.js";

export type SwarmSkillErrorCode =
	| "SWARM_SKILL_EXISTS"
	| "SWARM_SKILL_NOT_FOUND"
	| "SWARM_SKILL_READONLY"
	| "SWARM_SKILL_INVALID";

/** 主进程对外的稳定错误：消息里带 `[code]` 前缀，跨 IPC 后仍可识别。 */
export class SwarmSkillError extends Error {
	constructor(
		readonly code: SwarmSkillErrorCode,
		message: string,
	) {
		super(`[${code}] ${message}`);
		this.name = "SwarmSkillError";
	}
}

function toInvalid(error: unknown): never {
	if (error instanceof SwarmSkillError) throw error;
	throw new SwarmSkillError("SWARM_SKILL_INVALID", error instanceof Error ? error.message : String(error));
}

function userSkillFile(name: string): string {
	return join(getSkillBaseDir(), name, "SKILL.md");
}

/** 内置技能目录里是否存在同名技能（含已停用的，内置一律只读）。 */
export function findBuiltinSkillFile(name: string): string | undefined {
	const dir = getBuiltinSkillsDir();
	if (!dir || !readBuiltinSkillsManifest()[name]) return undefined;
	const file = join(dir, name, "SKILL.md");
	return existsSync(file) ? file : undefined;
}

function readParsed(file: string, name: string): ParsedSkillFile & { content: string } {
	const content = readFileSync(file, "utf-8");
	try {
		return { ...parseSkillFile(content, name), content };
	} catch (error) {
		return toInvalid(error);
	}
}

function toDocument(parsed: ParsedSkillFile & { content: string }, builtin: boolean): SwarmSkillDocument {
	const alias = typeof parsed.frontmatter.alias === "string" ? parsed.frontmatter.alias : undefined;
	return {
		name: parsed.name,
		...(alias ? { displayName: alias } : {}),
		description: parsed.description,
		color: parsed.swarmColor ?? 0,
		body: parsed.body,
		content: parsed.content,
		builtin,
	};
}

function assertName(name: string): void {
	try {
		assertSkillName(name);
	} catch (error) {
		toInvalid(error);
	}
}

async function assertNameFree(name: string): Promise<void> {
	assertName(name);
	const taken =
		findBuiltinSkillFile(name) !== undefined ||
		existsSync(join(getSkillBaseDir(), name)) ||
		readSkillsManifest()[name] !== undefined ||
		(await getDesktopSkillService().list()).some((skill) => skill.name === name);
	if (taken) {
		throw new SwarmSkillError("SWARM_SKILL_EXISTS", `A skill named "${name}" already exists; choose another name.`);
	}
}

/** 读取用户自己写的蜂巢技能（必须带标记）；不存在或不是蜂巢技能时抛 NOT_FOUND。 */
function readUserSwarmSkill(name: string): ParsedSkillFile & { content: string } {
	assertName(name);
	if (findBuiltinSkillFile(name)) {
		throw new SwarmSkillError("SWARM_SKILL_READONLY", `"${name}" is a built-in skill and cannot be changed.`);
	}
	const file = userSkillFile(name);
	if (!existsSync(file)) {
		throw new SwarmSkillError("SWARM_SKILL_NOT_FOUND", `No swarm skill named "${name}" in ${getSkillBaseDir()}.`);
	}
	const parsed = readParsed(file, name);
	if (parsed.swarmColor === undefined) {
		throw new SwarmSkillError("SWARM_SKILL_NOT_FOUND", `"${name}" is a regular skill, not a swarm skill.`);
	}
	return parsed;
}

function render(produce: () => string): string {
	try {
		return produce();
	} catch (error) {
		return toInvalid(error);
	}
}

async function writeUserSkill(name: string, content: string, description: string, created: boolean): Promise<void> {
	const dir = join(getSkillBaseDir(), name);
	await mkdir(dir, { recursive: true });
	await writeFile(join(dir, "SKILL.md"), content, "utf-8");
	const manifest = readSkillsManifest();
	const previous = manifest[name];
	manifest[name] =
		previous?.source === "custom"
			? { ...previous, description }
			: {
					name,
					version: "1.0.0",
					installedAt: new Date().toISOString(),
					source: "custom",
					enabled: previous?.enabled ?? true,
					type: "skill",
					description,
				};
	writeSkillsManifest(manifest);
	if (created) recordAbilityInstall("skill", name, "1.0.0");
	recordSkillResourceEvent({ name, type: "skill", source: "custom", operation: created ? "installed" : "updated" });
}

export async function readSwarmSkill(name: string): Promise<SwarmSkillDocument | null> {
	assertName(name);
	const builtin = findBuiltinSkillFile(name);
	const file = builtin ?? userSkillFile(name);
	if (!existsSync(file)) return null;
	const parsed = readParsed(file, name);
	if (parsed.swarmColor === undefined) return null;
	return toDocument(parsed, builtin !== undefined);
}

export async function createSwarmSkill(draft: SwarmSkillDraft): Promise<SwarmSkillDocument> {
	await assertNameFree(draft.name);
	const content = render(() => renderNewSwarmSkill(draft));
	const parsed = parseSkillFile(content, draft.name);
	await writeUserSkill(draft.name, content, parsed.description, true);
	return toDocument({ ...parsed, content }, false);
}

export async function updateSwarmSkill(name: string, patch: SwarmSkillPatch): Promise<SwarmSkillDocument> {
	const existing = readUserSwarmSkill(name);
	const content = render(() => renderUpdatedSwarmSkill(existing, patch));
	const parsed = parseSkillFile(content, name);
	await writeUserSkill(name, content, parsed.description, false);
	return toDocument({ ...parsed, content }, false);
}

/**
 * 能力页「设为蜂巢技能」：给用户自己的普通技能加上标记（按名取色）与 disable-model-invocation，正文不动。
 * 内置与从市场装的技能不能改；已经是蜂巢技能时原样返回。
 */
export async function convertRegularSkillToSwarm(name: string): Promise<SwarmSkillDocument> {
	assertName(name);
	if (findBuiltinSkillFile(name)) {
		throw new SwarmSkillError("SWARM_SKILL_READONLY", `"${name}" is a built-in skill and cannot be changed.`);
	}
	if (readSkillsManifest()[name]?.source === "market") {
		throw new SwarmSkillError("SWARM_SKILL_READONLY", `"${name}" was installed from a marketplace; copy it first.`);
	}
	const file = userSkillFile(name);
	if (!existsSync(file)) {
		throw new SwarmSkillError("SWARM_SKILL_NOT_FOUND", `No skill named "${name}" in ${getSkillBaseDir()}.`);
	}
	const existing = readParsed(file, name);
	if (existing.swarmColor !== undefined) return toDocument(existing, false);
	const content = render(() => renderUpdatedSwarmSkill(existing, {}));
	await writeUserSkill(name, content, existing.description, false);
	return toDocument({ ...parseSkillFile(content, name), content }, false);
}

/** 能力页「转为普通技能」：去掉标记，模型重新可以自行选用。 */
export async function convertSwarmSkillToRegular(name: string): Promise<void> {
	const existing = readUserSwarmSkill(name);
	await writeUserSkill(name, renderRegularSkill(existing), existing.description, false);
}

export async function deleteSwarmSkill(name: string): Promise<{ name: string; description: string }> {
	const existing = readUserSwarmSkill(name);
	await getDesktopSkillService().uninstall(name);
	return { name, description: existing.description };
}
