import type { BuiltinNotificationSoundId } from "@preload/api";
import bounceUrl from "./sounds/bounce.ogg";
import crispDropUrl from "./sounds/crisp-drop.ogg";
import crystalBellUrl from "./sounds/crystal-bell.ogg";
import fallingChimeUrl from "./sounds/falling-chime.ogg";
import quickDoubleUrl from "./sounds/quick-double.ogg";
import risingTriadUrl from "./sounds/rising-triad.ogg";
import warmToneUrl from "./sounds/warm-tone.ogg";

/** Recorded cues, stored as mono Opus so each file stays a few KB. */
const RECORDED_SOUND_URLS: Record<Exclude<BuiltinNotificationSoundId, "soft-chime">, string> = {
	"warm-tone": warmToneUrl,
	"quick-double": quickDoubleUrl,
	"crisp-drop": crispDropUrl,
	"falling-chime": fallingChimeUrl,
	"crystal-bell": crystalBellUrl,
	bounce: bounceUrl,
	"rising-triad": risingTriadUrl,
};

let player: HTMLAudioElement | null = null;
let softChimeUrl: string | null = null;
let finishCurrent: (() => void) | null = null;

function writeAscii(view: DataView, offset: number, text: string): void {
	for (let index = 0; index < text.length; index += 1) view.setUint8(offset + index, text.charCodeAt(index));
}

function envelope(time: number, duration: number, attack = 0.015): number {
	return Math.min(1, time / attack) * Math.max(0, 1 - time / duration);
}

function sampleSoftChime(time: number): number {
	const first = Math.sin(2 * Math.PI * 660 * time) * envelope(time, 0.5);
	const secondTime = Math.max(0, time - 0.11);
	const second = time >= 0.11 ? Math.sin(2 * Math.PI * 880 * secondTime) * envelope(secondTime, 0.39) : 0;
	return (first + second) * 0.35;
}

/** The original cue is synthesized, so it costs no asset at all. */
function createSoftChimeUrl(): string {
	if (softChimeUrl) return softChimeUrl;
	const sampleRate = 8_000;
	const sampleCount = Math.floor(sampleRate * 0.5);
	const buffer = new ArrayBuffer(44 + sampleCount * 2);
	const view = new DataView(buffer);
	writeAscii(view, 0, "RIFF");
	view.setUint32(4, 36 + sampleCount * 2, true);
	writeAscii(view, 8, "WAVEfmt ");
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 1, true);
	view.setUint32(24, sampleRate, true);
	view.setUint32(28, sampleRate * 2, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	writeAscii(view, 36, "data");
	view.setUint32(40, sampleCount * 2, true);
	for (let index = 0; index < sampleCount; index += 1) {
		view.setInt16(44 + index * 2, Math.round(sampleSoftChime(index / sampleRate) * 32767), true);
	}
	const bytes = new Uint8Array(buffer);
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	softChimeUrl = `data:audio/wav;base64,${btoa(binary)}`;
	return softChimeUrl;
}

function soundUrl(soundId: BuiltinNotificationSoundId): string {
	return soundId === "soft-chime" ? createSoftChimeUrl() : RECORDED_SOUND_URLS[soundId];
}

/**
 * Play one short built-in cue. A new cue always replaces the previous cue.
 * Resolves once this cue stops: it ended, a newer cue replaced it, or playback was blocked. Never rejects.
 */
export function playNotificationSound(soundId: BuiltinNotificationSoundId, volume: number): Promise<void> {
	player ??= new Audio();
	const audio = player;
	finishCurrent?.();
	audio.pause();
	audio.currentTime = 0;
	audio.src = soundUrl(soundId);
	audio.volume = Math.max(0, Math.min(1, volume / 100));
	return new Promise((resolve) => {
		const finish = () => {
			if (finishCurrent === finish) finishCurrent = null;
			resolve();
		};
		finishCurrent = finish;
		audio.onended = finish;
		audio.play().catch((error: unknown) => {
			console.warn("[NotificationSound] playback failed", error);
			finish();
		});
	});
}
