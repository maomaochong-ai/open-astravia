import { useFarsightTranslation } from "./i18n";
import { SegmentedControl } from "@astravia-org/theme-ui/plugin-ui";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { JSX } from "react";
import { clampCapsulePosition, parseCapsulePosition, type CapsulePoint } from "./capsule-position";
import {
	AMPHION_LIVE_WS_URL,
	type AmphionLiveHandle,
	createDelegateQueue,
	type DelegateQueue,
	startAmphionLiveSession,
} from "./duplex-client";
import { decideTurnComplete, mergeTranscript } from "./eou";
import { type HostSpeechCapture, startHostSpeechCapture } from "./host-speech-capture";
import { LocalUtteranceCapture, transcribeLocally } from "./local-stt";
import { readFarsightPrefs, subscribeFarsightPrefs, writeFarsightPrefs } from "./preferences";
import { getFarsightRuntime } from "./runtime";
import { getHostSpeechInput, type HostSpeechInputApi, type HostSpeechInputEvent } from "./speech";
import { stripConsumedPrefix, takeFinishedClauses } from "./transcript-clauses";
import { appendLevel, levelsForDisplay } from "./voice-levels";
import type { FarsightPrefs } from "./model";

// v2 起保存绝对视口坐标；旧版本的 key 存的是相对右下角的 translate 偏移，语义不同，
// 不能直接复用，否则升级后会被误读成左上角 (0,0)。
const POSITION_KEY = "astravia.farsight.orb-position.v2";
const DRAG_THRESHOLD_PX = 5;
/** 拖动结束后短暂忽略随后的 click，避免拖拽松手被当成点击展开/切换。 */
const DRAG_CLICK_GUARD_MS = 60;
const FALLBACK_CAPSULE_SIZE = { width: 280, height: 56 };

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
		const next = getFarsightRuntime()?.store ?? null;
		if (next === store) return;
		unsubscribe();
		store = next;
		unsubscribe = store?.subscribe(onChange) ?? noop;
		onChange();
	}, 500);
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

