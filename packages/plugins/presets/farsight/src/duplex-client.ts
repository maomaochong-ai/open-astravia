/**
 * 全双工 AmphionLive 客户端：16kHz 单声道 PCM16、80ms 定长二进制帧，接收中途 delegate 指令与 yield 打断。
 * 连接失败时由调用方回退到流式 ASR（duplexFallback）。
 */

export const AMPHION_LIVE_WS_URL = "ws://127.0.0.1:8769/ws/amphionlive";
const TARGET_SAMPLE_RATE = 16_000;
const FRAME_SAMPLES = 1280; // 80ms @ 16kHz

const PROMPT_LANGUAGE_BY_LOCALE: Record<string, "zh" | "en"> = {
	"zh-CN": "zh",
	zh: "zh",
};

const PROFILE_A_DECODE = {
	force_reply_after: 0.48,
	force_result_after: 0.48,
	force_min_speech: 0.24,
	bias_window: [4, 240],
	start_pad_bias: -2.0,
} as const;

export interface AmphionLiveSessionOptions {
	wsUrl: string;
	locale: string;
	sceneInstructions: string;
	onReady: () => void;
	onLevels?: (levels: number[]) => void;
	onReplyText: (text: string, isFinal: boolean) => void;
	onDelegate: (instruction: string) => void;
	onYield: () => void;
	onFallback: (reason: string) => void;
}

export interface AmphionLiveHandle {
	stop: () => void;
}

export function resampleToInt16(chunks: Float32Array[], sourceRate: number): Int16Array {
	let totalLength = 0;
	for (const chunk of chunks) totalLength += chunk.length;
	if (totalLength === 0) return new Int16Array(0);
	const merged = new Float32Array(totalLength);
	let offset = 0;
	for (const chunk of chunks) {
		merged.set(chunk, offset);
		offset += chunk.length;
	}
	return resampleFloatToInt16(merged, sourceRate);
}

