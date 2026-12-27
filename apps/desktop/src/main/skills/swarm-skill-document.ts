import {
	parseSwarmSkillColor,
	resolveSwarmSkillColor,
	SWARM_SKILL_METADATA_KEY,
	swarmSkillColorForName,
} from "@astravia/coding-agent/resources";
import { parse, stringify } from "yaml";

/**
 * 蜂巢技能 SKILL.md 的读写规则。
 * 写出的文件一律带 `disable-model-invocation: true` 与合法颜色；改写已有文件时保留其余 frontmatter。
 */

const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_NAME_LENGTH = 64;
const MAX_DESCRIPTION_LENGTH = 1024;

export class SwarmSkillInputError extends Error {
	constructor(
		readonly field: "name" | "description" | "color" | "body" | "content",
		message: string,
	) {
		super(message);
		this.name = "SwarmSkillInputError";
	}
}

export interface SwarmSkillDraft {
	readonly name: string;
	readonly description: string;
	/** 色板序号 0～15；新建时缺省按名字取色。 */
	readonly color?: number;
	readonly body: string;
}

export interface SwarmSkillPatch {
	readonly description?: string;
	readonly color?: number;
	readonly body?: string;
}

export interface ParsedSkillFile {
	readonly frontmatter: Record<string, unknown>;
	readonly body: string;
	readonly name: string;
	readonly description: string;
	/** 有蜂巢标记时为解析后的颜色。 */
	readonly swarmColor: number | undefined;
}

export function assertSkillName(name: string): void {
	if (name.length === 0 || name.length > MAX_NAME_LENGTH || !SKILL_NAME_PATTERN.test(name)) {
		throw new SwarmSkillInputError(
			"name",
			`Skill name must be 1-${MAX_NAME_LENGTH} lowercase letters, digits, or single hyphens (got "${name}").`,
		);
	}
}

function normalizeDescription(description: string): string {
	const trimmed = description.trim();
	if (!trimmed) throw new SwarmSkillInputError("description", "Skill description must not be empty.");
	if (trimmed.length > MAX_DESCRIPTION_LENGTH) {
		throw new SwarmSkillInputError(
			"description",
			`Skill description must be at most ${MAX_DESCRIPTION_LENGTH} characters.`,
		);
	}
	return trimmed;
}

function normalizeBody(body: string): string {
	const trimmed = body.trim();
	if (!trimmed) throw new SwarmSkillInputError("body", "Skill body must not be empty.");
	return trimmed;
}

function normalizeColor(color: number): number {
	const parsed = parseSwarmSkillColor(color);
	if (parsed === undefined) throw new SwarmSkillInputError("color", "Swarm skill color must be an integer 0-15.");
	return parsed;
}

function splitFrontmatter(content: string): { yaml: string; body: string } | null {
	const normalized = content.replace(/\r\n?/g, "\n");
	if (!normalized.startsWith("---\n")) return null;
	const end = normalized.indexOf("\n---", 3);
	if (end === -1) return null;
	return { yaml: normalized.slice(4, end), body: normalized.slice(end + 4).replace(/^[^\n]*\n?/, "") };
}

export function parseSkillFile(content: string, fallbackName: string): ParsedSkillFile {
	const parts = splitFrontmatter(content);
	if (!parts) throw new SwarmSkillInputError("content", "SKILL.md has no frontmatter.");
	let parsed: unknown;
	try {
		parsed = parse(parts.yaml);
	} catch (error) {
		throw new SwarmSkillInputError(
			"content",
			`SKILL.md frontmatter is not valid YAML: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
	const frontmatter =
		typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
			? (parsed as Record<string, unknown>)
			: {};
	const name = typeof frontmatter.name === "string" && frontmatter.name ? frontmatter.name : fallbackName;
	return {
		frontmatter,
		body: parts.body.trim(),
		name,
		description: typeof frontmatter.description === "string" ? frontmatter.description : "",
		swarmColor: resolveSwarmSkillColor(name, frontmatter.metadata),
	};
}

function serialize(frontmatter: Record<string, unknown>, body: string): string {
	return `---\n${stringify(frontmatter, { lineWidth: 0 })}---\n\n${body}\n`;
}

function metadataOf(frontmatter: Record<string, unknown>): Record<string, unknown> {
	const metadata = frontmatter.metadata;
	return typeof metadata === "object" && metadata !== null && !Array.isArray(metadata)
		? { ...(metadata as Record<string, unknown>) }
		: {};
}

function withSwarmMarker(frontmatter: Record<string, unknown>, color: number): Record<string, unknown> {
	return {
		...frontmatter,
		"disable-model-invocation": true,
		metadata: { ...metadataOf(frontmatter), [SWARM_SKILL_METADATA_KEY]: String(color) },
	};
}

export function renderNewSwarmSkill(draft: SwarmSkillDraft): string {
	assertSkillName(draft.name);
	const color = draft.color === undefined ? swarmSkillColorForName(draft.name) : normalizeColor(draft.color);
	return serialize(
		withSwarmMarker({ name: draft.name, description: normalizeDescription(draft.description) }, color),
		normalizeBody(draft.body),
	);
}

/**
 * 改写已有蜂巢技能：只动说明、颜色、正文，其余 frontmatter 原样保留。
 * 普通技能配空 patch 即加上标记（按名取色），用于「设为蜂巢技能」。
 */
export function renderUpdatedSwarmSkill(existing: ParsedSkillFile, patch: SwarmSkillPatch): string {
	const color =
		patch.color === undefined
			? (existing.swarmColor ?? swarmSkillColorForName(existing.name))
			: normalizeColor(patch.color);
	const frontmatter: Record<string, unknown> = { ...existing.frontmatter, name: existing.name };
	if (patch.description !== undefined) frontmatter.description = normalizeDescription(patch.description);
	const body = patch.body === undefined ? existing.body : normalizeBody(patch.body);
	return serialize(withSwarmMarker(frontmatter, color), body);
}

/** 转为普通技能：去掉蜂巢标记与强制的 disable-model-invocation，模型重新可以自行选用。 */
export function renderRegularSkill(existing: ParsedSkillFile): string {
	const { "disable-model-invocation": _disabled, ...rest } = existing.frontmatter;
	const metadata = metadataOf(existing.frontmatter);
	delete metadata[SWARM_SKILL_METADATA_KEY];
	const frontmatter: Record<string, unknown> = { ...rest, name: existing.name };
	if (Object.keys(metadata).length > 0) frontmatter.metadata = metadata;
	else delete frontmatter.metadata;
	return serialize(frontmatter, existing.body);
}
