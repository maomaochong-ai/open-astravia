import { APP_NAME, CONFIG_DIR_NAME } from "../../identity.js";
import type { ResourceDiagnostic } from "../contracts/diagnostics.js";
import type { ResourceAccessPort } from "../contracts/resource-access.js";
import { parseFrontmatter } from "../shared/frontmatter.js";
import { resolveAgentSkillDirectories } from "./agent-skill-directories.js";
import type {
	LoadSkillsFromDirOptions,
	LoadSkillsOptions,
	LoadSkillsResult,
	Skill,
	SkillFrontmatter,
	SkillProvenance,
} from "./contracts.js";
import { collectSkillFiles } from "./skill-files.js";
import { isSwarmMarkedSkill, resolveSwarmSkillColor } from "./swarm-marker.js";

const MAX_NAME_LENGTH = 64;
const MAX_DESCRIPTION_LENGTH = 1024;

function provenanceForSource(source: string): SkillProvenance {
	if (source === "builtin") return { kind: "builtin", providerId: APP_NAME };
	if (source.startsWith("sdk:")) return { kind: "provided", providerType: "sdk", providerId: source.slice(4) };
	if (source.startsWith("plugin:")) return { kind: "provided", providerType: "plugin", providerId: source.slice(7) };
	if (source.startsWith("runtime:")) return { kind: "provided", providerType: "runtime", providerId: source.slice(8) };
	return { kind: "native", scope: source };
}

function validateName(name: string, parentDirName: string): string[] {
	const errors: string[] = [];
	if (name !== parentDirName) errors.push(`name "${name}" does not match parent directory "${parentDirName}"`);
	if (name.length > MAX_NAME_LENGTH) errors.push(`name exceeds ${MAX_NAME_LENGTH} characters (${name.length})`);
	if (!/^[a-z0-9-]+$/.test(name)) {
		errors.push("name contains invalid characters (must be lowercase a-z, 0-9, hyphens only)");
	}
	if (name.startsWith("-") || name.endsWith("-")) errors.push("name must not start or end with a hyphen");
	if (name.includes("--")) errors.push("name must not contain consecutive hyphens");
	return errors;
}

function validateDescription(description: string | undefined): string[] {
	if (!description || description.trim() === "") return ["description is required"];
	return description.length > MAX_DESCRIPTION_LENGTH
		? [`description exceeds ${MAX_DESCRIPTION_LENGTH} characters (${description.length})`]
		: [];
}

async function loadSkillFromFile(
	access: ResourceAccessPort,
	filePath: string,
	source: string,
	signal?: AbortSignal,
): Promise<{ skill: Skill | null; diagnostics: ResourceDiagnostic[] }> {
	const diagnostics: ResourceDiagnostic[] = [];
	try {
		const content = await access.files.readText(filePath, { signal });
		const { frontmatter } = parseFrontmatter<SkillFrontmatter>(content);
		const baseDir = access.paths.dirname(filePath);
		const parentDirName = access.paths.basename(baseDir);
		for (const message of validateDescription(frontmatter.description)) {
			diagnostics.push({ type: "warning", message, path: filePath });
		}
		const name = frontmatter.name || parentDirName;
		for (const message of validateName(name, parentDirName)) {
			diagnostics.push({ type: "warning", message, path: filePath });
		}
		if (!frontmatter.description || frontmatter.description.trim() === "") return { skill: null, diagnostics };
		return {
			skill: {
				name,
				alias: frontmatter.alias,
				description: frontmatter.description,
				filePath,
				baseDir,
				source,
				provenance: provenanceForSource(source),
				// 蜂巢技能（metadata 带标记）一律只能显式调用：模型不能自行选用或经 invoke_skill 调起。
				disableModelInvocation:
					frontmatter["disable-model-invocation"] === true || isSwarmMarkedSkill(frontmatter.metadata),
				swarmColor: resolveSwarmSkillColor(name, frontmatter.metadata),
				content,
			},
			diagnostics,
		};
	} catch (error) {
		signal?.throwIfAborted();
		const message = error instanceof Error ? error.message : "failed to parse skill file";
		diagnostics.push({ type: "warning", message, path: filePath });
		return { skill: null, diagnostics };
	}
}

async function loadSkillsFromDirInternal(
	access: ResourceAccessPort,
	dir: string,
	source: string,
	includeRootMarkdown: boolean,
	signal?: AbortSignal,
): Promise<LoadSkillsResult> {
	const skills: Skill[] = [];
	const diagnostics: ResourceDiagnostic[] = [];
	const files = await collectSkillFiles({ resourceAccess: access, dir, includeRootMarkdown, signal });
	for (const path of files) {
		const result = await loadSkillFromFile(access, path, source, signal);
		if (result.skill) skills.push(result.skill);
		diagnostics.push(...result.diagnostics);
	}
	return { skills, diagnostics };
}

