import type { FarsightActivityStore } from "./activity-store";
import type { FarsightCompanion } from "./companion";

const RUNTIME_KEY = "__astraviaFarsightRuntime_v1";

export interface FarsightServiceRuntimeStatus {
	phase: string;
	installed: boolean;
	message?: string;
}

export interface FarsightRuntime {
	companion: FarsightCompanion;
	store: FarsightActivityStore;
	/** 本地 EOU 权重下载完成后调用，确保受管服务已安装并启动。 */
	eouService?: {
		ensure(): Promise<void>;
		stop?(): Promise<void>;
		status?(): Promise<FarsightServiceRuntimeStatus>;
	};
	/** 本地 Qwen2.5-VL 受管服务（运行时按需创建 Python venv，不随包携带依赖）。 */
	qwenService?: {
		ensure(modelDir: string): Promise<void>;
		stop?(): Promise<void>;
		status?(): Promise<FarsightServiceRuntimeStatus>;
	};
	/** 语音反馈播报（执行/全双工回复），受偏好 ttsOn 控制。 */
	speak?: (text: string) => void;
	/** 打断当前语音播报（全双工 barge-in）。 */
	stopSpeaking?: () => void;
	/** 从胶囊打开宿主设置页（权限入口等）。 */
	openSettings?: () => void;
	/** 从胶囊打开并激活千里眼活动面板。 */
	openActivityTab?: () => void;
	/** 在宿主对话区打开 Agent 任务会话记录（类似蜂巢工蜂记录）。 */
	openSessionRecord?: (path: string, title?: string) => void;
	/** 在宿主对话区打开千里眼执行记录独立页。 */
	openRecordView?: (recordType: string, recordId: string, options?: { title?: string }) => void;
	/** 复用宿主文件预览打开交付物文件。 */
	previewFile?: (
		file: { path?: string; url?: string; name?: string },
		group?: Array<{ path?: string; url?: string; name?: string }>,
	) => void;
}

interface RuntimeHolder {
	[RUNTIME_KEY]?: FarsightRuntime;
}

/** 单例运行时挂在 globalThis，避免热重载后活动面板与悬浮胶囊读到不同实例。 */
export function setFarsightRuntime(runtime: FarsightRuntime | null): void {
	const holder = globalThis as unknown as RuntimeHolder;
	if (runtime) holder[RUNTIME_KEY] = runtime;
	else delete holder[RUNTIME_KEY];
}

export function getFarsightRuntime(): FarsightRuntime | null {
	return (globalThis as unknown as RuntimeHolder)[RUNTIME_KEY] ?? null;
}

/** 只有当前实例仍是全局运行时才清空：热重载时旧激活的清理晚于新激活不应抹掉新实例。 */
export function releaseFarsightRuntime(runtime: FarsightRuntime): void {
	const holder = globalThis as unknown as RuntimeHolder;
	if (holder[RUNTIME_KEY] === runtime) delete holder[RUNTIME_KEY];
}
