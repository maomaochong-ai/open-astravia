import type { SkillPresentation } from "@astravia-org/capability-sdk";
import type {
	CloudBinaryResponse,
	CloudRequest,
	CloudRequestMethod,
	CloudResponse,
	McpServerConfigData,
} from "@preload/api";
import { i18n } from "@shared/i18n";

let cachedBaseUrl: string | undefined;

async function getApiBase(): Promise<string> {
	if (cachedBaseUrl) return cachedBaseUrl;
	cachedBaseUrl = await window.astravia.settings.getServerUrl();
	return cachedBaseUrl;
}

/** Listeners notified when server responds with 401 and refresh fails. */
type UnauthorizedListener = () => void;
const unauthorizedListeners = new Set<UnauthorizedListener>();

export function onUnauthorized(listener: UnauthorizedListener): () => void {
	unauthorizedListeners.add(listener);
	return () => unauthorizedListeners.delete(listener);
}

function notifyUnauthorized(): void {
	for (const listener of unauthorizedListeners) {
		listener();
	}
}

interface RequestOptions {
	method?: CloudRequestMethod;
	body?: unknown;
	timeoutMs?: number;
}

/**
 * 所有 `/api/v1` 请求经主进程代理：凭据只在主进程附带与刷新，
 * 渲染层只看到业务状态码与响应数据。401 由主进程广播 unauthorized，
 * 这里仍同步通知本地订阅者以便立即清理状态。
 */
async function request<T>(path: string, options?: RequestOptions): Promise<T> {
	const req: CloudRequest = { path };
	if (options?.method !== undefined) req.method = options.method;
	if (options?.body !== undefined) req.body = options.body;
	if (options?.timeoutMs !== undefined) req.timeoutMs = options.timeoutMs;
	let res: CloudResponse<T>;
	try {
		res = await window.astravia.cloud.request<T>(req);
	} catch {
		throw new Error("网络异常，请稍后重试");
	}
	if (res.status === 401) {
		notifyUnauthorized();
		throw new Error("登录已过期，请重新登录");
	}
	if (res.status === 0) {
		throw new Error("网络异常，请稍后重试");
	}
	if (!res.ok || res.code !== 0) {
		throw new Error(res.message);
	}
	return res.data as T;
}

async function requestBinary(path: string): Promise<CloudBinaryResponse> {
	try {
		return await window.astravia.cloud.requestBinary({ path });
	} catch {
		return { ok: false, status: 0, message: "网络异常，请稍后重试" };
	}
}

// ─── Server Info ───

export type DeployMode = "enterprise" | "personal";

export async function fetchServerInfo(): Promise<{ deploy_mode: DeployMode }> {
	return request<{ deploy_mode: DeployMode }>("/info");
}

// ─── Team (personal mode) ───

export interface TeamVO {
	id: number;
	name: string;
	owner_id: number;
	role?: string;
	created_at: string;
}

export interface TeamDetailVO {
	id: number;
	name: string;
	owner_id: number;
	invite_code: string;
	members: TeamMemberVO[];
	created_at: string;
}

export interface TeamMemberVO {
	id: number;
	user_id: number;
	username: string;
	avatar: string;
	role: string;
	created_at: string;
}

export async function fetchMyTeams(): Promise<TeamVO[]> {
	return request<TeamVO[]>("/teams");
}

export async function createTeam(name: string): Promise<TeamVO> {
	return request<TeamVO>("/teams", {
		method: "POST",
		body: { name },
	});
}

export async function fetchTeamDetail(teamId: number): Promise<TeamDetailVO> {
	return request<TeamDetailVO>(`/teams/${teamId}`);
}

export async function joinTeam(inviteCode: string): Promise<TeamVO> {
	return request<TeamVO>("/teams/join", {
		method: "POST",
		body: { invite_code: inviteCode },
	});
}

export async function leaveTeam(teamId: number): Promise<void> {
	await request<unknown>(`/teams/${teamId}/leave`, {
		method: "POST",
	});
}

export async function resetTeamInviteCode(teamId: number): Promise<string> {
	const data = await request<{ invite_code: string }>(`/teams/${teamId}/reset-invite`, {
		method: "POST",
	});
	return data.invite_code;
}

export async function removeTeamMember(teamId: number, userId: number): Promise<void> {
	await request<unknown>(`/teams/${teamId}/members/${userId}`, {
		method: "DELETE",
	});
}

