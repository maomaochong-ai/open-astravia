/** 复用宿主流式语音输入（ADR-0070）的 preload API；插件只订阅识别事件，不拥有麦克风。 */

export interface HostSpeechInputStatus {
	supported: boolean;
	phase: "unsupported" | "unavailable" | "ready" | "loading" | "listening" | "stopping" | "error";
	modelId: string;
}

export type HostSpeechInputEvent =
	| { type: "status"; status: HostSpeechInputStatus }
	| { type: "partial"; sessionId: string; text: string }
	| { type: "final"; sessionId: string; text: string }
	| { type: "error"; sessionId?: string; code: string };

export interface HostSpeechInputApi {
	getStatus(): Promise<HostSpeechInputStatus>;
	start(): Promise<{ sessionId: string }>;
	stop(sessionId: string): Promise<void>;
	cancel(sessionId: string): Promise<void>;
	onEvent(handler: (event: HostSpeechInputEvent) => void): () => void;
}

interface AstraviaHostWindow {
	astravia?: {
		speechInput?: HostSpeechInputApi;
	};
}

export function getHostSpeechInput(): HostSpeechInputApi | null {
	const host = (window as unknown as AstraviaHostWindow).astravia;
	return host?.speechInput ?? null;
}
