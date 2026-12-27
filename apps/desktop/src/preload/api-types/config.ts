import type { DesktopNotificationPreferences } from "../../shared/notification-preferences.js";
import type { SandboxDirectories, SandboxDirectoryProblem } from "../../shared/sandbox-directories.js";
import type {
	DesktopSessionAssistancePatch,
	DesktopSessionAssistancePreferences,
} from "../../shared/session-assistance-preferences.js";
import type { WorktreeCleanupSettings } from "../../shared/worktrees-ipc.js";
import type { ProjectEntry } from "./shared.js";

export type {
	BuiltinNotificationSoundId,
	DesktopNotificationPreferences,
	NotificationDeliveryScope,
	NotificationEventType,
} from "../../shared/notification-preferences.js";

export type DesktopProxyProtocol = "http" | "https";

/** 读取形态：不含口令，只说明「存过没有」。 */
export interface DesktopProxyConfigData {
	enabled: boolean;
	protocol: DesktopProxyProtocol;
	host: string;
	port: number;
	username: string;
	passwordConfigured: boolean;
}

/** 写入形态：省略 `password` 表示沿用已存口令，空串表示清除。 */
export interface DesktopProxyConfigPatchData {
	enabled?: boolean;
	protocol?: DesktopProxyProtocol;
	host?: string;
	port?: number;
	username?: string;
	password?: string;
}

export interface DesktopConfigData {
	schemaVersion: number;
	projects: ProjectEntry[];
	archivedProjects: ProjectEntry[];
	workspacePath: string;
	astraviaAppPath?: string;
	defaultExecutionMode?: "sandbox" | "full-access";
	readonly executionModeDefaultSource?: "factory" | "user" | "legacy-unconfirmed";
	/** 自动清理 worktree（设置 → 存储）。缺省不清理。 */
	worktreeCleanup?: WorktreeCleanupSettings;
	/** 沙箱会话长期放行的工作区外目录。 */
	sandboxDirectories?: SandboxDirectories;
	/** 未配置的辅助任务使用会话的模型与思考强度。 */
	sessionAssistance?: DesktopSessionAssistancePreferences;
	/** 输入框是否可引用 MCP（斜杠面板列出服务与工具）。缺省为开。 */
	inputMcpReferences?: boolean;
	/** 新会话的默认工作模式（agent_mode 轴）。缺省视为 "work"；已存在会话不受它影响。 */
	defaultAgentMode?: string;
	sandbox?: {
		status: "unknown" | "available" | "unavailable";
		backend: "bundled-bwrap" | "system-bwrap" | "macos-seatbelt" | "windows-host" | null;
		platform: NodeJS.Platform;
		binaryPath?: string;
		reason?: string;
		details?: string;
		checkedAt?: number;
		features?: {
			readRoots: boolean;
			writeRoots: boolean;
			denyRead: boolean;
			denyWrite: boolean;
			tempRootIsolation: boolean;
			networkIsolation: boolean;
			processTreeKill: boolean;
			passiveProbe: boolean;
			activeProbe: boolean;
		};
	};
	linuxSandbox?: {
		status: "unknown" | "available" | "unavailable";
		backend: "bundled-bwrap" | "system-bwrap" | null;
		reason?: string;
		details?: string;
		checkedAt?: number;
	};
	debugMode?: boolean;
	/** 系统通知总开关（「通用设置」）。缺省视为开启。 */
	notificationsEnabled?: boolean;
	/** Agent 事件的系统横幅、内置提示音与显示时机。 */
	notificationPreferences: DesktopNotificationPreferences;
	/** 对话里的网址链接默认打开位置。缺省视为 "builtin"（内置浏览器）。 */
	linkOpenTarget?: "builtin" | "system";
	/** 实验性功能开关分组（「Agent配置 → 扩展功能」）。缺省视为全部开启。 */
	experimental?: {
		/** Astravia CLI 提示词开关。仅对桌面端对话会话生效，缺省开。 */
		astraviaCli?: boolean;
		/** 输入预测开关。缺省关；批量/流转会话不适用。 */
		promptPrediction?: boolean;
		/** 适配通用 Agent Skill 开关。发现 ~/.agents/skills 与 <cwd>/.agents/skills，缺省开。 */
		agentSkills?: boolean;
		/**
		 * 按需加载工具：每次请求只带核心工具，其余列一行索引、用到再加载。缺省开。
		 * 关掉等于全量下发（旧行为）。
		 */
		deferredTools?: boolean;
	};
	/** 图片生成 Provider 偏好；空值表示自动选择。 */
	imageGeneration?: {
		textToImageProviderId?: string | null;
		textToImageModelId?: string | null;
		/** 由模型在每次生图时自选可用模型（「由 Agent 选择」）。 */
		textToImageModelChoice?: boolean | null;
		imageToImageProviderId?: string | null;
		imageToImageModelId?: string | null;
		/** 由模型在每次改图时自选可用模型（「由 Agent 选择」）。 */
		imageToImageModelChoice?: boolean | null;
	};
	/** 视频生成 Provider 偏好；每个生成方式空值表示自动选择。 */
	videoGeneration?: {
		textToVideoProviderId?: string | null;
		textToVideoModelId?: string | null;
		imageToVideoProviderId?: string | null;
		imageToVideoModelId?: string | null;
		referenceToVideoProviderId?: string | null;
		referenceToVideoModelId?: string | null;
		videoToVideoProviderId?: string | null;
		videoToVideoModelId?: string | null;
	};
	/** 默认「对话」项目的绝对路径（~/.astravia/conversation），主进程已确保目录存在。 */
	defaultConversationCwd?: string;
	/** im-gateway 自己的 cwd（~/.astravia/im-gateway/conversation），与桌面「对话」物理分家。 */
	defaultImConversationCwd?: string;
	/** 知识库加工设置。 */
	knowledgeBase?: {
		/** 知识库总开关。缺省开。关闭后禁用知识库工具、隐藏「知识检索」、停后台加工。 */
		enabled?: boolean;
		/** 轮询间隔（分钟）：3 / 5 / 10 / 30。缺省 5。后台加工跟随总开关。 */
		pollIntervalMinutes?: number;
		/** 加工会话使用的模型 key（provider/modelId）。缺省跟随默认模型。 */
		processingModelKey?: string;
		/** 加工模型的推理档位；未设置时按模型自身默认档。"off" 关闭思考。 */
		processingModelReasoningLevel?: string;
		/** 并发加工会话数（网络/LLM 限流）。缺省 3。 */
		agentConcurrency?: number;
		/** 并发本地 OCR 子进程数（CPU 限流）。缺省 1。 */
		ocrConcurrency?: number;
	};
	/** 知识库加工特殊项目的绝对路径（~/.astravia/knowledges/processing_records）。 */
	knowledgeProcessingCwd?: string;
	/** Appshot（全局手势捕获前台应用窗口为附件）设置。缺省不启用。 */
	appshot?: {
		/** 功能总开关。缺省 false。 */
		enabled?: boolean;
		/** 触发手势：同时按住左右两侧功能键。缺省 "both-shift"。 */
		gesture?: "both-shift" | "both-mod" | "both-alt";
	};
	/**
	 * 全局应用快捷键自定义绑定（设置 → 快捷键 → 全局快捷键）。
	 * 与 quickPanel 无关。
	 */
	shortcuts?: {
		/** actionId → 序列化组合键；缺省 id 表示使用默认键。 */
		bindings?: Record<string, string>;
	};
	/** 快捷面板（双击功能键唤出 Spotlight 式面板）设置。缺省不启用。 */
	quickPanel?: {
		/** 呼出触发：none=不启用；mod=双击 ⌘/Ctrl；alt=双击 ⌥/Alt；shift=双击 ⇧。缺省 none。 */
		trigger?: "none" | "mod" | "alt" | "shift";
		/** 发送后行为：foreground=打开主窗定位新会话；background=后台运行仅关面板。缺省 foreground。 */
		postSendBehavior?: "foreground" | "background";
	};
	/** 手机遥控本机：设备列表、云端中继开关与局域网端口。渲染层只读，改动走 remotePairing API。 */
	remoteControl?: {
		relayBaseUrl?: string;
		cloudEnabled: boolean;
		lanPort?: number;
		devices: Array<{
			id: string;
			name: string;
			renamed?: boolean;
			desktopControl?: boolean;
			mobileSecretHash: string;
			mobileIdentityKey?: string;
			createdAt: number;
			lastSeenAt?: number;
		}>;
	};
	/** 应用代理（「通用设置 → 网络代理」）。缺省不启用。 */
	proxy?: DesktopProxyConfigData;
}

