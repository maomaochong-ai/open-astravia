import { normalizeAudioSamples } from "./speech-input/audio-samples.js";
import type { SpeechHostCommand, SpeechHostEvent } from "./speech-input/protocol.js";
import { type SherpaRecognitionUpdate, SherpaStreamingRecognizer } from "./speech-input/sherpa-adapter.js";

const port = process.parentPort;
if (!port) {
	console.error("[speech-input-host] process.parentPort unavailable");
	process.exit(1);
}

let recognizer: SherpaStreamingRecognizer | null = null;
const sessions = new Set<string>();

function post(message: SpeechHostEvent): void {
	port.postMessage(message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function emitUpdate(sessionId: string, update: SherpaRecognitionUpdate | null): void {
	if (!update) return;
	if (update.partial) post({ type: "partial", sessionId, text: update.partial });
	if (update.final) post({ type: "final", sessionId, text: update.final });
}

function handleCommand(message: unknown): void {
	if (!isRecord(message) || typeof message.type !== "string") return;
	const sessionId = typeof message.sessionId === "string" ? message.sessionId : undefined;
	try {
		switch (message.type) {
			case "initialize": {
				const command = message as SpeechHostCommand & { type: "initialize" };
				post({ type: "initializing" });
				recognizer = new SherpaStreamingRecognizer(command.model, command.sampleRate);
				sessions.clear();
				post({ type: "initialized" });
				break;
			}
			case "start": {
				if (!recognizer || !sessionId) return;
				recognizer.start(sessionId);
				sessions.add(sessionId);
				post({ type: "started", sessionId });
				break;
			}
			case "audio": {
				if (!recognizer || !sessionId || !sessions.has(sessionId)) return;
				const samples = normalizeAudioSamples(message.samples);
				if (!samples || samples.length === 0) return;
				emitUpdate(sessionId, recognizer.accept(sessionId, samples));
				break;
			}
			case "stop": {
				if (!recognizer || !sessionId || !sessions.has(sessionId)) return;
				emitUpdate(sessionId, recognizer.stop(sessionId));
				sessions.delete(sessionId);
				post({ type: "stopped", sessionId });
				break;
			}
			case "cancel": {
				if (!recognizer || !sessionId || !sessions.has(sessionId)) return;
				recognizer.cancel(sessionId);
				sessions.delete(sessionId);
				post({ type: "stopped", sessionId });
				break;
			}
		}
	} catch (error) {
		console.error(
			"[speech-input-host] command failed",
			error instanceof Error ? (error.stack ?? error.message) : String(error),
		);
		if (sessionId) sessions.delete(sessionId);
		post({
			type: "error",
			...(sessionId ? { sessionId } : {}),
			code: recognizer ? "recognizer-failed" : "recognizer-start-failed",
		});
	}
}

port.on("message", (event) => handleCommand(event.data));
setImmediate(() => post({ type: "ready" }));
