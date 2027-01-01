import type { FarsightControlTarget, FarsightMode, FarsightPrefs, FarsightSttEngine } from "./model";

/**
 * 悬浮胶囊、设置页与活动面板共享同一份偏好。
 * 键名与 `astravia.farsight.*` 前缀是宿主设置页与插件之间的存储合同，修改必须两侧同步。
 */
const KEY_PREFIX = "astravia.farsight.";
const KEY = {
	visionModel: `${KEY_PREFIX}vision-model`,
	customVisionUrl: `${KEY_PREFIX}custom-vision-url`,
	mode: `${KEY_PREFIX}mode`,
	sttEngine: `${KEY_PREFIX}stt-engine`,
	ttsOn: `${KEY_PREFIX}tts`,
	screenControl: `${KEY_PREFIX}screen-control`,
	controlTarget: `${KEY_PREFIX}control-target`,
	duplex: `${KEY_PREFIX}duplex`,
	collapsed: `${KEY_PREFIX}collapsed`,
	hidden: `${KEY_PREFIX}hidden`,
} as const;

export const FARSIGHT_PREFS_EVENT = "astravia:farsight-prefs-changed";

export const DEFAULT_FARSIGHT_PREFS: FarsightPrefs = {
	visionModel: "host-agent",
	customVisionUrl: "http://127.0.0.1:11434/v1/chat/completions",
	mode: "drive",
	sttEngine: "stream",
	ttsOn: true,
	screenControl: true,
	controlTarget: "own-window",
	duplex: false,
	collapsed: true,
	hidden: false,
};

function readItem(key: string): string | null {
	try {
		return window.localStorage.getItem(key);
	} catch {
		return null;
	}
}

function writeItem(key: string, value: string): void {
	try {
		window.localStorage.setItem(key, value);
	} catch {
		// 受限环境忽略写入失败，保持内存默认值。
	}
}

function parseMode(value: string | null): FarsightMode {
	return value === "guide" || value === "dry-run" ? value : "drive";
}

function parseSttEngine(value: string | null): FarsightSttEngine {
	return value === "local" || value === "duplex" || value === "browser" ? value : "stream";
}

function parseBoolean(value: string | null, fallback: boolean): boolean {
	if (value === null) return fallback;
	return value !== "0";
}

function parseControlTarget(value: string | null): FarsightControlTarget {
	return value === "frontmost" ? "frontmost" : "own-window";
}

export function readFarsightPrefs(): FarsightPrefs {
	return {
		visionModel: readItem(KEY.visionModel) || DEFAULT_FARSIGHT_PREFS.visionModel,
		customVisionUrl:
			readItem(KEY.customVisionUrl)?.trim() || DEFAULT_FARSIGHT_PREFS.customVisionUrl,
		mode: parseMode(readItem(KEY.mode)),
		sttEngine: parseSttEngine(readItem(KEY.sttEngine)),
		ttsOn: parseBoolean(readItem(KEY.ttsOn), DEFAULT_FARSIGHT_PREFS.ttsOn),
		screenControl: parseBoolean(readItem(KEY.screenControl), DEFAULT_FARSIGHT_PREFS.screenControl),
		controlTarget: parseControlTarget(readItem(KEY.controlTarget)),
		duplex: parseBoolean(readItem(KEY.duplex), DEFAULT_FARSIGHT_PREFS.duplex),
		collapsed: parseBoolean(readItem(KEY.collapsed), DEFAULT_FARSIGHT_PREFS.collapsed),
		hidden: parseBoolean(readItem(KEY.hidden), DEFAULT_FARSIGHT_PREFS.hidden),
	};
}

export function writeFarsightPrefs(patch: Partial<FarsightPrefs>): FarsightPrefs {
	if (patch.visionModel !== undefined) writeItem(KEY.visionModel, patch.visionModel);
	if (patch.customVisionUrl !== undefined) writeItem(KEY.customVisionUrl, patch.customVisionUrl);
	if (patch.mode !== undefined) writeItem(KEY.mode, patch.mode);
	if (patch.sttEngine !== undefined) writeItem(KEY.sttEngine, patch.sttEngine);
	if (patch.ttsOn !== undefined) writeItem(KEY.ttsOn, patch.ttsOn ? "1" : "0");
	if (patch.screenControl !== undefined) writeItem(KEY.screenControl, patch.screenControl ? "1" : "0");
	if (patch.controlTarget !== undefined) writeItem(KEY.controlTarget, patch.controlTarget);
	if (patch.duplex !== undefined) writeItem(KEY.duplex, patch.duplex ? "1" : "0");
	if (patch.collapsed !== undefined) writeItem(KEY.collapsed, patch.collapsed ? "1" : "0");
	if (patch.hidden !== undefined) writeItem(KEY.hidden, patch.hidden ? "1" : "0");
	const next = readFarsightPrefs();
	try {
		window.dispatchEvent(new CustomEvent<FarsightPrefs>(FARSIGHT_PREFS_EVENT, { detail: next }));
	} catch {
		// 非浏览器环境无事件总线，静默跳过。
	}
	return next;
}

export function subscribeFarsightPrefs(listener: (prefs: FarsightPrefs) => void): () => void {
	const onEvent = (event: Event): void => {
		const detail = (event as CustomEvent<FarsightPrefs>).detail;
		listener(detail ?? readFarsightPrefs());
	};
	const onStorage = (): void => listener(readFarsightPrefs());
	window.addEventListener(FARSIGHT_PREFS_EVENT, onEvent);
	window.addEventListener("storage", onStorage);
	return () => {
		window.removeEventListener(FARSIGHT_PREFS_EVENT, onEvent);
		window.removeEventListener("storage", onStorage);
	};
}
