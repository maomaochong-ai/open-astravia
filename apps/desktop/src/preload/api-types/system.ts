import type { Transport } from "@astravia/ai";
import type { GitToolStatus, RuntimeStatus, RuntimesStatus, RuntimeType } from "../../main/runtimes/types.js";
import type { UserMessageClipboardPasteResult, UserMessageClipboardWriteRequest } from "../../shared/clipboard.js";

export type ExternalApplicationKind = "editor" | "file-manager" | "terminal" | "other";

export interface ExternalApplication {
	id: string;
	name: string;
	applicationPath: string;
	/** 用途分类：菜单据此排序并挑图标。 */
	kind: ExternalApplicationKind;
	isDefault: boolean;
	/** 应用自己的图标（PNG data URL）；取不到时省略，调用方退回按 `kind` 的通用图标。 */
	iconUrl?: string;
}

export interface DesktopShellApi {
	showInFolder(fullPath: string): Promise<void>;
	showItemInFolder(fullPath: string): Promise<void>;
	openExternal(url: string): Promise<void>;
	/**
	 * 列出能打开指定路径的外部应用（macOS / Windows / Linux 三平台均支持）。
	 * `targetPath` 为 null 时只返回本机装了哪些编辑器/终端/文件管理器。
	 */
	listExternalApplications(targetPath: string | null): Promise<ExternalApplication[]>;
	/** 用指定应用打开路径；`targetPath` 为 null 时只启动该应用。 */
	openPathWithApplication(targetPath: string | null, appId: string, kind: ExternalApplicationKind): Promise<void>;
	/** 用系统默认应用打开路径。 */
	openPathWithDefaultApplication(targetPath: string): Promise<void>;
}

export interface DesktopClipboardApi {
	/**
	 * 把单张图片写入系统剪贴板。普通文本直接用 renderer 的 navigator.clipboard.writeText；
	 * 图片及图文富消息走原生剪贴板，因为 ClipboardItem 的平台支持并不一致。
	 */
	writeImage(dataUrl: string): Promise<void>;
	/** Atomically writes plain text, rich HTML, and the first native image. */
	writeUserMessage(request: UserMessageClipboardWriteRequest): Promise<void>;
	/** Persists a Astravia-authored rich message directly from the native clipboard. */
	pasteUserMessage(sessionId: string): Promise<UserMessageClipboardPasteResult | null>;
}

export interface DesktopWindowApi {
	minimize(): Promise<void>;
	maximize(): Promise<void>;
	close(): Promise<void>;
	isMaximized(): Promise<boolean>;
	onMaximizedChanged(handler: (isMaximized: boolean) => void): () => void;
	/** 切换窗口全屏，返回切换后的状态。 */
	toggleFullScreen(): Promise<boolean>;
	isFullScreen(): Promise<boolean>;
	onFullScreenChanged(handler: (isFullScreen: boolean) => void): () => void;
	/** 切换窗口置顶，返回切换后的状态。 */
	toggleAlwaysOnTop(): Promise<boolean>;
	isAlwaysOnTop(): Promise<boolean>;
	/**
	 * 截取本窗口指定区域（DIP 坐标，如 getBoundingClientRect 所得）为 PNG，
	 * 经保存对话框落盘。返回保存路径，用户取消返回 null。
	 */
	captureRegion(
		rect: { x: number; y: number; width: number; height: number },
		defaultFileName: string,
	): Promise<string | null>;
	/**
	 * 调整界面缩放一档（or reset），返回调整后的级别；0 为 100%。
	 * 非 mac 平台没有菜单栏，缩放快捷键只能走这里。
	 */
	zoom(direction: "in" | "out" | "reset"): Promise<number>;
	/** 同步原生窗口底色，避免拖拽调整大小时新露出的边缘出现黑/白条。 */
	setBackgroundColor(color: string): Promise<void>;
}

