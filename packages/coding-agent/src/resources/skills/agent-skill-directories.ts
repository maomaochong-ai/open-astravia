import type { ResourceAccessPort } from "../contracts/resource-access.js";

export async function findAncestorAgentSkillDirectories(
	access: ResourceAccessPort,
	cwd: string,
	signal?: AbortSignal,
): Promise<string[]> {
	const { files, paths } = access;
	const directories: string[] = [];
	let current = paths.resolve(cwd);
	while (true) {
		signal?.throwIfAborted();
		directories.push(paths.join(current, ".agents", "skills"));
		const parent = paths.dirname(current);
		if (parent === current) break;
		try {
			if (await files.stat(paths.join(current, ".git"), { signal })) break;
		} catch {
			signal?.throwIfAborted();
		}
		current = parent;
	}
	return directories;
}

export async function resolveAgentSkillDirectories(
	access: ResourceAccessPort,
	projectCwd: string | undefined,
	signal?: AbortSignal,
): Promise<Array<{ directory: string; source: "agents-user" | "agents-project" }>> {
	const { paths } = access;
	const userDirectory = paths.join(paths.homeDirectory(), ".agents", "skills");
	const projectDirectories =
		projectCwd === undefined ? [] : await findAncestorAgentSkillDirectories(access, projectCwd, signal);
	return [
		{ directory: userDirectory, source: "agents-user" },
		...projectDirectories
			.filter((directory) => paths.relative(userDirectory, directory) !== "")
			.map((directory) => ({ directory, source: "agents-project" as const })),
	];
}
