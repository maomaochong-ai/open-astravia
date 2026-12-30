import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type {
	AbilityInstallMetadata,
	AbilityLedger,
	GitHubRepositoryOrigin,
	MarketplaceBlockEntry,
	MarketplaceBlockedRepository,
} from "../../../preload/api-types/abilities.js";
import type {
	GitHubInspection,
	GitHubPluginCandidate,
	GitHubSkillCandidate,
	GitHubUpdates,
} from "../../../preload/api-types/github-install.js";
import type { PluginInstallOptions, PluginPackagePreview } from "../../../preload/api-types/plugins.js";
import { ASTRAVIA_PLUGIN_PACKAGE_EXTENSION } from "../../plugins/plugin-package.js";
import { compareAppVersions } from "../open-marketplace/marketplace-compatibility.js";
import { type GitHubAddress, parseGitHubAddress } from "./github-address.js";
import { type DownloadProgress, GitHubClient, GitHubInstallError, type GitHubRepository } from "./github-client.js";
import { downloadPackages, type GitHubScan, latestPackageAssets, scanGitHub, sha256Of } from "./github-scan.js";
import { type FoundPlugin, RepositoryArchive } from "./repository-archive.js";

const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

export interface CommunityBlocks {
	plugins: readonly MarketplaceBlockEntry[];
	repositories: readonly MarketplaceBlockedRepository[];
}

export interface GitHubInstallDependencies {
	client?: GitHubClient;
	/** 暂存安装包的目录，由本服务独占。 */
	stagingDir: string;
	previewPlugin(path: string): Promise<PluginPackagePreview>;
	installPlugin(path: string, options: PluginInstallOptions): Promise<{ id: string; activeVersion: string }>;
	importSkill(
		archive: Buffer,
		options: { replace: boolean; origin: GitHubRepositoryOrigin },
	): Promise<{ name: string; version: string }>;
	hasSkill(name: string): boolean;
	readLedger(): AbilityLedger;
	recordInstall(type: "plugin", name: string, version: string, metadata: AbilityInstallMetadata): void;
	communityBlocks(): Promise<CommunityBlocks>;
	now?: () => number;
}

interface StagedCandidate {
	type: "plugin" | "skill";
	name: string;
	path: string;
	sha256: string;
	origin: GitHubRepositoryOrigin;
	installable: boolean;
	replace: boolean;
}

interface Session {
	controller: AbortController;
	dir: string;
	candidates: Map<string, StagedCandidate>;
}

type OriginEntry = {
	key: string;
	type: "plugin" | "skill";
	name: string;
	version: string;
	origin: GitHubRepositoryOrigin;
};

function sameRepository(origin: GitHubRepositoryOrigin, repository: GitHubRepository): boolean {
	if (origin.repositoryId !== undefined && repository.id !== undefined) return origin.repositoryId === repository.id;
	return origin.repository.toLowerCase() === repository.fullName.toLowerCase();
}

export function findRepositoryBlock(
	blocks: readonly MarketplaceBlockedRepository[],
	repository: GitHubRepository,
): MarketplaceBlockedRepository | undefined {
	return blocks.find(
		(entry) =>
			(repository.id !== undefined && entry.id === repository.id) ||
			entry.repository.toLowerCase() === repository.fullName.toLowerCase(),
	);
}

/** 从 GitHub 仓库检测、安装和更新能力。用户确认之前，内容只存在于自己的暂存目录里。 */
export class GitHubInstallService {
	private readonly client: GitHubClient;
	private readonly now: () => number;
	private readonly sessions = new Map<string, Session>();
	private updates: GitHubUpdates = {};
	private checkedAt = Number.NEGATIVE_INFINITY;
	private checking?: Promise<GitHubUpdates>;

	constructor(private readonly dependencies: GitHubInstallDependencies) {
		this.client = dependencies.client ?? new GitHubClient();
		this.now = dependencies.now ?? Date.now;
	}

