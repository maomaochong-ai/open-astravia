import type { ResourceAccessPort } from "../contracts/resource-access.js";

/**
 * `.agents/skills` 的祖先目录搜索。
 *
 * 到**用户主目录就停**：主目录那一层由 `resolveAgentSkillDirectories` 单独按 `agents-user`
 * 添加，再往上（`C:\Users`、磁盘根、`/home`）的 `.agents/skills` 属于别人或整机，不归当前用
 * 户；继续往上走还会把同一份用户技能二次归成 `agents-project`，来源就变了。
 */
export async function findAncestorAgentSkillDirectories(
	access: ResourceAccessPort,
	cwd: string,
	signal?: AbortSignal,
): Promise<string[]> {
	const { files, paths } = access;
	const directories: string[] = [];
	const home = paths.resolve(paths.homeDirectory());
	let current = paths.resolve(cwd);
	while (true) {
		signal?.throwIfAborted();
		directories.push(paths.join(current, ".agents", "skills"));
		if (current === home) break;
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