export interface DesktopSettingsApi {
	getServerUrl(): Promise<string>;
	getSiteUrl(): Promise<string>;
	getModelTransport(): Promise<Transport>;
	setModelTransport(transport: Transport): Promise<Transport>;
}

/** 套餐配额窗口：5 小时 / 周 / 月三档。 */
export interface SubscriptionWindow {
	kind: "5h" | "week" | "month";
	limit: number;
	consumed: number;
	/** RFC3339 时间字符串，窗口重置时刻。 */
	reset_at: string;
}

/** GET /subscription/me 的业务数据（已 unwrap data）。 */
export interface SubscriptionStatus {
	active: boolean;
	go_enabled: boolean;
	tier_id?: string;
	tier_name?: string;
	badge_text?: string;
	badge_color?: string;
	description?: string;
	/** RFC3339 到期时间。 */
	expires_at?: string;
	windows?: SubscriptionWindow[];
}

export interface DesktopSubscriptionApi {
	/** 拉取当前用户的套餐状态。失败返回 status:null + error。 */
	getStatus(): Promise<{ status: SubscriptionStatus | null; error?: string }>;
}

export interface DesktopTrayApi {
	setQuitBehavior(hideToTray: boolean): Promise<void>;
	getQuitBehavior(): Promise<boolean>;
	setTooltip(text: string): Promise<void>;
}

// ─── Permissions (macOS TCC) ───
export type PermissionKind = "full-disk-access" | "accessibility" | "notifications" | "screen-recording" | "microphone";
export type PermissionStatus = "granted" | "denied" | "unknown";
export interface PermissionsSnapshot {
	fullDiskAccess: PermissionStatus;
	accessibility: PermissionStatus;
	notifications: PermissionStatus;
	screenRecording: PermissionStatus;
	/** 麦克风（Windows / macOS 均可查询）；其他平台为 unknown。 */
	microphone: PermissionStatus;
}
export interface DesktopPermissionsApi {
	checkAll(): Promise<PermissionsSnapshot>;
	openPane(kind: PermissionKind): Promise<void>;
}

/** 托管运行时(环境管理面板)。 */
export interface DesktopRuntimesApi {
	getStatus(): Promise<RuntimesStatus>;
	/** 强制重新获取(内置 vendor 拷贝,失败回退下载)推荐版本。 */
	reinstall(type: RuntimeType): Promise<RuntimeStatus>;
	/** 重新探测系统已装运行时。 */
	redetect(): Promise<RuntimesStatus>;
	/** macOS 调起系统安装窗口后立即返回；Windows 下载托管 MinGit 后返回。 */
	installGit(): Promise<GitToolStatus>;
	/** 这台机器上可用的命令 shell 候选，按推荐顺序排列。**不含版本号**，很快返回。 */
	listShellCandidates(): Promise<ShellCandidate[]>;
	/**
	 * 给已知路径补上版本号与区分名。
	 *
	 * 单独一个调用是为了让设置页先用 `listShellCandidates` 把候选渲染出来，再异步补版本：
	 * 探测版本要起 pwsh，约 360ms，串进第一次调用会让整页等一秒多。
	 */
	probeShellVersions(paths: readonly string[]): Promise<ShellCandidate[]>;
	/** 当前生效的 `shellPath`；未设置时为 null（即自动选择）。 */
	getShellPath(): Promise<string | null>;
	/** 写入 `shellPath`；传 null 表示回到自动选择。 */
	setShellPath(path: string | null): Promise<void>;
}

/** 一个可选的命令 shell。`kind` 决定调用参数，见 `resolveNodeShell`。 */
export interface ShellCandidate {
	path: string;
	kind: "powershell" | "posix" | "cmd" | "wsl-launcher" | "unknown";
	name: string;
	/** 同种壳的区分名，例如 `PowerShell 7` 与 `Windows PowerShell 5.1`；界面优先显示它。 */
	qualifier?: string;
	version?: string;
}
