import type { PluginPackagePreview } from "./plugins.js";

export type GitHubInstallErrorCode =
	| "invalid-address"
	| "not-found"
	| "rate-limited"
	| "too-large"
	| "blocked"
	| "conflict"
	| "expired"
	| "network";

interface GitHubCandidate {
	/** 在一次检测结果内唯一。 */
	key: string;
	/** 相对仓库根；仓库根或来自 Release 时缺省。 */
	directory?: string;
}

export interface GitHubPluginCandidate extends GitHubCandidate {
	/** `source-only`：仓库里只有源码，作者还没有提供安装包。 */
	status: "ready" | "source-only" | "blocked";
	/** 封禁原因，语言 → 文本。 */
	blockReason?: Record<string, string>;
	/** 来自哪个 Release。 */
	releaseTag?: string;
	/** `path` 指向暂存的安装包；`source-only` 时只用于显示名称。 */
	preview: PluginPackagePreview;
}

export interface GitHubSkillCandidate extends GitHubCandidate {
	/** `replace`：之前从同一个仓库装过；`conflict`：同名技能来自别处，不能覆盖。 */
	status: "ready" | "replace" | "conflict";
	name: string;
	title?: string;
	description: string;
	version?: string;
}

export interface GitHubInspection {
	id: string;
	/** `owner/repo` */
	repository: string;
	url: string;
	directory?: string;
	plugins: GitHubPluginCandidate[];
	skills: GitHubSkillCandidate[];
	/** 仓库是一个能力市场，可以添加为来源。 */
	marketplace: boolean;
	/** 访问次数用完，没能检查 Release，结果可能不全。 */
	releasesSkipped: boolean;
}

/** 台账键（`plugin:<id>` / `skill:<name>`）→ 可更新到的版本。 */
export type GitHubUpdates = Record<string, { version: string }>;
