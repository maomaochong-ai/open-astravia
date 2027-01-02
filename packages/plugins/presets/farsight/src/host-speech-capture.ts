/**
 * 千里眼流式语音的麦克风采集：采集系统麦克风、重采样到 16 kHz，并持续把 PCM 块推给宿主语音会话。
 * 宿主只负责识别；没有这段采集，start() 之后识别器永远收不到音频，表现就是「在聆听但不出字」。
 */

import { SpeechNoiseGate } from "./audio-enhance";

export interface HostSpeechCapture {
	stop(): Promise<void>;
}

const TARGET_SAMPLE_RATE = 16_000;
const CHUNK_SAMPLES = 1_600;
const PROCESSOR_BUFFER = 4_096;

type AudioContextCtor = new () => AudioContext;

function resolveAudioContextCtor(): AudioContextCtor | undefined {
	const scope = window as unknown as {
		AudioContext?: AudioContextCtor;
		webkitAudioContext?: AudioContextCtor;
	};
	return scope.AudioContext ?? scope.webkitAudioContext;
}

export async function startHostSpeechCapture(
	onSamples: (samples: Float32Array) => void,
	onRawLevel?: (rms: number) => void,
): Promise<HostSpeechCapture> {
	const media = navigator.mediaDevices;
	const ContextCtor = resolveAudioContextCtor();
	if (!media?.getUserMedia || !ContextCtor) throw new Error("Microphone capture is unavailable");
	const stream = await media.getUserMedia({
		audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
		video: false,
	});
	let context: AudioContext | undefined;
	let source: MediaStreamAudioSourceNode | undefined;
	let processor: ScriptProcessorNode | undefined;
	let sink: GainNode | undefined;
	try {
		context = new ContextCtor();
		if (context.state === "suspended") await context.resume();
		source = context.createMediaStreamSource(stream);
		processor = context.createScriptProcessor(PROCESSOR_BUFFER, 1, 1);
		sink = context.createGain();
		sink.gain.value = 0;

		const ratio = context.sampleRate / TARGET_SAMPLE_RATE;
		const gate = new SpeechNoiseGate({ sampleRate: context.sampleRate });
		let previous: number | undefined;
		let position = 0;
		let chunk = new Float32Array(CHUNK_SAMPLES);
		let offset = 0;
		const readAt = (frame: Float32Array, index: number): number => {
			if (previous !== undefined) {
				if (index <= 0) return previous;
				return frame[Math.min(index - 1, frame.length - 1)] ?? 0;
			}
			return frame[Math.min(index, frame.length - 1)] ?? 0;
		};
		const processFrame = (frame: Float32Array): void => {
			const sourceLength = frame.length + (previous !== undefined ? 1 : 0);
			while (position < sourceLength) {
				const base = Math.floor(position);
				const fraction = position - base;
				chunk[offset] = readAt(frame, base) * (1 - fraction) + readAt(frame, base + 1) * fraction;
				offset += 1;
				position += ratio;
				if (offset === CHUNK_SAMPLES) {
					onSamples(chunk);
					chunk = new Float32Array(CHUNK_SAMPLES);
					offset = 0;
				}
			}
			position -= sourceLength - 1;
			previous = frame[frame.length - 1];
		};
		processor.onaudioprocess = (event) => {
			const input = event.inputBuffer.getChannelData(0);
			if (!input || input.length === 0) return;
			if (onRawLevel) {
				let sumSq = 0;
				for (let index = 0; index < input.length; index += 1) {
					const value = input[index] ?? 0;
					sumSq += value * value;
				}
				onRawLevel(Math.sqrt(sumSq / input.length));
			}
			for (const frame of gate.process(input)) processFrame(frame);
		};
		source.connect(processor);
		processor.connect(sink);
		sink.connect(context.destination);
	} catch (error) {
		for (const track of stream.getTracks()) track.stop();
		processor?.disconnect();
		source?.disconnect();
		sink?.disconnect();
		if (context && context.state !== "closed") await context.close().catch(() => undefined);
		throw error;
	}
	const currentContext = context;
	const currentProcessor = processor;
	const currentSource = source;
	const currentSink = sink;
	return {
		stop: async () => {
			if (currentProcessor) currentProcessor.onaudioprocess = null;
			currentSource?.disconnect();
			currentProcessor?.disconnect();
			currentSink?.disconnect();
			for (const track of stream.getTracks()) track.stop();
			if (currentContext && currentContext.state !== "closed") await currentContext.close().catch(() => undefined);
		},
	};
}
