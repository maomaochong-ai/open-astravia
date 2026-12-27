import type { SkillPresentation, SkillPresentationSurface, SkillVisibility } from "@astravia-org/capability-sdk";

export type { SkillPresentation, SkillPresentationSurface, SkillVisibility };

export type SkillProvenance =
	| { kind: "native"; scope: string }
	| { kind: "provided"; providerType: "plugin" | "sdk" | "runtime"; providerId: string }
	| { kind: "builtin"; providerId: string };

export interface SkillInfo {
	name: string;
	alias?: string;
	description: string;
	source: string;
	/** 结构化来源；缺失时按旧 source 兼容推断。 */
	provenance?: SkillProvenance;
	/** 提供方声明的产品展示策略；不影响运行时加载与调用。 */
	presentation?: SkillPresentation;
	/** 插件贡献的 skill 来源插件 ID；其它来源未定义。 */
	sourcePluginId?: string;
	type: "skill";
	/**
	 * 已解析的本地展示图标（若有）：Skill 自身声明优先，其次继承 Provider；
	 * 市场与内置映射仅在本字段缺失时补齐。
	 */
	icon?: string;
	/** 蜂巢技能的色板序号（0–15）；普通技能缺省。 */
	swarmColor?: number;
	/** 只能显式调用（蜂巢技能强制）。 */
	disableModelInvocation?: boolean;
}

export interface MarketSkillMeta {
	name: string;
	description: string;
	type: "skill";
	version: string;
	author: string;
	tags: string[];
}

export interface InstalledMarketSkill {
	name: string;
	version: string;
	installedAt: string;
	source: "market";
	enabled: boolean;
	type?: "skill";
	alias?: string;
	marketDescription?: string;
}

export interface InstalledCustomSkill {
	name: string;
	version: string;
	installedAt: string;
	source: "custom";
	enabled: boolean;
	/** 由 SKILL.md 的 `metadata.type` 决定；缺省按 skill。 */
	type: "skill";
	alias?: string;
	description: string;
}

export type InstalledSkill = InstalledMarketSkill | InstalledCustomSkill;

export interface SkillMarketInstallResult {
	name: string;
	type: "skill";
	version: string;
	updated: boolean;
}

/** 一个蜂巢技能（带 `astravia-swarm` 标记的 SKILL.md）的完整内容。 */
export interface SwarmSkillDocument {
	name: string;
	/** 展示名（frontmatter alias），缺省用 name。 */
	displayName?: string;
	description: string;
	/** 色板序号 0–15。 */
	color: number;
	/** SKILL.md 正文（不含 frontmatter）。 */
	body: string;
	/** SKILL.md 原始内容。 */
	content: string;
	/** 随 App 分发的内置技能（只读，可复制为自己的）。 */
	builtin: boolean;
}

export interface SwarmSkillDraft {
	name: string;
	description: string;
	color?: number;
	body: string;
}

export interface SwarmSkillPatch {
	description?: string;
	color?: number;
	body?: string;
}

export interface DesktopSkillsApi {
	/**
	 * 列出可调用资源；旧清单里遗留的 scene 条目不再返回。
	 * @param cwd 当前会话/项目 cwd，用于发现项目级 `<cwd>/.agents/skills` 与 `<cwd>/.astravia/skills`；省略则仅列全局来源。
	 */
	list(cwd?: string): Promise<SkillInfo[]>;
	installFromMarket(
		name: string,
		archiveBuffer: ArrayBuffer,
		type: "skill",
		/** sha256：市场归档包摘要，安装前校验；存量技能无摘要时省略，跳过校验 */
		meta?: { alias?: string; marketDescription?: string; version?: string; sha256?: string },
	): Promise<void>;
	/**
	 * 按市场 slug 下载并安装能力（skill）。主进程鉴权/匿名下载，不经过 renderer token。
	 * 供 App Action 与官方插件使用。
	 */
	installFromMarketSlug(type: "skill", slug: string): Promise<SkillMarketInstallResult>;
	importCustom(archiveBuffer: ArrayBuffer): Promise<{ name: string; type: "skill" }>;
	uninstall(name: string, type: "skill"): Promise<void>;
	toggle(name: string): Promise<void>;
	getMarketManifest(): Promise<Record<string, InstalledSkill>>;
	getSkillMdPath(name: string, type: "skill"): Promise<string>;
	/** 读取蜂巢技能文档；不存在或不是蜂巢技能时返回 null。 */
	readSwarm(name: string): Promise<SwarmSkillDocument | null>;
	createSwarm(draft: SwarmSkillDraft): Promise<SwarmSkillDocument>;
	updateSwarm(name: string, patch: SwarmSkillPatch): Promise<SwarmSkillDocument>;
	/** 把用户自己的普通技能转为蜂巢技能（加标记与显式调用限制）。 */
	convertToSwarm(name: string): Promise<SwarmSkillDocument>;
	/** 把蜂巢技能转回普通技能（去标记）。 */
	convertToRegular(name: string): Promise<void>;
	deleteSwarm(name: string): Promise<{ name: string; description: string }>;
}
