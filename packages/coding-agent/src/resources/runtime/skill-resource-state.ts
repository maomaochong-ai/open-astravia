import type { ResourceAccessPort, ResourceFileInfo } from "../contracts/resource-access.js";
import type { SessionResourceRuntimeOptions, SkillResourceLocations } from "../contracts/resource-runtime.js";
import { resolveAgentSkillDirectories } from "../skills/agent-skill-directories.js";
import { type LoadSkillsOptions, type LoadSkillsResult, loadSkills } from "../skills/index.js";
import { SKILL_IGNORE_FILES } from "../skills/skill-files.js";

const FINGERPRINT_READ_CONCURRENCY = 8;

interface SkillPathInspection {
	readonly resolved: string;
	readonly identity: string;
	readonly info: PromiseSettledResult<ResourceFileInfo | undefined>;
}

export async function computeSkillsFingerprint(
	access: ResourceAccessPort,
	paths: readonly string[],
	options: {
		projectCwd: string | undefined;
		includeAgentSkills: boolean;
		manifestPath: string;
		signal?: AbortSignal;
	},
): Promise<string> {
	const parts: string[] = [];
	const visited = new Set<string>();
	const inspect = async (target: string, knownIdentity?: string): Promise<SkillPathInspection> => {
		options.signal?.throwIfAborted();
		const resolved = access.paths.resolve(target);
		let identity = knownIdentity ?? resolved;
		if (!knownIdentity) {
			try {
				identity = await access.files.realPath(resolved, { signal: options.signal });
			} catch {
				options.signal?.throwIfAborted();
			}
		}
		const [info] = await Promise.allSettled([access.files.stat(resolved, { signal: options.signal })]);
		return { resolved, identity, info };
	};
	const walk = async (target: string, inspected?: SkillPathInspection): Promise<void> => {
		options.signal?.throwIfAborted();
		const entry = inspected ?? (await inspect(target));
		const { resolved, identity } = entry;
		if (visited.has(identity)) return;
		visited.add(identity);
		if (entry.info.status === "rejected") throw entry.info.reason;
		const info = entry.info.value;
		if (!info) {
			parts.push(`X:${resolved}`);
			return;
		}
		if (info.kind === "directory") {
			parts.push(`D:${resolved}:${info.modifiedAtMs}`);
			try {
				const entries = [...(await access.files.readDirectory(resolved, { signal: options.signal }))]
					.filter(
						(entry) =>
							SKILL_IGNORE_FILES.has(entry.name) ||
							(!entry.name.startsWith(".") && entry.name !== "node_modules"),
					)
					.sort((a, b) => a.name.localeCompare(b.name));
				for (let offset = 0; offset < entries.length; offset += FINGERPRINT_READ_CONCURRENCY) {
					options.signal?.throwIfAborted();
					const batch = entries.slice(offset, offset + FINGERPRINT_READ_CONCURRENCY);
					const paths = batch.map((entry) => access.paths.join(resolved, entry.name));
					// Drain each bounded batch before descent or failure. Consume in discovery
					// order so aliases, cycles and fingerprints never depend on I/O completion.
					const results = await Promise.allSettled(
						paths.map((path, index) => {
							const child = batch[index];
							// readdir already identifies regular files. Their parent is canonical;
							// only roots, directories and symlinks need another realpath traversal.
							return inspect(
								path,
								child.kind === "file" && !child.symbolicLink
									? access.paths.join(identity, child.name)
									: undefined,
							);
						}),
					);
					for (const [index, result] of results.entries()) {
						if (result.status === "rejected" || result.value.info.status === "rejected") {
							options.signal?.throwIfAborted();
							continue;
						}
						await walk(paths[index], result.value);
					}
				}
			} catch {
				options.signal?.throwIfAborted();
			}
		} else if (info.kind === "file") {
			parts.push(`F:${resolved}:${info.modifiedAtMs}:${info.size}`);
		}
	};
	for (const path of paths) await walk(path);
	if (options.includeAgentSkills) {
		for (const { directory } of await resolveAgentSkillDirectories(access, options.projectCwd, options.signal)) {
			await walk(directory);
		}
	}
	const manifest = await access.files.stat(options.manifestPath, { signal: options.signal });
	parts.push(
		manifest?.kind === "file" ? `M:${options.manifestPath}:${manifest.modifiedAtMs}:${manifest.size}` : "M:none",
	);
	return parts.join("\n");
}

export async function loadSkillResources(
	options: LoadSkillsOptions,
	locations: SkillResourceLocations,
	override: SessionResourceRuntimeOptions["skillsOverride"],
): Promise<LoadSkillsResult> {
	const { resourceAccess, isSkillEnabled, signal } = options;
	const { paths } = resourceAccess;
	const managedSkillsDir = paths.resolve(locations.managedSkillsDir);
	const disabledNames = await readDisabledManagedSkillNames(resourceAccess, locations.manifestPath, signal);
	const loaded = await loadSkills({
		...options,
		isSkillEnabled: (skill) => {
			if (disabledNames.has(skill.name)) {
				const relativePath = paths.relative(managedSkillsDir, skill.filePath);
				const managed =
					relativePath !== ".." &&
					!relativePath.startsWith(`..${paths.separator}`) &&
					!paths.isAbsolute(relativePath);
				if (managed) return false;
			}
			return isSkillEnabled?.(skill) ?? true;
		},
	});
	const overridden = override?.(loaded);
	const result =
		overridden && isSkillEnabled
			? { ...overridden, skills: overridden.skills.filter(isSkillEnabled) }
			: (overridden ?? loaded);
	const bySource: Record<string, number> = {};
	for (const skill of result.skills) bySource[skill.source] = (bySource[skill.source] ?? 0) + 1;
	console.info("[skills] loaded", {
		includeAgentSkills: options.includeAgentSkills,
		total: result.skills.length,
		bySource,
		diagnosticCount: result.diagnostics.length,
	});
	return result;
}

async function readDisabledManagedSkillNames(
	access: ResourceAccessPort,
	manifestPath: string,
	signal?: AbortSignal,
): Promise<Set<string>> {
	try {
		if ((await access.files.stat(manifestPath, { signal }))?.kind !== "file") return new Set();
		const manifest = JSON.parse(await access.files.readText(manifestPath, { signal })) as Record<
			string,
			{ enabled?: boolean }
		>;
		return new Set(
			Object.entries(manifest)
				.filter(([, entry]) => entry.enabled === false)
				.map(([name]) => name),
		);
	} catch {
		signal?.throwIfAborted();
		return new Set();
	}
}
