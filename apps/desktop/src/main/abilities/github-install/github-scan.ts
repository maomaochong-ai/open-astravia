import { createHash } from "node:crypto";
import type { PluginManifest } from "@astravia-org/plugin-sdk/manifest";
import { ASTRAVIA_PLUGIN_PACKAGE_EXTENSION, readPluginManifestFromArchive } from "../../plugins/plugin-package.js";
import { compareAppVersions } from "../open-marketplace/marketplace-compatibility.js";
import { type GitHubAddress, refCandidates } from "./github-address.js";
import {
	type DownloadProgress,
	type GitHubClient,
	GitHubInstallError,
	type GitHubRelease,
	type GitHubReleaseAsset,
	type GitHubRepository,
} from "./github-client.js";
import { type FoundPlugin, type FoundSkill, RepositoryArchive } from "./repository-archive.js";

/** 一个仓库里的插件再多也有限；防止误贴的仓库触发成百次下载。 */
const MAX_PACKAGES = 20;

export interface ReleasePackage {
	manifest: PluginManifest;
	buffer: Buffer;
	sha256: string;
	tag: string;
}

export interface GitHubScan {
	repository: GitHubRepository;
	ref?: string;
	directory?: string;
	packages: ReleasePackage[];
	/** 只查某个 Release 时没有。 */
	archive?: RepositoryArchive;
	plugins: FoundPlugin[];
	skills: FoundSkill[];
	releasesSkipped: boolean;
}

export function sha256Of(buffer: Buffer): string {
	return createHash("sha256").update(buffer).digest("hex");
}

/** `foo-1.2.0.astraviapkg` 与 `foo-1.3.0.astraviapkg` 是同一个插件的两版，不必都下载。 */
function assetFamily(name: string): string {
	return name
		.slice(0, -ASTRAVIA_PLUGIN_PACKAGE_EXTENSION.length)
		.replace(/[-_.@]?v?\d+\.\d+.*$/u, "")
		.toLowerCase();
}

/**
 * 每个插件取最近一次发布的包。不能只看最新的 Release：一个仓库放多个插件时，
 * 单独发布其中一个，其他插件的包还在更早的 Release 里。
 */
export function latestPackageAssets(
	releases: readonly GitHubRelease[],
): Array<{ asset: GitHubReleaseAsset; tag: string }> {
	const latest = new Map<string, { asset: GitHubReleaseAsset; tag: string }>();
	for (const release of releases) {
		if (release.draft || release.prerelease) continue;
		for (const asset of release.assets) {
			if (!asset.name.toLowerCase().endsWith(ASTRAVIA_PLUGIN_PACKAGE_EXTENSION)) continue;
			const family = assetFamily(asset.name);
			if (!latest.has(family)) latest.set(family, { asset, tag: release.tag });
		}
	}
	return [...latest.values()].slice(0, MAX_PACKAGES);
}

export async function downloadPackages(
	client: GitHubClient,
	assets: ReadonlyArray<{ asset: GitHubReleaseAsset; tag: string }>,
	signal: AbortSignal,
): Promise<ReleasePackage[]> {
	const byId = new Map<string, ReleasePackage>();
	for (const { asset, tag } of assets) {
		let found: ReleasePackage;
		try {
			const buffer = await client.asset(asset, signal);
			const sha256 = sha256Of(buffer);
			if (asset.sha256 && asset.sha256 !== sha256) throw new GitHubInstallError("network");
			found = { manifest: readPluginManifestFromArchive(buffer), buffer, sha256, tag };
		} catch (error) {
			// 一个包坏了不影响同仓库的其他插件；网络断了则整次检测都不可信。
			if (signal.aborted || (error instanceof GitHubInstallError && error.code === "network")) throw error;
			continue;
		}
		const current = byId.get(found.manifest.id);
		if (!current || compareAppVersions(found.manifest.version, current.manifest.version) > 0)
			byId.set(found.manifest.id, found);
	}
	return [...byId.values()];
}

async function openArchive(
	client: GitHubClient,
	fullName: string,
	address: GitHubAddress,
	signal: AbortSignal,
	onProgress?: DownloadProgress,
): Promise<{ archive: RepositoryArchive; ref?: string; directory?: string }> {
	for (const { ref, directory } of refCandidates(address)) {
		const buffer = await client.archive(fullName, ref, signal, onProgress);
		if (!buffer) continue;
		const archive = new RepositoryArchive(buffer);
		if (!archive.hasDirectory(directory ?? "")) continue;
		return { archive, ...(ref ? { ref } : {}), ...(directory ? { directory } : {}) };
	}
	throw new GitHubInstallError("not-found");
}

/** 接口和公开页面都被限制时只读仓库内容，不让整次检测失败。 */
async function unlessRateLimited<T>(task: Promise<T>): Promise<T | undefined> {
	try {
		return await task;
	} catch (error) {
		if (error instanceof GitHubInstallError && error.code === "rate-limited") return undefined;
		throw error;
	}
}

/**
 * 看一个公开仓库里有哪些 Astravia 能装的东西。只看文件内容，不要求仓库带 topic，
 * 也不运行其中任何代码。
 */
export async function scanGitHub(
	client: GitHubClient,
	address: GitHubAddress,
	signal: AbortSignal,
	assertAllowed: (repository: GitHubRepository) => void,
	onProgress?: DownloadProgress,
): Promise<GitHubScan> {
	const known: GitHubRepository | undefined = await unlessRateLimited(
		client.repository(address.owner, address.repo, signal),
	);
	const repository = known ?? { fullName: `${address.owner}/${address.repo}` };
	assertAllowed(repository);

	if (address.releaseTag) {
		const release = await client.release(repository.fullName, address.releaseTag, signal);
		// 用户明确指定了这一版，预发布也照装。
		const packages = await downloadPackages(client, latestPackageAssets([{ ...release, prerelease: false }]), signal);
		return { repository, packages, plugins: [], skills: [], releasesSkipped: false };
	}

	if (address.releasesOnly) {
		const releases = await client.releases(repository.fullName, signal);
		const packages = await downloadPackages(client, latestPackageAssets(releases), signal);
		return { repository, packages, plugins: [], skills: [], releasesSkipped: false };
	}

	const opening = openArchive(client, repository.fullName, address, signal, onProgress).catch((error: unknown) => {
		if (error instanceof GitHubInstallError) return error;
		throw error;
	});
	const [releases, opened] = await Promise.all([
		known ? unlessRateLimited(client.releases(repository.fullName, signal)) : undefined,
		opening,
	]);
	const packages = await downloadPackages(client, latestPackageAssets(releases ?? []), signal);
	if (opened instanceof GitHubInstallError) {
		// 仓库太大下不动，但作者提供了安装包，照样能装。
		const usable = opened.code === "too-large" && packages.length > 0 && !address.refPath;
		if (!usable) throw opened;
		return { repository, packages, plugins: [], skills: [], releasesSkipped: false };
	}
	const { archive, ref, directory } = opened;
	const plugins = archive.findPlugins(directory);
	return {
		repository,
		...(ref ? { ref } : {}),
		...(directory ? { directory } : {}),
		// 指定了目录时，仓库里其他插件的安装包不算数。
		packages: directory
			? packages.filter(({ manifest }) => plugins.some((plugin) => plugin.manifest.id === manifest.id))
			: packages,
		archive,
		plugins,
		skills: archive.findSkills(plugins, directory),
		releasesSkipped: releases === undefined,
	};
}