	async inspect(id: string, input: string, onProgress?: DownloadProgress): Promise<GitHubInspection> {
		const address = parseGitHubAddress(input);
		if (!address) throw new GitHubInstallError("invalid-address");
		await this.dispose(id);
		const session: Session = {
			controller: new AbortController(),
			dir: join(this.dependencies.stagingDir, randomUUID()),
			candidates: new Map(),
		};
		this.sessions.set(id, session);
		try {
			const blocks = await this.dependencies.communityBlocks();
			const scan = await this.scan(address, session.controller.signal, blocks, onProgress);
			await mkdir(session.dir, { recursive: true });
			const inspection: GitHubInspection = {
				id,
				repository: scan.repository.fullName,
				url: `https://github.com/${scan.repository.fullName}`,
				...(scan.directory ? { directory: scan.directory } : {}),
				plugins: await this.stagePlugins(session, scan, blocks),
				skills: await this.stageSkills(session, scan),
				marketplace: !scan.directory && (scan.archive?.isMarketplace() ?? false),
				releasesSkipped: scan.releasesSkipped,
			};
			if (session.controller.signal.aborted) throw new GitHubInstallError("expired");
			return inspection;
		} catch (error) {
			await rm(session.dir, { recursive: true, force: true });
			if (this.sessions.get(id) === session) this.sessions.delete(id);
			throw error;
		}
	}

	/** 取消进行中的检测，或丢弃已暂存的安装包。 */
	async dispose(id: string): Promise<void> {
		const session = this.sessions.get(id);
		if (!session) return;
		this.sessions.delete(id);
		session.controller.abort();
		await rm(session.dir, { recursive: true, force: true });
	}

	async install(id: string, key: string): Promise<{ name: string; version: string }> {
		const candidate = this.sessions.get(id)?.candidates.get(key);
		if (!candidate) throw new GitHubInstallError("expired");
		return this.installCandidate(candidate);
	}

	/**
	 * 从 GitHub 装的能力有没有新版本。仓库没有新提交、没有新的安装包时不下载内容；
	 * 查不到的仓库沿用上次的结果。
	 */
	async checkUpdates(force: boolean): Promise<GitHubUpdates> {
		if (this.checking) return this.checking;
		if (!force && this.now() - this.checkedAt < UPDATE_CHECK_INTERVAL_MS) return this.currentUpdates();
		this.checking = this.runUpdateCheck().finally(() => {
			this.checking = undefined;
		});
		return this.checking;
	}

	async installUpdate(type: "plugin" | "skill", name: string): Promise<{ name: string; version: string }> {
		const entry = this.installedEntries().find((item) => item.type === type && item.name === name);
		if (!entry) throw new GitHubInstallError("not-found");
		const id = `update:${entry.key}`;
		const { origin } = entry;
		const [owner = "", repo = ""] = origin.repository.split("/");
		const session: Session = {
			controller: new AbortController(),
			dir: join(this.dependencies.stagingDir, randomUUID()),
			candidates: new Map(),
		};
		await this.dispose(id);
		this.sessions.set(id, session);
		try {
			const blocks = await this.dependencies.communityBlocks();
			const address: GitHubAddress = {
				owner,
				repo,
				...(origin.releaseTag ? { releasesOnly: true } : {}),
				...(origin.ref ? { ref: origin.ref } : {}),
				...(origin.directory ? { directory: origin.directory } : {}),
			};
			const scan = await this.scan(address, session.controller.signal, blocks);
			await mkdir(session.dir, { recursive: true });
			if (type === "plugin") await this.stagePlugins(session, scan, blocks);
			else await this.stageSkills(session, scan);
			const candidate = session.candidates.get(entry.key);
			if (!candidate) throw new GitHubInstallError("not-found");
			const result = await this.installCandidate(candidate);
			delete this.updates[entry.key];
			return result;
		} finally {
			await this.dispose(id);
		}
	}

	private scan(
		address: GitHubAddress,
		signal: AbortSignal,
		blocks: CommunityBlocks,
		onProgress?: DownloadProgress,
	): Promise<GitHubScan> {
		const assertAllowed = (repository: GitHubRepository): void => {
			if (findRepositoryBlock(blocks.repositories, repository)) throw new GitHubInstallError("blocked");
		};
		return scanGitHub(this.client, address, signal, assertAllowed, onProgress);
	}

	private async installCandidate(candidate: StagedCandidate): Promise<{ name: string; version: string }> {
		if (!candidate.installable) throw new GitHubInstallError("conflict");
		if (candidate.type === "skill") {
			const archive = await readFile(candidate.path);
			if (sha256Of(archive) !== candidate.sha256) throw new GitHubInstallError("expired");
			return this.dependencies.importSkill(archive, { replace: candidate.replace, origin: candidate.origin });
		}
		const installed = await this.dependencies.installPlugin(candidate.path, {
			source: "remote",
			expectedId: candidate.name,
			expectedSha256: candidate.sha256,
		});
		this.dependencies.recordInstall("plugin", installed.id, installed.activeVersion, { origin: candidate.origin });
		return { name: installed.id, version: installed.activeVersion };
	}

