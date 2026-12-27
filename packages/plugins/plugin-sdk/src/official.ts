import type { PluginPermission } from "./permissions.js";

export interface PluginOfficialGeneralSettings {
	workspacePath: string;
	defaultExecutionMode?: "sandbox" | "full-access";
	notificationsEnabled: boolean;
	debugMode: boolean;
	sandbox: unknown;
}

export type PluginOfficialGeneralSettingsUpdate =
	| { operation: "set-notifications"; enabled: boolean }
	| { operation: "set-execution-mode"; mode: "sandbox" | "full-access" }
	| { operation: "set-workspace"; path: string };

export interface PluginOfficialExperimentalSettings {
	astraviaCli: boolean;
	promptPrediction: boolean;
	agentSkills: boolean;
}

export interface PluginOfficialImageGenerationSettings {
	textToImageProviderId?: string;
	textToImageModelId?: string;
	/** 文生图由模型每次调用时自选可用模型；为 true 时 Provider/Model 固定偏好不生效。 */
	textToImageModelChoice?: boolean;
	imageToImageProviderId?: string;
	imageToImageModelId?: string;
	/** 图生图由模型每次调用时自选可用模型；为 true 时 Provider/Model 固定偏好不生效。 */
	imageToImageModelChoice?: boolean;
}

export type PluginOfficialImageGenerationSettingsUpdate = {
	textToImageProviderId?: string | null;
	textToImageModelId?: string | null;
	textToImageModelChoice?: boolean | null;
	imageToImageProviderId?: string | null;
	imageToImageModelId?: string | null;
	imageToImageModelChoice?: boolean | null;
};

export interface PluginOfficialVideoGenerationSettings {
	textToVideoProviderId?: string;
	textToVideoModelId?: string;
	imageToVideoProviderId?: string;
	imageToVideoModelId?: string;
	referenceToVideoProviderId?: string;
	referenceToVideoModelId?: string;
	videoToVideoProviderId?: string;
	videoToVideoModelId?: string;
}

export type PluginOfficialVideoGenerationSettingsUpdate = {
	textToVideoProviderId?: string | null;
	textToVideoModelId?: string | null;
	imageToVideoProviderId?: string | null;
	imageToVideoModelId?: string | null;
	referenceToVideoProviderId?: string | null;
	referenceToVideoModelId?: string | null;
	videoToVideoProviderId?: string | null;
	videoToVideoModelId?: string | null;
};

export interface PluginOfficialDownloadItem {
	id: string;
	url: string;
	filename: string;
	path: string;
	totalBytes: number;
	receivedBytes: number;
	status: "queued" | "downloading" | "paused" | "completed" | "failed" | "canceled";
	error?: string;
	createdAt: number;
	completedAt?: number;
	speedBytesPerSec?: number;
}

export interface PluginOfficialStorageScan {
	scannedAt: number;
	/** 数据目录的绝对路径；其余 path 都相对它。 */
	home: string;
	totalBytes: number;
	groups: { id: string; bytes: number }[];
	candidates: {
		id: string;
		kind: string;
		group: string;
		path: string;
		owner?: string;
		bytes: number;
		lastActiveAt: number | null;
		tier: "manual" | "review";
		/** delete：可还原，直接删除；trash：只移到系统废纸篓。 */
		disposal: "delete" | "trash";
		restoreCommand: string | null;
		evidence: string[];
		/** 有值表示现在不能清理。 */
		blocked?: string;
	}[];
	largest: { path: string; group: string; bytes: number; lastActiveAt: number | null; sessionPath?: string }[];
}

export interface PluginOfficialStorageCleanResult {
	/** 真正释放的体积，不含移到废纸篓的部分。 */
	freedBytes: number;
	trashedBytes: number;
	items: { id: string; path: string; bytes: number; disposal: "delete" | "trash"; ok: boolean; reason?: string }[];
}

export interface PluginOfficialUpdaterState {
	phase: "idle" | "checking" | "available" | "downloading" | "ready" | "installing" | "error";
	currentVersion: string;
	latestVersion?: string;
	releaseNote?: string;
	progress?: number;
	downloadedBytes?: number;
	totalBytes?: number;
	assetFileName?: string;
	error?: string;
}

export type PluginOfficialWebhookKind = "feishu" | "dingtalk";

export interface PluginOfficialWebhookEndpoint {
	id: string;
	kind: PluginOfficialWebhookKind;
	name: string;
	enabled: boolean;
	createdAt: string;
	updatedAt: string;
	urlMask?: string;
	hasSignSecret?: boolean;
}