// ─── User ───

export interface UserInfo {
	id: number;
	username: string;
	nickname: string;
	phone?: string;
	email?: string;
	avatar: string;
	is_active: boolean;
	created_at: string;
}

export async function fetchOAuthProviders(): Promise<string[]> {
	return request<string[]>("/oauth/providers");
}

export async function fetchOAuthURL(provider: string): Promise<string> {
	const data = await request<{ url: string }>(`/oauth/${provider}/url`);
	return data.url;
}

export async function fetchCurrentUser(): Promise<UserInfo> {
	return request<UserInfo>("/users/me");
}

export async function updateProfile(data: { nickname?: string; email?: string; avatar?: string }): Promise<UserInfo> {
	return request<UserInfo>("/users/me", {
		method: "PUT",
		body: data,
	});
}

export interface RedeemCodeResult {
	readonly redeemed: boolean;
	readonly granted: { readonly quotaTokens: number; readonly budgetCost: number };
	readonly orgGrants: { readonly tokens: number; readonly cost: number };
}

/** 兑换码：为所在组织增加月度额度/预算（ADR-0065）。 */
export async function redeemCode(code: string): Promise<RedeemCodeResult> {
	return request<RedeemCodeResult>("/redeem", { method: "POST", body: { code } });
}

// ─── SaaS 套餐升级页登录交接 ───

export interface WebHandoff {
	readonly url: string;
	readonly expires_in: number;
}

export async function createWebHandoff(): Promise<WebHandoff> {
	return request<WebHandoff>("/auth/web-handoff", { method: "POST", body: {} });
}

// ─── Usage series (token activity) ───

export interface UsageSeriesPoint {
	date: string;
	credits: number;
	tokens: number;
	requests: number;
}

export interface UsageSeries {
	points: UsageSeriesPoint[];
	start_time: string;
	end_time: string;
}

export async function fetchUsageSeries(days: 7 | 30 | 90 | 365 = 30): Promise<UsageSeries> {
	return request<UsageSeries>(`/usage/me/series?days=${days}`);
}

// ─── Market Abilities（Skill / MCP / Plugin / Bundle 统一为 Ability） ───

export type AbilityType = "skill" | "mcp" | "plugin" | "bundle";
/** bundle 不允许嵌套，成员集合恒为一层。 */
export type AbilityMemberType = Exclude<AbilityType, "bundle">;

export interface AbilityMember {
	type: AbilityMemberType;
	slug: string;
	/** 仅 mcp 私有内联成员才有；有它就没有展开字段。 */
	inline?: Record<string, unknown>;
	/** 引用的成员当前是否仍在库；内联成员恒 false。 */
	exists: boolean;
	name: string;
	icon: string;
	version: string;
}

/** raw.config：客户端运行时读，按 type 取不同字段。 */
export interface AbilityConfig {
	/** type=mcp：原样写入 `~/.astravia/agent/mcp.json` 的配置块。 */
	mcp?: Record<string, unknown>;
	/** type=plugin：以 zip 内 plugin.json 为准，admin 不可改。 */
	api_version?: string;
	permissions?: string[];
	commands?: string[];
	/**
	 * type=plugin：插件内聚的 MCP server 与 skill，上传时从 zip 解析。
	 * 纯展示——运行时装配仍由客户端读安装目录的 plugin.json 完成。
	 */
	contributions?: AbilityPluginContributions;
	/** type=bundle：成员清单。 */
	members?: AbilityMember[];
}

/** 插件内聚的 agent 贡献；Skill 是否在插件详情中展示由其 presentation 策略决定。 */
export interface AbilityPluginContributions {
	mcp_servers?: AbilityContributedMcp[];
	skills?: AbilityContributedSkill[];
}

export interface AbilityContributedMcp {
	name: string;
	display_name?: string;
	description?: string;
}

export interface AbilityContributedSkill {
	name: string;
	alias?: string;
	description?: string;
	/** 服务端解析插件 manifest 后可下发的逐 Skill 展示策略。 */
	presentation?: SkillPresentation;
}

export type AbilityShowcaseTemplate =
	| "chat-over-canvas"
	| "chat-thread"
	| "canvas-hero"
	| "prompt-result"
	| "spotlight"
	| "workbench";
export type AbilityShowcaseCanvas = "design" | "code" | "docs" | "generic" | "browser" | "terminal" | "board";

