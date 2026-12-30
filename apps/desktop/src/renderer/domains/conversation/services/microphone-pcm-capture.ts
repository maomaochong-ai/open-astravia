import pcmCaptureWorkletUrl from "./pcm-capture-worklet.ts?worker&url";

// 识别器固定 16 kHz；重采样由 pcm-capture-worklet 负责，这里不再约束上下文采样率。

export class MicrophonePcmCapture {
	private stream: MediaStream | null = null;
	private context: AudioContext | null = null;
	private source: MediaStreamAudioSourceNode | null = null;
	private worklet: AudioWorkletNode | null = null;
	private sink: GainNode | null = null;
	/** 采集设备的实际采样率；重采样目标固定 16 kHz。 */
	inputSampleRate = 48_000;

	async start(onSamples: (samples: Float32Array) => void): Promise<void> {
		if (this.stream) return;
		try {
			this.stream = await navigator.mediaDevices.getUserMedia({
				audio: {
					channelCount: 1,
					echoCancellation: true,
					noiseSuppression: true,
					autoGainControl: true,
				},
				video: false,
			});
			// 不要求上下文改成 16 kHz：Windows 的设备实际采样率常是 44.1/48 kHz，浏览器会忽略
			// 这个要求（或直接报错），导致采样被当成 16 kHz 送进识别器。重采样放在 worklet 里做。
			this.context = new AudioContext();
			await this.context.audioWorklet.addModule(pcmCaptureWorkletUrl);
			// 上下文可能因自动播放策略或设备切换处于 suspended，此时 worklet 不处理任何帧，
			// 表现就是录音中但永远收不到音频块。点击录音本身是用户手势，这里显式恢复。
			if (this.context.state === "suspended") await this.context.resume();
			this.source = this.context.createMediaStreamSource(this.stream);
			this.inputSampleRate = this.context.sampleRate;
			this.worklet = new AudioWorkletNode(this.context, "astravia-pcm-capture", {
				numberOfInputs: 1,
				numberOfOutputs: 1,
				outputChannelCount: [1],
			});
			this.sink = this.context.createGain();
			this.sink.gain.value = 0;
			this.worklet.port.onmessage = (event: MessageEvent<unknown>) => {
				if (event.data instanceof Float32Array) onSamples(event.data);
			};
			this.source.connect(this.worklet).connect(this.sink).connect(this.context.destination);
		} catch (error) {
			await this.stop();
			throw error;
		}
	}

	async stop(): Promise<void> {
		this.worklet?.port.close();
		this.source?.disconnect();
		this.worklet?.disconnect();
		this.sink?.disconnect();
		for (const track of this.stream?.getTracks() ?? []) track.stop();
		if (this.context && this.context.state !== "closed") await this.context.close();
		this.stream = null;
		this.context = null;
		this.source = null;
		this.worklet = null;
		this.sink = null;
	}
}
