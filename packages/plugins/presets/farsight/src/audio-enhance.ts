/**
 * 语音识别前的轻量音频增强：一阶高通抑制低频环境噪声，自适应噪声门在非语音段输出静音。
 * 保留前导与拖尾语音帧，同时不丢弃音频帧，保证宿主流式识别仍能收到静音并触发端点。
 */
export interface SpeechNoiseGateOptions {
	readonly sampleRate?: number;
	readonly highPassHz?: number;
	readonly initialNoiseFloor?: number;
	readonly maxNoiseFloor?: number;
	readonly minThreshold?: number;
	readonly speechMultiplier?: number;
	readonly hangoverFrames?: number;
	readonly preRollFrames?: number;
	/** 开头用于估计环境噪声底的帧数；默认 3 帧。 */
	readonly calibrationFrames?: number;
}

const DEFAULT_SAMPLE_RATE = 48_000;
const DEFAULT_HIGH_PASS_HZ = 90;

export function computeRms(samples: Float32Array): number {
	if (samples.length === 0) return 0;
	let sumSq = 0;
	for (let index = 0; index < samples.length; index += 1) {
		const value = samples[index] ?? 0;
		sumSq += value * value;
	}
	return Math.sqrt(sumSq / samples.length);
}

export class SpeechNoiseGate {
	private readonly alpha: number;
	private readonly maxNoiseFloor: number;
	private readonly minThreshold: number;
	private readonly speechMultiplier: number;
	private readonly hangoverFrames: number;
	private readonly preRollFrames: number;
	private readonly calibrationFrames: number;
	private readonly calibration: number[] = [];
	private lowPass = 0;
	private noiseFloor: number;
	private hangover = 0;
	private active = false;
	private preRoll: Float32Array[] = [];

	constructor(options: SpeechNoiseGateOptions = {}) {
		const sampleRate = Math.max(8_000, options.sampleRate ?? DEFAULT_SAMPLE_RATE);
		const highPassHz = Math.max(0, options.highPassHz ?? DEFAULT_HIGH_PASS_HZ);
		this.alpha = highPassHz > 0 ? 1 - Math.exp((-2 * Math.PI * highPassHz) / sampleRate) : 0;
		this.noiseFloor = Math.max(0.001, options.initialNoiseFloor ?? 0.006);
		this.maxNoiseFloor = Math.max(this.noiseFloor, options.maxNoiseFloor ?? 0.022);
		this.minThreshold = Math.max(0.002, options.minThreshold ?? 0.01);
		this.speechMultiplier = Math.max(1.5, options.speechMultiplier ?? 2.6);
		this.hangoverFrames = Math.max(0, Math.round(options.hangoverFrames ?? 4));
		this.preRollFrames = Math.max(0, Math.round(options.preRollFrames ?? 4));
		this.calibrationFrames = Math.max(0, Math.round(options.calibrationFrames ?? 3));
	}

	/** 处理一帧音频；返回实际送入识别器的帧（语音开始时可能额外附带前导帧，静音段返回等长全零帧）。 */
	process(input: Float32Array): Float32Array[] {
		if (input.length === 0) return [];
		const filtered = new Float32Array(input.length);
		let sumSq = 0;
		for (let index = 0; index < input.length; index += 1) {
			const sample = input[index] ?? 0;
			this.lowPass += this.alpha * (sample - this.lowPass);
			const value = this.alpha > 0 ? sample - this.lowPass : sample;
			filtered[index] = value;
			sumSq += value * value;
		}
		const rms = Math.sqrt(sumSq / filtered.length);

		if (this.calibrationFrames > 0 && this.calibration.length < this.calibrationFrames) {
			this.calibration.push(rms);
			if (this.preRollFrames > 0) {
				this.preRoll.push(filtered);
				if (this.preRoll.length > this.preRollFrames + this.calibrationFrames) this.preRoll.shift();
			}
			if (this.calibration.length < this.calibrationFrames) return [new Float32Array(input.length)];
			if (this.preRoll.length > 0) this.preRoll.pop();
			const sampled = this.calibration.length > 0 ? Math.min(...this.calibration) : rms;
			this.noiseFloor = Math.max(0.002, Math.min(this.maxNoiseFloor, sampled));
		}

		const threshold = Math.max(this.minThreshold, Math.min(this.maxNoiseFloor * this.speechMultiplier, this.noiseFloor * this.speechMultiplier));

		if (rms < threshold) {
			// 噪声底只缓慢跟随环境；快速下降避免把突然安静误认为需要保留的大噪声。
			this.noiseFloor =
				rms < this.noiseFloor
					? this.noiseFloor * 0.8 + rms * 0.2
					: this.noiseFloor * 0.99 + Math.min(rms, this.maxNoiseFloor) * 0.01;
			if (this.noiseFloor > this.maxNoiseFloor) this.noiseFloor = this.maxNoiseFloor;
		}

		const loud = rms >= threshold;
		if (loud) {
			this.hangover = this.hangoverFrames;
			if (!this.active) {
				this.active = true;
				const output = [...this.preRoll, filtered];
				this.preRoll = [];
				return output;
			}
			return [filtered];
		}

		if (this.active && this.hangover > 0) {
			this.hangover -= 1;
			if (this.hangover === 0) this.active = false;
			return [filtered];
		}

		this.active = false;
		this.hangover = 0;
		if (this.preRollFrames > 0) {
			this.preRoll.push(filtered);
			if (this.preRoll.length > this.preRollFrames) this.preRoll.shift();
		}
		return [new Float32Array(input.length)];
	}

	reset(): void {
		this.lowPass = 0;
		this.hangover = 0;
		this.active = false;
		this.preRoll = [];
		this.calibration.length = 0;
	}
}
