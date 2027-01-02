import { Button } from "@astravia-org/ui";
import { MotionSelect } from "@astravia-org/theme-ui/plugin-ui";
import { useFarsightTranslation } from "./i18n";
import { Fragment, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { JSX } from "react";
import { clampCapsulePosition, parseCapsulePosition, type CapsulePoint } from "./capsule-position";
import { copyTextToClipboard } from "./clipboard";
import {
	AMPHION_LIVE_WS_URL,
	type AmphionLiveHandle,
	createDelegateQueue,
	type DelegateQueue,
	startAmphionLiveSession,
} from "./duplex-client";
import { decideTurnComplete, mergeTranscript } from "./eou";
import { polishHostFinalTranscript } from "./host-final-polish";
import { type HostSpeechCapture, startHostSpeechCapture } from "./host-speech-capture";
import { LOCAL_STT_SAMPLE_RATE, LocalUtteranceCapture, transcribeLocally } from "./local-stt";
import { readFarsightPrefs, subscribeFarsightPrefs, writeFarsightPrefs } from "./preferences";
import { getFarsightRuntime } from "./runtime";
import { getHostSpeechInput, type HostSpeechInputApi, type HostSpeechInputEvent } from "./speech";
import {
	FARSIGHT_SUGGESTION_CATALOG,
	FARSIGHT_SUGGESTIONS,
	filterSuggestionsForMode,
	groupSuggestionsByCategory,
	isSuggestionCompatible,
	pickSuggestionDeck,
	readCachedSuggestionDeck,
	suggestionContextKey,
	suggestionGridLayout,
	suggestionLabel,
	writeCachedSuggestionDeck,
} from "./suggestions";
import type { FarsightSuggestion } from "./suggestions";
import { stripConsumedPrefix, takeFinishedClauses } from "./transcript-clauses";
import { appendLevel, levelsForDisplay } from "./voice-levels";
import type { ActiveExecution, FarsightPrefs } from "./model";

// v2 起保存绝对视口坐标；旧版本的 key 存的是相对右下角的 translate 偏移，语义不同，
// 不能直接复用，否则升级后会被误读成左上角 (0,0)。
const POSITION_KEY = "astravia.farsight.orb-position.v2";
const DRAG_THRESHOLD_PX = 5;
/** 拖动结束后短暂忽略随后的 click，避免拖拽松手被当成点击展开/切换。 */
const DRAG_CLICK_GUARD_MS = 60;
const FALLBACK_CAPSULE_SIZE = { width: 280, height: 56 };
/** EOU/启发式判为未说完后，若长时间没有新的语音事件，就提交已积累的待定文本。 */
const PENDING_TRANSCRIPT_FLUSH_MS = 1800;

interface BrowserSpeechResult {
	readonly isFinal?: boolean;
	readonly 0?: { readonly transcript?: string };
}

interface BrowserSpeechResultEvent {
	readonly results: ArrayLike<BrowserSpeechResult>;
}

interface BrowserSpeechRecognition {
	lang: string;
	continuous: boolean;
	interimResults: boolean;
	onresult: ((event: BrowserSpeechResultEvent) => void) | null;
	onerror: ((event: { readonly error?: string }) => void) | null;
	onend: (() => void) | null;
	start(): void;
	stop(): void;
	abort(): void;
}

type BrowserSpeechRecognitionCtor = new () => BrowserSpeechRecognition;

function getBrowserSpeechRecognitionCtor(): BrowserSpeechRecognitionCtor | null {
	const scope = globalThis as unknown as {
		SpeechRecognition?: BrowserSpeechRecognitionCtor;
		webkitSpeechRecognition?: BrowserSpeechRecognitionCtor;
	};
	return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

function usePrefs(): FarsightPrefs {
	const [prefs, setPrefs] = useState<FarsightPrefs>(readFarsightPrefs);
	useEffect(() => subscribeFarsightPrefs(setPrefs), []);
	return prefs;
}

const noop = (): void => undefined;

/** 跟随当前全局运行时里的 store；热重载替换 store 后自动重新订阅。 */
function subscribeActivityStore(onChange: () => void): () => void {
	let store = getFarsightRuntime()?.store ?? null;
	let unsubscribe = store?.subscribe(onChange) ?? noop;
	const timer = window.setInterval(() => {
		if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
		const next = getFarsightRuntime()?.store ?? null;
		if (next === store) return;
		unsubscribe();
		store = next;
		unsubscribe = store?.subscribe(onChange) ?? noop;
		onChange();
	}, 2000);
	return () => {
		window.clearInterval(timer);
		unsubscribe();
	};
}

function readLastTranscript(): string {
	const events = getFarsightRuntime()?.store.getState().events ?? [];
	for (let index = events.length - 1; index >= 0; index -= 1) {
		const event = events[index];
		if (event?.type === "transcript") return event.text;
	}
	return "";
}

function readBusy(): boolean {
	return getFarsightRuntime()?.companion.isBusy() ?? false;
}

function readActive(): ActiveExecution | null {
	return getFarsightRuntime()?.store.getState().active ?? null;
}

function useActivityStatus(): {
	listening: boolean;
	partial: string;
	lastText: string;
	busy: boolean;
	active: ActiveExecution | null;
	activeSource: "voice" | "text" | null;
} {
	const [partial, setPartial] = useState("");
	const lastText = useSyncExternalStore(subscribeActivityStore, readLastTranscript, () => "");
	const busy = useSyncExternalStore(subscribeActivityStore, readBusy, () => false);
	const active = useSyncExternalStore(subscribeActivityStore, readActive, () => null);
	const activeSource = active?.source ?? null;
	useEffect(() => {
		const onPartial = (event: Event): void => {
			const detail = (event as CustomEvent<string>).detail;
			setPartial((previous) => (typeof detail === "string" ? detail : previous));
		};
		window.addEventListener("astravia:farsight-partial", onPartial);
		return () => window.removeEventListener("astravia:farsight-partial", onPartial);
	}, []);
	return { listening: false, partial, lastText, busy, active, activeSource };
}

function readPosition(): CapsulePoint | null {
	try {
		return parseCapsulePosition(window.localStorage.getItem(POSITION_KEY));
	} catch {
		return null;
	}
}

function writePosition(position: CapsulePoint | null): void {
	try {
		if (position) window.localStorage.setItem(POSITION_KEY, JSON.stringify(position));
		else window.localStorage.removeItem(POSITION_KEY);
	} catch {
		// 受限环境忽略写入失败，保持内存状态。
	}
}

function speechErrorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function friendlySpeechError(error: unknown, t: (key: string) => string): string {
	const raw = speechErrorMessage(error)
		.replace(/^Error invoking remote method '[^']+':\s*/, "")
		.replace(/^CapabilityError:\s*/, "");
	if (/reply was never sent|timed? ?out|timeout/i.test(raw)) return t("capsule.speechError.timeout");
	if (/microphone access denied|microphone-denied|NotAllowedError/i.test(raw)) return t("capsule.speechError.micDenied");
	if (/model is not ready|bundled-model|unavailable|recognizer-start-failed/i.test(raw)) return t("capsule.speechError.modelNotReady");
	return raw || t("capsule.speechError.unknown");
}

export function FarsightCapsule(): JSX.Element | null {
	const { t, locale } = useFarsightTranslation();
	const prefs = usePrefs();
	const runtime = getFarsightRuntime();
	const activity = useActivityStatus();
	const [sessionId, setSessionId] = useState<string | null>(null);
	const hostSessionIdRef = useRef<string | null>(null);
	const setHostSession = useCallback((id: string | null): void => {
		hostSessionIdRef.current = id;
		setSessionId(id);
	}, []);
	const [draft, setDraft] = useState("");
	const [drawerOpen, setDrawerOpen] = useState(false);
	const [suggestionDeck, setSuggestionDeck] = useState<readonly FarsightSuggestion[]>(() => {
		const initial = readFarsightPrefs();
		const cached = readCachedSuggestionDeck(suggestionContextKey(initial.mode, initial.controlTarget, locale));
		if (cached) {
			const filtered = filterSuggestionsForMode(cached, initial.mode, t);
			if (filtered.length > 0) return filtered;
		}
		if (initial.mode === "guide") return pickSuggestionDeck(FARSIGHT_SUGGESTION_CATALOG, Math.random, [], 6, initial.mode);
		return FARSIGHT_SUGGESTIONS;
	});
	const [suggestionsLoading, setSuggestionsLoading] = useState(false);
	const suggestionsLoadingRef = useRef(false);
	const seenSuggestionLabelsRef = useRef<Set<string>>(new Set());
	const seenSuggestionIdsRef = useRef<Set<string>>(new Set());
	const [menuOpen, setMenuOpen] = useState(false);
	const [menuPlacement, setMenuPlacement] = useState<"below" | "above">("below");
	const menuRef = useRef<HTMLDivElement | null>(null);
	const [position, setPosition] = useState<CapsulePoint | null>(readPosition);
	const rootRef = useRef<HTMLDivElement | null>(null);
	const inputRef = useRef<HTMLInputElement | null>(null);
	const draftSourceRef = useRef<"text" | "suggestion">("text");
	const translateRef = useRef(t);
	translateRef.current = t;
	useEffect(() => {
		setSuggestionDeck((current) => {
			const compatible = current.filter((item) =>
				isSuggestionCompatible(item, prefs.mode, translateRef.current),
			);
			if (compatible.length === current.length && compatible.length > 0) return current;
			if (compatible.length > 0) return compatible;
			const cached = readCachedSuggestionDeck(suggestionContextKey(prefs.mode, prefs.controlTarget, locale));
			if (cached) {
				const filtered = filterSuggestionsForMode(cached, prefs.mode, translateRef.current);
				if (filtered.length > 0) return filtered;
			}
			return pickSuggestionDeck(
				FARSIGHT_SUGGESTION_CATALOG,
				Math.random,
				current.map((item) => item.id),
				6,
				prefs.mode,
			);
		});
	}, [prefs.mode, prefs.controlTarget, locale]);
	const positionRef = useRef<CapsulePoint | null>(position);
	positionRef.current = position;
	const dragMovedRef = useRef(false);
	const duplexRef = useRef<AmphionLiveHandle | null>(null);
	const delegateQueueRef = useRef<DelegateQueue | null>(null);
	const localCaptureRef = useRef<LocalUtteranceCapture | null>(null);
	const hostCaptureRef = useRef<HostSpeechCapture | null>(null);
	const pendingTranscriptRef = useRef("");
	const currentSegmentRef = useRef("");
	const visibleTranscriptRef = useRef("");
	const consumedPartialRef = useRef("");
	const pendingFlushTimerRef = useRef<number | undefined>(undefined);
	const incrementalChainRef = useRef<Promise<void>>(Promise.resolve());
	// 每次开始/停止一轮聆听递增；已排队但尚未执行的增量子句发现 epoch 变化后自行丢弃。
	const utteranceEpochRef = useRef(0);
	const clearPendingFlush = useCallback((): void => {
		if (pendingFlushTimerRef.current !== undefined) {
			window.clearTimeout(pendingFlushTimerRef.current);
			pendingFlushTimerRef.current = undefined;
		}
	}, []);
	const [duplexOn, setDuplexOn] = useState(false);
	const [localRecording, setLocalRecording] = useState(false);
	const [browserListening, setBrowserListening] = useState(false);
	const browserRecognitionRef = useRef<BrowserSpeechRecognition | null>(null);
	const [localBusy, setLocalBusy] = useState(false);
	const [micPending, setMicPending] = useState(false);
	const micPendingRef = useRef(false);
	const micStartCancelRef = useRef(false);
	const hostSilenceRef = useRef({ sessionId: "", chunks: 0, maxRms: 0, warned: false });
	const utteranceChunksRef = useRef<Float32Array[]>([]);
	const utteranceSamplesRef = useRef(0);
	const [levels, setLevels] = useState<number[]>([]);
	useEffect(() => {
		getFarsightRuntime()?.store.setLevels(levels);
	}, [levels]);
	const [liveTranscript, setLiveTranscript] = useState("");
	const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
	const [copiedTranscript, setCopiedTranscript] = useState(false);
	const listening = sessionId !== null || duplexOn || localRecording || localBusy || browserListening;
	// 听筒/录音/浏览器语音或全双工任一在运行都算聆听；统一由这里写 store，
	// 胶囊与活动面板的聆听态才不会因分散的 setListening 调用而不同步或来回闪烁。
	useEffect(() => {
		const store = getFarsightRuntime()?.store;
		if (!store) return;
		store.setListening(listening);
	}, [listening]);
	const [permissions, setPermissions] = useState<{
		microphone: boolean;
		accessibility: boolean;
		screenRecording: boolean;
		supported: boolean;
	} | null>(null);

	const refreshPermissions = useCallback(async (): Promise<void> => {
		const companion = getFarsightRuntime()?.companion;
		if (!companion?.getPermissionStatus) return;
		const status = await companion.getPermissionStatus().catch(() => null);
		setPermissions((current) => {
			if (!status) return current === null ? current : null;
			if (
				current &&
				current.supported === status.supported &&
				current.microphone === status.microphone &&
				current.accessibility === status.accessibility &&
				current.screenRecording === status.screenRecording
			)
				return current;
			return { ...status };
		});
	}, []);

	useEffect(() => {
		void refreshPermissions();
		const onFocus = (): void => {
			if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
			void refreshPermissions();
		};
		// 权限只在打开页面/切回窗口或偶尔轮询时刷新，避免每 3 秒无效 IPC 与重渲染。
		const timer = window.setInterval(onFocus, 15_000);
		window.addEventListener("focus", onFocus);
		window.addEventListener("visibilitychange", onFocus);
		return () => {
			window.clearInterval(timer);
			window.removeEventListener("focus", onFocus);
			window.removeEventListener("visibilitychange", onFocus);
		};
	}, [refreshPermissions, runtime, prefs.controlTarget]);

	const pushServiceEvent = useCallback((text: string) => {
		getFarsightRuntime()?.store.pushEvent({ type: "service", text });
	}, []);

	const pushHostSamples = useCallback((speech: HostSpeechInputApi, sessionId: string, samples: Float32Array) => {
		speech.pushAudio(sessionId, samples);
		// 保留本轮语音（约 12 秒上限）用于终稿 SenseVoice 精修；与流式宿主识别并行，失败不影响主链路。
		if (utteranceSamplesRef.current < LOCAL_STT_SAMPLE_RATE * 12) {
			utteranceChunksRef.current.push(new Float32Array(samples));
			utteranceSamplesRef.current += samples.length;
		}
		let sum = 0;
		for (let i = 0; i < samples.length; i += 1) sum += samples[i]! * samples[i]!;
		const rms = Math.sqrt(sum / Math.max(1, samples.length));
		const level = Math.min(100, rms * 420);
		setLevels((prev) => appendLevel(prev, level));
		if (hostSilenceRef.current.sessionId !== sessionId) {
			hostSilenceRef.current = { sessionId, chunks: 0, maxRms: 0, warned: false };
			utteranceChunksRef.current = [];
			utteranceSamplesRef.current = 0;
		}
	}, []);

	/** 用噪声门前的原始输入能量判断麦克风是否真的无声：只提示、不中断会话，避免开口前 4 秒误报。 */
	const handleRawLevel = useCallback((sessionId: string, rawRms: number) => {
		const silence = hostSilenceRef.current;
		if (silence.sessionId !== sessionId) {
			silence.sessionId = sessionId;
			silence.chunks = 0;
			silence.maxRms = 0;
			silence.warned = false;
		}
		if (rawRms > 0.003 && silence.warned) {
			silence.warned = false;
			silence.chunks = 0;
			silence.maxRms = rawRms;
			setVoiceNotice(null);
			return;
		}
		if (silence.warned) return;
		silence.chunks += 1;
		silence.maxRms = Math.max(silence.maxRms, rawRms);
		if (silence.chunks >= 80 && silence.maxRms < 0.0004) {
			silence.warned = true;
			const message = translateRef.current("capsule.speechError.micSilent");
			setVoiceNotice(message);
			getFarsightRuntime()?.store.pushEvent({ type: "service", text: message });
		}
	}, []);

	useEffect(() => {
		if (!menuOpen) return;
		const onPointerDown = (event: PointerEvent): void => {
			if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
		};
		const onKeyDown = (event: KeyboardEvent): void => {
			if (event.key === "Escape") setMenuOpen(false);
		};
		window.addEventListener("pointerdown", onPointerDown, true);
		window.addEventListener("keydown", onKeyDown, true);
		return () => {
			window.removeEventListener("pointerdown", onPointerDown, true);
			window.removeEventListener("keydown", onKeyDown, true);
		};
	}, [menuOpen]);

	// 人工接管：执行中按 Esc 或点击胶囊之外的本窗口界面立即中止，避免自动化抢夺鼠标；
	// 活动面板的确认/重试按钮属于正常协作入口，不触发接管。
	useEffect(() => {
		const companion = getFarsightRuntime()?.companion;
		if (!companion) return;
		const onKeyDown = (event: KeyboardEvent): void => {
			if (event.key !== "Escape" || event.defaultPrevented) return;
			if (companion.pauseForHuman()) event.preventDefault();
		};
		const onPointerDown = (event: PointerEvent): void => {
			if (!event.isTrusted || !companion.isBusy() || companion.hasPendingConfirmation()) return;
			const target = event.target as HTMLElement | null;
			if (target?.closest("[data-farsight-capsule]") || target?.closest("[data-farsight-confirm]")) return;
			companion.pauseForHuman();
		};
		window.addEventListener("keydown", onKeyDown, true);
		window.addEventListener("pointerdown", onPointerDown, true);
		return () => {
			window.removeEventListener("keydown", onKeyDown, true);
			window.removeEventListener("pointerdown", onPointerDown, true);
		};
	}, []);

	const currentCapsuleSize = useCallback((): { width: number; height: number } => {
		const root = rootRef.current;
		if (!root) return FALLBACK_CAPSULE_SIZE;
		const rect = root.getBoundingClientRect();
		return {
			width: rect.width > 0 ? rect.width : FALLBACK_CAPSULE_SIZE.width,
			height: rect.height > 0 ? rect.height : FALLBACK_CAPSULE_SIZE.height,
		};
	}, []);

	const clampIntoViewport = useCallback(
		(point: CapsulePoint): CapsulePoint => {
			const size = currentCapsuleSize();
			const viewport = {
				width: window.innerWidth || document.documentElement.clientWidth || size.width,
				height: window.innerHeight || document.documentElement.clientHeight || size.height,
			};
			return clampCapsulePosition(point, size, viewport);
		},
		[currentCapsuleSize],
	);

	// 恢复的旧坐标、窗口缩放或形态切换（圆球 ↔ 胶囊）后都重新夹进视口，避免消失到屏幕外。
	useEffect(() => {
		const normalise = (): void => {
			const current = positionRef.current;
			if (!current) return;
			const clamped = clampIntoViewport(current);
			if (clamped.x === current.x && clamped.y === current.y) return;
			positionRef.current = clamped;
			setPosition(clamped);
			writePosition(clamped);
		};
		normalise();
		window.addEventListener("resize", normalise);
		return () => window.removeEventListener("resize", normalise);
	}, [clampIntoViewport, prefs.collapsed, prefs.hidden, drawerOpen]);

	const beginDrag = useCallback(
		(event: React.PointerEvent): void => {
			if (typeof event.button === "number" && event.button !== 0) return;
			const target = event.target as HTMLElement | null;
			if (target?.closest("[data-farsight-no-drag]")) return;
			const root = rootRef.current;
			if (!root) return;
			const rect = root.getBoundingClientRect();
			const startX = event.clientX;
			const startY = event.clientY;
			const origin: CapsulePoint = { x: rect.left, y: rect.top };
			dragMovedRef.current = false;

			const onMove = (moveEvent: PointerEvent): void => {
				const dx = moveEvent.clientX - startX;
				const dy = moveEvent.clientY - startY;
				if (!dragMovedRef.current && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
				dragMovedRef.current = true;
				const next = clampIntoViewport({ x: origin.x + dx, y: origin.y + dy });
				positionRef.current = next;
				setPosition(next);
			};
			const onUp = (): void => {
				window.removeEventListener("pointermove", onMove);
				window.removeEventListener("pointerup", onUp);
				window.removeEventListener("pointercancel", onUp);
				window.removeEventListener("blur", onUp);
				if (!dragMovedRef.current) return;
				writePosition(positionRef.current);
				window.setTimeout(() => {
					dragMovedRef.current = false;
				}, DRAG_CLICK_GUARD_MS);
			};
			window.addEventListener("pointermove", onMove);
			window.addEventListener("pointerup", onUp);
			window.addEventListener("pointercancel", onUp);
			// 窗口失焦时可能收不到 pointerup/pointercancel，必须在这里摘掉监听器。
			window.addEventListener("blur", onUp);
		},
		[clampIntoViewport],
	);

	const wasDragging = useCallback((): boolean => dragMovedRef.current, []);

	const toggleActionsMenu = useCallback((): void => {
		setMenuOpen((open) => {
			if (open) return false;
			const root = rootRef.current;
			if (root) {
				const rect = root.getBoundingClientRect();
				setMenuPlacement(window.innerHeight - rect.bottom < 188 ? "above" : "below");
			}
			return true;
		});
	}, []);

	const resetPosition = useCallback((): void => {
		positionRef.current = null;
		setPosition(null);
		writePosition(null);
	}, []);

	const getDelegateQueue = useCallback((): DelegateQueue => {
		if (!delegateQueueRef.current) {
			delegateQueueRef.current = createDelegateQueue(async (text) => {
				await getFarsightRuntime()?.companion.handleTranscript(text, "duplex");
			});
		}
		return delegateQueueRef.current;
	}, []);

	const reportSpeechError = useCallback(
		(error: unknown) => {
			const message = t("capsule.speechUnavailable", { reason: friendlySpeechError(error, t) });
			setVoiceNotice(message);
			pushServiceEvent(message);
		},
		[pushServiceEvent, t],
	);

	const stopHostCapture = useCallback(async (): Promise<void> => {
		const capture = hostCaptureRef.current;
		hostCaptureRef.current = null;
		utteranceChunksRef.current = [];
		utteranceSamplesRef.current = 0;
		if (capture) await capture.stop().catch(() => undefined);
	}, []);

	/** 结束本地整句录音：编码 WAV → SenseVoice/Whisper 转写；服务不可用时回退宿主流式识别。 */
	const finishLocalCapture = useCallback(async () => {
		const capture = localCaptureRef.current;
		if (!capture) return;
		localCaptureRef.current = null;
		// 转写期间仍视为聆听/识别中，避免胶囊与活动面板状态短暂回落后再次跳变。
		setLocalBusy(true);
		setLocalRecording(false);
		const wav = await capture.stop().catch(() => null);
		if (!wav) {
			setLocalBusy(false);
			setLevels([]);
			return;
		}
		const result = await transcribeLocally(wav).catch(() => null);
		setLocalBusy(false);
		setLevels([]);
		if (result) {
			if (result.text) {
				setLiveTranscript(result.text);
				window.dispatchEvent(new CustomEvent("astravia:farsight-partial", { detail: result.text }));
				await getFarsightRuntime()?.companion.handleTranscript(result.text, "local");
			}
			return;
		}
		getFarsightRuntime()?.store.pushEvent({ type: "service", text: t("capsule.localFallback") });
		const speech = getHostSpeechInput();
		if (!speech) return;
		try {
			const started = await speech.start();
			setHostSession(started.sessionId);
			try {
				hostCaptureRef.current = await startHostSpeechCapture(
					(samples) => {
						pushHostSamples(speech, started.sessionId, samples);
					},
					(rawRms) => handleRawLevel(started.sessionId, rawRms),
				);
			} catch (error) {
				await speech.cancel(started.sessionId).catch(() => undefined);
				setHostSession(null);
				reportSpeechError(error);
			}
		} catch (error) {
			setHostSession(null);
			reportSpeechError(error);
		}
	}, [handleRawLevel, reportSpeechError, t]);

	/** 启动宿主流式语音；全双工/本地精修不可用时自动回退到这里，只要有一个语音识别就能继续工作。 */
	const startHostStream = useCallback(async (): Promise<void> => {
		const speech = getHostSpeechInput();
		if (!speech) {
			const message = t("capsule.speechUnavailable", { reason: t("capsule.speechUnavailableReason") });
			setVoiceNotice(message);
			pushServiceEvent(message);
			return;
		}
		utteranceEpochRef.current += 1;
		incrementalChainRef.current = Promise.resolve();
		pendingTranscriptRef.current = "";
		currentSegmentRef.current = "";
		visibleTranscriptRef.current = "";
		consumedPartialRef.current = "";
		if (pendingFlushTimerRef.current !== undefined) {
			window.clearTimeout(pendingFlushTimerRef.current);
			pendingFlushTimerRef.current = undefined;
		}
		micStartCancelRef.current = false;
		micPendingRef.current = true;
		setMicPending(true);
		setVoiceNotice(null);
		try {
			const started = await speech.start();
			if (micStartCancelRef.current) {
				await speech.cancel(started.sessionId).catch(() => undefined);
				setHostSession(null);
				return;
			}
			setHostSession(started.sessionId);
			try {
				const capture = await startHostSpeechCapture(
					(samples) => {
						pushHostSamples(speech, started.sessionId, samples);
					},
					(rawRms) => handleRawLevel(started.sessionId, rawRms),
				);
				if (micStartCancelRef.current) {
					await capture.stop().catch(() => undefined);
					await speech.cancel(started.sessionId).catch(() => undefined);
					setHostSession(null);
					return;
				}
				hostCaptureRef.current = capture;
			} catch (error) {
				await speech.cancel(started.sessionId).catch(() => undefined);
				setHostSession(null);
				reportSpeechError(error);
			}
		} catch (error) {
			setHostSession(null);
			if (!micStartCancelRef.current) reportSpeechError(error);
		} finally {
			micStartCancelRef.current = false;
			micPendingRef.current = false;
			setMicPending(false);
		}
	}, [handleRawLevel, pushHostSamples, pushServiceEvent, reportSpeechError, t]);

	useEffect(() => {
		const speech = getHostSpeechInput();
		if (!speech) return;
		const store = runtime?.store;
		const onEvent = (event: HostSpeechInputEvent): void => {
			const ownsSession = hostSessionIdRef.current !== null;
			if (event.type === "status") {
				const transient =
					event.status.phase === "loading" ||
					event.status.phase === "listening" ||
					event.status.phase === "stopping";
				// 宿主输入框自己发起的听写不应驱动千里眼胶囊；只跟随本插件拥有的会话。
				if (transient && !ownsSession) return;
				if (!ownsSession) {
					if (transient) return;
					return;
				}
				if (event.status.phase !== "listening") {
					if (event.status.phase !== "loading" && event.status.phase !== "stopping") void stopHostCapture();
					setHostSession(null);
					if (event.status.phase !== "loading" && event.status.phase !== "stopping") setLiveTranscript("");
				}
				if (event.status.phase === "error" || event.status.phase === "unavailable") {
					const message = translateRef.current("capsule.speechUnavailable", {
						reason: event.status.errorCode ?? event.status.phase,
					});
					setVoiceNotice(message);
					getFarsightRuntime()?.store.pushEvent({ type: "service", text: message });
				}
				return;
			}
			if (event.type === "error") {
				if (!ownsSession) return;
				if (event.sessionId && event.sessionId !== hostSessionIdRef.current) return;
				void stopHostCapture();
				setHostSession(null);
				setLiveTranscript("");
				getFarsightRuntime()?.store.setPartial("");
				const message = translateRef.current("capsule.speechUnavailable", { reason: event.code });
				setVoiceNotice(message);
				getFarsightRuntime()?.store.pushEvent({ type: "service", text: message });
				return;
			}
			if (event.type === "partial" || event.type === "final") {
				if (!ownsSession || event.sessionId !== hostSessionIdRef.current) return;
			}
			if (event.type === "partial") {
				// 新语音到达，取消上一段待定文本的超时提交。
				clearPendingFlush();
				// 宿主端点检测后会重置流并开启新分段；这里把尚未提交的上一段拼回显示，
				// 停顿后继续说时文字保持连续，而不是突然回到新分段开头。
				currentSegmentRef.current = event.text;
				const display = mergeTranscript(pendingTranscriptRef.current, event.text);
				visibleTranscriptRef.current = display;
				setLiveTranscript(display);
				getFarsightRuntime()?.store.setPartial(display);
				setVoiceNotice(null);
				window.dispatchEvent(new CustomEvent("astravia:farsight-partial", { detail: display }));
				// 流式识别边说边执行：已以标点收尾的子句立即提交，剩余部分等最终转写。
				const prefs = readFarsightPrefs();
				if (prefs.sttEngine === "stream" && prefs.mode === "drive") {
					const { clauses, consumed } = takeFinishedClauses(display, consumedPartialRef.current);
					if (clauses.length > 0) {
						consumedPartialRef.current = consumed;
						const epoch = utteranceEpochRef.current;
						for (const clause of clauses) {
							incrementalChainRef.current = incrementalChainRef.current
								.then(async () => {
									if (utteranceEpochRef.current !== epoch) return;
									await runtime?.companion.handleTranscript(clause, "stream");
								})
								.catch(() => undefined);
						}
					}
				}
				return;
			}
			if (event.type === "final") {
				clearPendingFlush();
				const consumed = consumedPartialRef.current;
				consumedPartialRef.current = "";
				const rawFinalText = consumed ? stripConsumedPrefix(event.text, consumed) : event.text;
				currentSegmentRef.current = "";
				const utterance = consumed ? [] : utteranceChunksRef.current;
				utteranceChunksRef.current = [];
				utteranceSamplesRef.current = 0;
				const provisional = mergeTranscript(pendingTranscriptRef.current, rawFinalText);
				visibleTranscriptRef.current = provisional;
				setLiveTranscript(provisional);
				getFarsightRuntime()?.store.setPartial(provisional);
				if (!rawFinalText.trim() && utterance.length === 0) {
					if (!pendingTranscriptRef.current) {
						visibleTranscriptRef.current = "";
						setLiveTranscript("");
						getFarsightRuntime()?.store.setPartial("");
					}
					return;
				}
				// 与提前执行的子句及前一轮终稿串行：先精修，再判断是否整句完成并执行。
				const finalEpoch = utteranceEpochRef.current;
				incrementalChainRef.current = incrementalChainRef.current
					.then(async () => {
						if (utteranceEpochRef.current !== finalEpoch) return;
						const finalText = consumed
							? rawFinalText
							: await polishHostFinalTranscript(rawFinalText, utterance);
						if (utteranceEpochRef.current !== finalEpoch) return;
						if (!finalText.trim()) return;
						const merged = mergeTranscript(pendingTranscriptRef.current, finalText);
						const complete = await decideTurnComplete(merged);
						if (utteranceEpochRef.current !== finalEpoch) return;
						if (!complete) {
							pendingTranscriptRef.current = merged;
							visibleTranscriptRef.current = merged;
							setLiveTranscript(merged);
							getFarsightRuntime()?.store.setPartial(merged);
							window.dispatchEvent(new CustomEvent("astravia:farsight-partial", { detail: merged }));
							// 用户说完后不再开口时也要提交，不能把待定文本无限期挂着等下一次 final。
							clearPendingFlush();
							const flushEpoch = utteranceEpochRef.current;
							pendingFlushTimerRef.current = window.setTimeout(() => {
								pendingFlushTimerRef.current = undefined;
								if (utteranceEpochRef.current !== flushEpoch) return;
								const pending = pendingTranscriptRef.current.trim();
								if (!pending) return;
								pendingTranscriptRef.current = "";
								visibleTranscriptRef.current = "";
								setLiveTranscript("");
								getFarsightRuntime()?.store.setPartial("");
								void getFarsightRuntime()?.companion.handleTranscript(pending, "stream");
							}, PENDING_TRANSCRIPT_FLUSH_MS);
							return;
						}
						pendingTranscriptRef.current = "";
						visibleTranscriptRef.current = "";
						setLiveTranscript("");
						getFarsightRuntime()?.store.setPartial("");
						await runtime?.companion.handleTranscript(merged, "stream");
					})
					.catch(() => undefined);
			}
		};
		const dispose = speech.onEvent(onEvent);
		return () => {
			dispose();
			clearPendingFlush();
			utteranceEpochRef.current += 1;
			incrementalChainRef.current = Promise.resolve();
			const ownedSession = hostSessionIdRef.current;
			hostSessionIdRef.current = null;
			if (ownedSession) void getHostSpeechInput()?.cancel(ownedSession).catch(() => undefined);
			duplexRef.current?.stop();
			duplexRef.current = null;
			localCaptureRef.current?.cancel();
			localCaptureRef.current = null;
			const browserRecognition = browserRecognitionRef.current;
			browserRecognitionRef.current = null;
			browserRecognition?.abort();
			setBrowserListening(false);
			void stopHostCapture();
			delegateQueueRef.current?.clear();
			if (store && getFarsightRuntime()?.store === store) {
				store.setPartial("");
			}
		};
	}, [runtime, stopHostCapture]);

	const toggleMic = useCallback(async () => {
		if (micPendingRef.current) {
			// 启动模型/连接期间再次点击麦克风 = 取消启动，而不是被禁用卡住。
			micStartCancelRef.current = true;
			return;
		}
		if (localCaptureRef.current) {
			await finishLocalCapture();
			return;
		}
		const speech = getHostSpeechInput();
		if (browserRecognitionRef.current) {
			browserRecognitionRef.current.stop();
			return;
		}
		if (duplexRef.current) {
			duplexRef.current.stop();
			duplexRef.current = null;
			delegateQueueRef.current?.clear();
			setDuplexOn(false);
			setLevels([]);
			return;
		}
		if (sessionId) {
			const consumed = consumedPartialRef.current;
			const flushText = stripConsumedPrefix(visibleTranscriptRef.current, consumed).trim();
			clearPendingFlush();
			// 停止本轮聆听：作废尚未执行的排队子句，尾句由下面的 flushText 单独提交一次。
			utteranceEpochRef.current += 1;
			incrementalChainRef.current = Promise.resolve();
			// 先解除会话归属，避免 stop 触发的最后一条 final 再执行一次，造成重复提交。
			setHostSession(null);
			pendingTranscriptRef.current = "";
			currentSegmentRef.current = "";
			visibleTranscriptRef.current = "";
			consumedPartialRef.current = "";
			await stopHostCapture();
			await speech?.stop(sessionId).catch(() => undefined);
			setLiveTranscript("");
			getFarsightRuntime()?.store.setPartial("");
			if (flushText) void runtime?.companion.handleTranscript(flushText, "stream");
			return;
		}
		const beginPending = (): void => {
			micStartCancelRef.current = false;
			micPendingRef.current = true;
			setMicPending(true);
			setVoiceNotice(null);
		};
		const endPending = (): void => {
			micPendingRef.current = false;
			setMicPending(false);
		};
		const prefs = readFarsightPrefs();
		if (prefs.duplex || prefs.sttEngine === "duplex") {
			beginPending();
			try {
				const handle = await startAmphionLiveSession({
					wsUrl: AMPHION_LIVE_WS_URL,
					locale: navigator.language || "zh-CN",
					sceneInstructions: t("capsule.duplexScene"),
					onReady: () => {
						setDuplexOn(true);
						setVoiceNotice(null);
					},
					onLevels: (next) =>
						setLevels((prev) => next.reduce((acc, value) => appendLevel(acc, (value / 20) * 100), prev)),
					onReplyText: (text, isFinal) => {
						setLiveTranscript(text);
						getFarsightRuntime()?.store.setPartial(isFinal ? "" : text);
						window.dispatchEvent(new CustomEvent("astravia:farsight-partial", { detail: text }));
						if (isFinal && readFarsightPrefs().ttsOn) {
							setLiveTranscript(text);
							getFarsightRuntime()?.speak?.(text);
						}
					},
					onDelegate: (text) => getDelegateQueue().enqueue(text),
					onYield: () => {
						// barge-in：丢弃排队指令、打断当前执行并停掉正在播报的回复。
						delegateQueueRef.current?.clear();
						getFarsightRuntime()?.stopSpeaking?.();
						const companion = getFarsightRuntime()?.companion;
						if (companion?.pauseForHuman()) {
							const message = t("capsule.duplexYielded");
							setVoiceNotice(message);
							pushServiceEvent(message);
						}
					},
					onFallback: (reason) => {
						duplexRef.current = null;
						delegateQueueRef.current?.clear();
						setDuplexOn(false);
						setLevels([]);
						setLiveTranscript("");
						writeFarsightPrefs({ duplex: false, sttEngine: "stream" });
						const message = t("capsule.duplexFallback", { reason: reason ?? "disconnected" });
						setVoiceNotice(message);
						pushServiceEvent(message);
						void startHostStream();
					},
				});
				if (micStartCancelRef.current) {
					handle.stop();
					setDuplexOn(false);
					return;
				}
				duplexRef.current = handle;
				setDuplexOn(true);
				return;
			} catch (error) {
				duplexRef.current = null;
				setDuplexOn(false);
				setLevels([]);
				setLiveTranscript("");
				writeFarsightPrefs({ duplex: false, sttEngine: "stream" });
				const message = t("capsule.duplexFallback", { reason: speechErrorMessage(error) });
				setVoiceNotice(message);
				pushServiceEvent(message);
				endPending();
				await startHostStream();
				return;
			} finally {
				endPending();
			}
		}
		if (prefs.sttEngine === "local") {
			beginPending();
			try {
				setLevels([]);
				const capture = new LocalUtteranceCapture({
					onSilence: () => void finishLocalCapture(),
					onLevel: (level) => setLevels((prev) => appendLevel(prev, level * 100)),
				});
				await capture.start();
				if (micStartCancelRef.current) {
					capture.cancel();
					return;
				}
				localCaptureRef.current = capture;
				setLocalRecording(true);
				return;
			} catch {
				const message = t("capsule.localFallback");
				getFarsightRuntime()?.store.pushEvent({ type: "service", text: message });
				setVoiceNotice(message);
				endPending();
				await startHostStream();
			} finally {
				endPending();
			}
		}
		if (prefs.sttEngine === "browser") {
			const RecognitionCtor = getBrowserSpeechRecognitionCtor();
			if (!RecognitionCtor) {
				const message = t("capsule.browserUnavailable");
				setVoiceNotice(message);
				pushServiceEvent(message);
				return;
			}
			beginPending();
			try {
				const recognition = new RecognitionCtor();
				recognition.lang = /^zh/i.test(navigator.language ?? "") ? "zh-CN" : navigator.language || "en-US";
				recognition.continuous = false;
				recognition.interimResults = true;
				let latestText = "";
				recognition.onresult = (event) => {
					let finalText = "";
					let interimText = "";
					for (let index = 0; index < event.results.length; index += 1) {
						const result = event.results[index];
						const text = result?.[0]?.transcript ?? "";
						if (result?.isFinal) finalText += text;
						else interimText += text;
					}
					latestText = finalText || interimText;
					setLiveTranscript(latestText);
					getFarsightRuntime()?.store.setPartial(latestText);
					window.dispatchEvent(new CustomEvent("astravia:farsight-partial", { detail: latestText }));
				};
				recognition.onerror = (event) => {
					const message = t("capsule.browserError", { reason: event.error ?? "unknown" });
					setVoiceNotice(message);
					pushServiceEvent(message);
				};
				recognition.onend = () => {
					if (browserRecognitionRef.current !== recognition) return;
					browserRecognitionRef.current = null;
					setBrowserListening(false);
					getFarsightRuntime()?.store.setPartial("");
					setLevels([]);
					setLiveTranscript("");
					const text = latestText.trim();
					if (text) void runtime?.companion.handleTranscript(text, "browser");
				};
				browserRecognitionRef.current = recognition;
				recognition.start();
				setBrowserListening(true);
				setVoiceNotice(null);
			} catch (error) {
				browserRecognitionRef.current = null;
				setBrowserListening(false);
				reportSpeechError(error);
			} finally {
				endPending();
			}
			return;
		}
		await startHostStream();
	}, [finishLocalCapture, getDelegateQueue, pushServiceEvent, runtime, sessionId, startHostStream, stopHostCapture, t]);

	const runCommand = useCallback(
		(raw: string, submissionKind?: "voice" | "text" | "suggestion"): void => {
			const text = raw.trim();
			if (!text) return;
			setVoiceNotice(null);
			// 不等待整轮执行结束：任务状态由活动 store 驱动，按钮立即切换为停止执行。
			try {
				void Promise.resolve(
					runtime?.companion.handleTranscript(text, "text", {
						...(submissionKind ? { submissionKind } : {}),
					}),
				).catch((error: unknown) => {
					pushServiceEvent(t("capsule.commandFailed", { reason: speechErrorMessage(error) }));
				});
			} catch (error) {
				pushServiceEvent(t("capsule.commandFailed", { reason: speechErrorMessage(error) }));
			}
		},
		[pushServiceEvent, runtime, t],
	);

	const submitDraft = useCallback(() => {
		const text = draft.trim();
		if (!text) return;
		const kind = draftSourceRef.current;
		draftSourceRef.current = "text";
		setDraft("");
		runCommand(text, kind === "suggestion" ? "suggestion" : undefined);
	}, [draft, runCommand]);


	const refreshSuggestions = useCallback((): void => {
		if (suggestionsLoadingRef.current) return;
		const currentDeck = suggestionDeck;
		const currentLabels = currentDeck.map((item) => suggestionLabel(item, translateRef.current));
		const currentIds = currentDeck.map((item) => item.id);
		const rememberDeck = (deck: readonly FarsightSuggestion[]): void => {
			for (const item of deck) {
				seenSuggestionIdsRef.current.add(item.id);
				const label = suggestionLabel(item, translateRef.current);
				if (label) seenSuggestionLabelsRef.current.add(label);
			}
			if (seenSuggestionIdsRef.current.size > 48) {
				seenSuggestionIdsRef.current = new Set(currentIds);
			}
			if (seenSuggestionLabelsRef.current.size > 40) {
				seenSuggestionLabelsRef.current = new Set(currentLabels);
			}
		};
		const fallback = (): void => {
			let avoidIds = [...seenSuggestionIdsRef.current, ...currentIds];
			if (avoidIds.length >= FARSIGHT_SUGGESTION_CATALOG.length - 2) {
				avoidIds = currentIds;
				seenSuggestionIdsRef.current = new Set();
			}
			const latest = readFarsightPrefs();
			const next = pickSuggestionDeck(FARSIGHT_SUGGESTION_CATALOG, Math.random, avoidIds, 6, latest.mode);
			rememberDeck(next);
			setSuggestionDeck(next);
			writeCachedSuggestionDeck(suggestionContextKey(latest.mode, latest.controlTarget, locale), next);
		};
		const companion = getFarsightRuntime()?.companion;
		if (typeof companion?.generateSuggestions !== "function") {
			fallback();
			return;
		}
		suggestionsLoadingRef.current = true;
		setSuggestionsLoading(true);
		const seenLabels = [...seenSuggestionLabelsRef.current].slice(-24);
		void Promise.resolve(
			companion.generateSuggestions({
				current: currentLabels,
				seen: seenLabels,
				count: 6,
			}),
		)
			.then((generated) => {
				const latest = readFarsightPrefs();
				const compatible = generated ? filterSuggestionsForMode(generated, latest.mode, translateRef.current) : [];
				if (compatible.length === 0) {
					fallback();
					return;
				}
				rememberDeck(compatible);
				setSuggestionDeck(compatible);
				writeCachedSuggestionDeck(suggestionContextKey(latest.mode, latest.controlTarget, locale), compatible);
			})
			.catch(() => fallback())
			.finally(() => {
				suggestionsLoadingRef.current = false;
				setSuggestionsLoading(false);
			});
	}, [suggestionDeck, locale]);

	const transcriptCopyText = (liveTranscript || activity.partial || activity.lastText || "").trim();
	const copyTranscript = useCallback(async (): Promise<void> => {
		if (!transcriptCopyText) return;
		const ok = await copyTextToClipboard(transcriptCopyText);
		if (!ok) return;
		setCopiedTranscript(true);
		window.setTimeout(() => setCopiedTranscript(false), 1500);
	}, [transcriptCopyText]);

	const toggleTts = useCallback((): void => {
		const next = !readFarsightPrefs().ttsOn;
		writeFarsightPrefs({ ttsOn: next });
		if (next) {
			setVoiceNotice(null);
			runtime?.speak?.(t("capsule.ttsEnabledSample"));
			return;
		}
		// 关闭播报不只改偏好：正在念的回复（宿主 TTS 或浏览器语音）要立刻停。
		getFarsightRuntime()?.stopSpeaking?.();
		const message = t("capsule.ttsOffNotice");
		setVoiceNotice(message);
		getFarsightRuntime()?.store.pushEvent({ type: "service", text: message });
	}, [runtime, t]);

	const stopVoiceCapture = useCallback(async (): Promise<void> => {
		if (duplexRef.current) {
			duplexRef.current.stop();
			duplexRef.current = null;
			delegateQueueRef.current?.clear();
			setDuplexOn(false);
		}
		if (localCaptureRef.current) {
			localCaptureRef.current.cancel();
			localCaptureRef.current = null;
			setLocalRecording(false);
		}
		if (browserRecognitionRef.current) {
			const recognition = browserRecognitionRef.current;
			browserRecognitionRef.current = null;
			recognition.abort();
			setBrowserListening(false);
		}
		if (sessionId) {
			await stopHostCapture();
			await getHostSpeechInput()?.stop(sessionId).catch(() => undefined);
			setHostSession(null);
		}
		pendingTranscriptRef.current = "";
		currentSegmentRef.current = "";
		visibleTranscriptRef.current = "";
		consumedPartialRef.current = "";
		setLevels([]);
		setLiveTranscript("");
	}, [sessionId, stopHostCapture]);

	if (prefs.hidden) {
		return (
			<button
				type="button"
				aria-label={t("capsule.show")}
				onClick={() => writeFarsightPrefs({ hidden: false, collapsed: true })}
				className="no-drag fixed right-3 bottom-3 z-[9999] flex h-6 w-6 items-center justify-center rounded-full bg-[var(--card)] text-[10px] text-[var(--muted-foreground)] shadow backdrop-blur transition-transform hover:scale-105"
			>
				<span className="icon-[tabler--eye-spark] h-3.5 w-3.5" />
			</button>
		);
	}

	const voiceActive = listening || micPending;
	const busy = activity.busy || (runtime?.companion.isBusy() ?? false);
	// 底部执行按钮只控制文字/建议卡发起的任务；语音会话只由麦克风按钮控制，两者互不影响。
	const commandBusy = busy && activity.activeSource !== "voice";
	const displayLevels = levelsForDisplay(levels);
	// 识别文字统一显示在下方转写卡片里，胶囊只保留状态与提示，避免两处重复滚动。
	const subtitle = voiceNotice || (micPending ? t("capsule.startingHint") : "") || t("capsule.hint");
	const crossAppTarget = prefs.controlTarget === "frontmost" && prefs.screenControl;
	const missingPermissions = permissions?.supported
		? [
				...(permissions.microphone ? [] : [{ kind: "microphone" as const, label: t("capsule.permissions.mic") }]),
				...(crossAppTarget && !permissions.accessibility
					? [{ kind: "accessibility" as const, label: t("capsule.permissions.accessibility") }]
					: []),
				...(crossAppTarget && !permissions.screenRecording
					? [{ kind: "screenRecording" as const, label: t("capsule.permissions.screen") }]
					: []),
			]
		: [];
	const grantPermission = async (kind: "microphone" | "accessibility" | "screenRecording"): Promise<void> => {
		const companion = getFarsightRuntime()?.companion;
		if (!companion?.requestPermission) return;
		const granted = await companion.requestPermission(kind).catch(() => false);
		await refreshPermissions();
		if (!granted) getFarsightRuntime()?.openSettings?.();
	};
	const visionOptions = [
		{ value: "host-agent", label: t("capsule.vision.host") },
		{ value: "builtin-local:qwen2.5-vl-7b", label: t("capsule.vision.local") },
		{ value: "local-ollama:qwen2.5vl:7b", label: t("capsule.vision.ollama") },
		{ value: "local-custom:qwen2.5vl:7b", label: t("capsule.vision.custom") },
		...(prefs.visionModel &&
		!["host-agent", "builtin-local:qwen2.5-vl-7b", "local-ollama:qwen2.5vl:7b", "local-custom:qwen2.5vl:7b"].includes(prefs.visionModel)
			? [{ value: prefs.visionModel, label: prefs.visionModel }]
			: []),
	];
	const positionStyle = position ? { left: position.x, top: position.y } : undefined;
	const expandedLayout = prefs.collapsed ? "" : "flex flex-col items-center gap-2";
	// no-drag：胶囊可以落在标题栏拖拽区上，不加这个类时 Electron 会把点击吞成窗口拖动。
	const rootClassName = `no-drag fixed z-[9999] ${expandedLayout} ${
		position ? "" : prefs.collapsed ? "right-5 bottom-5" : "right-4 bottom-4"
	}`;

	if (prefs.collapsed) {
		return (
			<div ref={rootRef} style={positionStyle} className={rootClassName} data-farsight-capsule="">
				<button
					type="button"
					aria-label={t("capsule.expand")}
					title={t("capsule.expand")}
					onPointerDown={beginDrag}
					onClick={() => {
						if (wasDragging()) return;
						writeFarsightPrefs({ collapsed: false });
					}}
					onDoubleClick={resetPosition}
					className={`farsight-mini-orb ${voiceActive || busy ? "farsight-pill-active" : ""}`}
				>
					<span className={`farsight-orb farsight-orb-large ${listening ? "is-listening" : micPending ? "is-acting" : ""}`}>
						<span className="farsight-orb-ambient" />
						<span className="farsight-orb-shell">
							<span className="farsight-orb-blob is-a" />
							<span className="farsight-orb-blob is-b" />
							<span className="farsight-orb-blob is-c" />
							<span className="farsight-orb-specular" />
							<span className="farsight-orb-caustic" />
							<span className={`relative z-10 icon-[tabler--eye-spark] h-[22px] w-[22px] ${listening ? "text-[var(--primary-foreground)]" : "text-[var(--foreground)]"}`} />
						</span>
						<span className="farsight-orb-ring" />
					</span>
					{listening && <span className="farsight-orb-pulse" aria-hidden="true" />}
				</button>
			</div>
		);
	}

	return (
		<div ref={rootRef} style={positionStyle} className={rootClassName} data-farsight-capsule="">
			<div
				onPointerDown={beginDrag}
				onDoubleClick={resetPosition}
				className={`farsight-pill flex h-[52px] max-w-[calc(100vw-24px)] items-center gap-2 pr-2 pl-2 text-[var(--foreground)] ${
					voiceActive || busy ? "farsight-pill-active" : ""
				}`}
			>
				<button
					type="button"
					aria-label={drawerOpen ? t("capsule.less") : t("capsule.more")}
					aria-expanded={drawerOpen}
					onClick={() => {
						if (wasDragging()) return;
						setDrawerOpen((open) => !open);
					}}
					className="farsight-pill-main flex min-w-0 flex-1 cursor-grab items-center gap-2 text-left active:cursor-grabbing"
				>
					<span className={`farsight-orb farsight-orb-large ${listening ? "is-listening" : busy || micPending ? "is-acting" : ""}`}>
						<span className="farsight-orb-ambient" />
						<span className="farsight-orb-shell">
							<span className="farsight-orb-blob is-a" />
							<span className="farsight-orb-blob is-b" />
							<span className="farsight-orb-blob is-c" />
							<span className="farsight-orb-specular" />
							<span className="farsight-orb-caustic" />
							<span className={`relative z-10 icon-[tabler--eye-spark] h-[18px] w-[18px] ${voiceActive || busy ? "text-[var(--primary-foreground)]" : "text-[var(--foreground)]"}`} />
						</span>
						<span className="farsight-orb-ring" />
					</span>
					<span className="flex min-w-0 flex-1 flex-col gap-0.5">
						<span className="flex min-w-0 items-center gap-1.5">
							<span className="shrink-0 text-[13px] font-semibold leading-none whitespace-nowrap">{t("tab.label")}</span>
							<span
								className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-none whitespace-nowrap ${
									busy
										? "bg-[var(--primary)]/18 text-[var(--primary)]"
										: micPending
											? "bg-[#fbbf24]/15 text-[#fbbf24]"
											: listening
												? "bg-[#34d399]/15 text-[#34d399]"
												: "bg-[var(--foreground)]/[0.07] text-[var(--muted-foreground)]"
								}`}
							>
								{busy
									? t("capsule.executing")
									: micPending
										? t("capsule.starting")
										: listening
											? t("capsule.listening")
											: t("panel.idle")}
							</span>
							{listening && displayLevels.length > 0 && (
								<span data-farsight-levels="" aria-hidden="true" className="inline-flex h-3 items-end gap-[2px]">
									{displayLevels.map((height, index) => (
										<span
											key={index}
											className="w-[3px] rounded-full bg-[var(--primary)]"
											style={{ height: `${height}%` }}
										/>
									))}
								</span>
							)}
						</span>
						<span className="truncate text-[11px] leading-none text-[var(--muted-foreground)]" title={subtitle}>
							{subtitle}
						</span>
					</span>
				</button>

				<div className="flex shrink-0 items-center gap-1" data-farsight-no-drag="" ref={menuRef}>
					<button
						type="button"
						data-farsight-tts-toggle=""
						aria-pressed={prefs.ttsOn}
						aria-label={t(prefs.ttsOn ? "capsule.ttsTurnOff" : "capsule.ttsTurnOn")}
						title={t(prefs.ttsOn ? "capsule.ttsTurnOff" : "capsule.ttsTurnOn")}
						onClick={toggleTts}
						className="farsight-circle-btn"
					>
						<span
							className={`${
								prefs.ttsOn ? "icon-[solar--volume-loud-linear]" : "icon-[solar--volume-cross-linear]"
							} h-4 w-4`}
						/>
					</button>
					<button
						type="button"
						onClick={() => void toggleMic()}
						aria-label={
							micPending ? t("capsule.micCancelStarting") : voiceActive ? t("capsule.micStop") : t("capsule.micStart")
						}
						title={micPending ? t("capsule.micCancelStarting") : voiceActive ? t("capsule.micStop") : t("capsule.micStart")}
						className={`farsight-circle-btn ${
							micPending ? "is-mic cursor-pointer opacity-75" : voiceActive ? "is-stop" : "is-mic"
						}`}
					>
						<span
							className={`${
								micPending
									? "icon-[tabler--loader-2] animate-spin"
									: voiceActive
										? "icon-[tabler--player-stop-filled]"
										: "icon-[tabler--microphone]"
							} h-4 w-4`}
						/>
					</button>
					<div className="relative">
						<button
							type="button"
							aria-label={t("capsule.actions")}
							title={t("capsule.actions")}
							aria-expanded={menuOpen}
							onClick={toggleActionsMenu}
							className="farsight-circle-btn"
						>
							<span className="icon-[tabler--dots] h-4 w-4" />
						</button>
						{menuOpen ? (
							<div
								className={`farsight-popover absolute right-0 z-50 flex w-40 flex-col gap-0.5 p-1 text-[12px] ${
									menuPlacement === "above" ? "bottom-full mb-2" : "top-full mt-2"
								}`}
							>
								<button
									type="button"
									onClick={() => {
										setMenuOpen(false);
										getFarsightRuntime()?.openActivityTab?.();
									}}
									className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-foreground/[0.07]"
								>
									<span className="icon-[solar--widget-2-linear] h-3.5 w-3.5" />
									{t("capsule.openActivity")}
								</button>
								<button
									type="button"
									onClick={() => {
										setMenuOpen(false);
										getFarsightRuntime()?.openSettings?.();
									}}
									className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-foreground/[0.07]"
								>
									<span className="icon-[tabler--settings] h-3.5 w-3.5" />
									{t("capsule.settings")}
								</button>
								<button
									type="button"
									onClick={() => {
										setMenuOpen(false);
										setDrawerOpen(false);
										writeFarsightPrefs({ collapsed: true });
									}}
									className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-foreground/[0.07]"
								>
									<span className="icon-[tabler--arrows-minimize] h-3.5 w-3.5" />
									{t("capsule.collapse")}
								</button>
							</div>
						) : null}
					</div>
					<button
						type="button"
						aria-label={t("capsule.hide")}
						title={t("capsule.hide")}
						onClick={() => {
							setMenuOpen(false);
							setDrawerOpen(false);
							writeFarsightPrefs({ hidden: true });
						}}
						className="farsight-circle-btn"
					>
						<span className="icon-[tabler--x] h-4 w-4" />
					</button>
				</div>
			</div>

			{missingPermissions.length > 0 && (
				<div className="farsight-popover mt-1.5 w-[320px] max-w-[calc(100vw-24px)] px-3 py-2 text-[11px] text-[var(--foreground)]">
					<div className="flex items-center justify-between gap-2">
						<span className="font-medium">{t("capsule.permissions.title")}</span>
						<button
							type="button"
							onClick={() => getFarsightRuntime()?.openSettings?.()}
							className="text-[var(--muted-foreground)] underline-offset-2 hover:text-[var(--foreground)] hover:underline"
						>
							{t("capsule.permissions.openSettings")}
						</button>
					</div>
					<div className="mt-1.5 flex flex-col gap-1">
						{missingPermissions.map((item) => (
							<div key={item.kind} className="flex items-center justify-between gap-2">
								<span className="text-[var(--muted-foreground)]">{item.label}</span>
								<button
									type="button"
									onClick={() => void grantPermission(item.kind)}
									className="rounded-full bg-[#fbbf24]/15 px-2 py-0.5 font-medium text-[#fbbf24]"
								>
									{t("capsule.permissions.grant")}
								</button>
							</div>
						))}
					</div>
				</div>
			)}

			{activity.active?.steps.some((step) => step.status === "confirm") ? (
				<div className="farsight-popover mt-1.5 flex w-[320px] max-w-[calc(100vw-24px)] flex-col gap-1.5 px-3 py-2 text-[12px] text-[var(--foreground)]">
					<span className="text-[11px] font-medium text-[var(--muted-foreground)]">{t("capsule.mode.dryRun")}</span>
					{activity.active.steps
						.filter((step) => step.status === "confirm" && step.id)
						.map((step) => (
							<div key={step.id} data-farsight-confirm={step.id} className="flex items-center gap-2">
								<span className="min-w-0 flex-1 break-words">{step.text}</span>
								<button
									type="button"
									data-farsight-confirm-accept={step.id}
									onClick={() => {
										if (step.id) void runtime?.companion.resolveConfirm(step.id, true);
									}}
									className="shrink-0 rounded-full bg-[var(--primary)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--primary-foreground)]"
								>
									{t("action.confirm")}
								</button>
								<button
									type="button"
									data-farsight-confirm-skip={step.id}
									onClick={() => {
										if (step.id) void runtime?.companion.resolveConfirm(step.id, false);
									}}
									className="shrink-0 rounded-full bg-foreground/[0.08] px-2.5 py-0.5 text-[11px] font-medium text-foreground"
								>
									{t("action.skip")}
								</button>
							</div>
						))}
				</div>
			) : null}

			{drawerOpen && (
				<div className="farsight-drawer farsight-popover max-h-[calc(100vh-120px)] w-[344px] max-w-[calc(100vw-24px)] overflow-y-auto p-3 text-[var(--foreground)]">
					<div className="flex items-center justify-between gap-2">
						<div className="min-w-0 flex-1">
							<div role="tablist" aria-label={t("capsule.mode.label")} className="flex items-center gap-1">
								{([
									{ key: "drive", label: t("capsule.mode.drive") },
									{ key: "guide", label: t("capsule.mode.guide") },
									{ key: "dry-run", label: t("capsule.mode.dryRun") },
								] as const).map((item) => {
									const active = prefs.mode === item.key;
									return (
										<button
											key={item.key}
											type="button"
											role="tab"
											aria-selected={active}
											aria-pressed={active}
											data-farsight-mode={item.key}
											onClick={() => writeFarsightPrefs({ mode: item.key as FarsightPrefs["mode"] })}
											className={`farsight-mode-pill inline-flex h-8 items-center justify-center rounded-full px-3 text-[12px] font-medium ${active ? "is-active" : ""}`}
										>
											{item.label}
										</button>
									);
								})}
							</div>
						</div>
						<div className="flex shrink-0 items-center gap-1">
							<Button
								type="button"
								variant="ghost"
								size="xs"
								aria-label={t("capsule.collapse")}
								title={t("capsule.collapse")}
								onClick={() => {
									setDrawerOpen(false);
									writeFarsightPrefs({ collapsed: true });
								}}
							>
								<span className="icon-[tabler--arrows-minimize] h-3.5 w-3.5" />
								{t("capsule.collapseShort")}
							</Button>
							<Button
								type="button"
								variant="ghost"
								size="xs"
								aria-label={t("capsule.settings")}
								title={t("capsule.settings")}
								onClick={() => getFarsightRuntime()?.openSettings?.()}
							>
								<span className="icon-[tabler--settings] h-3.5 w-3.5" />
								{t("capsule.settingsShort")}
							</Button>
						</div>
					</div>

					<div className="mt-2 grid gap-1.5" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
						<button
							type="button"
							aria-pressed={prefs.screenControl}
							onClick={() => {
								const next = !prefs.screenControl;
								writeFarsightPrefs({ screenControl: next });
								if (!next) runtime?.store.pushEvent({ type: "service", text: t("capsule.screenOff") });
							}}
							className={`farsight-chip inline-flex h-7 items-center justify-center gap-1 rounded-full px-2.5 text-[12px] ${
								prefs.screenControl
									? "bg-[var(--primary)]/15 text-[var(--primary)]"
									: "bg-[var(--foreground)]/[0.06] text-[var(--muted-foreground)]"
							}`}
						>
							<span className="icon-[solar--monitor-linear] h-3.5 w-3.5" />
							{t("capsule.screenControl")}
						</button>
						<button
							type="button"
							aria-pressed={prefs.controlTarget === "frontmost"}
							aria-label={t("capsule.controlTarget")}
							disabled={permissions?.supported === false}
							title={permissions?.supported === false ? t("capsule.targetUnsupported") : undefined}
							onClick={() =>
								writeFarsightPrefs({
									controlTarget: prefs.controlTarget === "frontmost" ? "own-window" : "frontmost",
								})
							}
							className="farsight-chip inline-flex h-7 items-center justify-center gap-1 rounded-full bg-[var(--primary)]/15 px-2.5 text-[12px] text-[var(--primary)] disabled:cursor-not-allowed disabled:opacity-50"
						>
							<span className="icon-[solar--monitor-linear] h-3.5 w-3.5" />
							{t(prefs.controlTarget === "frontmost" ? "capsule.targetFrontmost" : "capsule.targetOwn")}
						</button>
						<button
							type="button"
							aria-pressed={prefs.ttsOn}
							onClick={toggleTts}
							className={`farsight-chip inline-flex h-7 items-center justify-center gap-1 rounded-full px-2.5 text-[12px] ${
								prefs.ttsOn
									? "bg-[var(--primary)]/15 text-[var(--primary)]"
									: "bg-[var(--foreground)]/[0.06] text-[var(--muted-foreground)]"
							}`}
						>
							<span className={`${prefs.ttsOn ? "icon-[solar--volume-loud-linear]" : "icon-[solar--volume-cross-linear]"} h-3.5 w-3.5`} />
							{t("capsule.tts")}
						</button>
						<button
							type="button"
							aria-pressed={prefs.duplex}
							onClick={() =>
								writeFarsightPrefs({ duplex: !prefs.duplex, sttEngine: !prefs.duplex ? "duplex" : "stream" })
							}
							className={`farsight-chip inline-flex h-7 items-center justify-center gap-1 rounded-full px-2.5 text-[12px] ${
								prefs.duplex
									? "bg-[var(--primary)]/15 text-[var(--primary)]"
									: "bg-[var(--foreground)]/[0.06] text-[var(--muted-foreground)]"
							}`}
						>
							<span className="icon-[solar--microphone-3-linear] h-3.5 w-3.5" />
							{t("capsule.duplex")}
						</button>
					</div>

					<div className="mt-2 flex items-center gap-2">
						<span className="shrink-0 text-[11px] text-[var(--muted-foreground)]">{t("overview.vision")}</span>
						<MotionSelect
							value={prefs.visionModel}
							onValueChange={(visionModel) => writeFarsightPrefs({ visionModel })}
							options={visionOptions}
							triggerClassName="h-7 min-w-0 flex-1 rounded-lg text-[12px]"
							aria-label={t("overview.vision")}
						/>
					</div>

					<div
						data-farsight-transcript=""
						aria-live="polite"
						className={`farsight-transcript relative mt-2.5 min-h-[44px] rounded-xl px-3 py-2.5 pr-9 text-[13px] leading-relaxed select-text ${
							!liveTranscript && !activity.partial && voiceNotice ? "text-[#fbbf24]" : ""
						}`}
					>
						<span className="block break-words whitespace-pre-wrap select-text cursor-text">
							{liveTranscript || activity.partial || voiceNotice || activity.lastText || (
								<span className="text-[var(--muted-foreground)]">{t("capsule.hint")}</span>
							)}
						</span>
						{transcriptCopyText ? (
							<button
								type="button"
								data-farsight-copy-transcript=""
								aria-label={copiedTranscript ? t("action.copied") : t("action.copy")}
								title={copiedTranscript ? t("action.copied") : t("action.copy")}
								onClick={() => void copyTranscript()}
								className="absolute top-2 right-2 flex h-6 w-6 items-center justify-center rounded-md bg-foreground/[0.06] text-[var(--muted-foreground)] transition-colors hover:bg-foreground/[0.12] hover:text-[var(--foreground)]"
							>
								<span
									className={`${
										copiedTranscript
											? "icon-[solar--check-circle-linear] text-[#34d399]"
											: "icon-[solar--copy-linear]"
									} h-3.5 w-3.5`}
								/>
							</button>
						) : null}
					</div>

					<div data-farsight-suggestions="" className="mt-2.5">
						<div className="mb-1.5 flex items-center justify-between gap-2 px-0.5">
							<span className="text-[11px] text-[var(--muted-foreground)]">{t("capsule.suggestionTitle")}</span>
							<button
								type="button"
								aria-label={
									suggestionsLoading ? t("capsule.refreshingSuggestions") : t("capsule.refreshSuggestions")
								}
								title={suggestionsLoading ? t("capsule.refreshingSuggestions") : t("capsule.refreshSuggestions")}
								disabled={suggestionsLoading}
								onClick={refreshSuggestions}
								className="flex h-5 w-5 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-foreground/[0.08] hover:text-[var(--foreground)] disabled:cursor-wait disabled:opacity-70"
							>
								<span
									className={`${suggestionsLoading ? "icon-[tabler--loader-2] animate-spin" : "icon-[tabler--refresh]"} h-3.5 w-3.5`}
								/>
							</button>
						</div>
						<div
							className="grid gap-1.5"
							style={{ gridTemplateColumns: `repeat(${suggestionGridLayout(suggestionDeck.length).columns}, minmax(0, 1fr))` }}
						>
							{groupSuggestionsByCategory(suggestionDeck).map((group) => (
								<Fragment key={group.category}>
									<div
										style={{ gridColumn: "1 / -1" }}
										className="mt-0.5 text-[10px] font-medium tracking-wide text-[var(--muted-foreground)]"
									>
										{t(`capsule.suggestionGroup.${group.category}`)}
									</div>
									{group.items.map((suggestion) => {
										const label = suggestionLabel(suggestion, t);
										return (
											<button
												key={suggestion.id}
												type="button"
												data-farsight-suggestion={suggestion.id}
												onClick={() => {
													draftSourceRef.current = "suggestion";
													setDraft(label);
													window.requestAnimationFrame(() => inputRef.current?.focus());
													// 点击只回填输入框供编辑；由用户确认后按回车/执行提交。
												}}
												className="farsight-chip flex items-start gap-1.5 rounded-lg bg-[var(--foreground)]/[0.06] px-2 py-1.5 text-left text-[11px] leading-snug text-[var(--foreground)]"
											>
												<span className={`${suggestion.icon} mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--primary)]`} />
												<span className="min-w-0 flex-1">{label}</span>
											</button>
										);
									})}
								</Fragment>
							))}
						</div>
					</div>

					<div className="mt-2.5 flex items-center gap-1.5">
						<input
							ref={inputRef}
							value={draft}
							onChange={(event) => {
								draftSourceRef.current = "text";
								setDraft(event.target.value);
							}}
							onKeyDown={(event) => {
								if (event.key === "Enter" && !commandBusy) {
									event.preventDefault();
									submitDraft();
								}
							}}
							placeholder={t("capsule.inputPlaceholder")}
							aria-label={t("capsule.inputPlaceholder")}
							className="farsight-input h-9 min-w-0 flex-1 rounded-full px-3.5 text-[13px] outline-none placeholder:text-[var(--muted-foreground)]"
						/>
						<Button
							type="button"
							variant="primary"
							size="sm"
							onClick={() => {
								if (commandBusy) getFarsightRuntime()?.companion.cancel();
								else submitDraft();
							}}
							disabled={!commandBusy && draft.trim().length === 0}
							aria-label={commandBusy ? t("capsule.stop") : t("capsule.submit")}
							title={commandBusy ? t("capsule.stop") : t("capsule.submit")}
							data-farsight-execute={commandBusy ? "stop" : "send"}
							className={`h-9 w-9 shrink-0 rounded-full p-0 ${commandBusy ? "bg-[#f87171] text-white hover:bg-[#f87171]/90" : ""}`}
						>
							<span className={`${commandBusy ? "icon-[tabler--player-stop-filled]" : "icon-[tabler--send-2]"} h-4 w-4`} />
						</Button>
					</div>
				</div>
			)}
		</div>
	);
}
