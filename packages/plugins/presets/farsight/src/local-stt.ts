/**
 * 本地精修语音识别：麦克风整句采集 → 16kHz WAV → SenseVoiceSmall 优先、Whisper 回退。
 * 全部指向本机回环端点，不上传云端；服务不可达时返回 null，由调用方回退流式识别。
 */
import { SpeechNoiseGate } from "./audio-enhance";
import { resampleToInt16 } from "./duplex-client";

export const SENSEVOICE_TRANSCRIBE_URL = "http://127.0.0.1:8081/v1/audio/transcriptions";
export const WHISPER_TRANSCRIBE_URL = "http://127.0.0.1:8080/v1/audio/transcriptions";
export const LOCAL_STT_SAMPLE_RATE = 16_000;

const SENSEVOICE_TIMEOUT_MS = 8_000;
const WHISPER_TIMEOUT_MS = 10_000;
const MIN_UTTERANCE_SECONDS = 0.3;
const DEFAULT_SILENCE_MS = 900;
const DEFAULT_SPEECH_THRESHOLD = 0.015;
const DEFAULT_MAX_UTTERANCE_MS = 15_000;

// 静音、呼吸声或点击噪声上常见的 ASR 幻觉。
const NOISE_PATTERNS: readonly RegExp[] = [
	/^[\s.,!?;:，。！？；：…\-—~·、'"()[\]{}]+$/,
	/^[a-zA-Z]{1,2}[.!?,，。]*$/,
	/^(谢谢观看|感谢观看|字幕|请订阅|点赞|谢谢大家|嗯|啊|哦|呃|额|喂|哈|唉|咳)[。！!.,\s]*$/,
	/^(thank you|thanks for watching|subtitles|you|bye|mbc|amara\.org|uh|um|oh|ah|hmm)[.!,\s]*$/i,
	/^以下是中文与英文混合/,
];

/** 清洗转写文本：折叠空白、过滤单字噪声与常见幻觉，保留紧急指令「停」。 */
export function cleanTranscript(raw: string): string {
	const cleaned = raw.replace(/\s+/g, " ").trim();
	if (!cleaned) return "";
	const stripped = cleaned.replace(/[。！!.,，？?\s]/g, "");
	if (stripped.length <= 1 && stripped !== "停") return "";
	for (const pattern of NOISE_PATTERNS) {
		if (pattern.test(cleaned)) return "";
	}
	return cleaned;
}

/** 把 16-bit 单声道 PCM 编码为标准 RIFF/WAVE 字节。 */
export function encodeWav(pcm: Int16Array, sampleRate = LOCAL_STT_SAMPLE_RATE): ArrayBuffer {
	const bytesPerSample = 2;
	const dataSize = pcm.length * bytesPerSample;
	const buffer = new ArrayBuffer(44 + dataSize);
	const view = new DataView(buffer);
	const writeString = (offset: number, value: string): void => {
		for (let i = 0; i < value.length; i += 1) view.setUint8(offset + i, value.charCodeAt(i));
	};
	writeString(0, "RIFF");
	view.setUint32(4, 36 + dataSize, true);
	writeString(8, "WAVE");
	writeString(12, "fmt ");
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 1, true);
	view.setUint32(24, sampleRate, true);
	view.setUint32(28, sampleRate * bytesPerSample, true);
	view.setUint16(32, bytesPerSample, true);
	view.setUint16(34, 16, true);
	writeString(36, "data");
	view.setUint32(40, dataSize, true);
	for (let i = 0; i < pcm.length; i += 1) {
		view.setInt16(44 + i * bytesPerSample, pcm[i] ?? 0, true);
	}
	return buffer;
}

export interface LocalTranscription {
	text: string;
	engine: "sensevoice" | "whisper";
	ms: number;
}

export interface TranscribeOptions {
	fetchImpl?: typeof fetch;
	/** 单引擎请求超时；SenseVoice 与 Whisper 各自独立计时。 */
	timeoutMs?: number;
	signal?: AbortSignal;
}

function createRequestSignal(
	parent: AbortSignal | undefined,
	timeoutMs: number,
): { signal: AbortSignal; dispose: () => void } {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	const onAbort = (): void => controller.abort();
	if (parent) {
		if (parent.aborted) controller.abort();
		else parent.addEventListener("abort", onAbort, { once: true });
	}
	return {
		signal: controller.signal,
		dispose: () => {
			clearTimeout(timer);
			parent?.removeEventListener("abort", onAbort);
		},
	};
}

