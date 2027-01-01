import { resampleToInt16 } from "./duplex-client";
import { encodeWav, LOCAL_STT_SAMPLE_RATE, type LocalTranscription, transcribeLocally } from "./local-stt";

export interface HostFinalPolishOptions {
	readonly timeoutMs?: number;
	readonly transcribe?: (wav: ArrayBuffer, options: { timeoutMs: number }) => Promise<LocalTranscription | null>;
}

/**
 * SenseVoice 终稿二次精修：用同一段已降噪音频重新识别终稿。
 * 输入过短、本地服务不可达或超时都回退宿主原文，绝不阻塞主语音链。
 */
export async function polishHostFinalTranscript(
	fallbackText: string,
	chunks: readonly Float32Array[],
	options: HostFinalPolishOptions = {},
): Promise<string> {
	if (chunks.length === 0) return fallbackText;
	let total = 0;
	for (const chunk of chunks) total += chunk.length;
	if (total < LOCAL_STT_SAMPLE_RATE * 0.35) return fallbackText;
	const timeoutMs = Math.max(50, options.timeoutMs ?? 1_500);
	try {
		const pcm = resampleToInt16([...chunks], LOCAL_STT_SAMPLE_RATE);
		if (pcm.length === 0) return fallbackText;
		const wav = encodeWav(pcm, LOCAL_STT_SAMPLE_RATE);
		const transcribe = options.transcribe ?? ((input, config) => transcribeLocally(input, { timeoutMs: config.timeoutMs }));
		const result = await Promise.race([
			transcribe(wav, { timeoutMs }),
			new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs + 300)),
		]);
		const text = result?.text?.trim();
		return text && text.length > 0 ? text : fallbackText;
	} catch {
		return fallbackText;
	}
}
