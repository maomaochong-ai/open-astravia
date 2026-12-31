/** 复用宿主提供的流式语音输入；插件只驱动与订阅识别结果，不直接访问麦克风。 */
import type { PluginSpeechApi, PluginSpeechEvent, PluginSpeechStatus } from "@astravia-org/plugin-sdk";

export type HostSpeechInputStatus = PluginSpeechStatus;
export type HostSpeechInputEvent = PluginSpeechEvent;

export interface HostSpeechInputApi {
	getStatus(): Promise<HostSpeechInputStatus>;
	start(): Promise<{ sessionId: string }>;
	pushAudio(sessionId: string, samples: Float32Array): void;
	stop(sessionId: string): Promise<void>;
	cancel(sessionId: string): Promise<void>;
	onEvent(handler: (event: HostSpeechInputEvent) => void): () => void;
}

let hostSpeech: PluginSpeechApi | null = null;

export function setHostSpeechInput(api: PluginSpeechApi | null): void {
	hostSpeech = api;
}

/** 释放桥接时核对 owner，避免旧激活的清理抹掉新激活注入的宿主能力。 */
export function releaseHostSpeechInput(api: PluginSpeechApi): void {
	if (hostSpeech === api) hostSpeech = null;
}

export function getHostSpeechInput(): HostSpeechInputApi | null {
	const api = hostSpeech;
	if (!api) return null;
	return {
		getStatus: () => api.getStatus(),
		start: () => api.start(),
		pushAudio: (sessionId, samples) => api.pushAudio(sessionId, samples),
		stop: (sessionId) => api.stop(sessionId),
		cancel: (sessionId) => api.cancel(sessionId),
		onEvent: (handler) => {
			const disposable = api.onEvent(handler);
			return () => disposable.dispose();
		},
	};
}