async function transcribeSenseVoice(
	wav: ArrayBuffer,
	fetchImpl: typeof fetch,
	timeoutMs: number,
	signal: AbortSignal | undefined,
): Promise<string | null> {
	const request = createRequestSignal(signal, timeoutMs);
	try {
		const response = await fetchImpl(SENSEVOICE_TRANSCRIBE_URL, {
			method: "POST",
			headers: { "content-type": "audio/wav" },
			body: wav,
			signal: request.signal,
		});
		if (!response.ok) return null;
		const payload = (await response.json()) as { text?: unknown };
		if (typeof payload.text !== "string") return "";
		return cleanTranscript(payload.text);
	} catch {
		return null;
	} finally {
		request.dispose();
	}
}

async function transcribeWhisper(
	wav: ArrayBuffer,
	fetchImpl: typeof fetch,
	timeoutMs: number,
	signal: AbortSignal | undefined,
): Promise<string | null> {
	const request = createRequestSignal(signal, timeoutMs);
	try {
		const form = new FormData();
		form.append("model", "whisper-1");
		form.append("file", new Blob([wav], { type: "audio/wav" }), "audio.wav");
		const response = await fetchImpl(WHISPER_TRANSCRIBE_URL, {
			method: "POST",
			body: form,
			signal: request.signal,
		});
		if (!response.ok) return null;
		const payload = (await response.json()) as { text?: unknown };
		if (typeof payload.text !== "string") return "";
		return cleanTranscript(payload.text);
	} catch {
		return null;
	} finally {
		request.dispose();
	}
}

/**
 * 整句本地转写：优先 SenseVoice（中英混说 + 标点），失败或未运行时回退 Whisper。
 * 两个引擎都不可达返回 null；可用但识别为空时返回空文本。
 */
export async function transcribeLocally(
	wav: ArrayBuffer,
	options: TranscribeOptions = {},
): Promise<LocalTranscription | null> {
	if (wav.byteLength < 64) return null;
	const fetchImpl = options.fetchImpl ?? globalThis.fetch;
	if (typeof fetchImpl !== "function") return null;
	const startedAt = Date.now();
	const sense = await transcribeSenseVoice(
		wav,
		fetchImpl,
		options.timeoutMs ?? SENSEVOICE_TIMEOUT_MS,
		options.signal,
	);
	if (sense !== null) {
		return { text: sense, engine: "sensevoice", ms: Math.max(0, Date.now() - startedAt) };
	}
	const whisper = await transcribeWhisper(
		wav,
		fetchImpl,
		options.timeoutMs ?? WHISPER_TIMEOUT_MS,
		options.signal,
	);
	if (whisper !== null) {
		return { text: whisper, engine: "whisper", ms: Math.max(0, Date.now() - startedAt) };
	}
	return null;
}

interface AudioTrackLike {
	stop(): void;
}

interface MediaStreamLike {
	getTracks(): AudioTrackLike[];
}

interface AudioProcessingEventLike {
	inputBuffer: {
		getChannelData(channel: number): Float32Array;
	};
}

interface ScriptProcessorLike {
	onaudioprocess: ((event: AudioProcessingEventLike) => void) | null;
	connect(destination: unknown): void;
	disconnect(): void;
}

interface MediaStreamSourceLike {
	connect(node: unknown): void;
	disconnect(): void;
}

interface AudioContextLike {
	sampleRate: number;
	destination: unknown;
	createMediaStreamSource(stream: unknown): MediaStreamSourceLike;
	createScriptProcessor(bufferSize: number, inputChannels: number, outputChannels: number): ScriptProcessorLike;
	close(): Promise<void>;
}

export interface LocalRecorderEnv {
	requestStream(): Promise<MediaStreamLike>;
	createAudioContext(): AudioContextLike;
}

export interface LocalCaptureOptions {
	silenceMs?: number;
	speechThreshold?: number;
	maxUtteranceMs?: number;
	onLevel?: (level: number) => void;
	/** 检测到说完（静音或达到最长时长）时触发一次，由调用方结束采集并转写。 */
	onSilence?: () => void;
	env?: LocalRecorderEnv;
}

type AudioContextCtor = new () => unknown;

function resolveAudioContextCtor(): AudioContextCtor | undefined {
	const scope = globalThis as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor };
	return scope.AudioContext ?? scope.webkitAudioContext;
}