export function loadSkillsFromDir(options: LoadSkillsFromDirOptions): Promise<LoadSkillsResult> {
	return loadSkillsFromDirInternal(options.resourceAccess, options.dir, options.source, true, options.signal);
}

function normalizePath(access: ResourceAccessPort, input: string): string {
	const trimmed = input.trim();
	if (trimmed === "~") return access.paths.homeDirectory();
	if (trimmed.startsWith("~/")) return access.paths.join(access.paths.homeDirectory(), trimmed.slice(2));
	if (trimmed.startsWith("~")) return access.paths.join(access.paths.homeDirectory(), trimmed.slice(1));
	return trimmed;
}

function resolveSkillPath(access: ResourceAccessPort, input: string, cwd: string): string {
	const normalized = normalizePath(access, input);
	return access.paths.isAbsolute(normalized) ? normalized : access.paths.resolve(cwd, normalized);
}

export async function loadSkills(options: LoadSkillsOptions): Promise<LoadSkillsResult> {
	const access = options.resourceAccess;
	const cwd = access.paths.resolve(options.cwd);
	const projectCwd = options.scope === "global" ? undefined : cwd;
	const agentDir = options.agentDir ?? access.paths.join(access.paths.homeDirectory(), CONFIG_DIR_NAME, "agent");
	const includeDefaults = options.includeDefaults ?? true;
	const includeAgentSkills = options.includeAgentSkills ?? true;
	const skillMap = new Map<string, Skill>();
	const realPaths = new Set<string>();
	const diagnostics: ResourceDiagnostic[] = [];
	const collisions: ResourceDiagnostic[] = [];
	const addSkills = async (result: LoadSkillsResult): Promise<void> => {
		diagnostics.push(...result.diagnostics);
		for (const skill of result.skills) {
			if (options.isSkillEnabled && !options.isSkillEnabled(skill)) continue;
			let realPath = skill.filePath;
			try {
				realPath = await access.files.realPath(skill.filePath, { signal: options.signal });
			} catch {
				options.signal?.throwIfAborted();
			}
			if (realPaths.has(realPath)) continue;
			const existing = skillMap.get(skill.name);
			if (existing) {
				collisions.push({
					type: "collision",
					message: `name "${skill.name}" collision`,
					path: skill.filePath,
					collision: {
						resourceType: "skill",
						name: skill.name,
						winnerPath: existing.filePath,
						loserPath: skill.filePath,
					},
				});
				continue;
			}
			skillMap.set(skill.name, skill);
			realPaths.add(realPath);
		}
	};

	const userSkillsDir = access.paths.join(agentDir, "skills");
	const projectSkillsDir =
		projectCwd === undefined ? undefined : access.paths.join(projectCwd, CONFIG_DIR_NAME, "skills");
	if (includeDefaults) {
		await addSkills(await loadSkillsFromDirInternal(access, userSkillsDir, "user", true, options.signal));
		if (projectSkillsDir) {
			await addSkills(await loadSkillsFromDirInternal(access, projectSkillsDir, "project", true, options.signal));
		}
	}

	const isUnderPath = (target: string, root: string): boolean => {
		const normalizedRoot = access.paths.resolve(root);
		if (target === normalizedRoot) return true;
		const prefix = normalizedRoot.endsWith(access.paths.separator)
			? normalizedRoot
			: `${normalizedRoot}${access.paths.separator}`;
		return target.startsWith(prefix);
	};
	const getSource = (path: string): "user" | "project" | "path" => {
		if (!includeDefaults) {
			if (isUnderPath(path, userSkillsDir)) return "user";
			if (projectSkillsDir && isUnderPath(path, projectSkillsDir)) return "project";
		}
		return "path";
	};

	for (const rawPath of options.skillPaths ?? []) {
		const path = resolveSkillPath(access, rawPath, cwd);
		try {
			const info = await access.files.stat(path, { signal: options.signal });
			if (!info) {
				diagnostics.push({ type: "warning", message: "skill path does not exist", path });
				continue;
			}
			const source = getSource(path);
			if (info.kind === "directory") {
				await addSkills(await loadSkillsFromDirInternal(access, path, source, true, options.signal));
			} else if (info.kind === "file" && path.endsWith(".md")) {
				const result = await loadSkillFromFile(access, path, source, options.signal);
				await addSkills({ skills: result.skill ? [result.skill] : [], diagnostics: result.diagnostics });
			} else {
				diagnostics.push({ type: "warning", message: "skill path is not a markdown file", path });
			}
		} catch (error) {
			options.signal?.throwIfAborted();
			const message = error instanceof Error ? error.message : "failed to read skill path";
			diagnostics.push({ type: "warning", message, path });
		}
	}

	if (includeAgentSkills) {
		for (const { directory, source } of await resolveAgentSkillDirectories(access, projectCwd, options.signal)) {
			await addSkills(await loadSkillsFromDirInternal(access, directory, source, false, options.signal));
		}
	}
	return { skills: [...skillMap.values()], diagnostics: [...diagnostics, ...collisions] };
}