	private async stagePlugins(
		session: Session,
		scan: GitHubScan,
		blocks: CommunityBlocks,
	): Promise<GitHubPluginCandidate[]> {
		const fromReleases = scan.packages.map((item) => ({
			buffer: item.buffer,
			complete: true,
			releaseTag: item.tag,
			directory: undefined as string | undefined,
		}));
		const released = new Set(scan.packages.map((item) => item.manifest.id));
		const { archive } = scan;
		const fromRepository = archive
			? scan.plugins
					.filter((plugin) => !released.has(plugin.manifest.id))
					.map((plugin) => ({
						buffer: plugin.complete ? archive.pack(plugin.directory) : archive.packMetadata(plugin),
						complete: plugin.complete,
						releaseTag: undefined as string | undefined,
						directory: plugin.directory || undefined,
					}))
			: [];
		const candidates: GitHubPluginCandidate[] = [];
		for (const [index, item] of [...fromReleases, ...fromRepository].entries()) {
			const path = join(session.dir, `plugin-${index}${ASTRAVIA_PLUGIN_PACKAGE_EXTENSION}`);
			await writeFile(path, item.buffer);
			const preview = await this.dependencies.previewPlugin(path);
			const key = `plugin:${preview.id}`;
			const block = blocks.plugins.find(
				(entry) => entry.slug === preview.id && (!entry.versions || entry.versions.includes(preview.version)),
			);
			const status = block ? "blocked" : item.complete ? "ready" : "source-only";
			session.candidates.set(key, {
				type: "plugin",
				name: preview.id,
				path,
				sha256: preview.sha256,
				installable: status === "ready",
				replace: false,
				origin: this.originOf(scan, {
					directory: item.directory,
					releaseTag: item.releaseTag,
					fingerprint: preview.sha256,
				}),
			});
			candidates.push({
				key,
				status,
				...(block?.reason ? { blockReason: block.reason } : {}),
				...(item.directory ? { directory: item.directory } : {}),
				...(item.releaseTag ? { releaseTag: item.releaseTag } : {}),
				preview,
			});
		}
		// 能装的排在前面。
		return candidates.sort((a, b) => Number(b.status === "ready") - Number(a.status === "ready"));
	}

	private async stageSkills(session: Session, scan: GitHubScan): Promise<GitHubSkillCandidate[]> {
		const { archive } = scan;
		if (!archive) return [];
		const ledger = this.dependencies.readLedger();
		const candidates: GitHubSkillCandidate[] = [];
		for (const [index, skill] of scan.skills.entries()) {
			const key = `skill:${skill.name}`;
			const installedOrigin = ledger[key]?.origin;
			const status = !this.dependencies.hasSkill(skill.name)
				? "ready"
				: installedOrigin?.kind === "github-repository" && sameRepository(installedOrigin, scan.repository)
					? "replace"
					: "conflict";
			if (status !== "conflict") {
				const path = join(session.dir, `skill-${index}.zip`);
				const buffer = archive.pack(skill.directory);
				await writeFile(path, buffer);
				session.candidates.set(key, {
					type: "skill",
					name: skill.name,
					path,
					sha256: sha256Of(buffer),
					installable: true,
					replace: status === "replace",
					origin: this.originOf(scan, { directory: skill.directory || undefined, fingerprint: skill.fingerprint }),
				});
			}
			candidates.push({
				key,
				status,
				name: skill.name,
				...(skill.title ? { title: skill.title } : {}),
				description: skill.description,
				...(skill.version ? { version: skill.version } : {}),
				...(skill.directory ? { directory: skill.directory } : {}),
			});
		}
		return candidates;
	}

	private originOf(
		scan: GitHubScan,
		content: { directory?: string; releaseTag?: string; fingerprint: string },
	): GitHubRepositoryOrigin {
		return {
			kind: "github-repository",
			repository: scan.repository.fullName,
			...(scan.repository.id === undefined ? {} : { repositoryId: scan.repository.id }),
			...(content.releaseTag
				? { releaseTag: content.releaseTag }
				: {
						...(scan.ref ? { ref: scan.ref } : {}),
						...(content.directory ? { directory: content.directory } : {}),
						...(scan.archive?.commit ? { commit: scan.archive.commit } : {}),
					}),
			fingerprint: content.fingerprint,
		};
	}