function useActivityStatus(): {
	listening: boolean;
	partial: string;
	lastText: string;
	busy: boolean;
} {
	const [partial, setPartial] = useState("");
	const lastText = useSyncExternalStore(subscribeActivityStore, readLastTranscript, () => "");
	const busy = useSyncExternalStore(subscribeActivityStore, readBusy, () => false);
	useEffect(() => {
		const onPartial = (event: Event): void => {
			const detail = (event as CustomEvent<string>).detail;
			setPartial((previous) => (typeof detail === "string" ? detail : previous));
		};
		window.addEventListener("astravia:farsight-partial", onPartial);
		return () => window.removeEventListener("astravia:farsight-partial", onPartial);
	}, []);
	return { listening: false, partial, lastText, busy };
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
	const { t } = useFarsightTranslation();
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
	const [position, setPosition] = useState<CapsulePoint | null>(readPosition);
	const rootRef = useRef<HTMLDivElement | null>(null);
	const translateRef = useRef(t);
	translateRef.current = t;
	const positionRef = useRef<CapsulePoint | null>(position);
	positionRef.current = position;
	const dragMovedRef = useRef(false);
	const duplexRef = useRef<AmphionLiveHandle | null>(null);
	const delegateQueueRef = useRef<DelegateQueue | null>(null);
	const localCaptureRef = useRef<LocalUtteranceCapture | null>(null);
	const hostCaptureRef = useRef<HostSpeechCapture | null>(null);
	const pendingTranscriptRef = useRef("");
	const consumedPartialRef = useRef("");
	const incrementalChainRef = useRef<Promise<void>>(Promise.resolve());
	const [duplexOn, setDuplexOn] = useState(false);
	const [localRecording, setLocalRecording] = useState(false);
	const [localBusy, setLocalBusy] = useState(false);
	const [levels, setLevels] = useState<number[]>([]);
	const [liveTranscript, setLiveTranscript] = useState("");
	const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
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
		setPermissions(status ? { ...status } : null);
	}, []);

	useEffect(() => {
		void refreshPermissions();
		const onFocus = (): void => void refreshPermissions();
		const timer = window.setInterval(onFocus, 3000);
		window.addEventListener("focus", onFocus);
		return () => {
			window.clearInterval(timer);
			window.removeEventListener("focus", onFocus);
		};
	}, [refreshPermissions, runtime, prefs.controlTarget]);

	const pushServiceEvent = useCallback((text: string) => {
		getFarsightRuntime()?.store.pushEvent({ type: "service", text });
	}, []);

	const pushHostSamples = useCallback((speech: HostSpeechInputApi, sessionId: string, samples: Float32Array) => {
		speech.pushAudio(sessionId, samples);
		let sum = 0;
		for (let i = 0; i < samples.length; i += 1) sum += samples[i]! * samples[i]!;
		const level = Math.min(100, Math.sqrt(sum / Math.max(1, samples.length)) * 420);
		setLevels((prev) => appendLevel(prev, level));
	}, []);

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
		if (capture) await capture.stop().catch(() => undefined);
	}, []);

	/** 结束本地整句录音：编码 WAV → SenseVoice/Whisper 转写；服务不可用时回退宿主流式识别。 */
	const finishLocalCapture = useCallback(async () => {
		const capture = localCaptureRef.current;
		if (!capture) return;
		localCaptureRef.current = null;
		setLocalRecording(false);
		getFarsightRuntime()?.store.setListening(false);
		setLevels([]);
		const wav = await capture.stop().catch(() => null);
		if (!wav) return;
		setLocalBusy(true);
		const result = await transcribeLocally(wav).catch(() => null);
		setLocalBusy(false);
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
			getFarsightRuntime()?.store.setListening(true);
			try {
				hostCaptureRef.current = await startHostSpeechCapture((samples) => {
					pushHostSamples(speech, started.sessionId, samples);
				});
			} catch (error) {
				await speech.cancel(started.sessionId).catch(() => undefined);
				setHostSession(null);
				getFarsightRuntime()?.store.setListening(false);
				reportSpeechError(error);
			}
		} catch (error) {
			setHostSession(null);
			getFarsightRuntime()?.store.setListening(false);
			reportSpeechError(error);
		}
	}, [reportSpeechError, t]);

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
				getFarsightRuntime()?.store.setListening(event.status.phase === "listening");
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
			if (event.type === "partial" || event.type === "final") {
				if (!ownsSession || event.sessionId !== hostSessionIdRef.current) return;
			}
			if (event.type === "partial") {
			setLiveTranscript(event.text);
			getFarsightRuntime()?.store.setPartial(event.text);
			setVoiceNotice(null);
			window.dispatchEvent(new CustomEvent("astravia:farsight-partial", { detail: event.text }));
				// 流式识别边说边执行：已以标点收尾的子句立即提交，剩余部分等最终转写。
				const prefs = readFarsightPrefs();
				if (prefs.sttEngine === "stream" && prefs.mode === "drive") {
					const { clauses, consumed } = takeFinishedClauses(event.text, consumedPartialRef.current);
					if (clauses.length > 0) {
						consumedPartialRef.current = consumed;
						for (const clause of clauses) {
							incrementalChainRef.current = incrementalChainRef.current
								.then(async () => {
									await runtime?.companion.handleTranscript(clause, "stream");
								})
								.catch(() => undefined);
						}
					}
				}
				return;
			}
			if (event.type === "final") {
				const consumed = consumedPartialRef.current;
				consumedPartialRef.current = "";
				const finalText = consumed ? stripConsumedPrefix(event.text, consumed) : event.text;
				setLiveTranscript("");
				getFarsightRuntime()?.store.setPartial("");
				if (!finalText.trim()) return;
				const merged = mergeTranscript(pendingTranscriptRef.current, finalText);
				void (async () => {
					const complete = await decideTurnComplete(merged);
					if (!complete) {
						pendingTranscriptRef.current = merged;
						window.dispatchEvent(new CustomEvent("astravia:farsight-partial", { detail: merged }));
						return;
					}
					pendingTranscriptRef.current = "";
					// 与提前执行的子句串行，避免同一轮指令并发执行。
					incrementalChainRef.current = incrementalChainRef.current
						.then(async () => {
							await runtime?.companion.handleTranscript(merged, "stream");
						})
						.catch(() => undefined);
				})();
			}
		};
		const dispose = speech.onEvent(onEvent);
		return () => {
			dispose();
			duplexRef.current?.stop();
			duplexRef.current = null;
			localCaptureRef.current?.cancel();
			localCaptureRef.current = null;
			void stopHostCapture();
			delegateQueueRef.current?.clear();
			if (store && getFarsightRuntime()?.store === store) {
				store.setListening(false);
				store.setPartial("");
			}
		};
	}, [runtime, stopHostCapture]);

	const toggleMic = useCallback(async () => {
		if (localCaptureRef.current) {
			await finishLocalCapture();
			return;
		}
		const speech = getHostSpeechInput();
		if (duplexRef.current) {
			duplexRef.current.stop();
			duplexRef.current = null;
			delegateQueueRef.current?.clear();
			setDuplexOn(false);
			getFarsightRuntime()?.store.setListening(false);
			setLevels([]);
			return;
		}
		if (sessionId) {
			await stopHostCapture();
			await speech?.stop(sessionId).catch(() => undefined);
			pendingTranscriptRef.current = "";
			consumedPartialRef.current = "";
			setHostSession(null);
			getFarsightRuntime()?.store.setListening(false);
			setLiveTranscript("");
			return;
		}
		const prefs = readFarsightPrefs();
		if (prefs.duplex || prefs.sttEngine === "duplex") {
			setVoiceNotice(null);
			try {
				const handle = await startAmphionLiveSession({
					wsUrl: AMPHION_LIVE_WS_URL,
					locale: navigator.language || "zh-CN",
					sceneInstructions: t("capsule.duplexScene"),
					onReady: () => {
						setDuplexOn(true);
						getFarsightRuntime()?.store.setListening(true);
						setVoiceNotice(null);
					},
					onLevels: (next) =>
						setLevels((prev) => next.reduce((acc, value) => appendLevel(acc, (value / 20) * 100), prev)),
					onReplyText: (text, isFinal) => {
						setLiveTranscript(text);
						window.dispatchEvent(new CustomEvent("astravia:farsight-partial", { detail: text }));
						if (isFinal && readFarsightPrefs().ttsOn) getFarsightRuntime()?.speak?.(text);
					},
					onDelegate: (text) => getDelegateQueue().enqueue(text),
					onYield: () => undefined,
					onFallback: (reason) => {
						duplexRef.current = null;
						delegateQueueRef.current?.clear();
						setDuplexOn(false);
						getFarsightRuntime()?.store.setListening(false);
						setLevels([]);
						setLiveTranscript("");
						const message = t("capsule.duplexDisconnected", { reason: reason ?? "disconnected" });
						setVoiceNotice(message);
						getFarsightRuntime()?.store.pushEvent({ type: "service", text: message });
					},
				});
				duplexRef.current = handle;
				setDuplexOn(true);
				return;
			} catch (error) {
				duplexRef.current = null;
				setDuplexOn(false);
				getFarsightRuntime()?.store.setListening(false);
				setLevels([]);
				setLiveTranscript("");
				const message = t("capsule.duplexUnavailable", { reason: speechErrorMessage(error) });
				setVoiceNotice(message);
				getFarsightRuntime()?.store.pushEvent({ type: "service", text: message });
				return;
			}
		}
		if (prefs.sttEngine === "local") {
			try {
				setLevels([]);
				const capture = new LocalUtteranceCapture({
					onSilence: () => void finishLocalCapture(),
					onLevel: (level) => setLevels((prev) => appendLevel(prev, level * 100)),
				});
				await capture.start();
				localCaptureRef.current = capture;
				setLocalRecording(true);
				getFarsightRuntime()?.store.setListening(true);
				return;
			} catch (error) {
				getFarsightRuntime()?.store.pushEvent({ type: "service", text: t("capsule.localFallback") });
				reportSpeechError(error);
			}
		}
		if (!speech) {
			pushServiceEvent(t("capsule.speechUnavailable", { reason: t("capsule.speechUnavailableReason") }));
			return;
		}
		pendingTranscriptRef.current = "";
		consumedPartialRef.current = "";
		try {
			const started = await speech.start();
			setHostSession(started.sessionId);
			getFarsightRuntime()?.store.setListening(true);
			try {
				hostCaptureRef.current = await startHostSpeechCapture((samples) => {
					pushHostSamples(speech, started.sessionId, samples);
				});
			} catch (error) {
				await speech.cancel(started.sessionId).catch(() => undefined);
				setHostSession(null);
				getFarsightRuntime()?.store.setListening(false);
				reportSpeechError(error);
			}
		} catch (error) {
			setHostSession(null);
			getFarsightRuntime()?.store.setListening(false);
			reportSpeechError(error);
		}
	}, [finishLocalCapture, getDelegateQueue, pushServiceEvent, reportSpeechError, sessionId, stopHostCapture, t]);

	const submitDraft = useCallback(async () => {
		const text = draft.trim();
		if (!text) return;
		setDraft("");
		try {
			await runtime?.companion.handleTranscript(text, "local");
		} catch (error) {
			pushServiceEvent(t("capsule.commandFailed", { reason: speechErrorMessage(error) }));
		}
	}, [draft, pushServiceEvent, runtime, t]);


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
		if (sessionId) {
			await stopHostCapture();
			await getHostSpeechInput()?.stop(sessionId).catch(() => undefined);
			setHostSession(null);
		}
		pendingTranscriptRef.current = "";
		consumedPartialRef.current = "";
		setLevels([]);
		setLiveTranscript("");
	}, [sessionId, stopHostCapture]);

	const stopAll = useCallback(async (): Promise<void> => {
		getFarsightRuntime()?.companion.pauseForHuman?.();
		await stopVoiceCapture();
	}, [stopVoiceCapture]);

	if (prefs.hidden) {
		return (
			<button
				type="button"
				aria-label={t("capsule.show")}
				onClick={() => writeFarsightPrefs({ hidden: false, collapsed: true })}
				className="no-drag fixed right-3 bottom-3 z-[9999] flex h-6 w-6 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--card)]/90 text-[10px] text-[var(--muted-foreground)] shadow backdrop-blur transition-transform hover:scale-105"
			>
				<span className="icon-[tabler--eye-spark] h-3.5 w-3.5" />
			</button>
		);
	}

	const listening = sessionId !== null || duplexOn || localRecording || localBusy;
	const busy = activity.busy || (runtime?.companion.isBusy() ?? false);
	const displayLevels = levelsForDisplay(levels);
	const subtitle = liveTranscript || activity.partial || voiceNotice || activity.lastText || t("capsule.hint");
	const missingPermissions = permissions?.supported
		? [
				...(permissions.microphone ? [] : [{ kind: "microphone" as const, label: t("capsule.permissions.mic") }]),
				...(permissions.accessibility
					? []
					: [{ kind: "accessibility" as const, label: t("capsule.permissions.accessibility") }]),
				...(permissions.screenRecording
					? []
					: [{ kind: "screenRecording" as const, label: t("capsule.permissions.screen") }]),
			]
		: [];
	const grantPermission = async (kind: "microphone" | "accessibility" | "screenRecording"): Promise<void> => {
		const companion = getFarsightRuntime()?.companion;
		if (!companion?.requestPermission) return;
		const granted = await companion.requestPermission(kind).catch(() => false);
		await refreshPermissions();
		if (!granted) getFarsightRuntime()?.openSettings?.();
	};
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
					className={`farsight-mini-orb ${listening || busy ? "farsight-pill-active" : ""}`}
				>
					<span className={`farsight-orb farsight-orb-large ${listening ? "is-listening" : ""}`}>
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
					listening || busy ? "farsight-pill-active" : ""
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
					<span className={`farsight-orb farsight-orb-large ${listening ? "is-listening" : busy ? "is-acting" : ""}`}>
						<span className="farsight-orb-ambient" />
						<span className="farsight-orb-shell">
							<span className="farsight-orb-blob is-a" />
							<span className="farsight-orb-blob is-b" />
							<span className="farsight-orb-blob is-c" />
							<span className="farsight-orb-specular" />
							<span className="farsight-orb-caustic" />
							<span className={`relative z-10 icon-[tabler--eye-spark] h-[18px] w-[18px] ${listening || busy ? "text-[var(--primary-foreground)]" : "text-[var(--foreground)]"}`} />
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
										: listening
											? "bg-[#34d399]/15 text-[#34d399]"
											: "bg-[var(--foreground)]/[0.07] text-[var(--muted-foreground)]"
								}`}
							>
								{busy ? t("capsule.executing") : listening ? t("capsule.listening") : t("panel.idle")}
							</span>
							<span
								aria-hidden="true"
								title={prefs.screenControl ? t("capsule.screenControl") : t("overview.controlOff")}
								className={`h-1.5 w-1.5 rounded-full ${prefs.screenControl ? "bg-[#34d399]" : "bg-[var(--muted-foreground)]/50"}`}
							/>
							<span
								aria-hidden="true"
								title={t(prefs.controlTarget === "frontmost" ? "capsule.targetFrontmost" : "capsule.targetOwn")}
								className={`h-1.5 w-1.5 rounded-full ${prefs.controlTarget === "frontmost" ? "bg-[var(--primary)]" : "bg-[var(--muted-foreground)]/40"}`}
							/>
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

				<div className="flex shrink-0 items-center gap-1" data-farsight-no-drag="">
					{busy ? (
						<button
							type="button"
							onClick={() => void stopAll()}
							aria-label={t("capsule.stop")}
							title={t("capsule.stop")}
							className="farsight-circle-btn is-stop"
						>
							<span className="icon-[tabler--player-stop-filled] h-3.5 w-3.5" />
						</button>
					) : (
						<button
							type="button"
							onClick={() => void toggleMic()}
							aria-label={listening ? t("capsule.micStop") : t("capsule.micStart")}
							title={listening ? t("capsule.micStop") : t("capsule.micStart")}
							className={`farsight-circle-btn ${listening ? "is-stop" : "is-mic"}`}
						>
							<span
								className={`${listening ? "icon-[tabler--player-stop-filled]" : "icon-[tabler--microphone]"} h-4 w-4`}
							/>
						</button>
					)}
					<button
						type="button"
						aria-label={t("capsule.settings")}
						title={t("capsule.settings")}
						onClick={() => getFarsightRuntime()?.openSettings?.()}
						className="farsight-circle-btn"
					>
						<span className="icon-[tabler--settings] h-4 w-4" />
					</button>
					<button
						type="button"
						aria-label={t("capsule.collapse")}
						title={t("capsule.collapse")}
						onClick={() => {
							setDrawerOpen(false);
							writeFarsightPrefs({ collapsed: true });
						}}
						className="farsight-circle-btn"
					>
						<span className="icon-[tabler--arrows-minimize] h-4 w-4" />
					</button>
					<button
						type="button"
						aria-label={t("capsule.hide")}
						title={t("capsule.hide")}
						onClick={() => {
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

			{drawerOpen && (
				<div className="farsight-drawer farsight-popover w-[344px] max-w-[calc(100vw-24px)] p-3 text-[var(--foreground)]">
					<div className={`farsight-transcript min-h-[44px] rounded-xl px-3 py-2.5 text-[13px] leading-relaxed ${!liveTranscript && !activity.partial && voiceNotice ? "text-[#fbbf24]" : ""}`}>
						{liveTranscript || activity.partial || voiceNotice || activity.lastText || (
							<span className="text-[var(--muted-foreground)]">{t("capsule.hint")}</span>
						)}
					</div>

					<div className="mt-2.5 flex items-center gap-1.5">
						<input
							value={draft}
							onChange={(event) => setDraft(event.target.value)}
							onKeyDown={(event) => {
								if (event.key === "Enter") {
									event.preventDefault();
									void submitDraft();
								}
							}}
							placeholder={t("capsule.inputPlaceholder")}
							aria-label={t("capsule.inputPlaceholder")}
							className="farsight-input h-9 min-w-0 flex-1 rounded-full px-3.5 text-[13px] outline-none placeholder:text-[var(--muted-foreground)]"
						/>
						<button
							type="button"
							onClick={() => void submitDraft()}
							disabled={draft.trim().length === 0}
							aria-label={t("capsule.submit")}
							title={t("capsule.submit")}
							className="farsight-send-btn flex h-9 w-9 shrink-0 items-center justify-center rounded-full disabled:opacity-40"
						>
							<span className="icon-[tabler--send-2] h-4 w-4" />
						</button>
					</div>

					<div className="mt-2.5 flex flex-wrap items-center gap-1.5">
						<SegmentedControl
							value={prefs.mode}
							onChange={(mode) => writeFarsightPrefs({ mode: mode as FarsightPrefs["mode"] })}
							className="rounded-full"
							items={[
								{ key: "drive", label: t("capsule.mode.drive"), icon: "icon-[tabler--bolt]" },
								{ key: "guide", label: t("capsule.mode.guide"), icon: "icon-[tabler--compass]" },
								{ key: "dry-run", label: t("capsule.mode.dryRun"), icon: "icon-[tabler--flask]" },
							]}
						/>
						<button
							type="button"
							aria-pressed={prefs.screenControl}
							onClick={() => {
								const next = !prefs.screenControl;
								writeFarsightPrefs({ screenControl: next });
								if (!next) runtime?.store.pushEvent({ type: "service", text: t("capsule.screenOff") });
							}}
							className={`farsight-chip inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[12px] ${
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
							onClick={() =>
								writeFarsightPrefs({
									controlTarget: prefs.controlTarget === "frontmost" ? "own-window" : "frontmost",
								})
							}
							className={`farsight-chip inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[12px] ${
								prefs.controlTarget === "frontmost"
									? "bg-[var(--primary)]/15 text-[var(--primary)]"
									: "bg-[var(--foreground)]/[0.06] text-[var(--muted-foreground)]"
							}`}
						>
							<span className="icon-[solar--monitor-linear] h-3.5 w-3.5" />
							{t(prefs.controlTarget === "frontmost" ? "capsule.targetFrontmost" : "capsule.targetOwn")}
						</button>
						<button
							type="button"
							aria-pressed={prefs.duplex}
							onClick={() =>
								writeFarsightPrefs({ duplex: !prefs.duplex, sttEngine: !prefs.duplex ? "duplex" : "stream" })
							}
							className={`farsight-chip inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[12px] ${
								prefs.duplex
									? "bg-[var(--primary)]/15 text-[var(--primary)]"
									: "bg-[var(--foreground)]/[0.06] text-[var(--muted-foreground)]"
							}`}
						>
							<span className="icon-[solar--microphone-3-linear] h-3.5 w-3.5" />
							{t("capsule.duplex")}
						</button>
						<button
							type="button"
							aria-pressed={prefs.ttsOn}
							onClick={() => writeFarsightPrefs({ ttsOn: !prefs.ttsOn })}
							className={`farsight-chip inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[12px] ${
								prefs.ttsOn
									? "bg-[var(--primary)]/15 text-[var(--primary)]"
									: "bg-[var(--foreground)]/[0.06] text-[var(--muted-foreground)]"
							}`}
						>
							<span className="icon-[solar--volume-loud-linear] h-3.5 w-3.5" />
							{t("capsule.tts")}
						</button>
					</div>
				</div>
			)}
		</div>
	);
}
