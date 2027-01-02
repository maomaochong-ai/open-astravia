const MAX_SPEAK_CHARS = 360;
const VOICE_WAIT_MS = 500;

let activeUtterance: SpeechSynthesisUtterance | null = null;
let pendingTimer: number | undefined;
let pendingVoiceWaitRemoval: (() => void) | undefined;

function clearPendingVoiceWait(): void {
	if (pendingTimer !== undefined && typeof window !== "undefined") {
		window.clearTimeout(pendingTimer);
	}
	pendingTimer = undefined;
	const remove = pendingVoiceWaitRemoval;
	pendingVoiceWaitRemoval = undefined;
	remove?.();
}

/** 去掉 Markdown 标记并截断过长回复，避免播报把整篇文档念完。 */
export function prepareSpeechText(text: string): string {
	const cleaned = text
		.replace(/```[\s\S]*?```/g, " ")
		.replace(/`([^`]*)`/g, "$1")
		.replace(/!\[[^\]]*]\([^)]*\)/g, " ")
		.replace(/\[([^\]]+)]\([^)]*\)/g, "$1")
		.replace(/^#{1,6}\s*/gm, "")
		.replace(/[*_~>]/g, "")
		.replace(/\s+/g, " ")
		.trim();
	if (cleaned.length <= MAX_SPEAK_CHARS) return cleaned;
	return `${cleaned.slice(0, MAX_SPEAK_CHARS)}…`;
}

function pickVoice(synthesis: SpeechSynthesis, lang: string): SpeechSynthesisVoice | null {
	const voices = synthesis.getVoices();
	if (voices.length === 0) return null;
	const base = lang.slice(0, 2).toLowerCase();
	return (
		voices.find((voice) => voice.lang.toLowerCase() === lang.toLowerCase()) ??
		voices.find((voice) => voice.lang.toLowerCase().startsWith(base)) ??
		null
	);
}

function speakNow(text: string, synthesis: SpeechSynthesis): void {
	try {
		const utterance = new SpeechSynthesisUtterance(text);
		const chinese = /[\u4e00-\u9fff]/.test(text);
		utterance.lang = chinese ? "zh-CN" : "en-US";
		const voice = pickVoice(synthesis, utterance.lang);
		if (voice) utterance.voice = voice;
		utterance.rate = 1.08;
		utterance.pitch = 1;
		utterance.volume = 1;
		activeUtterance = utterance;
		const clear = (): void => {
			if (activeUtterance === utterance) activeUtterance = null;
		};
		utterance.onend = clear;
		utterance.onerror = clear;
		if (synthesis.paused) synthesis.resume();
		synthesis.speak(utterance);
	} catch {
		// 系统语音不可用时静默跳过，不影响执行。
	}
}

/**
 * 使用系统 Web Speech 播报短回复。Electron 首次启动时 `getVoices()` 可能为空，
 * 此时等待 `voiceschanged` 或短超时后再说，并保留 utterance 引用避免被提前回收导致无声。
 */
/** 立即停止待播与正在播放的系统语音，并清掉延迟启动计时器。 */
export function cancelWithSystemVoice(
	synthesis: SpeechSynthesis | undefined = typeof window === "undefined" ? undefined : window.speechSynthesis,
): void {
	clearPendingVoiceWait();
	activeUtterance = null;
	if (!synthesis) return;
	try {
		if (synthesis.speaking || synthesis.pending || synthesis.paused) synthesis.cancel();
	} catch {
		// 忽略取消异常，停止播报失败不影响关闭偏好。
	}
}

export function speakWithSystemVoice(
	rawText: string,
	synthesis: SpeechSynthesis | undefined = typeof window === "undefined" ? undefined : window.speechSynthesis,
): void {
	const text = prepareSpeechText(rawText);
	if (!text || !synthesis) return;
	clearPendingVoiceWait();
	const speakText = (): void => {
		const shouldInterrupt = synthesis.speaking || synthesis.pending;
		if (shouldInterrupt) {
			try {
				synthesis.cancel();
			} catch {
				// 忽略取消异常，继续尝试朗读。
			}
			// Chromium/Electron 里 cancel 后同步 speak 有时会被刚排队的取消事件吞掉。
			pendingTimer = window.setTimeout(() => {
				pendingTimer = undefined;
				speakNow(text, synthesis);
			}, 60);
			return;
		}
		speakNow(text, synthesis);
	};
	if (synthesis.getVoices().length > 0) {
		speakText();
		return;
	}
	let spoken = false;
	const start = (): void => {
		if (spoken) return;
		spoken = true;
		clearPendingVoiceWait();
		speakText();
	};
	try {
		synthesis.addEventListener("voiceschanged", start, { once: true });
		pendingVoiceWaitRemoval = () => synthesis.removeEventListener?.("voiceschanged", start);
	} catch {
		// 旧环境不支持事件监听时直接依靠超时。
	}
	pendingTimer = window.setTimeout(start, Math.max(VOICE_WAIT_MS, 1200));
}