	private installedEntries(): OriginEntry[] {
		return Object.entries(this.dependencies.readLedger()).flatMap(([key, entry]) => {
			const [type, name] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
			if ((type !== "plugin" && type !== "skill") || entry.origin?.kind !== "github-repository") return [];
			return [{ key, type, name, version: entry.version, origin: entry.origin }];
		});
	}

	/** 上次检查之后卸载或换了来源的，不再提示。 */
	private currentUpdates(): GitHubUpdates {
		const installed = new Map(this.installedEntries().map((entry) => [entry.key, entry]));
		return Object.fromEntries(Object.entries(this.updates).filter(([key]) => installed.has(key)));
	}

	private async runUpdateCheck(): Promise<GitHubUpdates> {
		const groups = new Map<string, OriginEntry[]>();
		for (const entry of this.installedEntries()) {
			const { repository, releaseTag, ref } = entry.origin;
			const group = `${repository}\0${releaseTag ? "release" : `ref:${ref ?? ""}`}`;
			groups.set(group, [...(groups.get(group) ?? []), entry]);
		}
		for (const entries of groups.values()) {
			try {
				const signal = new AbortController().signal;
				const found = entries[0]?.origin.releaseTag
					? await this.releaseUpdates(entries, signal)
					: await this.repositoryUpdates(entries, signal);
				for (const { key } of entries) {
					const version = found.get(key);
					if (version === undefined) delete this.updates[key];
					else this.updates[key] = { version };
				}
			} catch (error) {
				if (!(error instanceof GitHubInstallError)) throw error;
				// 次数用完后继续问其他仓库也只会失败。
				if (error.code === "rate-limited") break;
			}
		}
		this.checkedAt = this.now();
		return this.currentUpdates();
	}

	private async releaseUpdates(entries: OriginEntry[], signal: AbortSignal): Promise<Map<string, string>> {
		const repository = entries[0]?.origin.repository ?? "";
		const installed = new Set(entries.map((entry) => entry.origin.fingerprint));
		const assets = latestPackageAssets(await this.client.releases(repository, signal)).filter(
			({ asset }) => !asset.sha256 || !installed.has(asset.sha256),
		);
		// 名字里通常带插件标识；对不上名字时仍然要下载来看。
		const packages = await downloadPackages(this.client, assets, signal);
		return newerPlugins(
			entries,
			packages.map(({ manifest }) => manifest),
		);
	}

	private async repositoryUpdates(entries: OriginEntry[], signal: AbortSignal): Promise<Map<string, string>> {
		const { repository = "", ref } = entries[0]?.origin ?? {};
		const commit = await this.client.latestCommit(repository, ref, signal);
		if (!commit || entries.every((entry) => entry.origin.commit === commit)) return new Map();
		const buffer = await this.client.archive(repository, ref, signal);
		if (!buffer) return new Map();
		const archive = new RepositoryArchive(buffer);
		const found = new Map<string, string>();
		for (const entry of entries) {
			const scope = entry.origin.directory;
			if (entry.type === "plugin") {
				const plugins = archive.findPlugins(scope).filter((plugin: FoundPlugin) => plugin.complete);
				for (const [key, version] of newerPlugins(
					[entry],
					plugins.map((plugin) => plugin.manifest),
				))
					found.set(key, version);
				continue;
			}
			const skill = archive.findSkills([], scope).find((item) => item.name === entry.name);
			if (skill && skill.fingerprint !== entry.origin.fingerprint)
				found.set(entry.key, skill.version ?? archive.commit?.slice(0, 7) ?? entry.version);
		}
		return found;
	}
}

function newerPlugins(
	entries: readonly OriginEntry[],
	manifests: ReadonlyArray<{ id: string; version: string }>,
): Map<string, string> {
	const found = new Map<string, string>();
	for (const entry of entries) {
		const manifest = manifests.find((item) => item.id === entry.name);
		if (manifest && compareAppVersions(manifest.version, entry.version) > 0) found.set(entry.key, manifest.version);
	}
	return found;
}
