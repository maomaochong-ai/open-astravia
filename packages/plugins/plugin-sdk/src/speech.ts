import type { Disposable } from "./disposable.js";

export type PluginSpeechPhase =
	| "unsupported"
	| "unavailable"
	| "ready"
	| "loading"
	| "listening"
	| "stopping"
	| "error";

export type PluginSpeechErrorCode =
	| "unsupported-platform"
	| "bundled-model-missing"
	| "bundled-model-invalid"
	| "recognizer-start-failed"
	| "recognizer-failed"
	| "microphone-denied"
	| "microphone-silent";

export interface PluginSpeechStatus {
	supported: boolean;
	phase: PluginSpeechPhase;
	modelId: string;
	errorCode?: PluginSpeechErrorCode;
}

export type PluginSpeechEvent =
	| { type: "status"; status: PluginSpeechStatus }
	| { type: "partial"; sessionId: string; text: string }
	| { type: "final"; sessionId: string; text: string }
	| { type: "error"; sessionId?: string; code: PluginSpeechErrorCode };

/**
 * 宿主流式语音输入（`speech.input` 权限）。插件只驱动与订阅识别结果，不直接持有麦克风。
 */
export interface PluginSpeechApi {
	getStatus(): Promise<PluginSpeechStatus>;
	start(): Promise<{ sessionId: string }>;
	/** 推送 16 kHz 单声道 PCM 音频块；插件负责采集麦克风并在结束后停止推送。 */
	pushAudio(sessionId: string, samples: Float32Array): void;
	stop(sessionId: string): Promise<void>;
	cancel(sessionId: string): Promise<void>;
	/**
	 * Speak a short assistant reply with the host's system speech synthesizer.
	 * Host-specific; old hosts may omit it, so callers should check before use.
	 */
	speak?(text: string): Promise<void>;
	/**
	 * Interrupt the current spoken reply (full-duplex barge-in). Plugin API `^2.32.0`;
	 * old hosts omit it, so callers should check before use and fall back to their own TTS.
	 */
	cancelSpeak?(): Promise<void>;
	onEvent(listener: (event: PluginSpeechEvent) => void): Disposable;
}