function defaultRecorderEnv(): LocalRecorderEnv {
	const media = typeof navigator === "undefined" ? undefined : navigator.mediaDevices;
	const ContextCtor = resolveAudioContextCtor();
	if (!media?.getUserMedia || !ContextCtor) {
		throw new Error("当前环境不支持麦克风采集");
	}
	return {
		requestStream: () =>
			media.getUserMedia({
				audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
			}) as unknown as Promise<MediaStreamLike>,
		createAudioContext: () => new ContextCtor() as unknown as AudioContextLike,
	};
}

/** 整句录音器：采集音频块、基于 RMS 判断说完，停止后输出 16kHz 单声道 WAV。 */
export class LocalUtteranceCapture {
	private readonly env: LocalRecorderEnv;
	private stream: MediaStreamLike | null = null;
	private context: AudioContextLike | null = null;
	private processor: ScriptProcessorLike | null = null;
	private source: MediaStreamSourceLike | null = null;
	private gate: SpeechNoiseGate | null = null;
	private chunks: Float32Array[] = [];
	private startedAt = 0;
	private lastVoiceAt = 0;
	private hasSpeech = false;
	private silenceFired = false;
	private released = false;

	constructor(private readonly options: LocalCaptureOptions = {}) {
		this.env = options.env ?? defaultRecorderEnv();
	}

	async start(): Promise<void> {
		const stream = await this.env.requestStream();
		if (this.released) {
			for (const track of stream.getTracks()) track.stop();
			return;
		}
		this.stream = stream;
		const context = this.env.createAudioContext();
		this.context = context;
		const source = context.createMediaStreamSource(stream);
		this.source = source;
		const processor = context.createScriptProcessor(2048, 1, 1);
		this.processor = processor;
		this.gate = new SpeechNoiseGate({ sampleRate: context.sampleRate });
		const threshold = this.options.speechThreshold ?? DEFAULT_SPEECH_THRESHOLD;
		const silenceMs = this.options.silenceMs ?? DEFAULT_SILENCE_MS;
		const maxMs = this.options.maxUtteranceMs ?? DEFAULT_MAX_UTTERANCE_MS;
		this.startedAt = Date.now();
		this.lastVoiceAt = this.startedAt;
		processor.onaudioprocess = (event) => {
			if (this.released) return;
			const input = event.inputBuffer.getChannelData(0);
			for (const frame of this.gate?.process(input) ?? [input]) this.chunks.push(new Float32Array(frame));
			let sumSq = 0;
			for (let i = 0; i < input.length; i += 1) sumSq += input[i] * input[i];
			const rms = Math.sqrt(sumSq / Math.max(1, input.length));
			this.options.onLevel?.(Math.min(1, rms * 6));
			const now = Date.now();
			if (rms >= threshold) {
				this.hasSpeech = true;
				this.lastVoiceAt = now;
			}
			if (this.silenceFired) return;
			const silentEnough = this.hasSpeech && now - this.lastVoiceAt >= silenceMs;
			if (silentEnough || now - this.startedAt >= maxMs) {
				this.silenceFired = true;
				this.options.onSilence?.();
			}
		};
		source.connect(processor);
		processor.connect(context.destination);
	}

	/** 结束采集并返回 WAV；未采到声音或时长过短返回 null。 */
	async stop(): Promise<ArrayBuffer | null> {
		const sampleRate = this.context?.sampleRate ?? LOCAL_STT_SAMPLE_RATE;
		const chunks = this.chunks;
		this.release();
		if (chunks.length === 0) return null;
		const pcm = resampleToInt16(chunks, sampleRate);
		if (pcm.length < LOCAL_STT_SAMPLE_RATE * MIN_UTTERANCE_SECONDS) return null;
		return encodeWav(pcm, LOCAL_STT_SAMPLE_RATE);
	}

	cancel(): void {
		this.release();
	}

	private release(): void {
		if (this.released) return;
		this.released = true;
		if (this.processor) {
			this.processor.onaudioprocess = null;
			try {
				this.processor.disconnect();
			} catch {
				// 忽略释放阶段错误。
			}
			this.processor = null;
		}
		if (this.source) {
			try {
				this.source.disconnect();
			} catch {
				// 忽略释放阶段错误。
			}
			this.source = null;
		}
		if (this.context) {
			void this.context.close().catch(() => undefined);
			this.context = null;
		}
		if (this.stream) {
			for (const track of this.stream.getTracks()) track.stop();
			this.stream = null;
		}
		this.gate = null;
		this.chunks = [];
	}
}