export interface PluginOfficialWebhookProvider {
	kind: PluginOfficialWebhookKind;
	displayName: string;
	iconClass?: string;
}

export interface PluginOfficialWebhookCreateInput {
	kind: PluginOfficialWebhookKind;
	name: string;
	webhookUrl: string;
	signSecret?: string;
	enabled?: boolean;
}

export interface PluginOfficialWebhookUpdateInput {
	name?: string;
	enabled?: boolean;
	webhookUrl?: string;
	signSecret?: string;
}

export interface PluginOfficialWebhookMessage {
	title?: string;
	text: string;
	level?: "info" | "warn" | "error" | "success";
}

export interface PluginOfficialWebhookSendResult {
	ok: boolean;
	error?: string;
}

export interface PluginOfficialSkillInfo {
	name: string;
	alias?: string;
	description: string;
	source: string;
	type: "skill";
	/** 蜂巢技能标记：只能由用户用 `/` 显式调用；color 是工蜂色板序号 0～15。 */
	swarm?: { color: number };
}

/** 蜂巢技能的完整内容。 */
export interface PluginOfficialSwarmSkill {
	name: string;
	displayName?: string;
	description: string;
	/** 工蜂色板序号 0～15。 */
	color: number;
	/** SKILL.md 正文（不含 frontmatter）。 */
	body: string;
	/** 完整 SKILL.md。 */
	content: string;
	/** 内置技能只读。 */
	builtin: boolean;
}

export interface PluginOfficialSwarmSkillDraft {
	name: string;
	description: string;
	/** 缺省按技能名稳定取色。 */
	color?: number;
	body: string;
}

export interface PluginOfficialSwarmSkillPatch {
	name: string;
	description?: string;
	color?: number;
	body?: string;
}

export type PluginOfficialInstalledSkill = {
	name: string;
	version: string;
	installedAt: string;
	source: "market" | "custom";
	enabled: boolean;
	type?: "skill";
	alias?: string;
	marketDescription?: string;
	description?: string;
};

export interface PluginOfficialShortcutBinding {
	id: string;
	defaultShortcut: string;
	shortcut: string;
	isDefault: boolean;
}

export interface PluginOfficialQuickPanelSettings {
	trigger: "none" | "mod" | "alt" | "shift";
	postSendBehavior: "foreground" | "background";
}

export interface PluginOfficialImStatus {
	enabled: boolean;
	transport: string;
	agentModel: { provider: string; model: string; reasoningLevel?: string } | null;
	wechatBound: boolean;
	feishuAppId: string | null;
	runtime: unknown;
}

export interface PluginOfficialImLog {
	level: string;
	msg: string;
	time: string;
	fields?: Record<string, unknown>;
}

/**
 * MCP 配置落点。省略时只操作全局 `~/.astravia/agent/mcp.json`；
 * `scope: "project"` 必须同时给出项目根 `cwd`，读写 `<cwd>/.astravia/mcp.json`。
 * 只给 `cwd` 时读操作会把项目一并纳入，写操作仍默认全局。
 */
export interface PluginOfficialMcpTarget {
	scope?: "global" | "project";
	cwd?: string;
}

export interface PluginOfficialMcpServerSummary {
	name: string;
	type: "http" | "sse" | "stdio";
	disabled: boolean;
	command?: string;
	url?: string;
	/** 仅在传了 `scope` 或 `cwd` 时返回。 */
	scope?: "global" | "project";
	/** 来自项目根 `.mcp.json`：Astravia 只读取，不会改写。 */
	readOnly?: boolean;
}

export interface PluginOfficialMcpServerDetail {
	name: string;
	type?: "http" | "sse" | "stdio";
	command?: string;
	args?: string[];
	env?: Record<string, string>;
	cwd?: string;
	url?: string;
	headers?: Record<string, string>;
	disabled?: boolean;
	autoApprove?: string[];
	startupTimeout?: number;
	debug?: boolean;
	scope?: "global" | "project";
	readOnly?: boolean;
}

export type PluginOfficialMcpUpsertData =
	| {
			type?: "stdio";
			command?: string;
			args?: string[];
			env?: Record<string, string>;
			cwd?: string;
			disabled?: boolean;
			autoApprove?: string[];
			startupTimeout?: number;
			debug?: boolean;
	  }
	| {
			/** `sse` 是旧式 HTTP+SSE 传输，仅为兼容仍在使用它的服务器。 */
			type: "http" | "sse";
			url?: string;
			headers?: Record<string, string>;
			disabled?: boolean;
			autoApprove?: string[];
			startupTimeout?: number;
			debug?: boolean;
	  };

