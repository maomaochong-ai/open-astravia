/**
 * 能力（Ability）统一模型。
 * 五种 type 共用一套卡片与详情呈现；物理安装仍分三轨，MCP 的可选受管运行时也是其轨道内部实现。
 */
import type {
	AbilityBlock,
	AddMarketplaceSourceInput,
	GitHubMarketplaceOrigin,
	GitHubRepositoryOrigin,
	InstalledPlugin,
	MarketplaceSource,
	MarketplaceTrust,
	OpenMarketplaceCatalog,
	OpenMarketplaceMcpRuntimeProgress,
	PluginPermission,
	SkillProvenance,
	UpdateMarketplaceSourceInput,
} from "@preload/api";
import type { AbilityDetail, AbilityMember, AbilityType, MarketAbility } from "@shared/lib/api";
import type { McpSettingsModel } from "../settings/components/useMcpSettingsModel";
import type { BuiltinMcpPreset } from "../settings/mcp/builtin-mcp-presets";
import type { AbilityBatchUpdateModel } from "./hooks/useAbilityBatchUpdate";

/**
 * 能力市场分区：
 * - "discover" / "public"：公开能力（市场条目 + Astravia 内置能力）
 * - "mine" / "personal"：个人能力（通用 skill + 手动安装的能力）
 */
export type AbilityScope = "discover" | "mine" | "public" | "personal";
export type AbilityCatalogSource =
	| { kind: "builtin"; id: "builtin" }
	| { kind: "local"; id: "local" }
	| { kind: "server"; id: "server" }
	| { kind: "github"; id: string; name: string; repository: string; community?: boolean };

/** 社区索引里一个条目的可信标记；只用于展示。 */
export type CommunityTrust = MarketplaceTrust | "unreviewed";

/** 来源筛选：全部 / 市场条目 / 社区收录 / 随 App 分发的内置能力。只在「公开」分区生效。 */
export type AbilityProvenanceFilter = "all" | "market" | "community" | "builtin";

/** 能力列表的筛选条件；`types` 为空表示不限类型。 */
export interface AbilityFilter {
	types: AbilityType[];
	provenance: AbilityProvenanceFilter;
}

export const EMPTY_ABILITY_FILTER: AbilityFilter = { types: [], provenance: "all" };

/** 分组 key：无分类的条目，以及当前只有一项的分类，都归到这一组。 */
export const ABILITY_CATEGORY_OTHER = "__other__";

/**
 * 分组 key：内置 MCP 连接器预设（Notion/Figma/GitHub…）。
 * 客户端合成、没有服务端分类，展示名走 i18n（`abilities:group.connectors`）而非 `categoryI18n`。
 */
export const ABILITY_CATEGORY_CONNECTORS = "__connectors__";

/**
 * 分组 key：随 App 分发的内置能力（`isBuiltin`：skill-presets、通用 Agent、系统插件）。
 * 与用户自己安装的能力（市场 / `~/.agents/skills`）分开成组，展示名走
 * `abilities:group.astraviaBuiltin`。
 */
export const ABILITY_CATEGORY_ASTRAVIA_BUILTIN = "__astravia_builtin__";

/** 分组 key：别人发布、由社区索引收录的插件，不与官方插件的分类混排。 */
export const ABILITY_GROUP_COMMUNITY = "__community__";

/** 蜂巢技能分组 key：带 `astravia-swarm` 标记的技能单独成组，排在最前。 */
export const ABILITY_GROUP_SWARM_SKILLS = "__swarm_skills__";

/** 「个人」分区的分组 key，按来路而非市场分类划分；规则见 `groupPersonalAbilities`。 */
export const ABILITY_GROUP_PERSONAL_SKILLS = "__personal_skills__";
export const ABILITY_GROUP_PERSONAL_TOOLS = "__personal_tools__";
export const ABILITY_GROUP_UNIVERSAL_SKILLS = "__universal_skills__";

/** 用户触发的能力操作阶段；用于让列表与详情说明当前正在发生什么。 */
export type AbilityOperation =
	| "checkingSource"
	| "refreshing"
	| "installing"
	| "updating"
	| "applyingUpdate"
	| "removing"
	| "enabling"
	| "disabling"
	| "reloading"
	| "saving"
	| "applyingSetup"
	| "activating";

export type AbilityOperationProgress = Omit<OpenMarketplaceMcpRuntimeProgress, "sourceId" | "slug">;