export interface AbilityShowcase {
	template: AbilityShowcaseTemplate;
	user_prompt: string;
	assistant_reply: string;
	/** 需要产品窗口的模板使用；spotlight / chat-thread 可省略。 */
	canvas?: AbilityShowcaseCanvas;
	brand_icon_url?: string;
	brand_name?: string;
}

export interface AbilityFeatureItem {
	title: string;
	description: string;
	icon?: string;
}

export interface AbilityStepItem {
	title: string;
	description?: string;
}

export interface AbilityLinkItem {
	label: string;
	href: string;
}

export interface AbilityGalleryItem {
	src: string;
	alt?: string;
	caption?: string;
}

export interface AbilityStatItem {
	value: string;
	label: string;
	description?: string;
}

export interface AbilityComparisonColumn {
	title: string;
	items: string[];
	tone?: "neutral" | "accent";
}

/** 仓库只能声明宿主支持的区块，不能注入 HTML、脚本、样式或任意操作。 */
export type AbilityDetailBlock =
	| {
			type: "hero";
			eyebrow?: string;
			title: string;
			description?: string;
			image?: string;
			image_alt?: string;
			layout?: "split" | "stacked";
			badges?: string[];
	  }
	| { type: "feature-grid"; title?: string; items: AbilityFeatureItem[] }
	| { type: "steps"; title?: string; items: AbilityStepItem[] }
	| { type: "showcase"; showcase: AbilityShowcase }
	| { type: "image"; src: string; alt?: string; caption?: string }
	| { type: "gallery"; title?: string; items: AbilityGalleryItem[] }
	| { type: "stats"; title?: string; items: AbilityStatItem[] }
	| { type: "comparison"; title?: string; left: AbilityComparisonColumn; right: AbilityComparisonColumn }
	| { type: "callout"; tone: "info" | "success" | "warning"; title?: string; content: string }
	| { type: "markdown"; content: string }
	| { type: "links"; title?: string; items: AbilityLinkItem[] };

/** 预置元信息键，label 由客户端按 locale 解析。 */
export type AbilityMetaKey = "homepage" | "repository" | "docs" | "license";

/**
 * 一条元信息。刻意是**有序数组**的元素而非对象键值——对象的键顺序在序列化时
 * 不保证，会让详情页字段顺序随机跳动；数组顺序即运营排定的展示顺序。
 */
export interface AbilityMetaEntry {
	/** 预置键；非空时 label 走 i18n，忽略 label 字段。 */
	key?: AbilityMetaKey;
	/** 自定义条目的展示名，仅在无 key 时使用，原样显示不翻译。 */
	label?: string;
	/** 展示值；http(s):// 开头渲染为可点击链接。 */
	value: string;
}

/** raw.detail.i18n[locale]：整体覆盖，不与默认值合并。 */
export interface AbilityDetailLocale {
	name?: string;
	description?: string;
	/** 整体替换默认语言的 tags，不与之合并。 */
	tags?: string[];
	content?: string;
	showcases?: AbilityShowcase[];
	meta?: AbilityMetaEntry[];
	blocks?: AbilityDetailBlock[];
}

/**
 * raw.detail：全部展示信息的唯一真相源。
 * 顶层字段为默认语言，i18n[locale] 覆盖其它语言，两者同构。
 * MarketAbility 顶层的 name/description 等由服务端从这里投影而来，读哪个都一致。
 */
export interface AbilityDetail {
	name?: string;
	description?: string;
	license?: string;
	author?: string;
	/** 空 / solar:xxx-bold / http(s):// */
	icon?: string;
	tags?: string[];
	showcases?: AbilityShowcase[];
	/** 元信息条目（官网 / 开源协议 / 自定义…），按数组顺序展示。 */
	meta?: AbilityMetaEntry[];
	/** markdown 正文。 */
	content?: string;
	/** 宿主白名单渲染的结构化详情；存在时优先于旧的 showcases + content。 */
	blocks?: AbilityDetailBlock[];
	i18n?: Record<string, AbilityDetailLocale>;
}

