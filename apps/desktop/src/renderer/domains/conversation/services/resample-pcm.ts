/**
 * 把麦克风采集到的 PCM 重采样到识别器要求的 16 kHz，并按 100 ms 一块切好。
 *
 * 为什么要在渲染层做：`new AudioContext({ sampleRate: 16000 })` 在 Windows 上经常被忽略
 * （设备跑 44.1/48 kHz），浏览器会给一条 48 kHz 的轨道；把这些采样当成 16 kHz 直接送进
 * 识别器，波形被拉伸约三倍，结果不是乱码就是「一个字都不出来」。这里不再赌浏览器肯改
 * 采样率，而是按实际速率做线性插值。
 *
 * 纯函数式的状态机：给多少输入就产出多少 16 kHz 样本，跨块保留最后一个输入样本保证边界
 * 连续，输出按固定 1600 样本（100 ms）切块——识别器与静音探测都依赖这个块长。
 */
export const TARGET_SAMPLE_RATE = 16_000;
export const CHUNK_SAMPLES = 1_600;

export class PcmResampler {
	private readonly ratio: number;
	private previous: number | undefined;
	/** 下一块输出样本在「输入时间轴」上的位置（相对当前输入块起点；有 previous 时整体偏移 1）。 */
	private position = 0;
	private chunk = new Float32Array(CHUNK_SAMPLES);
	private offset = 0;

	constructor(inputSampleRate: number) {
		this.ratio = inputSampleRate / TARGET_SAMPLE_RATE;
	}

	/** 输入一块原始样本，返回本次凑满的所有 16 kHz 整块。 */
	push(input: Float32Array): Float32Array[] {
		if (input.length === 0) return [];
		const hasPrevious = this.previous !== undefined;
		const readAt = (index: number): number => {
			if (hasPrevious) {
				if (index <= 0) return this.previous as number;
				return input[Math.min(index - 1, input.length - 1)] ?? 0;
			}
			return input[Math.min(index, input.length - 1)] ?? 0;
		};
		const sourceLength = input.length + (hasPrevious ? 1 : 0);
		const ready: Float32Array[] = [];

		// 块尾用 clamp 读取（超出部分取最后一个样本），否则每块会少一个输出样本。
		while (this.position < sourceLength) {
			const base = Math.floor(this.position);
			const fraction = this.position - base;
			this.chunk[this.offset] = readAt(base) * (1 - fraction) + readAt(base + 1) * fraction;
			this.offset += 1;
			this.position += this.ratio;
			if (this.offset === CHUNK_SAMPLES) {
				ready.push(this.chunk);
				this.chunk = new Float32Array(CHUNK_SAMPLES);
				this.offset = 0;
			}
		}

		// 下一块的起点落在「本块末尾之后」偏移多少，跨块保留连续性。
		this.position -= sourceLength - 1;
		this.previous = input[input.length - 1];
		return ready;
	}

	/** 停止时把不足一块的尾巴补零交出去，避免最后半句话被丢掉。 */
	flush(): Float32Array | undefined {
		if (this.offset === 0) return undefined;
		const tail = this.chunk.slice(0, this.offset);
		this.chunk = new Float32Array(CHUNK_SAMPLES);
		this.offset = 0;
		return tail;
	}
}

/** 一块 16 kHz、100 ms 样本的 RMS，用于判断麦克风是否真的送进了声音。 */
export function rms(samples: Float32Array): number {
	let sum = 0;
	for (const value of samples) sum += value * value;
	return Math.sqrt(sum / samples.length);
}
