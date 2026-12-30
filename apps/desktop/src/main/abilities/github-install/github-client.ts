import type { GitHubInstallErrorCode } from "../../../preload/api-types/github-install.js";

const API_ROOT = "https://api.github.com";
const REQUEST_TIMEOUT_MS = 20_000;
/** 下载按「停顿」判超时：大仓库在慢网络下要传很久，只要还有数据就继续等。 */
const STALL_TIMEOUT_MS = 30_000;
const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;
const MAX_PACKAGE_BYTES = 50 * 1024 * 1024;

export class GitHubInstallError extends Error {
	constructor(readonly code: GitHubInstallErrorCode) {
		// IPC 只传得过去 message，界面按这个前缀取本地化文案。
		super(`github-install:${code}`);
	}
}

export interface GitHubRepository {
	/** 从公开页面读取、又没有任何 Release 时取不到。 */
	id?: number;
	fullName: string;
}

export interface GitHubReleaseAsset {
	name: string;
	url: string;
	size: number;
	/** 旧 Release 没有。 */
	sha256?: string;
}

export interface GitHubRelease {
	tag: string;
	draft: boolean;
	prerelease: boolean;
	assets: GitHubReleaseAsset[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseRelease(value: unknown): GitHubRelease[] {
	if (!isRecord(value) || typeof value.tag_name !== "string" || !Array.isArray(value.assets)) return [];
	return [
		{
			tag: value.tag_name,
			draft: value.draft === true,
			prerelease: value.prerelease === true,
			assets: value.assets.flatMap((asset: unknown) => {
				if (!isRecord(asset) || typeof asset.name !== "string" || typeof asset.browser_download_url !== "string")
					return [];
				const digest = typeof asset.digest === "string" ? /^sha256:([a-f\d]{64})$/iu.exec(asset.digest) : null;
				return [
					{
						name: asset.name,
						url: asset.browser_download_url,
						size: typeof asset.size === "number" ? asset.size : 0,
						...(digest?.[1] ? { sha256: digest[1].toLowerCase() } : {}),
					},
				];
			}),
		},
	];
}

function assertGitHubHost(value: string): void {
	const { protocol, hostname } = new URL(value);
	if (protocol !== "https:" || !(hostname === "github.com" || hostname.endsWith(".githubusercontent.com")))
		throw new GitHubInstallError("network");
}

export type DownloadProgress = (receivedBytes: number) => void;

const PRERELEASE_TAG = /\d+\.\d+\.\d+-[a-z]/iu;

function decodePath(value: string): string {
	try {
		return decodeURIComponent(value);
	} catch {
		return value;
	}
}

/**
 * 只读取公开仓库，不带任何凭据。匿名接口每小时只有 60 次，还按出口 IP 共用，
 * 用完时改读同样内容的公开页面。
 */
export class GitHubClient {
	constructor(private readonly fetcher: typeof fetch = fetch) {}

	async repository(owner: string, repo: string, signal: AbortSignal): Promise<GitHubRepository> {
		return this.orFromPages(
			async () => {
				const value = await this.api(`/repos/${owner}/${repo}`, signal);
				if (!isRecord(value) || typeof value.id !== "number" || typeof value.full_name !== "string")
					throw new GitHubInstallError("network");
				return { id: value.id, fullName: value.full_name };
			},
			async () => {
				const feed = await this.page(`${owner}/${repo}/releases.atom`, signal);
				const id = /:Repository\/(\d+)\//u.exec(feed)?.[1];
				return { ...(id ? { id: Number(id) } : {}), fullName: `${owner}/${repo}` };
			},
		);
	}

	async releases(fullName: string, signal: AbortSignal): Promise<GitHubRelease[]> {
		return this.orFromPages(
			async () => {
				const value = await this.api(`/repos/${fullName}/releases?per_page=50`, signal);
				return Array.isArray(value) ? value.flatMap(parseRelease) : [];
			},
			async () => {
				const feed = await this.page(`${fullName}/releases.atom`, signal);
				const tags = [...feed.matchAll(/href="https:\/\/github\.com\/[^"]+\/releases\/tag\/([^"]+)"/gu)];
				return Promise.all(
					tags.map((match) => this.releaseFromPages(fullName, decodePath(match[1] ?? ""), signal)),
				);
			},
		);
	}

	async release(fullName: string, tag: string, signal: AbortSignal): Promise<GitHubRelease> {
		return this.orFromPages(
			async () => {
				const path = `/repos/${fullName}/releases/tags/${encodeURIComponent(tag)}`;
				const [release] = parseRelease(await this.api(path, signal));
				if (!release) throw new GitHubInstallError("not-found");
				return release;
			},
			() => this.releaseFromPages(fullName, tag, signal),
		);
	}

	/** 走 git 协议读取，不占接口次数。版本不存在时返回 `undefined`。 */
	async latestCommit(fullName: string, ref: string | undefined, signal: AbortSignal): Promise<string | undefined> {
		if (ref && /^[a-f\d]{40}$/iu.test(ref)) return ref;
		const refs = await this.page(`${fullName}.git/info/refs?service=git-upload-pack`, signal);
		const names = ref ? [`refs/heads/${ref}`, `refs/tags/${ref}`] : ["HEAD"];
		for (const name of names) {
			for (const line of refs.split("\n")) {
				const match = /([a-f\d]{40}) ([^\0\s]+)/u.exec(line);
				if (match?.[2] === name) return match[1];
			}
		}
		return undefined;
	}

	/** 仓库在某个版本上的完整内容；版本不存在时返回 `null`。 */
	async archive(
		fullName: string,
		ref: string | undefined,
		signal: AbortSignal,
		onProgress?: DownloadProgress,
	): Promise<Buffer | null> {
		const path = (ref ?? "HEAD").split("/").map(encodeURIComponent).join("/");
		return this.download(
			`https://codeload.github.com/${fullName}/zip/${path}`,
			MAX_ARCHIVE_BYTES,
			signal,
			onProgress,
		);
	}

	async asset(asset: GitHubReleaseAsset, signal: AbortSignal): Promise<Buffer> {
		assertGitHubHost(asset.url);
		if (asset.size > MAX_PACKAGE_BYTES) throw new GitHubInstallError("too-large");
		const buffer = await this.download(asset.url, MAX_PACKAGE_BYTES, signal);
		if (!buffer) throw new GitHubInstallError("not-found");
		return buffer;
	}

	private async orFromPages<T>(fromApi: () => Promise<T>, fromPages: () => Promise<T>): Promise<T> {
		try {
			return await fromApi();
		} catch (error) {
			if (!(error instanceof GitHubInstallError) || error.code !== "rate-limited") throw error;
			return fromPages();
		}
	}

	private async releaseFromPages(fullName: string, tag: string, signal: AbortSignal): Promise<GitHubRelease> {
		const html = await this.page(`${fullName}/releases/expanded_assets/${encodeURIComponent(tag)}`, signal);
		// 每个文件是一个列表项，链接在前，校验值在后。
		const assets = html.split("<li").flatMap((item) => {
			const path = /href="(\/[^"]+\/releases\/download\/[^"]+)"/u.exec(item)?.[1];
			if (!path) return [];
			const sha256 = /sha256:([a-f\d]{64})/iu.exec(item)?.[1]?.toLowerCase();
			return [
				{
					name: decodePath(path.slice(path.lastIndexOf("/") + 1)),
					url: `https://github.com${path.replaceAll("&amp;", "&")}`,
					size: 0,
					...(sha256 ? { sha256 } : {}),
				},
			];
		});
		// 页面片段里没有预发布标记，只能看标签写法。
		return { tag, draft: false, prerelease: PRERELEASE_TAG.test(tag), assets };
	}

	private async page(path: string, signal: AbortSignal): Promise<string> {
		const response = await this.request(
			`https://github.com/${path}`,
			{},
			AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
			signal,
		);
		// git 协议对不存在或私有的仓库返回 401。
		if (response.status === 404 || response.status === 401) throw new GitHubInstallError("not-found");
		if (response.status === 429) throw new GitHubInstallError("rate-limited");
		if (!response.ok) throw new GitHubInstallError("network");
		return response.text().catch(() => {
			throw new GitHubInstallError("network");
		});
	}

	private async api(path: string, signal: AbortSignal): Promise<unknown> {
		const response = await this.request(
			`${API_ROOT}${path}`,
			{ Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
			AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
			signal,
		);
		if (response.status === 404) throw new GitHubInstallError("not-found");
		// 匿名调用每小时 60 次；用完返回 403 或 429。
		if (response.status === 403 || response.status === 429) throw new GitHubInstallError("rate-limited");
		if (!response.ok) throw new GitHubInstallError("network");
		return response.json().catch(() => {
			throw new GitHubInstallError("network");
		});
	}

	private async download(
		url: string,
		maxBytes: number,
		signal: AbortSignal,
		onProgress?: DownloadProgress,
	): Promise<Buffer | null> {
		const stalled = new AbortController();
		let timer = setTimeout(() => stalled.abort(), STALL_TIMEOUT_MS);
		try {
			const response = await this.request(url, {}, AbortSignal.any([signal, stalled.signal]), signal);
			if (response.status === 404) return null;
			if (response.status === 429) throw new GitHubInstallError("rate-limited");
			if (!response.ok || !response.body) throw new GitHubInstallError("network");
			if (Number(response.headers.get("content-length")) > maxBytes) throw new GitHubInstallError("too-large");
			const chunks: Uint8Array[] = [];
			let size = 0;
			const reader = response.body.getReader();
			try {
				for (;;) {
					const { done, value } = await reader.read();
					if (done) break;
					size += value.byteLength;
					if (size > maxBytes) throw new GitHubInstallError("too-large");
					chunks.push(value);
					onProgress?.(size);
					clearTimeout(timer);
					timer = setTimeout(() => stalled.abort(), STALL_TIMEOUT_MS);
				}
			} finally {
				await reader.cancel().catch(() => undefined);
			}
			return Buffer.concat(chunks, size);
		} catch (error) {
			if (error instanceof GitHubInstallError || signal.aborted) throw error;
			throw new GitHubInstallError("network");
		} finally {
			clearTimeout(timer);
		}
	}

	private async request(
		url: string,
		headers: Record<string, string>,
		signal: AbortSignal,
		cancelled: AbortSignal,
	): Promise<Response> {
		try {
			return await this.fetcher(url, {
				headers: { "User-Agent": "Astravia-Desktop", ...headers },
				redirect: "follow",
				signal,
			});
		} catch (error) {
			if (cancelled.aborted) throw error;
			throw new GitHubInstallError("network");
		}
	}
}