export type PluginOfficialExecutionMode = "inherit" | "sandbox" | "full-access";

export interface PluginOfficialSelectedSkill {
	name: string;
	alias?: string;
	type: "skill";
}

export interface PluginOfficialBatchProjectCreateData {
	name: string;
	prompt: string;
	modelKey?: string;
	folders: string[];
	concurrency: number;
	executionMode?: PluginOfficialExecutionMode;
	artifactPatterns?: string[];
	notifyEnabled?: boolean;
	timeoutMinutes?: number;
	skill?: PluginOfficialSelectedSkill;
}

export interface PluginOfficialBatchProjectUpdateData {
	name?: string;
	prompt?: string;
	modelKey?: string;
	concurrency?: number;
	executionMode?: PluginOfficialExecutionMode;
	artifactPatterns?: string[];
	notifyEnabled?: boolean;
	timeoutMinutes?: number;
	newFolders?: string[];
	skill?: PluginOfficialSelectedSkill | null;
}

/** 「重复」：精确到分钟，按本机时区；星期 0 = 周日；interval 为固定间隔；custom 为 5 段 cron。 */
export type PluginOfficialSchedulerSchedule =
	| { kind: "once"; at: number }
	| { kind: "hourly"; minute: number }
	| { kind: "daily"; hour: number; minute: number }
	| { kind: "weekly"; weekdays: number[]; hour: number; minute: number }
	| { kind: "monthly"; days: Array<number | "last">; hour: number; minute: number }
	/** 从 startAt（毫秒时间戳）起每 everyMinutes 分钟一次，1–10080。 */
	| { kind: "interval"; everyMinutes: number; startAt: number }
	| { kind: "custom"; cron: string };

/**
 * 运行会话策略：projectCwd 为会话所属项目的路径，省略即落在默认「对话」里。
 * same-session 的 sessionPath 为 null 表示首次执行时新建一个会话，之后一直复用。
 */
export type PluginOfficialSchedulerRunTarget =
	| { mode: "new-session"; projectCwd?: string }
	| { mode: "same-session"; projectCwd?: string; sessionPath: string | null };

/** 省略即「跟随默认模型」。 */
export interface PluginOfficialSchedulerModel {
	key: string;
	reasoning?: string;
}

/** 运行条件：命令在 runTarget.projectCwd 执行，退出码 0 才继续；timeoutSeconds 缺省 30。 */
export interface PluginOfficialSchedulerPrecheck {
	command: string;
	timeoutSeconds?: number;
}

export interface PluginOfficialSchedulerNotification {
	webhookIds: string[];
	when: "always" | "success" | "failure";
	/** 支持 {{name}} {{status}} {{startedAt}} {{duration}} {{reply}} {{error}}。 */
	template: string;
}

export interface PluginOfficialSchedulerTaskCreateData {
	name: string;
	prompt: string;
	schedule: PluginOfficialSchedulerSchedule;
	runTarget: PluginOfficialSchedulerRunTarget;
	model?: PluginOfficialSchedulerModel;
	precheck?: PluginOfficialSchedulerPrecheck;
	notification?: PluginOfficialSchedulerNotification;
	enabled?: boolean;
}

export interface PluginOfficialSchedulerTaskUpdateData {
	name?: string;
	prompt?: string;
	schedule?: PluginOfficialSchedulerSchedule;
	runTarget?: PluginOfficialSchedulerRunTarget;
	model?: PluginOfficialSchedulerModel | null;
	precheck?: PluginOfficialSchedulerPrecheck | null;
	notification?: PluginOfficialSchedulerNotification | null;
	enabled?: boolean;
}

export interface PluginOfficialModelSummary {
	id: string;
	name?: string;
	api?: string;
	reasoning?: boolean;
}

export interface PluginOfficialProviderSummary {
	id: string;
	displayName: string;
	baseUrl?: string;
	api?: string;
	hasApiKey: boolean;
	/** 图标 symbol；配合 `ProviderIcon` 解析为内置图标，无则不画图标。 */
	icon?: string;
	/**
	 * true = 来自登录后服务端下发的远程目录（如 Astravia Go），凭据是账号登录态而非本地
	 * API Key，因此不会出现在本地模型配置里，也不可用 `upsertProvider` / `removeProvider` 改。
	 */
	remote?: boolean;
	modelCount: number;
	models: PluginOfficialModelSummary[];
}

