/** 用户粘贴的 GitHub 地址指向哪里：整个仓库、某个目录，或某一个 Release。 */
export interface GitHubAddress {
	owner: string;
	repo: string;
	/**
	 * `/tree/` 后面的各段。分支名可以带斜杠，光看地址分不清哪几段是分支、哪几段是目录，
	 * 由下载时逐个试出来。
	 */
	refPath?: string[];
	/** 已确定的分支、标签或提交；与 `directory` 一起由台账记录还原时使用。 */
	ref?: string;
	directory?: string;
	releaseTag?: string;
	/** 只看 Release 里的安装包，不下载仓库内容。 */
	releasesOnly?: boolean;
}

const OWNER_PATTERN = /^[a-z\d](?:[a-z\d-]{0,38})$/iu;
const REPO_PATTERN = /^[\w.-]{1,100}$/u;

export function parseGitHubAddress(input: string): GitHubAddress | null {
	const text = input
		.trim()
		.replace(/^git@github\.com:/iu, "https://github.com/")
		.replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//iu, "");
	// 换成别家网站的完整地址不能当成 owner/repo。
	if (!text || /^[a-z][a-z\d+.-]*:/iu.test(text)) return null;
	let segments: string[];
	try {
		segments = (text.split(/[?#]/u)[0] ?? "").split("/").filter(Boolean).map(decodeURIComponent);
	} catch {
		return null;
	}
	const [owner = "", rawRepo = "", kind, ...rest] = segments;
	const repo = rawRepo.replace(/\.git$/iu, "");
	if (!OWNER_PATTERN.test(owner) || !REPO_PATTERN.test(repo) || repo === "." || repo === "..") return null;
	if (rest.some((segment) => segment === ".." || segment === ".")) return null;

	if (kind === "tree" && rest.length > 0) return { owner, repo, refPath: rest };
	// 指向文件的链接按它所在的目录处理：常见的是直接复制了 plugin.json 或 SKILL.md 的地址。
	if (kind === "blob" && rest.length > 1) return { owner, repo, refPath: rest.slice(0, -1) };
	if (kind === "releases" && (rest[0] === "tag" || rest[0] === "download") && rest[1]) {
		// 标签可以带斜杠；download 链接的最后一段是文件名。
		const tag = rest[0] === "download" ? rest.slice(1, -1) : rest.slice(1);
		return tag.length > 0 ? { owner, repo, releaseTag: tag.join("/") } : { owner, repo };
	}
	return { owner, repo };
}

/** 由少到多地把前几段当成分支名；分支名极少超过四段。 */
export function refCandidates(address: GitHubAddress): Array<{ ref?: string; directory?: string }> {
	if (!address.refPath) {
		return [
			{
				...(address.ref ? { ref: address.ref } : {}),
				...(address.directory ? { directory: address.directory } : {}),
			},
		];
	}
	const { refPath } = address;
	return Array.from({ length: Math.min(4, refPath.length) }, (_, index) => {
		const directory = refPath.slice(index + 1).join("/");
		return { ref: refPath.slice(0, index + 1).join("/"), ...(directory ? { directory } : {}) };
	});
}