/** `config.set` 的补丁形态：proxy 与 sessionAssistance 走补丁语义，其余字段整体覆盖。 */
export type DesktopConfigPatchData = Partial<
	Omit<DesktopConfigData, "proxy" | "sessionAssistance" | "sandboxDirectories">
> & {
	proxy?: DesktopProxyConfigPatchData;
	/** 按字段合并。 */
	sandboxDirectories?: Partial<SandboxDirectories>;
	sessionAssistance?: DesktopSessionAssistancePatch;
};

export interface ShortcutsBindingsChangedEvent {
	bindings: Record<string, string>;
}

export interface DesktopConfigApi {
	get(): Promise<DesktopConfigData>;
	set(config: DesktopConfigPatchData): Promise<void>;
	/** 目录能否加进沙箱放行列表；可以时返回 null。 */
	checkSandboxDirectory(path: string): Promise<SandboxDirectoryProblem | null>;
	/** 重新检测沙盒，不必重启应用；仍不可用时以最新原因拒绝。 */
	recheckSandbox(): Promise<void>;
	/** 全局快捷键绑定被 GUI 或 Action 更新后广播。 */
	onShortcutsChanged(handler: (event: ShortcutsBindingsChangedEvent) => void): () => void;
	/**
	 * 项目列表被主进程侧的写入者（插件的 `official.projects.*`、Action 等）改动后广播，
	 * 无载荷：收到后自行重读配置。渲染进程自己发起的增删不依赖它。
	 */
	onProjectsChanged(handler: () => void): () => void;
}