export interface AbilityBase {
	/** 来源感知的目录唯一标识；同 type + slug 可以跨来源并存。 */
	id: string;
	slug: string;
	catalogSource: AbilityCatalogSource;
	title: string;
	description: string;
	/** 已解析的图标值：空 / `solar:xxx` / 绝对 URL / `astravia-plugin://…`。 */
	icon?: string;
	/** 分类的规范名；未分类为空串。它是分组与筛选的 key，展示名另见 `categoryI18n`。 */
	category: string;
	/** 分类译名，展示时取 `categoryI18n[locale] ?? category`；仅市场条目带。 */
	categoryI18n?: Record<string, string>;
	tags: string[];
	author: string;
	license: string;
	/** 市场版本；无市场行时退回本地版本。 */
	version: string;
	/** 台账（或本地清单）记录的已安装版本。 */
	localVersion?: string;
	/** 用户自己从 GitHub 仓库装的；更新也直接取自那个仓库。 */
	repositoryOrigin?: GitHubRepositoryOrigin;
	/** 产物摘要，安装前校验；mcp / bundle 恒为空。 */
	sha256?: string;
	installed: boolean;
	enabled: boolean;
	/** 内置 / 通用 Agent 等只读能力：不可安装、卸载、启停。 */
	readonly: boolean;
	needsUpdate: boolean;
	/** 缺凭证或未授权，装了也用不了。 */
	setupRequired: boolean;
	busy: boolean;
	/** 只在当前条目有可见异步操作时存在；busy 仍兼容聚合/子操作状态。 */
	operation?: AbilityOperation;
	/** 受管 MCP 运行时准备进度；普通能力操作没有此字段。 */
	operationProgress?: AbilityOperationProgress;
	downloadCount: number;
	/** 用户自行导入（本地插件包 / 从路径安装）。 */
	isCustom: boolean;
	/** 随 App 分发的内置能力（skill-presets、系统插件）。 */
	isBuiltin: boolean;
	/** 是否有对应的市场目录定义，含未独立上架的 bundle 成员。 */
	fromMarket: boolean;
	/** 仅 GitHub 开源市场能力携带；服务端市场与本地能力为空。 */
	origin?: GitHubMarketplaceOrigin;
	market?: MarketAbility;
	/** 随应用分发的详情介绍；市场条目仍以 market.detail 为准。 */
	detail?: AbilityDetail;
	/** 同类型、同展示名或同 slug 的其它目录条目。 */
	sameNameIds?: string[];
	/** 已占用同一物理安装位置的其它来源条目；显式替换流程完成前禁止覆盖。 */
	installConflictIds?: string[];
	searchTerms: string[];
}

export interface SkillAbility extends AbilityBase {
	type: "skill";
	/** listSkills 的来源标识（`agents-user` / `builtin` 等）。 */
	skillSource?: string;
	skillProvenance?: SkillProvenance;
	/** 蜂巢技能色板序号（0–15）；普通技能缺省。 */
	swarmColor?: number;
}

export interface McpAbility extends AbilityBase {
	type: "mcp";
	/** mcp.json 里的 key。 */
	serverName: string;
	preset?: BuiltinMcpPreset;
	/** bundle 私有内联成员的配置：安装时原样写入 mcpServers[serverName]。 */
	inlineConfig?: Record<string, unknown>;
	usesOAuth: boolean;
	authorized: boolean;
	canConfigure: boolean;
	/** 市场声明的上游 HTTP 二维码登录流程。 */
	postInstallSetup?: { kind: "http-qrcode" };
	canEdit: boolean;
}

export interface PluginAbility extends AbilityBase {
	type: "plugin";
	plugin: InstalledPlugin | null;
	/** manifest 声明的权限（未装时取市场快照）。 */
	permissions: PluginPermission[];
	grantedPermissions: PluginPermission[];
	commands: string[];
	grantedCommands: string[];
	pendingVersion?: string;
	/** 仅社区来源且目录中仍有的插件携带。 */
	communityTrust?: CommunityTrust;
	/** 已装版本被所属市场封禁，不能启用。 */
	blocked?: AbilityBlock;
	/** 更新待确认时，新旧 manifest 的权限/命令差异。 */
	permissionChanges?: PluginChangeSet<PluginPermission>;
	commandChanges?: PluginChangeSet<string>;
	setupMode?: "install" | "update";
}

export interface PluginChangeSet<T extends string> {
	added: T[];
	removed: T[];
	retained: T[];
}

export interface BundleAbility extends AbilityBase {
	type: "bundle";
	members: AbilityMember[];
	/** 已在本地解析出的成员条目；引用不存在时缺项。 */
	memberItems: AbilityItem[];
}

export type AbilityItem = SkillAbility | McpAbility | PluginAbility | BundleAbility;

