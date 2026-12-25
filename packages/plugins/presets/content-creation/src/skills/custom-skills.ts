import type { PluginFsApi, PluginStorageApi } from "@astravia-org/plugin-sdk";
import { joinContentPath } from "../shared/path";

export const CUSTOM_SKILLS_STORAGE_KEY = "custom-skills.json";
export const PROJECT_SKILLS_DIRECTORY = ".astravia/skills";

export interface ImportedSkillFile {
	readonly path: string;
	readonly content: string;
	readonly encoding?: "utf8" | "base64";
}

export interface ContentImportedSkill {
	readonly id: string;
	readonly name: string;
	readonly title: string;
	readonly description: string;
	readonly category: string;
	readonly markdown: string;
	readonly createdAt: string;
}

export interface CustomSkillStoragePorts {
	readJson(key: string): Promise<unknown>;
	writeJson(key: string, value: unknown): Promise<void>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseSkillFrontmatter(markdown: string): { name?: string; description?: string } {
	const normalized = markdown.replace(/\r\n/g, "\n");
	if (!normalized.startsWith("---\n")) return {};
	const end = normalized.indexOf("\n---", 4);
	if (end < 0) return {};
	const header = normalized.slice(4, end);
	const result: { name?: string; description?: string } = {};
	for (const line of header.split("\n")) {
		const match = line.match(/^\s*(name|description)\s*:\s*(.+?)\s*$/);
		if (!match) continue;
		const value = match[2]?.trim().replace(/^["']|["']$/g, "") || undefined;
		if (!value) continue;
		if (match[1] === "name") result.name = value;
		else result.description = value;
	}
	return result;
}

function safeSegment(value: string): string {
	return (
		value
			.toLowerCase()
			.replace(/[^a-z0-9\u4e00-\u9fff-]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 64) || "custom-skill"
	);
}

export function normalizeSkillUpload(files: readonly ImportedSkillFile[]): {
	name: string;
	title: string;
	description: string;
	markdown: string;
	files: ImportedSkillFile[];
} {
	const cleaned = files
		.map((file) => ({ ...file, path: file.path.replace(/\\/g, "/").replace(/^\.\//, "") }))
		.filter((file) => file.path && !file.path.split("/").includes("..") && !file.path.startsWith("/"));
	const skillEntry = cleaned.find((file) => /(^|\/)SKILL\.md$/i.test(file.path));
	if (!skillEntry) throw new Error("skill folder must include a SKILL.md file");
	const rootPrefix = skillEntry.path.split("/").length > 1 ? `${skillEntry.path.split("/")[0]}/` : "";
	const stripped = cleaned.map((file) => ({
		...file,
		path: rootPrefix && file.path.startsWith(rootPrefix) ? file.path.slice(rootPrefix.length) : file.path,
	}));
	const frontmatter = parseSkillFrontmatter(skillEntry.content);
	const rootName = rootPrefix.replace(/\/$/, "").split("/").pop();
	const rawName = frontmatter.name || rootName || "custom-skill";
	const name = safeSegment(rawName);
	const description = frontmatter.description || "";
	const title = frontmatter.name || rootName || name;
	return {
		name,
		title,
		description,
		markdown: skillEntry.content,
		files: stripped.map((file) => ({ ...file, path: file.path.replace(/^\/+/, "") })),
	};
}

export class ContentCustomSkillStore {
	private queue: Promise<void> = Promise.resolve();

	constructor(private readonly ports: CustomSkillStoragePorts) {}

	async list(): Promise<ContentImportedSkill[]> {
		const raw = await this.ports.readJson(CUSTOM_SKILLS_STORAGE_KEY).catch(() => null);
		if (!Array.isArray(raw)) return [];
		return raw.filter(isImportedSkill);
	}

	async import(
		fs: PluginFsApi,
		cwd: string | null,
		files: readonly ImportedSkillFile[],
		category = "workflow-ops",
	): Promise<ContentImportedSkill> {
		if (!cwd) throw new Error("workspace directory is required");
		const normalized = normalizeSkillUpload(files);
		const targetDir = joinContentPath(
			joinContentPath(cwd, PROJECT_SKILLS_DIRECTORY),
			normalized.name,
		);
		await fs.createDirectory(targetDir).catch(() => undefined);
		for (const file of normalized.files) {
			const targetPath = joinContentPath(targetDir, file.path);
			await fs.writeFile(targetPath, file.content, file.encoding ?? "utf8");
		}
		const entry: ContentImportedSkill = {
			id: `custom-skill-${crypto.randomUUID().slice(0, 8)}`,
			name: normalized.name,
			title: normalized.title,
			description: normalized.description,
			category,
			markdown: normalized.markdown,
			createdAt: new Date().toISOString(),
		};
		const task = this.queue.then(
			() => this.append(entry),
			() => this.append(entry),
		);
		this.queue = task.then(
			() => undefined,
			() => undefined,
		);
		await task;
		return entry;
	}

	async remove(id: string): Promise<boolean> {
		const entries = await this.list();
		const next = entries.filter((entry) => entry.id !== id.trim());
		if (next.length === entries.length) return false;
		await this.ports.writeJson(CUSTOM_SKILLS_STORAGE_KEY, next);
		return true;
	}

	private async append(entry: ContentImportedSkill): Promise<void> {
		const entries = await this.list();
		const next = [entry, ...entries.filter((candidate) => candidate.name !== entry.name)];
		await this.ports.writeJson(CUSTOM_SKILLS_STORAGE_KEY, next);
	}
}

function isImportedSkill(value: unknown): value is ContentImportedSkill {
	if (!isRecord(value)) return false;
	return (
		typeof value.id === "string" &&
		typeof value.name === "string" &&
		typeof value.title === "string" &&
		typeof value.description === "string" &&
		typeof value.category === "string" &&
		typeof value.markdown === "string" &&
		typeof value.createdAt === "string"
	);
}

export async function readSkillFiles(
	files: readonly { path: string; loadText: () => Promise<string>; loadBase64: () => Promise<string> }[],
): Promise<ImportedSkillFile[]> {
	const result: ImportedSkillFile[] = [];
	for (const file of files) {
		const lower = file.path.toLowerCase();
		if (/\.(png|jpe?g|webp|gif|ico|pdf)$/.test(lower)) {
			result.push({ path: file.path, content: await file.loadBase64(), encoding: "base64" });
		} else {
			result.push({ path: file.path, content: await file.loadText(), encoding: "utf8" });
		}
	}
	return result;
}