export interface MarketAbility {
	/** 机器标识，与 type 联合唯一。 */
	slug: string;
	type: AbilityType;
	name: string;
	description: string;
	license: string;
	version: string;
	author: string;
	/** 四态：空=默认 / solar:xxx-bold / http(s) 外链 / 已解析的绝对图 URL */
	icon: string;
	/** 分类的规范名（服务端已 resolve），未分类为空串。分组与筛选都用它，不随界面语言变。 */
	category: string;
	/** 分类译名，取 `category_i18n[locale] ?? category` 得到展示名；无译名时字段缺省。 */
	category_i18n?: Record<string, string>;
	tags: string[];
	/** 产物摘要，安装前校验；mcp / bundle 恒为空。 */
	sha256: string;
	download_count: number;
	config: AbilityConfig;
	detail: AbilityDetail;
	updated_at: string;
}

function normalizeAbility(item: MarketAbility, icon: string | undefined): MarketAbility {
	return {
		...item,
		icon: icon ?? "",
		tags: item.tags ?? [],
		config: item.config ?? {},
		detail: item.detail ?? {},
	};
}

/**
 * 市场浏览与安装（market / info / download）服务端已开放匿名访问：
 * 主进程有登录态就自动附带 Authorization（便于服务端识别调用者），没有也照常返回。
 */
/** 一次返回五种 type 的已上架能力。 */
export async function fetchMarketAbilities(): Promise<MarketAbility[]> {
	const items = await request<MarketAbility[]>("/abilities/market");
	return Promise.all((items ?? []).map(async (item) => normalizeAbility(item, await resolveMarketIconUrl(item.icon))));
}

export async function fetchAbilityInfo(type: AbilityType, slug: string): Promise<MarketAbility> {
	const item = await request<MarketAbility>(`/abilities/${encodeURIComponent(type)}/${encodeURIComponent(slug)}/info`);
	return normalizeAbility(item, await resolveMarketIconUrl(item.icon));
}