/** 列表分组：按能力分类聚合，聚合规则见 `groupAbilities`。 */
export interface AbilityGroup {
	/** 规范名或上面的合成分组 key。 */
	category: string;
	/** 该分类的译名块，渲染分组标题时按 locale 取。 */
	categoryI18n?: Record<string, string>;
	items: AbilityItem[];
	/** 这一组还有多少项没有显示；只有垫底的那一组会分批。 */
	hiddenCount?: number;
}

/** Banner 轮播图标源（与「发现」列表同源）。 */
export interface AbilityBannerIcon {
	id: string;
	/** 无图时按 type 落默认图。 */
	type: AbilityType;
	icon?: string;
	/** 轮播轮到这一项时右侧展示的标题与简介；占位图标为空串。 */
	title: string;
	description: string;
}

export interface AbilitiesModel {
	scope: AbilityScope;
	setScope: (scope: AbilityScope) => void;
	searchQuery: string;
	setSearchQuery: (value: string) => void;
	filter: AbilityFilter;
	setFilter: (filter: AbilityFilter) => void;
	/** 经 scope + 搜索 + 来源过滤、未按类型过滤时各 type 的数量。 */
	typeCounts: Record<AbilityType, number>;
	/** 经 scope + 搜索 + 筛选过滤后的结果；垫底的那一组只含已显示的部分。 */
	items: AbilityItem[];
	loadMore: () => void;
	/** items 按分类聚合，顺序见 `groupAbilities`。 */
	groups: AbilityGroup[];
	/** 未经任何过滤的全集，供详情页按 id 查找。 */
	allItems: AbilityItem[];
	bannerIcons: AbilityBannerIcon[];
	loading: boolean;
	refreshing: boolean;
	errors: string[];
	/** 详情页只展示当前操作错误，不继承列表级来源加载错误。 */
	detailErrors: string[];
	importing: boolean;
	mcp: McpSettingsModel;
	findById: (id: string) => AbilityItem | null;
	refresh: () => void;
	refreshLocalInstallState: () => Promise<void>;
	install: (item: AbilityItem) => void;
	/** 「全部更新」：先列出、确认后逐个更新、最后汇总。 */
	batchUpdate: AbilityBatchUpdateModel;
	/** 安装 bundle 时只处理用户勾选的成员。 */
	installBundleMembers: (bundle: BundleAbility, members: AbilityItem[]) => void;
	uninstall: (item: AbilityItem) => void;
	toggle: (item: AbilityItem) => void;
	setup: (item: McpAbility) => void;
	configure: (item: McpAbility) => void;
	edit: (item: McpAbility) => void;
	revokeAuthorization: (item: McpAbility) => void;
	setPluginPermission: (item: PluginAbility, permission: PluginPermission, granted: boolean) => void;
	/** 装完那次的启用 + 权限一起落盘：草稿在弹窗里攒着，点确认才走到这里。 */
	applyPluginSetup: (
		item: PluginAbility,
		next: { enabled: boolean; grantedPermissions: PluginPermission[]; grantedCommands: string[] },
	) => Promise<void>;
	setPluginCommand: (item: PluginAbility, command: string, granted: boolean) => void;
	reloadPlugin: (item: PluginAbility) => void;
	/** 逐项勾选后卸载 bundle 成员。 */
	uninstallBundleMembers: (members: AbilityItem[]) => void;
	importSkillArchive: (file: File) => void;
	importPluginArchive: (file: File) => void;
	/** 把已装插件导出成插件包；`name` 是界面上显示的名字。 */
	sharePlugin: (item: PluginAbility, name: string) => Promise<void>;
	addMarketplaceSource: (input: AddMarketplaceSourceInput) => Promise<void>;
	updateMarketplaceSource: (id: string, input: UpdateMarketplaceSourceInput) => Promise<void>;
	removeMarketplaceSource: (id: string) => Promise<void>;
	clearMarketplaceSourceCredential: (id: string) => Promise<void>;
	/** 已配置的 GitHub 市场来源（含内置默认源）。 */
	marketplaceSources: MarketplaceSource[];
	marketplaceCatalog: OpenMarketplaceCatalog;
	refreshMarketplaceSource: (id: string) => Promise<void>;
	startAddManualMcp: () => void;
	/** 刚装好、待提示配置权限的插件 slug；为空表示不提示。 */
	permissionPromptSlug: string | null;
	/** 安装完成后直接传给权限弹窗的本地快照，不依赖整页市场刷新。 */
	pendingPluginSetup: PluginAbility | null;
	dismissPermissionPrompt: () => void;
	/** 待展示安装后步骤引导的 MCP 能力 id；装完或点「去配置」时置上。 */
	setupPromptId: string | null;
	dismissSetupPrompt: () => void;
}
