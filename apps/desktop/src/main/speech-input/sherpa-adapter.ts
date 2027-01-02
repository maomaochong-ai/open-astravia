import { createRequire } from "node:module";
import { availableParallelism } from "node:os";
import type { SpeechModelPaths } from "./model-catalog.js";
import { resolveSherpaNativeModule } from "./platforms.js";

type NativeHandle = object;

interface SherpaNativeAddon {
	createOnlineRecognizer(config: object): NativeHandle;
	createOnlineStream(recognizer: NativeHandle): NativeHandle;
	acceptWaveformOnline(stream: NativeHandle, waveform: { samples: Float32Array; sampleRate: number }): void;
	inputFinished(stream: NativeHandle): void;
	isOnlineStreamReady(recognizer: NativeHandle, stream: NativeHandle): boolean;
	decodeOnlineStream(recognizer: NativeHandle, stream: NativeHandle): void;
	isEndpoint(recognizer: NativeHandle, stream: NativeHandle): boolean;
	reset(recognizer: NativeHandle, stream: NativeHandle): void;
	getOnlineStreamResultAsJson(recognizer: NativeHandle, stream: NativeHandle): string;
}

interface RecognitionResult {
	text: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function loadNativeAddon(): SherpaNativeAddon {
	// 包名按平台派生：win32-x64 / darwin-arm64 / darwin-x64 各自一个原生包；
	// 不支持的目标在这里直接报错，而不是去 require 一个不存在的模块。
	const moduleName = resolveSherpaNativeModule(process.platform, process.arch);
	const candidate: unknown = createRequire(import.meta.url)(moduleName);
	if (!isRecord(candidate)) throw new Error(`Invalid sherpa-onnx native module: ${moduleName}`);
	const requiredFunctions = [
		"createOnlineRecognizer",
		"createOnlineStream",
		"acceptWaveformOnline",
		"inputFinished",
		"isOnlineStreamReady",
		"decodeOnlineStream",
		"isEndpoint",
		"reset",
		"getOnlineStreamResultAsJson",
	] as const;
	if (requiredFunctions.some((name) => typeof candidate[name] !== "function")) {
		throw new Error("Incomplete sherpa-onnx native module");
	}
	return candidate as unknown as SherpaNativeAddon;
}

function parseRecognitionResult(value: string): RecognitionResult {
	const parsed: unknown = JSON.parse(value);
	if (!isRecord(parsed) || typeof parsed.text !== "string") {
		throw new Error("Invalid sherpa-onnx recognition result");
	}
	return { text: parsed.text.trim() };
}

export interface SherpaRecognitionUpdate {
	partial?: string;
	final?: string;
}

interface StreamState {
	stream: NativeHandle;
	lastPartial: string;
}

/**
 * 流式识别器。同一个 recognizer 可并行持有多个独立 stream（每个 session 一条），
 * 宿主输入栏与插件（如千里眼）各自开始会话时互不干扰、互不停止对方。
 */
export class SherpaStreamingRecognizer {
	private readonly addon: SherpaNativeAddon;
	private readonly recognizer: NativeHandle;
	private readonly sessions = new Map<string, StreamState>();

	constructor(
		model: SpeechModelPaths,
		private readonly sampleRate: number,
	) {
		this.addon = loadNativeAddon();
		this.recognizer = this.addon.createOnlineRecognizer({
			featConfig: { sampleRate, featureDim: 80 },
			modelConfig: {
				transducer: {
					encoder: model.encoder,
					decoder: model.decoder,
					joiner: model.joiner,
				},
				tokens: model.tokens,
				numThreads: Math.min(4, availableParallelism()),
				provider: "cpu",
				debug: 0,
			},
			decodingMethod: "greedy_search",
			maxActivePaths: 4,
			enableEndpoint: 1,
			rule1MinTrailingSilence: 2.4,
			rule2MinTrailingSilence: 1.2,
			rule3MinUtteranceLength: 20,
		});
	}

	start(sessionId: string): void {
		if (this.sessions.has(sessionId)) return;
		this.sessions.set(sessionId, { stream: this.addon.createOnlineStream(this.recognizer), lastPartial: "" });
	}

	accept(sessionId: string, samples: Float32Array): SherpaRecognitionUpdate | null {
		const state = this.sessions.get(sessionId);
		if (!state) return null;
		this.addon.acceptWaveformOnline(state.stream, { samples, sampleRate: this.sampleRate });
		this.decodeReady(state.stream);
		const text = this.getText(state.stream);
		if (this.addon.isEndpoint(this.recognizer, state.stream)) {
			this.addon.reset(this.recognizer, state.stream);
			state.lastPartial = "";
			return text ? { final: text } : {};
		}
		if (text && text !== state.lastPartial) {
			state.lastPartial = text;
			return { partial: text };
		}
		return {};
	}

	stop(sessionId: string): SherpaRecognitionUpdate | null {
		const state = this.sessions.get(sessionId);
		if (!state) return null;
		this.addon.inputFinished(state.stream);
		this.decodeReady(state.stream);
		const text = this.getText(state.stream);
		this.sessions.delete(sessionId);
		return text ? { final: text } : {};
	}

	cancel(sessionId: string): void {
		this.sessions.delete(sessionId);
	}

	private decodeReady(stream: NativeHandle): void {
		while (this.addon.isOnlineStreamReady(this.recognizer, stream)) {
			this.addon.decodeOnlineStream(this.recognizer, stream);
		}
	}

	private getText(stream: NativeHandle): string {
		return parseRecognitionResult(this.addon.getOnlineStreamResultAsJson(this.recognizer, stream)).text;
	}
}