export interface PluginOfficialProviderDetail {
	baseUrl?: string;
	apiKey?: string;
	api?: string;
	displayName?: string;
	authHeader?: boolean;
	headers?: Record<string, string>;
	models?: Array<{
		id: string;
		name?: string;
		api?: string;
		reasoning?: boolean;
		contextWindow?: number;
		maxTokens?: number;
	}>;
}

export interface PluginOfficialProviderUpsertData {
	baseUrl?: string;
	apiKey?: string;
	api?: string;
	displayName?: string;
	authHeader?: boolean;
	headers?: Record<string, string>;
	models?: Array<{
		id: string;
		name?: string;
		api?: string;
		reasoning?: boolean;
		contextWindow?: number;
		maxTokens?: number;
	}>;
}

export interface PluginOfficialProjectEntry {
	path: string;
	name?: string;
}

export interface PluginOfficialPluginSummary {
	id: string;
	name: string;
	version: string;
	activeVersion: string;
	pendingVersion?: string;
	enabled: boolean;
	required: boolean;
	source: string;
	permissions: string[];
	description?: string;
	rootPath?: string;
	devWatch?: unknown;
}

export interface PluginOfficialPluginChangedEvent {
	reason?: string;
	pluginId?: string;
}

export interface PluginOfficialSaveCopyOptions {
	defaultFileName?: string;
	title?: string;
	filters?: Array<{ name: string; extensions: string[] }>;
}

/** `official.dialog.openFiles` 的选项。 */
export interface PluginOfficialOpenFilesOptions {
	title?: string;
	filters?: Array<{ name: string; extensions: string[] }>;
	/** 允许多选，默认单选。 */
	multiple?: boolean;
	/** 单个文件的字节上限，超过则抛错。默认 64MB。 */
	maxBytes?: number;
}

/** 用户在文件对话框里选中的一个文件，内容随选择一起回传。 */
export interface PluginOfficialOpenedFile {
	path: string;
	name: string;
	/** base64 编码的文件内容。 */
	data: string;
}

export interface PluginOfficialKnowledgeBase {
	id: string;
	name: string;
	updatedAt: number;
	isDefault: boolean;
	nodes: unknown[];
}

export interface PluginOfficialKnowledgeProcessingSettings {
	enabled?: boolean;
	pollIntervalMinutes?: number;
	processingModelKey?: string;
	processingModelReasoningLevel?: string;
	agentConcurrency?: number;
	ocrConcurrency?: number;
}

/** 由 `official.sessions.create` 新建的后台会话句柄。 */
export interface PluginOfficialSessionHandle {
	/** 进程内 runtime id，用于 prompt / abort / subscribe。重启后失效。 */
	sessionId: string;
	/** 会话文件绝对路径，跨重启稳定，用于持久化与跳转。 */
	sessionPath: string;
	/** 实际运行目录（「对话」项目会落到 per-session 子目录）。 */
	cwd?: string;
}

/** 会话运行态变化广播（按 sessionPath 标识，跨重启稳定）。 */
export interface PluginOfficialSessionRunningEvent {
	sessionPath: string;
	running: boolean;
	sessionId?: string;
	/**
	 * 会话的工作目录，与这个会话成为当前会话时 `ConversationState.cwd` 相同。只有用户在桌面端
	 * 打开过的交互会话才有；旧宿主不提供。
	 */
	cwd?: string;
	/** `running: false` 时这一轮怎么结束的：正常结束、被用户中断或出错。旧宿主不提供。 */
	reason?: "agent_end" | "aborted" | "error";
}

/**
 * 会话文件此刻允许做什么。
 *
 * 同一份会话文件可能正被另一个运行时占用、或已不可读，宿主自己点会话时就是按这几
 * 位分流的（可续聊 / 只读查看 / 完全打不开）。插件在跳转前必须先看它，否则会把用户
 * 送进一个打不开的会话，且失败发生在导航之后、很难解释。
 */
export interface PluginOfficialSessionAccess {
	/** 能否读取历史。为 false 时连只读查看都不行。 */
	readHistory: boolean;
	/** 能否在对话页续聊。 */
	interactiveResume: boolean;
	rename: boolean;
	delete: boolean;
}

/** 会话历史条目（`official.sessions.list` 返回），按 `modifiedAt` 倒序。 */
export interface PluginOfficialSessionSummary {
	path: string;
	cwd?: string;
	firstMessage?: string;
	modifiedAt?: number;
	access: PluginOfficialSessionAccess;
}

