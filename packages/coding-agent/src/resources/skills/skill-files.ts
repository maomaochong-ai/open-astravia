import ignore from "ignore";
import type { ResourceAccessPort } from "../contracts/resource-access.js";

export const SKILL_IGNORE_FILES: ReadonlySet<string> = new Set([".gitignore", ".ignore", ".fdignore"]);

function prefixIgnorePattern(line: string, prefix: string): string | null {
	const trimmed = line.trim();
	if (!trimmed || (trimmed.startsWith("#") && !trimmed.startsWith("\\#"))) return null;
	let pattern = line;
	let negated = false;
	if (pattern.startsWith("!")) {
		negated = true;
		pattern = pattern.slice(1);
	} else if (pattern.startsWith("\\!")) {
		pattern = pattern.slice(1);
	}
	if (pattern.startsWith("/")) pattern = pattern.slice(1);
	const prefixed = prefix ? `${prefix}${pattern}` : pattern;
	return negated ? `!${prefixed}` : prefixed;
}

export async function collectSkillFiles(options: {
	resourceAccess: ResourceAccessPort;
	dir: string;
	includeRootMarkdown?: boolean;
	signal?: AbortSignal;
}): Promise<string[]> {
	const {
		resourceAccess: { files, paths },
		dir: root,
		includeRootMarkdown = true,
		signal,
	} = options;
	const relative = (path: string): string => paths.relative(root, path).split(paths.separator).join("/");
	const matcher = ignore();
	const visitedDirectories = new Set<string>();
	const skillFiles: string[] = [];

	const addIgnoreRules = async (dir: string): Promise<void> => {
		const relativeDir = relative(dir);
		const prefix = relativeDir ? `${relativeDir}/` : "";
		for (const filename of SKILL_IGNORE_FILES) {
			const path = paths.join(dir, filename);
			try {
				if ((await files.stat(path, { signal }))?.kind !== "file") continue;
				const content = await files.readText(path, { signal });
				const patterns = content
					.split(/\r?\n/)
					.map((line) => prefixIgnorePattern(line, prefix))
					.filter((line): line is string => line !== null);
				if (patterns.length > 0) matcher.add(patterns);
			} catch {
				signal?.throwIfAborted();
			}
		}
	};

	const walk = async (dir: string, atRoot = false): Promise<void> => {
		try {
			if ((await files.stat(dir, { signal }))?.kind !== "directory") return;
			let identity = paths.resolve(dir);
			try {
				identity = await files.realPath(dir, { signal });
			} catch {
				signal?.throwIfAborted();
			}
			if (visitedDirectories.has(identity)) return;
			visitedDirectories.add(identity);
		} catch {
			signal?.throwIfAborted();
			return;
		}
		await addIgnoreRules(dir);
		let entries: Awaited<ReturnType<typeof files.readDirectory>>;
		try {
			entries = await files.readDirectory(dir, { signal });
		} catch {
			signal?.throwIfAborted();
			return;
		}
		for (const entry of entries) {
			signal?.throwIfAborted();
			if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
			const path = paths.join(dir, entry.name);
			let kind = entry.kind;
			if (entry.symbolicLink) {
				try {
					kind = (await files.stat(path, { signal }))?.kind ?? "other";
				} catch {
					signal?.throwIfAborted();
					continue;
				}
			}
			const relativePath = relative(path);
			if (kind === "directory") {
				if (!matcher.ignores(`${relativePath}/`)) await walk(path);
			} else if (kind === "file" && !matcher.ignores(relativePath)) {
				const isSkillFile = atRoot ? includeRootMarkdown && entry.name.endsWith(".md") : entry.name === "SKILL.md";
				if (isSkillFile) skillFiles.push(path);
			}
		}
	};

	await walk(root, true);
	return skillFiles;
}
