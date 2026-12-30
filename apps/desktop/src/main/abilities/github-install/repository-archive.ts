import { createHash } from "node:crypto";
import { posix } from "node:path";
import {
	listPluginManifestResources,
	type PluginManifest,
	parsePluginManifest,
} from "@astravia-org/plugin-sdk/manifest";
import AdmZip from "adm-zip";
import { parseFrontmatter } from "../../skills/skill-frontmatter.js";
import { GitHubInstallError } from "./github-client.js";

const MAX_ENTRIES = 100_000;
const MAX_METADATA_BYTES = 1024 * 1024;
const MAX_PACKED_BYTES = 200 * 1024 * 1024;
/** 依赖与版本库数据里也会有别人的 plugin.json、SKILL.md。 */
const SKIPPED_DIRECTORIES = new Set(["node_modules", ".git"]);
const SKILL_NAME_PATTERN = /^[a-z0-9-]{1,64}$/u;

export interface FoundPlugin {
	manifest: PluginManifest;
	/** 相对仓库根，仓库根为空字符串。 */
	directory: string;
	/** 清单引用的文件都在仓库里；否则只有源码，要构建后才能用。 */
	complete: boolean;
}

export interface FoundSkill {
	name: string;
	title?: string;
	description: string;
	version?: string;
	directory: string;
	/** 目录内容的指纹；技能大多不写版本号，靠它判断有没有更新。 */
	fingerprint: string;
}

type Entry = AdmZip.IZipEntry;

function isInside(path: string, directory: string): boolean {
	return directory === "" || path.startsWith(`${directory}/`);
}

function depth(directory: string): number {
	return directory === "" ? 0 : directory.split("/").length;
}

/** `.claude/skills` 这类目录常是同一份技能的副本，优先取正式目录里的那份。 */
function directoryRank(directory: string): number {
	return (directory.split("/").some((segment) => segment.startsWith(".")) ? 1000 : 0) + depth(directory);
}

/** 仓库压缩包的只读视图。全程在内存里按需读取，不把整个仓库解压到磁盘。 */
export class RepositoryArchive {
	/** GitHub 把提交号写在压缩包注释里。 */
	readonly commit?: string;
	private readonly files = new Map<string, Entry>();

	constructor(buffer: Buffer) {
		const zip = new AdmZip(buffer);
		const entries = zip.getEntries();
		if (entries.length > MAX_ENTRIES) throw new GitHubInstallError("too-large");
		const comment = zip.getZipComment();
		if (/^[a-f\d]{40}$/iu.test(comment)) this.commit = comment;
		for (const entry of entries) {
			if (entry.isDirectory || (entry.header.flags & 1) !== 0) continue;
			// 符号链接可能指向仓库之外，一律不带进安装包。
			if (((entry.attr >>> 16) & 0o170000) === 0o120000) continue;
			const name = entry.entryName.replaceAll("\\", "/");
			const path = name.slice(name.indexOf("/") + 1);
			if (!path || posix.isAbsolute(path) || posix.normalize(path) !== path || path.startsWith("../")) continue;
			if (path.split("/").some((segment) => SKIPPED_DIRECTORIES.has(segment))) continue;
			this.files.set(path, entry);
		}
	}

	hasDirectory(directory: string): boolean {
		return directory === "" || [...this.files.keys()].some((path) => isInside(path, directory));
	}

	isMarketplace(): boolean {
		return this.files.has(".astravia/marketplace.json");
	}

	/** 按内容认：很多项目都有叫 plugin.json 的文件，解析不成 Astravia 清单的直接跳过。 */
	findPlugins(scope = ""): FoundPlugin[] {
		const byId = new Map<string, FoundPlugin>();
		for (const directory of this.directoriesOf("plugin.json", scope)) {
			let manifest: PluginManifest;
			try {
				manifest = parsePluginManifest(JSON.parse(this.readText(directory, "plugin.json")) as unknown);
			} catch {
				continue;
			}
			const found: FoundPlugin = { manifest, directory, complete: this.hasResources(directory, manifest) };
			const current = byId.get(manifest.id);
			// 构建产物目录里常有同一份清单的副本：能装的那份优先，其次取更浅的。
			if (
				!current ||
				Number(found.complete) > Number(current.complete) ||
				(found.complete === current.complete && directoryRank(directory) < directoryRank(current.directory))
			)
				byId.set(manifest.id, found);
		}
		return [...byId.values()];
	}