/**
 * 导航目标。多数目标只要 `target`；`target: "new-session"` 这类带参数的目标另需
 * `cwd`（项目绝对路径），缺了会被宿主拒绝而不是跳到一个空页面。
 */
export interface PluginOfficialNavigationOpenInput {
	target: string;
	tab?: string;
	section?: string;
	/** 仅 `target: "new-session"` 使用：要新建会话的项目目录。 */
	cwd?: string;
	/**
	 * 仅 `target: "new-session"` 使用：预置到输入框的草稿文本，不发送，用户可继续编辑。
	 *
	 * 用输入框的文本形态书写行内 token（`@skill:名字` / `@mcp:名字` / `@/abs/path`），
	 * 宿主会把它们渲染成对应的 badge。在导航发生**之前**写入该 cwd 的新会话草稿位，
	 * 所以不会被新会话页自己的草稿恢复覆盖；该 cwd 上已有的未发送草稿会被替换。
	 */
	draft?: string;
}

/** 仅宿主验证为官方来源的插件可以调用；普通插件调用时由宿主拒绝。 */
export interface PluginOfficialApi {
	general: {
		getSettings(): Promise<PluginOfficialGeneralSettings>;
		setSettings(input: PluginOfficialGeneralSettingsUpdate): Promise<PluginOfficialGeneralSettingsUpdate>;
	};
	agent: {
		getExperimental(): Promise<PluginOfficialExperimentalSettings>;
		setExperimental(input: Partial<PluginOfficialExperimentalSettings>): Promise<PluginOfficialExperimentalSettings>;
		getImageGeneration(): Promise<PluginOfficialImageGenerationSettings>;
		setImageGeneration(
			input: PluginOfficialImageGenerationSettingsUpdate,
		): Promise<PluginOfficialImageGenerationSettings>;
		getVideoGeneration(): Promise<PluginOfficialVideoGenerationSettings>;
		setVideoGeneration(
			input: PluginOfficialVideoGenerationSettingsUpdate,
		): Promise<PluginOfficialVideoGenerationSettings>;
	};
	downloads: {
		list(): Promise<PluginOfficialDownloadItem[]>;
		cancel(id: string): Promise<void>;
	};
	storageUsage: {
		scan(): Promise<PluginOfficialStorageScan>;
		getLastScan(): Promise<PluginOfficialStorageScan | null>;
		/** 只接受最近一次扫描给出的条目 id，不接受路径。 */
		clean(ids: string[]): Promise<PluginOfficialStorageCleanResult>;
	};
	updater: {
		getState(): Promise<PluginOfficialUpdaterState>;
		getCurrentVersion(): Promise<string>;
		check(): Promise<PluginOfficialUpdaterState>;
		download(): Promise<PluginOfficialUpdaterState>;
		install(): Promise<void>;
		dismiss(): Promise<void>;
		cancel(): Promise<void>;
	};
	webhook: {
		list(): Promise<PluginOfficialWebhookEndpoint[]>;
		listProviders(): Promise<PluginOfficialWebhookProvider[]>;
		create(input: PluginOfficialWebhookCreateInput): Promise<PluginOfficialWebhookEndpoint>;
		update(id: string, input: PluginOfficialWebhookUpdateInput): Promise<PluginOfficialWebhookEndpoint>;
		setEnabled(id: string, enabled: boolean): Promise<PluginOfficialWebhookEndpoint>;
		delete(id: string): Promise<void>;
		test(id: string): Promise<PluginOfficialWebhookSendResult>;
		send(id: string, message: PluginOfficialWebhookMessage): Promise<PluginOfficialWebhookSendResult>;
	};
	skills: {
		list(cwd?: string): Promise<PluginOfficialSkillInfo[]>;
		getManifest(): Promise<Record<string, PluginOfficialInstalledSkill>>;
		setEnabled(name: string, enabled: boolean): Promise<{ name: string; enabled: boolean }>;
		uninstall(name: string, type?: "skill"): Promise<void>;
		/**
		 * 从能力市场按 slug 安装 skill（产品文案：能力）。
		 * 下载在主进程完成；密钥类凭证不经过此 API。
		 */
		installFromMarket(
			type: "skill",
			slug: string,
		): Promise<{ name: string; type: "skill"; version: string; updated: boolean }>;
		/** 读取蜂巢技能（用户目录或内置）；不存在或不是蜂巢技能时为 null。 */
		readSwarm(name: string): Promise<PluginOfficialSwarmSkill | null>;
		/**
		 * 在用户技能目录新建蜂巢技能。宿主强制写入 `disable-model-invocation: true` 与合法颜色；
		 * 同名技能已存在时失败，不覆盖。
		 */
		createSwarm(input: PluginOfficialSwarmSkillDraft): Promise<PluginOfficialSwarmSkill>;
		/** 修改用户的蜂巢技能，只改给出的字段；内置技能只读。 */
		updateSwarm(input: PluginOfficialSwarmSkillPatch): Promise<PluginOfficialSwarmSkill>;
		/** 删除用户的蜂巢技能；内置技能只读。 */
		deleteSwarm(name: string): Promise<{ name: string; description: string }>;
	};
	shortcuts: {
		listAvailableActions(): Array<{ id: string; defaultShortcut: string }>;
		get(): Promise<{ bindings: PluginOfficialShortcutBinding[]; quickPanel: PluginOfficialQuickPanelSettings }>;
		setBinding(id: string, shortcut: string): Promise<{ bindings: PluginOfficialShortcutBinding[] }>;
		resetBinding(id: string): Promise<{ bindings: PluginOfficialShortcutBinding[]; shortcut: string }>;
		resetAllBindings(): Promise<{ bindings: PluginOfficialShortcutBinding[] }>;
		setQuickPanelTrigger(trigger: PluginOfficialQuickPanelSettings["trigger"]): Promise<PluginOfficialQuickPanelSettings>;
		setQuickPanelBehavior(
			behavior: PluginOfficialQuickPanelSettings["postSendBehavior"],
		): Promise<PluginOfficialQuickPanelSettings>;
	};
	im: {
		getStatus(): Promise<PluginOfficialImStatus>;
		getLogs(limit?: number): Promise<PluginOfficialImLog[]>;
		setEnabled(enabled: boolean): Promise<{ status: unknown }>;
		restart(): Promise<{ status: unknown }>;
		setAgentModel(
			modelKey: string | null,
			reasoningLevel?: string,
		): Promise<{ status: unknown }>;
		assertModelKeyExists(modelKey: string): Promise<void>;
		/**
		 * 写入飞书凭证。Agent 应省略 appSecret 等密钥，由审批弹窗让用户手填。
		 * 空字符串密钥字段表示保持现有值不改。
		 */
		setFeishuConfig(input: {
			enabled?: boolean;
			appId?: string;
			appSecret?: string;
			verificationToken?: string;
			encryptKey?: string;
			baseUrl?: string;
		}): Promise<{ ok: boolean; error?: string }>;
	};
	mcp: {
		list(target?: PluginOfficialMcpTarget): Promise<PluginOfficialMcpServerSummary[]>;
		get(name: string, target?: PluginOfficialMcpTarget): Promise<PluginOfficialMcpServerDetail>;
		listNames(target?: PluginOfficialMcpTarget): Promise<string[]>;
		upsert(
			name: string,
			data: PluginOfficialMcpUpsertData,
			target?: PluginOfficialMcpTarget,
		): Promise<PluginOfficialMcpServerDetail>;
		setEnabled(name: string, enabled: boolean, target?: PluginOfficialMcpTarget): Promise<void>;
		remove(name: string, target?: PluginOfficialMcpTarget): Promise<void>;
	};
	models: {
		/**
		 * 用户当前可选的全部模型：本地配置的 provider **加上**登录后服务端下发的远程目录
		 * （Astravia Go 等，`remote: true`）。同一个 `provider/modelId` 以本地为准。
		 * 与宿主输入栏模型选择器同一口径。
		 */
		list(): Promise<{ defaultModel: string | null; providers: PluginOfficialProviderSummary[] }>;
		get(provider?: string): Promise<unknown>;
		probe(provider: string, model: string): Promise<{ ok: boolean; message?: string; error?: string }>;
		listProviderIds(): Promise<string[]>;
		assertModelKeyExists(modelKey: string, operation?: string): Promise<void>;
		setDefault(modelKey: string): Promise<{ defaultModel: string }>;
		upsertProvider(provider: string, data: PluginOfficialProviderUpsertData): Promise<PluginOfficialProviderDetail>;
		/** Removes the provider when present. Repeated removal is an idempotent no-op. */
		removeProvider(provider: string): Promise<void>;
	};
	projects: {
		list(): Promise<{
			workspacePath: string;
			projects: PluginOfficialProjectEntry[];
			archivedProjects: PluginOfficialProjectEntry[];
		}>;
		listSessions(cwd: string): Promise<unknown[]>;
		listRuntimeProjects(): Promise<unknown[]>;
		create(name: string, path?: string): Promise<PluginOfficialProjectEntry>;
		open(path: string, name?: string): Promise<PluginOfficialProjectEntry>;
		rename(path: string, name: string): Promise<PluginOfficialProjectEntry>;
		archive(path: string): Promise<void>;
		unarchive(path: string): Promise<void>;
		remove(path: string): Promise<void>;
	};
	plugins: {
		/** 正在运行的 Astravia 宿主支持的 Plugin API 版本（semver，如 `2.16.0`）。 */
		hostApiVersion(): Promise<string>;
		list(): Promise<PluginOfficialPluginSummary[]>;
		get(id: string): Promise<PluginOfficialPluginSummary>;
		setEnabled(id: string, enabled: boolean): Promise<PluginOfficialPluginSummary>;
		installFromUrl(
			url: string,
			options?: { initiator?: "plugin-cli" },
		): Promise<PluginOfficialPluginSummary>;
		installFromPath(
			path: string,
			options?: {
				initiator?: "plugin-cli" | "plugin-workbench";
				grantedPermissions?: string[];
				enable?: boolean;
				source?: "archive" | "npm";
				expectedSha256?: string;
				expectedId?: string;
				expectedVersion?: string;
				npm?: {
					packageName: string;
					requestedSpec: string;
					resolvedVersion: string;
					integrity?: string;
				};
			},
		): Promise<PluginOfficialPluginSummary>;
		uninstall(id: string): Promise<void>;
		reload(id: string): Promise<PluginOfficialPluginSummary>;
		grantPermissions(id: string, permissions: PluginPermission[]): Promise<PluginOfficialPluginSummary>;
		startDevWatch(id: string, projectDir: string): Promise<PluginOfficialPluginSummary>;
		stopDevWatch(id: string): Promise<void>;
		onChanged(handler: (event?: PluginOfficialPluginChangedEvent) => void): () => void;
	};
	dialog: {
		/** Open the host's native directory picker and return the selected absolute folder path, or null when cancelled. */
		selectFolder(): Promise<string | null>;
		saveCopy(sourcePath: string, options?: PluginOfficialSaveCopyOptions): Promise<string | null>;
		/**
		 * 打开原生文件选择框，并把选中文件的**内容**一起返回。
		 *
		 * 插件的 `ctx.fs` 只能读已授权的项目根，因此「选个文件再自己去读」这条路走不通；
		 * 这个接口不放宽任何目录授权，插件能看到的只有用户这次亲手选中的文件。
		 * 用户取消时返回空数组。
		 */
		openFiles(options?: PluginOfficialOpenFilesOptions): Promise<PluginOfficialOpenedFile[]>;
	};
	shell: {
		/**
		 * 在系统文件管理器里定位并选中这个路径。
		 *
		 * 与 `ui.openExternal` 分工：那个只放行 http/https，用来把链接交给浏览器；
		 * 这个只做「显示这个本地路径」，不能用来拉起任意协议。
		 */
		showItemInFolder(path: string): Promise<void>;
	};
	knowledge: {
		list(): Promise<PluginOfficialKnowledgeBase[]>;
		fileStatuses(): Promise<Record<string, unknown>>;
		isProcessing(): Promise<boolean>;
		getProcessing(): Promise<PluginOfficialKnowledgeProcessingSettings>;
		create(name: string): Promise<void>;
		rename(name: string, newName: string): Promise<void>;
		delete(name: string): Promise<void>;
		addFiles(kbId: string, paths: string[], move?: boolean): Promise<void>;
		deleteEntry(kbId: string, relPath: string): Promise<void>;
		scanNow(): Promise<{ skipped: boolean; reason?: string }>;
		retryFailed(): Promise<{ skipped: boolean; reason?: string }>;
		setProcessing(
			data: Partial<{
				enabled: boolean;
				pollIntervalMinutes: 3 | 5 | 10 | 30;
				processingModelKey: string | null;
				processingModelReasoningLevel: string | null;
				agentConcurrency: number;
				ocrConcurrency: number;
			}>,
		): Promise<PluginOfficialKnowledgeProcessingSettings>;
	};
	batchTasks: {
		listProjects(): Promise<unknown[]>;
		getProject(projectId: string): Promise<unknown>;
		listProjectIds(): Promise<string[]>;
		createProject(data: PluginOfficialBatchProjectCreateData): Promise<unknown>;
		updateProject(projectId: string, data: PluginOfficialBatchProjectUpdateData): Promise<unknown>;
		deleteProject(projectId: string): Promise<unknown>;
		runTask(projectId: string, taskId: string): Promise<unknown>;
		retryTask(projectId: string, taskId: string): Promise<unknown>;
		stopTask(projectId: string, taskId: string): Promise<unknown>;
		deleteTask(projectId: string, taskId: string): Promise<unknown>;
		resumeTask(projectId: string, taskId: string): Promise<unknown>;
		resumeTaskWithText(projectId: string, taskId: string, text: string): Promise<unknown>;
		deleteTaskSession(projectId: string, taskId: string): Promise<unknown>;
		batchDelete(projectId: string): Promise<unknown>;
		batchStart(projectId: string): Promise<unknown>;
		batchStop(projectId: string): Promise<unknown>;
		batchReset(projectId: string): Promise<unknown>;
		batchResetFailed(projectId: string, taskIds: string[]): Promise<unknown>;
	};
	scheduler: {
		listTasks(): Promise<unknown[]>;
		getTask(taskId: string): Promise<unknown>;
		listTaskIds(): Promise<string[]>;
		getHistory(taskId: string): Promise<unknown[]>;
		createTask(data: PluginOfficialSchedulerTaskCreateData): Promise<unknown>;
		updateTask(taskId: string, data: PluginOfficialSchedulerTaskUpdateData): Promise<unknown>;
		deleteTask(taskId: string): Promise<unknown>;
		setEnabled(taskId: string, enabled: boolean): Promise<unknown>;
		runNow(taskId: string): Promise<unknown>;
		abort(taskId: string): Promise<unknown>;
	};
	appearance: {
		help(): Promise<unknown>;
		get(): Promise<unknown>;
		set(input: {
			mode?: "light" | "dark" | "auto";
			themeId?: string;
			cursorStyle?: "default" | "stoat";
		}): Promise<unknown>;
		setLanguage(language: "zh" | "en"): Promise<unknown>;
		listThemeIds(): string[];
	};
	/**
	 * 后台会话编排。会话本体跑在主进程，创建后即使宿主停留在别的页面也会继续执行，
	 * 因此系统插件可以据此做「多任务并发派单」类工作台（如看板）。
	 */
	sessions: {
		/**
		 * 在 `cwd` 下新建一个会话；不发送任何 prompt。
		 *
		 * 传 `modelKey`（`provider/modelId`）时写入该会话的模型设置，后续无论是插件
		 * 继续 `prompt`、还是用户在对话页手动接着聊，都用这个模型；不传则跟随宿主全局默认。
		 */
		create(input: { cwd: string; title?: string; modelKey?: string }): Promise<PluginOfficialSessionHandle>;
		/**
		 * 向会话发起一轮对话。streaming 中会进入该会话的输入队列。
		 *
		 * `options.modelKey` 只钉住**这一轮**用哪个模型（不改会话设置）；要让整个会话
		 * 都用某个模型，在 `create` 时传 `modelKey`。
		 */
		prompt(
			sessionId: string,
			text: string,
			options?: { modelKey?: string },
		): Promise<{ status: "sent" | "queued" | "failed"; error?: { message: string } }>;
		/** 中止会话当前回合。 */
		abort(sessionId: string): Promise<void>;
		/** 重命名会话（写入会话文件标题），用于把看板卡片标题同步到会话列表。 */
		rename(sessionPath: string, name: string): Promise<void>;
		/** 列出某目录下的历史会话。 */
		list(cwd: string): Promise<PluginOfficialSessionSummary[]>;
		/** 当前处于 agent loop 中的会话文件路径快照。 */
		listRunning(): Promise<string[]>;
		/**
		 * 当前有会话在跑的项目 cwd（去重）。
		 *
		 * 需要「这个项目忙不忙」时用它，不要拿 `listRunning()` 的路径去比对 cwd：会话文件
		 * 默认落在按 cwd 编码的分片目录里，那个编码不可逆且会让不同项目撞进同一分片。
		 */
		listRunningCwds(): Promise<string[]>;
		/** 订阅运行态翻转；返回取消订阅函数。 */
		onRunningChanged(handler: (event: PluginOfficialSessionRunningEvent) => void): () => void;
		/** 把宿主导航到该会话的对话页。 */
		open(input: { cwd: string; sessionPath: string }): Promise<void>;
	};
	navigation: {
		help(): unknown;
		resolveOpen(input: PluginOfficialNavigationOpenInput): {
			hashPath: string;
			resolved: unknown;
		};
		open(input: PluginOfficialNavigationOpenInput): Promise<unknown>;
	};
}