export function resampleFloatToInt16(input: Float32Array, fromRate: number): Int16Array {
	if (input.length === 0) return new Int16Array(0);
	if (fromRate === TARGET_SAMPLE_RATE) {
		const out = new Int16Array(input.length);
		for (let i = 0; i < input.length; i++) {
			const sample = Math.max(-1, Math.min(1, input[i]));
			out[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
		}
		return out;
	}
	const ratio = fromRate / TARGET_SAMPLE_RATE;
	const outLen = Math.max(1, Math.floor(input.length / ratio));
	const out = new Int16Array(outLen);
	for (let i = 0; i < outLen; i++) {
		const pos = i * ratio;
		const idx = Math.floor(pos);
		const frac = pos - idx;
		const a = input[idx] ?? 0;
		const b = input[Math.min(idx + 1, input.length - 1)] ?? a;
		const sample = Math.max(-1, Math.min(1, a + (b - a) * frac));
		out[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
	}
	return out;
}

/** 仅允许回环地址，避免把麦克风音频发往非本机端点。 */
export function isLoopbackWsUrl(url: string): boolean {
	try {
		const parsed = new URL(url);
		return (
			(parsed.protocol === "ws:" || parsed.protocol === "wss:") &&
			(parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost")
		);
	} catch {
		return false;
	}
}

export interface DelegateQueue {
	enqueue: (text: string) => void;
	clear: () => void;
}

export function createDelegateQueue(runOne: (text: string) => Promise<void>): DelegateQueue {
	const pending: string[] = [];
	let running = false;
	const drain = async (): Promise<void> => {
		if (running) return;
		running = true;
		try {
			while (pending.length > 0) {
				const next = pending.shift();
				if (!next) continue;
				try {
					await runOne(next);
				} catch {
					// 一条失败不阻塞后续指令。
				}
			}
		} finally {
			running = false;
		}
	};
	return {
		enqueue(text) {
			const cleaned = text.trim();
			if (!cleaned) return;
			pending.push(cleaned);
			void drain();
		},
		clear() {
			pending.length = 0;
		},
	};
}

export async function startAmphionLiveSession(opts: AmphionLiveSessionOptions): Promise<AmphionLiveHandle> {
	if (!isLoopbackWsUrl(opts.wsUrl)) {
		throw new Error("AmphionLive 仅允许连接本机回环地址");
	}
	let stopped = false;
	let ready = false;
	let ws: WebSocket | null = null;
	let stream: MediaStream | null = null;
	let ctx: AudioContext | null = null;
	let processor: ScriptProcessorNode | null = null;
	let source: MediaStreamAudioSourceNode | null = null;
	let pendingPcm = new Int16Array(0);
	let activeReplyText = "";

	const cleanup = (): void => {
		if (stopped) return;
		stopped = true;
		if (processor) {
			processor.onaudioprocess = null;
			try {
				processor.disconnect();
			} catch {
				// ignore
			}
			processor = null;
		}
		if (source) {
			try {
				source.disconnect();
			} catch {
				// ignore
			}
			source = null;
		}
		if (ctx) {
			void ctx.close().catch(() => undefined);
			ctx = null;
		}
		if (stream) {
			for (const track of stream.getTracks()) track.stop();
			stream = null;
		}
		if (ws) {
			const socket = ws;
			ws = null;
			socket.onopen = null;
			socket.onmessage = null;
			socket.onerror = null;
			socket.onclose = null;
			try {
				if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "session.end" }));
				socket.close();
			} catch {
				// ignore
			}
		}
	};

	try {
		stream = await navigator.mediaDevices.getUserMedia({
			audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
		});
		if (stopped) {
			cleanup();
			return { stop: cleanup };
		}
		const socket = new WebSocket(opts.wsUrl);
		socket.binaryType = "arraybuffer";
		ws = socket;

		await new Promise<void>((resolve, reject) => {
			const timer = window.setTimeout(() => reject(new Error("AmphionLive 握手超时")), 2500);
			socket.onopen = () => {
				socket.send(
					JSON.stringify({
						type: "session.start",
						mode: "delegation",
						prompt_language: PROMPT_LANGUAGE_BY_LOCALE[opts.locale] ?? "en",
						scene_instructions: opts.sceneInstructions,
						decode: PROFILE_A_DECODE,
					}),
				);
			};
			socket.onerror = () => {
				window.clearTimeout(timer);
				reject(new Error("AmphionLive WebSocket 连接失败"));
			};
			socket.onmessage = (event) => {
				if (typeof event.data !== "string") return;
				let message: Record<string, unknown>;
				try {
					message = JSON.parse(event.data) as Record<string, unknown>;
				} catch {
					return;
				}
				const type = String(message.type || "");
				if (!ready) {
					if (type === "session.ready") {
						ready = true;
						window.clearTimeout(timer);
						opts.onReady();
						resolve();
					} else if (type === "error") {
						window.clearTimeout(timer);
						reject(new Error(String(message.message || "AmphionLive 会话被拒绝")));
					}
					return;
				}
				if (type === "reply.started") {
					activeReplyText = "";
				} else if (type === "reply.text") {
					const delta = typeof message.text === "string" ? message.text : "";
					if (delta) {
						activeReplyText += delta;
						opts.onReplyText(activeReplyText, false);
					}
				} else if (type === "reply.done") {
					const finalText = typeof message.text === "string" && message.text ? message.text : activeReplyText;
					if (finalText) opts.onReplyText(finalText, true);
					activeReplyText = "";
				} else if (type === "tool_call") {
					const name = String(message.name || "");
					const args = (
						message.arguments && typeof message.arguments === "object" ? message.arguments : {}
					) as Record<string, unknown>;
					const delegatedText = typeof args.text === "string" ? args.text.trim() : "";
					if (name === "delegate" && delegatedText) opts.onDelegate(delegatedText);
				} else if (type === "yield") {
					opts.onYield();
				}
			};
			socket.onclose = () => {
				if (!ready) {
					window.clearTimeout(timer);
					reject(new Error("AmphionLive 未就绪即断开"));
				} else if (!stopped) {
					cleanup();
					opts.onFallback("disconnected");
				}
			};
		});

		if (stopped || !stream || !ws) {
			cleanup();
			return { stop: cleanup };
		}
		const activeContext = new AudioContext();
		ctx = activeContext;
		source = activeContext.createMediaStreamSource(stream);
		processor = activeContext.createScriptProcessor(2048, 1, 1);
		processor.onaudioprocess = (event) => {
			const activeSocket = ws;
			if (stopped || !activeSocket || activeSocket.readyState !== WebSocket.OPEN) return;
			const input = event.inputBuffer.getChannelData(0);
			let sumSq = 0;
			for (let i = 0; i < input.length; i++) sumSq += input[i] * input[i];
			const rms = Math.sqrt(sumSq / Math.max(1, input.length));
			const base = Math.min(20, Math.max(4, Math.round(rms * 220)));
			opts.onLevels?.([base * 0.65, base * 0.85, base, base * 1.1, base * 0.9, base * 0.75, base * 0.6]);

			const chunk = resampleFloatToInt16(input, activeContext.sampleRate || 48_000);
			if (chunk.length === 0) return;
			const merged = new Int16Array(pendingPcm.length + chunk.length);
			merged.set(pendingPcm, 0);
			merged.set(chunk, pendingPcm.length);
			let offset = 0;
			while (merged.length - offset >= FRAME_SAMPLES) {
				activeSocket.send(merged.slice(offset, offset + FRAME_SAMPLES).buffer);
				offset += FRAME_SAMPLES;
			}
			pendingPcm = merged.slice(offset);
		};
		source.connect(processor);
		processor.connect(activeContext.destination);
		return { stop: cleanup };
	} catch (error) {
		cleanup();
		throw error;
	}
}
