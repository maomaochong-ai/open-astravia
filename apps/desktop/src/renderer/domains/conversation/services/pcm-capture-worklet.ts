declare const registerProcessor: (name: string, processorCtor: typeof AudioWorkletProcessor) => void;
declare class AudioWorkletProcessor {
	readonly port: MessagePort;
	process(inputs: Float32Array[][]): boolean;
}

/**
 * 只做「按固定长度切块」，不做采样率转换。
 *
 * 重采样放在渲染线程的 `PcmResampler` 里（可单测、可观测）：worklet 里做插值既难验证，
 * 也拿不到上下文之外的单元测试。这里按 1600 样本切块，块长在 48 kHz 下约 33 ms，
 * 足够细小，重采样后再由 `PcmResampler` 重切成 100 ms。
 */
const CHUNK_SAMPLES = 1_600;

class PcmCaptureProcessor extends AudioWorkletProcessor {
	private chunk = new Float32Array(CHUNK_SAMPLES);
	private offset = 0;

	process(inputs: Float32Array[][]): boolean {
		const input = inputs[0]?.[0];
		if (!input || input.length === 0) return true;
		let sourceOffset = 0;
		while (sourceOffset < input.length) {
			const count = Math.min(input.length - sourceOffset, CHUNK_SAMPLES - this.offset);
			this.chunk.set(input.subarray(sourceOffset, sourceOffset + count), this.offset);
			this.offset += count;
			sourceOffset += count;
			if (this.offset === CHUNK_SAMPLES) {
				const samples = this.chunk;
				this.port.postMessage(samples, [samples.buffer]);
				this.chunk = new Float32Array(CHUNK_SAMPLES);
				this.offset = 0;
			}
		}
		return true;
	}
}

registerProcessor("astravia-pcm-capture", PcmCaptureProcessor);
