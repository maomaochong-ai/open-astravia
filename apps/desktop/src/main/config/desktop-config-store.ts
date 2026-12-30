import { readFileSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { getAstraviaHomePath } from "@astravia/action-rpc";
import type { SshHost } from "@astravia/ssh-transport";
import { atomicWriteJSON, atomicWriteJSONAsync } from "@astravia/toolkit/atomic-write";
import { type AppIconChoice, normalizeAppIconChoice } from "../../shared/app-icon.js";
import { DESKTOP_DEFAULT_EXECUTION_MODE } from "../../shared/execution-mode-defaults.js";
import { isLanguagePreference, type LanguagePreference } from "../../shared/i18n/config.js";
import {
	DEFAULT_NOTIFICATION_PREFERENCES,
	type DesktopNotificationPreferences,
	normalizeNotificationPreferences,
} from "../../shared/notification-preferences.js";
import { normalizeSandboxDirectories, type SandboxDirectories } from "../../shared/sandbox-directories.js";
import type { DesktopSessionAssistancePreferences } from "../../shared/session-assistance-preferences.js";
import { normalizeShortcutsConfig, type ShortcutsConfig } from "../../shared/shortcuts.js";
import { normalizeWorktreeCleanup, type WorktreeCleanupSettings } from "../../shared/worktrees-ipc.js";
import { isAgentMode } from "../agent-modes/index.js";
import { DEFAULT_PROXY_CONFIG, type DesktopProxyConfig, normalizeProxyConfig } from "../proxy/proxy-settings.js";
import { DESKTOP_CONFIG_SCHEMA_VERSION, migrateDesktopConfig } from "./desktop/migrate-config.js";
import { mergeSessionAssistancePreferences } from "./session-assistance-preferences.js";

export interface ProjectEntry {
	path: string;
	name?: string;
}

/** 实验性功能开关分组（设置页「Agent配置 → 扩展功能」）。新增实验项只加一个键。 */
export interface ExperimentalConfig {
	/** Astravia CLI 提示词：开启后仅注入桌面端对话会话。缺省开。 */
	astraviaCli?: boolean;
	/** 输入预测：每轮正常回答后预测用户下一个可能输入的 prompt。缺省关。 */
	promptPrediction?: boolean;
	/** 适配通用 Agent Skill。缺省开。 */
	agentSkills?: boolean;
	/** 按需加载工具：非核心工具只留索引。缺省开。 */
	deferredTools?: boolean;
}

/** Agent 图片生成 Provider 偏好；未设置时沿用内置 Provider 优先策略。 */
export interface ImageGenerationConfig {
	textToImageProviderId?: string;
	textToImageModelId?: string;
	/** 由模型在每次生图时自选可用模型；为 true 时 Provider/Model 固定偏好不生效。 */
	textToImageModelChoice?: boolean;
	imageToImageProviderId?: string;
	imageToImageModelId?: string;
	/** 由模型在每次改图时自选可用模型；为 true 时 Provider/Model 固定偏好不生效。 */
	imageToImageModelChoice?: boolean;
}

/** Agent 视频生成 Provider 偏好；按生成方式分别记录 providerId / modelId，空值表示自动选择。 */
export interface VideoGenerationConfig {
	textToVideoProviderId?: string;
	textToVideoModelId?: string;
	imageToVideoProviderId?: string;
	imageToVideoModelId?: string;
	referenceToVideoProviderId?: string;
	referenceToVideoModelId?: string;
	videoToVideoProviderId?: string;
	videoToVideoModelId?: string;
}

export type ExecutionModeDefaultSource = "factory" | "user" | "legacy-unconfirmed";

export interface DesktopConfig {
	schemaVersion: number;
	projects: ProjectEntry[];
	archivedProjects: ProjectEntry[];
	workspacePath: string;
	defaultExecutionMode: "sandbox" | "full-access";
	/** defaultExecutionMode 的来源。legacy-unconfirmed 表示 v2 时代落盘的 full-access，需要用户确认一次。 */
	executionModeDefaultSource: ExecutionModeDefaultSource;
	/**
	 * 默认值从完全访问迁到沙盒的时刻（毫秒时间戳）。迁移只影响新会话：在此之前创建的会话
	 * 重新打开时仍用完全访问。没有迁移过、或用户之后又主动改了默认值时为空。
	 */
	fullAccessForSessionsBefore?: number;
	debugMode?: boolean;
	astraviaAppPath?: string;
	astraviaCliAppPath?: string;
	notificationsEnabled?: boolean;
	notificationPreferences: DesktopNotificationPreferences;
	/** 对话里的网址链接默认在哪打开（设置 → 通用）。缺省 builtin，即右侧活动面板的内置浏览器。 */
	linkOpenTarget?: LinkOpenTarget;
	language?: LanguagePreference;
	/**
	 * 斜杠面板里列出 MCP 服务与工具供引用（设置 → Agent 配置 → 在输入框中引用 MCP）。缺省关。
	 * 不放进 experimental：那一组由 agent-settings-service 按 capability 键整体改写。
	 */
	inputMcpReferences?: boolean;
	/** 新建会话的默认工作模式（合法值来自 main/agent-modes 模式注册表）。会话创建时固化进会话，改这里只影响之后新建的会话。 */
	defaultAgentMode?: string;
	experimental?: ExperimentalConfig;
	/** 应用代理（设置 → 通用设置 → 网络代理）。缺省不启用。 */
	proxy?: DesktopProxyConfig;
	imageGeneration?: ImageGenerationConfig;
	videoGeneration?: VideoGenerationConfig;
	knowledgeBase?: KnowledgeBaseConfig;
	shortcuts?: ShortcutsConfig;
	quickPanel?: QuickPanelConfig;
	appshot?: AppshotConfig;
	/** 自动标题与输入预测各自使用的模型（设置 → Agent 配置 → 个性化）；缺省跟随会话。 */
	sessionAssistance?: DesktopSessionAssistancePreferences;
	/** 主窗口界面缩放比例（设置 → 外观 → 界面大小）。缺省按 100%。 */
	uiZoomFactor?: number;
	/** 应用图标 id（设置 → 外观 → 应用图标）；缺省或未知值回落到出厂图标。 */
	appIconId?: AppIconChoice;
	/**
	 * 手机遥控本机的配置。设备列表为空时桌面端不开端口、不连中继，
	 * 移动端相关逻辑完全不加载。
	 */
	remoteControl?: RemoteControlConfig;
	/**
	 * 可作为远程项目宿主的 SSH 主机。
	 *
	 * 注意与上面的 `remoteControl` 是两件事：那个是「手机遥控本机」，这个是
	 * 「本机连到远端主机上开发」，方向相反。
	 *
	 * 只读投影：真身在 `ssh-hosts.json`（见 {@link writeSshHosts}），
	 * {@link updateDesktopConfig} 会忽略这个字段。
	 */
	sshHosts?: SshHost[];
	/** 自动清理 worktree（设置 → 存储）。缺省不清理。 */
	worktreeCleanup?: WorktreeCleanupSettings;
	/** 沙箱会话长期放行的工作区外目录（ADR-0190）；只能由用户在设置页改，不提供给 Agent 的动作。 */
	sandboxDirectories?: SandboxDirectories;
}

export interface RemoteControlDeviceRecord {
	/** 稳定设备 id，重新配对后保留。 */
	id: string;
	/** 当前配对 id；旧配置缺省时沿用 id。 */
	pairingId?: string;
	/** 当前凭据建立时间，与设备首次加入时间区分。 */
	pairedAt?: number;
	name: string;
	/** 用户在电脑上改过名字；此后不再用手机报上的名称覆盖。 */
	renamed?: boolean;
	/** 允许这部手机查看并操作电脑屏幕；缺省开启，用户可逐台关闭。 */
	desktopControl?: boolean;
	/**
	 * 这部手机按需订阅画面。经中继握手时电脑看不到手机的能力位，
	 * 所以一旦从局域网握手或订阅请求得知，就记下来。
	 */
	screenOnDemand?: boolean;
	/** 手机长期凭据的 SHA-256 hex；明文只在首次绑定前留在凭据库里。 */
	mobileSecretHash: string;
	/** 认证后钉住的手机身份公钥；旧配置缺省时是待清理的未领取邀请。 */
	mobileIdentityKey?: string;
	createdAt: number;
	lastSeenAt?: number;
	/** 最近一次通过设备状态告诉这部手机的中继地址；手机会跟着改，之后不必再到旧中继等它。 */
	relayAnnounced?: string;
}

export interface RemoteControlPendingPairing {
	pairingId: string;
	mobileSecretHash: string;
	expiresAt: number;
	/** 手动配对经用户批准后固定的身份。 */
	mobileIdentityKey?: string;
}

export interface RemoteControlConfig {
	relayBaseUrl?: string;
	/** 是否让已配对手机通过云端中继在外网访问；关闭时只保留局域网。 */
	cloudEnabled: boolean;
	lanPort?: number;
	devices: RemoteControlDeviceRecord[];
	pendingPairings?: RemoteControlPendingPairing[];
	/** 已撤销但尚未完成凭据库清理的配对，供崩溃后重试。 */
	retiredPairingIds?: string[];
}

export type AppshotGesture = "both-shift" | "both-mod" | "both-alt";

export interface AppshotConfig {
	enabled?: boolean;
	gesture?: AppshotGesture;
}

export type QuickPanelTrigger = "none" | "mod" | "alt" | "shift";

export interface QuickPanelConfig {
	trigger?: QuickPanelTrigger;
	postSendBehavior?: "foreground" | "background";
}

export interface KnowledgeBaseConfig {
	enabled?: boolean;
	pollIntervalMinutes?: number;
	processingModelKey?: string;
	processingModelReasoningLevel?: string;
	agentConcurrency?: number;
	ocrConcurrency?: number;
}

export const DEFAULT_CONVERSATION_CWD = join(getAstraviaHomePath(), "conversation");
export const DEFAULT_CONVERSATION_SESSION_DIR = join(DEFAULT_CONVERSATION_CWD, ".astravia", "sessions");
export const DEFAULT_IM_CONVERSATION_CWD = join(getAstraviaHomePath(), "im-gateway", "conversation");
export const DEFAULT_IM_CONVERSATION_SESSION_DIR = join(DEFAULT_IM_CONVERSATION_CWD, ".astravia", "sessions");
export const KB_PROCESSING_CWD = join(getAstraviaHomePath(), "knowledges", "processing_records");
export const KB_PROCESSING_SESSION_DIR = join(KB_PROCESSING_CWD, ".astravia", "sessions");

const CONFIG_PATH = join(getAstraviaHomePath(), "desktop-config.json");
/**
 * SSH 主机单独成文件，而不是 desktop-config.json 的一个字段。
 *
 * 开发版与已安装的正式版共用 `~/.astravia`。0.5.58 及更早版本按自己的字段白名单整份重写
 * desktop-config.json，不认识的 sshHosts 随之消失——它们被 astravia:// 链接、通知之类
 * 顺手拉起一次就够了，写回代码里再怎么保留未知字段也管不到已经发出去的旧版本。
 * 旧版本不知道这个文件，也就碰不到它。
 */
const SSH_HOSTS_PATH = join(getAstraviaHomePath(), "ssh-hosts.json");
const DEFAULT_CONFIG: DesktopConfig = {
	schemaVersion: DESKTOP_CONFIG_SCHEMA_VERSION,
	projects: [],
	archivedProjects: [],
	workspacePath: join(getAstraviaHomePath(), "workspace"),
	defaultExecutionMode: DESKTOP_DEFAULT_EXECUTION_MODE,
	executionModeDefaultSource: "factory",
	defaultAgentMode: "work",
	debugMode: false,
	notificationsEnabled: true,
	notificationPreferences: DEFAULT_NOTIFICATION_PREFERENCES,
	experimental: { astraviaCli: true, agentSkills: true },
	proxy: { ...DEFAULT_PROXY_CONFIG },
	imageGeneration: {},
	videoGeneration: {},
	shortcuts: { bindings: {} },
	quickPanel: { trigger: "none", postSendBehavior: "foreground" },
	appshot: { enabled: false, gesture: "both-shift" },
};

function migrateProjectEntries(entries: unknown): ProjectEntry[] {
	if (!Array.isArray(entries) || entries.length === 0) return [];
	if (typeof entries[0] === "string") {
		return (entries as string[]).map((path) => ({ path }));
	}
	return entries as ProjectEntry[];
}

export function normalizeExecutionMode(value: unknown): "sandbox" | "full-access" {
	return value === "full-access" ? "full-access" : DESKTOP_DEFAULT_EXECUTION_MODE;
}

export function normalizeExecutionModeDefaultSource(value: unknown): ExecutionModeDefaultSource {
	return value === "factory" || value === "user" || value === "legacy-unconfirmed" ? value : "factory";
}

export function withUserExecutionMode(config: DesktopConfig, mode: "sandbox" | "full-access"): DesktopConfig {
	return {
		...config,
		defaultExecutionMode: mode,
		executionModeDefaultSource: "user",
		fullAccessForSessionsBefore: nextFullAccessCutoff(config, mode),
	};
}

function nextFullAccessCutoff(config: DesktopConfig, mode: "sandbox" | "full-access"): number | undefined {
	if (config.executionModeDefaultSource === "legacy-unconfirmed") return mode === "sandbox" ? Date.now() : undefined;
	return mode === config.defaultExecutionMode ? config.fullAccessForSessionsBefore : undefined;
}

export function normalizeAgentMode(value: unknown): string {
	// 合法模式由 main/agent-modes 的 modes/*.md 注册表定义；无效值回落 work。
	return isAgentMode(value) ? value : "work";
}

const KB_POLL_INTERVALS = [3, 5, 10, 30];

export function normalizeKnowledgeBase(value: unknown): KnowledgeBaseConfig {
	if (typeof value !== "object" || value === null) {
		return { enabled: false, pollIntervalMinutes: 5 };
	}
	const input = value as Record<string, unknown>;
	const interval = typeof input.pollIntervalMinutes === "number" ? input.pollIntervalMinutes : 5;
	const clampInt = (candidate: unknown, fallback: number, min: number): number =>
		typeof candidate === "number" && Number.isFinite(candidate) && candidate >= min
			? Math.floor(candidate)
			: fallback;
	return {
		enabled: input.enabled === true,
		pollIntervalMinutes: interval === 0 || KB_POLL_INTERVALS.includes(interval) ? interval : 5,
		processingModelKey: typeof input.processingModelKey === "string" ? input.processingModelKey : undefined,
		processingModelReasoningLevel:
			typeof input.processingModelReasoningLevel === "string" ? input.processingModelReasoningLevel : undefined,
		agentConcurrency: clampInt(input.agentConcurrency, 3, 1),
		ocrConcurrency: clampInt(input.ocrConcurrency, 1, 1),
	};
}

export function normalizeQuickPanel(value: unknown): QuickPanelConfig {
	if (typeof value !== "object" || value === null) {
		return { trigger: "none", postSendBehavior: "foreground" };
	}
	const input = value as Record<string, unknown>;
	const trigger: QuickPanelTrigger =
		input.trigger === "mod" || input.trigger === "alt" || input.trigger === "shift" ? input.trigger : "none";
	return {
		trigger,
		postSendBehavior: input.postSendBehavior === "background" ? "background" : "foreground",
	};
}

export function normalizeShortcuts(value: unknown): ShortcutsConfig {
	return normalizeShortcutsConfig(value);
}

export function normalizeAppshot(value: unknown): AppshotConfig {
	if (typeof value !== "object" || value === null) return { enabled: false, gesture: "both-shift" };
	const input = value as Record<string, unknown>;
	const gesture: AppshotGesture =
		input.gesture === "both-shift" || input.gesture === "both-mod" || input.gesture === "both-alt"
			? input.gesture
			: "both-shift";
	return {
		enabled: input.enabled === true,
		gesture,
	};
}

export function normalizeExperimental(value: unknown): ExperimentalConfig {
	if (typeof value !== "object" || value === null) {
		return {
			astraviaCli: true,
			promptPrediction: false,
			agentSkills: true,
		};
	}
	const input = value as Record<string, unknown>;
	return {
		// Astravia 应用操作默认开启且不可关闭，忽略旧配置里保存过的 false。
		astraviaCli: true,
		promptPrediction: typeof input.promptPrediction === "boolean" ? input.promptPrediction : false,
		agentSkills: typeof input.agentSkills === "boolean" ? input.agentSkills : true,
	};
}

export function normalizeImageGeneration(value: unknown): ImageGenerationConfig {
	if (typeof value !== "object" || value === null) return {};
	const input = value as Record<string, unknown>;
	const nonEmptyString = (candidate: unknown): string | undefined =>
		typeof candidate === "string" && candidate.trim().length > 0 ? candidate : undefined;
	const textToImageProviderId = nonEmptyString(input.textToImageProviderId);
	const imageToImageProviderId = nonEmptyString(input.imageToImageProviderId);
	// 「由 Agent 选择」与固定 Provider 互斥：固定偏好存在时以固定偏好为准，选了由 Agent 选择则丢弃固定偏好。
	const textToImageModelChoice =
		textToImageProviderId === undefined && input.textToImageModelChoice === true ? true : undefined;
	const imageToImageModelChoice =
		imageToImageProviderId === undefined && input.imageToImageModelChoice === true ? true : undefined;
	return {
		textToImageProviderId,
		textToImageModelId: textToImageModelChoice === true ? undefined : nonEmptyString(input.textToImageModelId),
		textToImageModelChoice,
		imageToImageProviderId,
		imageToImageModelId: imageToImageModelChoice === true ? undefined : nonEmptyString(input.imageToImageModelId),
		imageToImageModelChoice,
	};
}

export function normalizeVideoGeneration(value: unknown): VideoGenerationConfig {
	if (typeof value !== "object" || value === null) return {};
	const input = value as Record<string, unknown>;
	const text = (key: string): string | undefined => {
		const candidate = input[key];
		return typeof candidate === "string" && candidate.trim().length > 0 ? candidate : undefined;
	};
	return {
		textToVideoProviderId: text("textToVideoProviderId"),
		textToVideoModelId: text("textToVideoModelId"),
		imageToVideoProviderId: text("imageToVideoProviderId"),
		imageToVideoModelId: text("imageToVideoModelId"),
		referenceToVideoProviderId: text("referenceToVideoProviderId"),
		referenceToVideoModelId: text("referenceToVideoModelId"),
		videoToVideoProviderId: text("videoToVideoProviderId"),
		videoToVideoModelId: text("videoToVideoModelId"),
	};
}

interface FileStatSignature {
	readonly exists: boolean;
	readonly mtimeNs: bigint;
	readonly ctimeNs: bigint;
	readonly size: bigint;
	readonly ino: bigint;
}

interface ConfigSyncCacheEntry {
	readonly configSig: FileStatSignature;
	readonly sshHostsSig: FileStatSignature;
	readonly value: DesktopConfig;
}

let readConfigSyncCache: ConfigSyncCacheEntry | null = null;

function readFileStatSignature(path: string): FileStatSignature {
	try {
		const info = statSync(path, { bigint: true });
		return {
			exists: true,
			mtimeNs: info.mtimeNs,
			ctimeNs: info.ctimeNs,
			size: info.size,
			ino: info.ino,
		};
	} catch {
		return {
			exists: false,
			mtimeNs: 0n,
			ctimeNs: 0n,
			size: 0n,
			ino: 0n,
		};
	}
}

function sameFileStatSignature(left: FileStatSignature, right: FileStatSignature): boolean {
	return (
		left.exists === right.exists &&
		left.mtimeNs === right.mtimeNs &&
		left.ctimeNs === right.ctimeNs &&
		left.size === right.size &&
		left.ino === right.ino
	);
}

function invalidateConfigSyncCache(): void {
	readConfigSyncCache = null;
}

export function readDesktopConfig(): Promise<DesktopConfig> {
	return enqueueDesktopConfigOperation(async () => {
		try {
			const raw: unknown = JSON.parse(await readFile(CONFIG_PATH, "utf8"));
			const result = migrateDesktopConfig(raw);
			const sshHosts = readSshHostsSync(result.config.sshHosts);
			if (result.migrated) {
				await atomicWriteJSONAsync(CONFIG_PATH, { ...result.config, sshHosts: undefined });
				invalidateConfigSyncCache();
			}
			return parseDesktopConfig(result.config, sshHosts);
		} catch {
			return { ...DEFAULT_CONFIG };
		}
	});
}

/**
 * `debugMode` 的热路径读取。
 *
 * 原先每轮对话结束时都要 `readConfigSync()` 一次（同步读文件 + 解析 + 迁移 + 读 SSH 主机）。
 * 配置随项目数增长，这一下会落在主线程上，而且只在「要不要记调试请求」这个开关上。
 * 这里记住上一次写入的版本号，写配置时递增——读到的永远是当前值，且没有同步 I/O。
 */
let debugModeCache: { version: number; value: boolean } | null = null;
let configWriteVersion = 0;

/** 配置写入后调用，让缓存失效。 */
export function noteDesktopConfigWrite(): void {
	configWriteVersion += 1;
}

export function isDebugModeEnabled(): boolean {
	if (debugModeCache && debugModeCache.version === configWriteVersion) return debugModeCache.value;
	const value = Boolean(readConfigSync().debugMode);
	debugModeCache = { version: configWriteVersion, value };
	return value;
}

/**
 * 只读回 `appIconId` 一个字段。启动期套用图标不该顺带做整份迁移与 SSH 主机读取——
 * 那些是给完整配置用的，放在这条路径上会拖慢应用就绪，且结果只有一个字符串。
 */
export function readAppIconIdSync(): unknown {
	try {
		const raw: unknown = JSON.parse(readFileSync(CONFIG_PATH, "utf8"));
		return raw && typeof raw === "object" ? (raw as Record<string, unknown>).appIconId : undefined;
	} catch {
		return undefined;
	}
}

export function readConfigSync(): DesktopConfig {
	const configSig = readFileStatSignature(CONFIG_PATH);
	const sshHostsSig = readFileStatSignature(SSH_HOSTS_PATH);
	if (
		readConfigSyncCache &&
		sameFileStatSignature(readConfigSyncCache.configSig, configSig) &&
		sameFileStatSignature(readConfigSyncCache.sshHostsSig, sshHostsSig)
	) {
		return structuredClone(readConfigSyncCache.value);
	}
	if (!configSig.exists) {
		const fallback = { ...DEFAULT_CONFIG };
		readConfigSyncCache = { configSig, sshHostsSig, value: structuredClone(fallback) };
		return fallback;
	}
	try {
		const raw = readFileSync(CONFIG_PATH, "utf8");
		const parsed = migrateAndParseDesktopConfig(JSON.parse(raw));
		// 若读路径触发了 legacy sshHosts 迁出写盘，刷新 sshHosts 签名避免下次误判失配。
		const nextSshHostsSig = readFileStatSignature(SSH_HOSTS_PATH);
		readConfigSyncCache = { configSig, sshHostsSig: nextSshHostsSig, value: structuredClone(parsed) };
		return parsed;
	} catch {
		return { ...DEFAULT_CONFIG };
	}
}

function migrateAndParseDesktopConfig(value: unknown): DesktopConfig {
	const result = migrateDesktopConfig(value);
	const sshHosts = readSshHostsSync(result.config.sshHosts);
	return parseDesktopConfig(result.config, sshHosts);
}

export type LinkOpenTarget = "builtin" | "system";

/** 只认两个值：写坏的、缺省的都按内置浏览器（默认值即最不容易“什么都没发生”的那个）。 */
export function normalizeLinkOpenTarget(value: unknown): LinkOpenTarget {
	return value === "system" ? "system" : "builtin";
}

function parseDesktopConfig(parsed: Record<string, unknown>, sshHosts: SshHost[] | undefined): DesktopConfig {
	return {
		schemaVersion:
			typeof parsed.schemaVersion === "number" && Number.isInteger(parsed.schemaVersion)
				? parsed.schemaVersion
				: DESKTOP_CONFIG_SCHEMA_VERSION,
		uiZoomFactor:
			typeof parsed.uiZoomFactor === "number" && Number.isFinite(parsed.uiZoomFactor)
				? parsed.uiZoomFactor
				: undefined,
		appIconId: normalizeAppIconChoice(parsed.appIconId),
		projects: migrateProjectEntries(parsed.projects),
		archivedProjects: migrateProjectEntries(parsed.archivedProjects),
		workspacePath:
			typeof parsed.workspacePath === "string"
				? expandTildePath(parsed.workspacePath)
				: DEFAULT_CONFIG.workspacePath,
		defaultExecutionMode: normalizeExecutionMode(parsed.defaultExecutionMode),
		executionModeDefaultSource: normalizeExecutionModeDefaultSource(parsed.executionModeDefaultSource),
		fullAccessForSessionsBefore:
			typeof parsed.fullAccessForSessionsBefore === "number" ? parsed.fullAccessForSessionsBefore : undefined,
		// 兼容 0.x 的旧字段名 agentMode（当时语义是全局工作模式），老用户配置不丢。
		defaultAgentMode: normalizeAgentMode(parsed.defaultAgentMode ?? parsed.agentMode),
		debugMode: typeof parsed.debugMode === "boolean" ? parsed.debugMode : false,
		astraviaAppPath: typeof parsed.astraviaAppPath === "string" ? parsed.astraviaAppPath : undefined,
		astraviaCliAppPath: typeof parsed.astraviaCliAppPath === "string" ? parsed.astraviaCliAppPath : undefined,
		notificationsEnabled: typeof parsed.notificationsEnabled === "boolean" ? parsed.notificationsEnabled : true,
		notificationPreferences: normalizeNotificationPreferences(parsed.notificationPreferences),
		linkOpenTarget: normalizeLinkOpenTarget(parsed.linkOpenTarget),
		language: isLanguagePreference(parsed.language) ? parsed.language : undefined,
		inputMcpReferences: parsed.inputMcpReferences === true,
		experimental: normalizeExperimental(parsed.experimental),
		proxy: normalizeProxyConfig(parsed.proxy),
		imageGeneration: normalizeImageGeneration(parsed.imageGeneration),
		videoGeneration: normalizeVideoGeneration(parsed.videoGeneration),
		knowledgeBase: normalizeKnowledgeBase(parsed.knowledgeBase),
		// 两组偏好都可缺失；存坏的条目单条丢弃，不让整份配置回退到默认。
		sessionAssistance: mergeSessionAssistancePreferences(undefined, parsed.sessionAssistance),
		shortcuts: normalizeShortcuts(parsed.shortcuts),
		quickPanel: normalizeQuickPanel(parsed.quickPanel),
		appshot: normalizeAppshot(parsed.appshot),
		remoteControl: normalizeRemoteControl(parsed.remoteControl),
		sshHosts,
		worktreeCleanup: normalizeWorktreeCleanup(parsed.worktreeCleanup),
		sandboxDirectories: normalizeSandboxDirectories(parsed.sandboxDirectories),
	};
}

/**
 * 读 `ssh-hosts.json`；文件还不存在时从 desktop-config 里的旧字段迁出。
 *
 * 迁移在读路径上立刻落盘，而不是等下一次写：两次启动之间旧版本随时可能把旧字段抹掉。
 */
function readSshHostsSync(legacy: unknown): SshHost[] | undefined {
	try {
		const parsed = JSON.parse(readFileSync(SSH_HOSTS_PATH, "utf8")) as { hosts?: unknown };
		return normalizeSshHosts(parsed.hosts) ?? [];
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") return [];
	}
	const migrated = normalizeSshHosts(legacy);
	if (migrated !== undefined) writeSshHostsSync(migrated);
	return migrated;
}

function writeSshHostsSync(hosts: readonly SshHost[]): void {
	atomicWriteJSON(SSH_HOSTS_PATH, { version: 1, hosts });
	invalidateConfigSyncCache();
}

/** SSH 主机列表的唯一写入口；调用方应是 SshHostService。 */
export async function writeSshHosts(hosts: readonly SshHost[]): Promise<void> {
	writeSshHostsSync(hosts);
}

export function normalizeRemoteControl(value: unknown): DesktopConfig["remoteControl"] {
	if (typeof value !== "object" || value === null) return undefined;
	const input = value as Record<string, unknown>;
	const devices = Array.isArray(input.devices)
		? input.devices.flatMap((entry): RemoteControlDeviceRecord[] => {
				if (typeof entry !== "object" || entry === null) return [];
				const record = entry as Record<string, unknown>;
				if (typeof record.id !== "string" || !record.id || typeof record.mobileSecretHash !== "string") return [];
				return [
					{
						id: record.id,
						pairingId: typeof record.pairingId === "string" && record.pairingId ? record.pairingId : record.id,
						pairedAt:
							typeof record.pairedAt === "number"
								? record.pairedAt
								: typeof record.createdAt === "number"
									? record.createdAt
									: 0,
						name: typeof record.name === "string" && record.name ? record.name : record.id,
						...(record.renamed === true ? { renamed: true } : {}),
						...(record.desktopControl === false ? { desktopControl: false } : {}),
						...(record.screenOnDemand === true ? { screenOnDemand: true } : {}),
						mobileSecretHash: record.mobileSecretHash,
						mobileIdentityKey:
							typeof record.mobileIdentityKey === "string" ? record.mobileIdentityKey : undefined,
						createdAt: typeof record.createdAt === "number" ? record.createdAt : 0,
						lastSeenAt: typeof record.lastSeenAt === "number" ? record.lastSeenAt : undefined,
						...(typeof record.relayAnnounced === "string" ? { relayAnnounced: record.relayAnnounced } : {}),
					},
				];
			})
		: [];
	const pendingPairings = Array.isArray(input.pendingPairings)
		? input.pendingPairings.flatMap((entry): RemoteControlPendingPairing[] => {
				if (typeof entry !== "object" || entry === null) return [];
				const pending = entry as Record<string, unknown>;
				if (
					typeof pending.pairingId !== "string" ||
					!pending.pairingId ||
					typeof pending.mobileSecretHash !== "string" ||
					typeof pending.expiresAt !== "number" ||
					!Number.isFinite(pending.expiresAt) ||
					(pending.mobileIdentityKey !== undefined && typeof pending.mobileIdentityKey !== "string")
				)
					return [];
				return [
					{
						pairingId: pending.pairingId,
						mobileSecretHash: pending.mobileSecretHash,
						expiresAt: pending.expiresAt,
						...(typeof pending.mobileIdentityKey === "string"
							? { mobileIdentityKey: pending.mobileIdentityKey }
							: {}),
					},
				];
			})
		: [];
	const lanPort =
		typeof input.lanPort === "number" &&
		Number.isInteger(input.lanPort) &&
		input.lanPort > 0 &&
		input.lanPort < 65_536
			? input.lanPort
			: undefined;
	// 旧版单设备配对（pairingId/inputEnabled）已随协议 v1 一起作废，直接丢弃。
	return {
		relayBaseUrl: typeof input.relayBaseUrl === "string" ? input.relayBaseUrl : undefined,
		cloudEnabled: input.cloudEnabled !== false,
		lanPort,
		devices,
		...(pendingPairings.length ? { pendingPairings } : {}),
		...(Array.isArray(input.retiredPairingIds)
			? {
					retiredPairingIds: input.retiredPairingIds.filter(
						(id): id is string => typeof id === "string" && id.length > 0,
					),
				}
			: {}),
	};
}

/**
 * 逐条校验持久化的 SSH 主机。
 *
 * 配置文件可能被用户手工编辑，也可能来自更旧的版本。缺 id 或缺连接目标的条目直接
 * 丢弃而不是补默认值——一个指向错误主机的条目会让远程项目静默连到别的机器上。
 */
function normalizeSshHosts(value: unknown): SshHost[] | undefined {
	if (!Array.isArray(value)) return undefined;
	const hosts: SshHost[] = [];
	for (const raw of value) {
		if (typeof raw !== "object" || raw === null) continue;
		const input = raw as Record<string, unknown>;
		const id = typeof input.id === "string" ? input.id.trim() : "";
		const target = typeof input.target === "string" ? input.target.trim() : "";
		if (id.length === 0 || target.length === 0) continue;
		const port = typeof input.port === "number" && Number.isInteger(input.port) ? input.port : undefined;
		const label = typeof input.label === "string" && input.label.trim().length > 0 ? input.label.trim() : target;
		const source = input.source === "ssh-config" ? ("ssh-config" as const) : ("manual" as const);
		// 密码登录时私钥路径没有意义：读盘路径与写入路径用同一条规则，否则旧配置里的残留会被带回来。
		const usePassword = input.authMethod === "password";
		// `kind` 决定这条记录怎么连：`wsl` 走 `wsl.exe`，缺省的 `ssh` 走系统 ssh。丢了它，
		// 本机发行版会变成「用 ssh 连一台名叫 Ubuntu 的主机」，报的是主机名解析失败。
		// 与 normalizeSshHostInput 同义：wsl 条目上的 ssh 专有字段没有意义，不保留。
		if (input.kind === "wsl") {
			hosts.push({ kind: "wsl", id, label, target, source });
			continue;
		}
		hosts.push({
			id,
			label,
			target,
			...(port !== undefined && port > 0 && port <= 65535 ? { port } : {}),
			...(!usePassword && typeof input.identityFile === "string" && input.identityFile.trim().length > 0
				? { identityFile: input.identityFile.trim() }
				: {}),
			source,
			...(usePassword ? { authMethod: "password" as const } : {}),
			...(typeof input.credentialRef === "string" && input.credentialRef.length > 0
				? { credentialRef: input.credentialRef }
				: {}),
		});
	}
	return hosts;
}

export type DesktopConfigUpdater = (current: DesktopConfig) => DesktopConfig | Promise<DesktopConfig>;

let desktopConfigOperationQueue: Promise<void> = Promise.resolve();

function enqueueDesktopConfigOperation<T>(operation: () => Promise<T>): Promise<T> {
	const result = desktopConfigOperationQueue.then(operation, operation);
	desktopConfigOperationQueue = result.then(
		() => undefined,
		() => undefined,
	);
	return result;
}

/**
 * 在进程内唯一的配置写队列上读取最新快照、修改并原子落盘。
 *
 * 新旧版本可能共用同一份配置，磁盘上本版本不认识的字段会原样保留。已知字段仍以 updater
 * 返回值为准，显式赋 `undefined` 的键在序列化时被删除。SSH 主机有独立事实源，不随这里
 * 的只读投影写回。
 *
 * updater 必须只计算下一份配置，不应在里面再次读写 desktop config。它可以执行异步
 * 计算，但会占住写队列；调用方应先完成与配置无关的 I/O，再进入这里提交最小修改。
 */
export function updateDesktopConfig(update: DesktopConfigUpdater): Promise<DesktopConfig> {
	return enqueueDesktopConfigOperation(async () => {
		const raw = readRawConfigSync();
		const migrated = migrateDesktopConfig(raw).config;
		// 迁移没来得及发生时（文件由外部写入、本进程还没读过）先把旧字段迁出，再从这里删掉。
		const sshHosts = readSshHostsSync(migrated.sshHosts);
		const current = parseDesktopConfig(migrated, sshHosts);
		const next = await update(current);
		if (next === current) return current;
		// sshHosts 由 writeSshHosts 独占：调用方手里的 DesktopConfig 只是只读投影，不能写回。
		const notificationPreferences = preserveFutureNotificationFields(raw, next.notificationPreferences);
		noteDesktopConfigWrite();
		await atomicWriteJSONAsync(CONFIG_PATH, {
			...raw,
			...next,
			notificationPreferences,
			sshHosts: undefined,
		});
		invalidateConfigSyncCache();
		return next;
	});
}

function preserveFutureNotificationFields(
	raw: Record<string, unknown>,
	preferences: DesktopNotificationPreferences,
): DesktopNotificationPreferences | Record<string, unknown> {
	if (typeof raw.schemaVersion !== "number" || raw.schemaVersion <= DESKTOP_CONFIG_SCHEMA_VERSION) return preferences;
	if (typeof raw.notificationPreferences !== "object" || raw.notificationPreferences === null) return preferences;
	const future = raw.notificationPreferences as Record<string, unknown>;
	const futureEvents =
		typeof future.events === "object" && future.events !== null ? (future.events as Record<string, unknown>) : {};
	const events = Object.fromEntries(
		Object.entries(preferences.events).map(([event, value]) => {
			const futureEvent = futureEvents[event];
			return [
				event,
				typeof futureEvent === "object" && futureEvent !== null
					? { ...(futureEvent as Record<string, unknown>), ...value }
					: value,
			];
		}),
	);
	return { ...future, ...preferences, events: { ...futureEvents, ...events } };
}

function readRawConfigSync(): Record<string, unknown> {
	try {
		const parsed: unknown = JSON.parse(readFileSync(CONFIG_PATH, "utf8"));
		return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
			? (parsed as Record<string, unknown>)
			: {};
	} catch {
		return {};
	}
}

export async function persistAstraviaCliPaths(paths: {
	astraviaAppPath: string;
	astraviaCliAppPath: string;
}): Promise<void> {
	await updateDesktopConfig((config) =>
		config.astraviaAppPath === paths.astraviaAppPath && config.astraviaCliAppPath === paths.astraviaCliAppPath
			? config
			: { ...config, ...paths },
	);
}

export function expandTildePath(path: string): string {
	if (path.startsWith("~/") || path === "~") {
		return join(homedir(), path.slice(1));
	}
	return path;
}
