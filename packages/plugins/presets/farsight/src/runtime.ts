import type { FarsightActivityStore } from "./activity-store";
import type { FarsightCompanion } from "./companion";

const RUNTIME_KEY = "__astraviaFarsightRuntime_v1";

export interface FarsightRuntime {
	companion: FarsightCompanion;
	store: FarsightActivityStore;
	/** 本地 EOU 权重下载完成后调用，确保受管服务已安装并启动。 */
	eouService?: { ensure(): Promise<void>; stop?(): Promise<void> };
	/** 语音反馈播报（执行/全双工回复），受偏好 ttsOn 控制。 */
	speak?: (text: string) => void;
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