	/** 插件自带的技能随插件安装，不单独列出。 */
	findSkills(plugins: readonly FoundPlugin[], scope = ""): FoundSkill[] {
		const byName = new Map<string, FoundSkill>();
		for (const directory of this.directoriesOf("SKILL.md", scope)) {
			if (plugins.some((plugin) => plugin.directory !== "" && isInside(`${directory}/`, plugin.directory))) continue;
			if (plugins.some((plugin) => plugin.directory === "" && this.belongsToRootPlugin(plugin, directory))) continue;
			const { name, alias, description, version } = parseFrontmatter(this.readText(directory, "SKILL.md"));
			if (!name || !description || !SKILL_NAME_PATTERN.test(name)) continue;
			const current = byName.get(name);
			if (current && directoryRank(current.directory) <= directoryRank(directory)) continue;
			byName.set(name, {
				name,
				...(alias ? { title: alias } : {}),
				description,
				...(version ? { version } : {}),
				directory,
				fingerprint: this.fingerprint(directory),
			});
		}
		return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
	}

	/** 把一个目录重新打成安装包，目录本身成为包的根。 */
	pack(directory: string): Buffer {
		const archive = new AdmZip();
		let size = 0;
		for (const [path, entry] of this.filesIn(directory)) {
			const data = entry.getData();
			size += data.byteLength;
			if (size > MAX_PACKED_BYTES) throw new GitHubInstallError("too-large");
			archive.addFile(directory ? path.slice(directory.length + 1) : path, data);
		}
		return archive.toBuffer();
	}

	/** 只有源码的插件不能安装，留下显示名称和图标需要的文件就够了。 */
	packMetadata({ directory, manifest }: FoundPlugin): Buffer {
		const archive = new AdmZip();
		const icon = manifest.icon?.replace(/^\.\//u, "");
		for (const [path, entry] of this.filesIn(directory)) {
			const name = directory ? path.slice(directory.length + 1) : path;
			const wanted = name === "plugin.json" || name === icon || /^locales\/[^/]+\.json$/u.test(name);
			if (wanted && entry.header.size <= MAX_METADATA_BYTES) archive.addFile(name, entry.getData());
		}
		return archive.toBuffer();
	}

	private belongsToRootPlugin(plugin: FoundPlugin, directory: string): boolean {
		return (plugin.manifest.agent?.skillPaths ?? []).some((path) => {
			const root = posix.normalize(path).replace(/\/$/u, "");
			return root === "." || directory === root || isInside(directory, root);
		});
	}

	private directoriesOf(fileName: string, scope: string): string[] {
		return [...this.files.keys()].flatMap((path) => {
			if (posix.basename(path) !== fileName || !isInside(path, scope)) return [];
			const directory = posix.dirname(path);
			return [directory === "." ? "" : directory];
		});
	}

	private filesIn(directory: string): Array<[string, Entry]> {
		return [...this.files].filter(([path]) => isInside(path, directory)).sort(([a], [b]) => (a < b ? -1 : 1));
	}

	private hasResources(directory: string, manifest: PluginManifest): boolean {
		return listPluginManifestResources(manifest).every(({ path, kind }) => {
			const target = posix.join(directory, path);
			if (this.files.has(target)) return true;
			return kind === "file-or-directory" && [...this.files.keys()].some((file) => isInside(file, target));
		});
	}

	private readText(directory: string, fileName: string): string {
		const entry = this.files.get(posix.join(directory, fileName));
		if (!entry || entry.header.size > MAX_METADATA_BYTES) return "";
		return entry
			.getData()
			.toString("utf-8")
			.replace(/^\uFEFF/u, "");
	}

	private fingerprint(directory: string): string {
		const hash = createHash("sha256");
		for (const [path, entry] of this.filesIn(directory)) {
			hash.update(`${path.slice(directory.length)}\0${entry.header.crc}\0${entry.header.size}\n`);
		}
		return hash.digest("hex");
	}
}