/** mcp / bundle 没有业务服务端归档；GitHub MCP 的受管运行时由 Desktop Ability 安装器处理。 */
export async function downloadAbility(type: AbilityType, slug: string): Promise<ArrayBuffer> {
	const response = await requestBinary(`/abilities/${encodeURIComponent(type)}/${encodeURIComponent(slug)}/download`);
	if (!response.ok || !response.bytes) {
		if (response.status === 401) notifyUnauthorized();
		throw new Error(i18n.t("abilities:error.downloadFailed", { status: response.status }));
	}
	const bytes = response.bytes;
	return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

// ─── MCP 配置适配（能力 → mcp.json 条目） ───

/** mcp 设置页消费的服务器形状：由 MarketAbility 适配而来，不再是独立市场实体。 */
export interface MarketMcpServer {
	/** 列表渲染用的稳定标识，取 ability slug。 */
	id: string;
	name: string;
	display_name: string;
	description: string;
	/** 已解析为可直接渲染的图标值。 */
	icon?: string;
	/** 直接作为 mcpServers[name] 写入本地 mcp.json 的原样配置。 */
	config: McpServerConfigData;
}

export function abilityToMarketMcpServer(ability: MarketAbility): MarketMcpServer {
	return {
		id: ability.slug,
		name: ability.slug,
		display_name: ability.name,
		description: ability.description,
		icon: ability.icon || undefined,
		config: ability.config.mcp as unknown as McpServerConfigData,
	};
}

/**
 * 将市场实体 icon 解析为 UI 可用值：
 * - 空 → undefined
 * - `solar:xxx` → 原样（由 theme-ui 按 iconify class 渲染）
 * - 绝对/data URL → 原样
 * - 相对路径 → 拼成绝对 URL（供 <img src>）
 */
export async function resolveMarketIconUrl(icon: string | undefined | null): Promise<string | undefined> {
	if (!icon?.trim()) return undefined;
	const trimmed = icon.trim();
	if (trimmed.startsWith("solar:")) {
		return trimmed;
	}
	if (
		trimmed.startsWith("http://") ||
		trimmed.startsWith("https://") ||
		trimmed.startsWith("data:") ||
		trimmed.startsWith("blob:")
	) {
		return trimmed;
	}
	const base = (await getApiBase()).replace(/\/$/, "");
	if (trimmed.startsWith("/")) {
		// base 通常是 https://host/api/v1；相对路径可能是 /api/v1/...
		try {
			const u = new URL(base);
			return `${u.origin}${trimmed}`;
		} catch {
			return `${base}${trimmed}`;
		}
	}
	return `${base}/${trimmed}`;
}

// ─── Notifications (站内信) ───

export interface NotificationVO {
	id: number;
	type: string;
	title: string;
	body: string;
	payload?: unknown;
	read: boolean;
	created_at: string;
}

export async function fetchNotifications(params?: {
	page?: number;
	page_size?: number;
}): Promise<{ list: NotificationVO[]; total: number; page: number; page_size: number }> {
	const qs = new URLSearchParams();
	if (params?.page) qs.set("page", String(params.page));
	if (params?.page_size) qs.set("page_size", String(params.page_size));
	const suffix = qs.toString() ? `?${qs.toString()}` : "";
	return request<{ list: NotificationVO[]; total: number; page: number; page_size: number }>(
		`/notifications${suffix}`,
	);
}

export async function fetchNotificationUnread(): Promise<number> {
	const data = await request<{ unread: number }>("/notifications/unread-count");
	return data.unread;
}

export async function markNotificationRead(id: number): Promise<void> {
	await request<unknown>(`/notifications/${id}/read`, {
		method: "POST",
	});
}

export async function markAllNotificationsRead(): Promise<void> {
	await request<unknown>("/notifications/read-all", {
		method: "POST",
	});
}

export async function deleteNotification(id: number): Promise<void> {
	await request<unknown>(`/notifications/${id}`, {
		method: "DELETE",
	});
}

export async function clearReadNotifications(): Promise<void> {
	await request<unknown>("/notifications/clear-read", {
		method: "POST",
	});
}

// ─── Announcements (系统公告，系统公告设计记录) ───

/** 公告级别：与服务端 `announcement.level` 逐项一致。 */
export type AnnouncementLevel = "info" | "success" | "warning" | "critical";

/** 用户侧的公告：`read` 是当前令牌对应的人的已读位。 */
export interface AnnouncementVO {
	id: number;
	title: string;
	content: string;
	level: AnnouncementLevel;
	pinned: boolean;
	read: boolean;
	/** 有配图时客户端再拉 `/announcements/:id/image`（列表本身不带字节）。 */
	has_image: boolean;
	published_at: string;
}

/** 列表与未读数一次取回：通知中心的铃铛与列表必须同时刷新。 */
export async function fetchAnnouncements(): Promise<{ list: AnnouncementVO[]; unread: number; total: number }> {
	return request<{ list: AnnouncementVO[]; unread: number; total: number }>("/announcements");
}

export async function markAnnouncementRead(id: number): Promise<number> {
	const data = await request<{ unread: number }>(`/announcements/${id}/read`, {
		method: "POST",
	});
	return data.unread;
}

export async function markAllAnnouncementsRead(): Promise<void> {
	await request<unknown>("/announcements/read-all", {
		method: "POST",
	});
}

/**
 * 公告配图：`<img src>` 带不了 Authorization，所以由主进程带凭据拉成 Blob 再转 object URL。
 * 缓存键带版本（`published_at`）：重发会刷新发布时间并换图，旧键自然失效；
 * 同一 id 的新图到位时，把旧 object URL 释放掉（否则长驻会话一直累积内存）。
 */
const announcementImageUrls = new Map<string, Promise<string>>();

const releaseAnnouncementImageUrls = (id: number): void => {
	for (const [key, pending] of announcementImageUrls) {
		if (!key.startsWith(`${id}:`)) continue;
		announcementImageUrls.delete(key);
		void pending.then((url) => URL.revokeObjectURL(url)).catch(() => undefined);
	}
};

export function fetchAnnouncementImageUrl(id: number, version: string): Promise<string> {
	const key = `${id}:${version}`;
	const cached = announcementImageUrls.get(key);
	if (cached !== undefined) return cached;
	// 同一公告换了版本：丢掉旧图，避免旧 blob 一直被引用。
	releaseAnnouncementImageUrls(id);
	const pending = (async () => {
		const response = await requestBinary(`/announcements/${id}/image`);
		if (!response.ok || !response.bytes) {
			if (response.status === 401) notifyUnauthorized();
			throw new Error(`公告配图加载失败（HTTP ${response.status}）`);
		}
		const bytes = new Uint8Array(response.bytes);
		return URL.createObjectURL(new Blob([bytes], { type: response.contentType ?? "image/png" }));
	})();
	announcementImageUrls.set(key, pending);
	pending.catch(() => announcementImageUrls.delete(key));
	return pending;
}
