import { useTranslation } from "@astravia-org/plugin-sdk";
import { useCallback, useEffect, useRef, useState } from "react";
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
import { LocalUtteranceCapture, transcribeLocally } from "./local-stt";
import { readFarsightPrefs, subscribeFarsightPrefs, writeFarsightPrefs } from "./preferences";
import { getFarsightRuntime } from "./runtime";
import { getHostSpeechInput, type HostSpeechInputEvent, type HostSpeechInputStatus } from "./speech";
import { stripConsumedPrefix, takeFinishedClauses } from "./transcript-clauses";
import { appendLevel, levelsForDisplay } from "./voice-levels";
import type { FarsightMode, FarsightPrefs } from "./model";

const POSITION_KEY = "astravia.farsight.orb-position";
const DRAG_THRESHOLD_PX = 5;
/** 拖动结束后短暂忽略随后的 click，避免拖拽松手被当成点击展开/切换。 */
const DRAG_CLICK_GUARD_MS = 60;
const FALLBACK_CAPSULE_SIZE = { width: 280, height: 56 };

function usePrefs(): FarsightPrefs {
	const [prefs, setPrefs] = useState<FarsightPrefs>(readFarsightPrefs);
	useEffect(() => subscribeFarsightPrefs(setPrefs), []);
	return prefs;
}

function useActivityStatus(): {
	listening: boolean;
	partial: string;
	lastText: string;
	busy: boolean;
} {
	const runtime = getFarsightRuntime();
	const [state, setState] = useState({
		listening: false,
		partial: "",
		lastText: "",
		busy: false,
	});
	useEffect(() => {
		if (!runtime) return;
		let withText = "";
		const unsubscribe = runtime.store.subscribe((snapshot) => {
			const transcripts = snapshot.events.filter((event) => event.type === "transcript");
			const last = transcripts.at(-1);
			const busy = runtime.companion.isBusy();
			setState((prev) => {
				const next = { ...prev, busy };
				if (last && last.type === "transcript" && last.id !== withText) {
					withText = last.id;
					return { ...next, lastText: last.text, partial: "" };
				}
				return prev.busy === busy ? prev : next;
			});
		});
		const onPartial = (event: Event): void => {
			const detail = (event as CustomEvent<string>).detail;
			setState((prev) => ({ ...prev, partial: typeof detail === "string" ? detail : prev.partial }));
		};
		window.addEventListener("astravia:farsight-partial", onPartial);
		return () => {
			unsubscribe();
			window.removeEventListener("astravia:farsight-partial", onPartial);
		};
	}, [runtime]);
	return state;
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

export function FarsightCapsule(): JSX.Element | null {
	const { t } = useTranslation();
	const prefs = usePrefs();
	const runtime = getFarsightRuntime();
	const activity = useActivityStatus();
	const [speechStatus, setSpeechStatus] = useState<HostSpeechInputStatus | null>(null);
	const [sessionId, setSessionId] = useState<string | null>(null);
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
	const pendingTranscriptRef = useRef("");
	const consumedPartialRef = useRef("");
	const incrementalChainRef = useRef<Promise<void>>(Promise.resolve());
	const [duplexOn, setDuplexOn] = useState(false);
	const [localRecording, setLocalRecording] = useState(false);
	const [localBusy, setLocalBusy] = useState(false);
	const [levels, setLevels] = useState<number[]>([]);

	const pushServiceEvent = useCallback((text: string) => {
		getFarsightRuntime()?.store.pushEvent({ type: "service", text });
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
				if (!dragMovedRef.current) return;
				writePosition(positionRef.current);
				window.setTimeout(() => {
					dragMovedRef.current = false;
				}, DRAG_CLICK_GUARD_MS);
			};
			window.addEventListener("pointermove", onMove);
			window.addEventListener("pointerup", onUp);
			window.addEventListener("pointercancel", onUp);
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
			pushServiceEvent(t("capsule.speechUnavailable", { reason: speechErrorMessage(error) }));
		},
		[pushServiceEvent, t],
	);

	/** 结束本地整句录音：编码 WAV → SenseVoice/Whisper 转写；服务不可用时回退宿主流式识别。 */
	const finishLocalCapture = useCallback(async () => {
		const capture = localCaptureRef.current;
		if (!capture) return;
		localCaptureRef.current = null;
		setLocalRecording(false);
		setLevels([]);
		const wav = await capture.stop().catch(() => null);
		if (!wav) return;
		setLocalBusy(true);
		const result = await transcribeLocally(wav).catch(() => null);
		setLocalBusy(false);
		if (result) {
			if (result.text) {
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
			setSessionId(started.sessionId);
		} catch (error) {
			setSessionId(null);
			reportSpeechError(error);
		}
	}, [reportSpeechError, t]);

	useEffect(() => {
		const speech = getHostSpeechInput();
		if (!speech) return;
		void speech.getStatus().then(setSpeechStatus).catch(() => undefined);
		const onEvent = (event: HostSpeechInputEvent): void => {
			if (event.type === "status") {
				setSpeechStatus(event.status);
				if (event.status.phase !== "listening") setSessionId(null);
				if (event.status.phase === "error" || event.status.phase === "unavailable") {
					getFarsightRuntime()?.store.pushEvent({
						type: "service",
						text: translateRef.current("capsule.speechUnavailable", {
							reason: event.status.errorCode ?? event.status.phase,
						}),
					});
				}
				return;
			}
			if (event.type === "partial") {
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
			delegateQueueRef.current?.clear();
		};
	}, [runtime]);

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
			setLevels([]);
			return;
		}
		if (sessionId) {
			await speech?.stop(sessionId).catch(() => undefined);
			pendingTranscriptRef.current = "";
			consumedPartialRef.current = "";
			setSessionId(null);
			return;
		}
		const prefs = readFarsightPrefs();
		if (prefs.duplex) {
			try {
				const handle = await startAmphionLiveSession({
					wsUrl: AMPHION_LIVE_WS_URL,
					locale: navigator.language || "zh-CN",
					sceneInstructions: t("capsule.duplexScene"),
					onReady: () => setDuplexOn(true),
					onLevels: (next) =>
						setLevels((prev) => next.reduce((acc, value) => appendLevel(acc, (value / 20) * 100), prev)),
					onReplyText: (text, isFinal) => {
						window.dispatchEvent(new CustomEvent("astravia:farsight-partial", { detail: text }));
						if (isFinal && readFarsightPrefs().ttsOn) getFarsightRuntime()?.speak?.(text);
					},
					onDelegate: (text) => getDelegateQueue().enqueue(text),
					onYield: () => undefined,
					onFallback: () => {
						duplexRef.current = null;
						delegateQueueRef.current?.clear();
						setDuplexOn(false);
						setLevels([]);
						getFarsightRuntime()?.store.pushEvent({ type: "service", text: t("capsule.duplexFallback") });
					},
				});
				duplexRef.current = handle;
				setDuplexOn(true);
				return;
			} catch {
				duplexRef.current = null;
				setDuplexOn(false);
				getFarsightRuntime()?.store.pushEvent({ type: "service", text: t("capsule.duplexFallback") });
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
			setSessionId(started.sessionId);
		} catch (error) {
			setSessionId(null);
			reportSpeechError(error);
		}
	}, [finishLocalCapture, getDelegateQueue, pushServiceEvent, reportSpeechError, sessionId, t]);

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

	const cycleMode = (): void => {
		const order: FarsightMode[] = ["drive", "guide", "dry-run"];
		const next = order[(order.indexOf(prefs.mode) + 1) % order.length];
		writeFarsightPrefs({ mode: next });
	};

	if (prefs.hidden) {
		return (
			<button
				type="button"
				aria-label={t("capsule.show")}
				onClick={() => writeFarsightPrefs({ hidden: false, collapsed: true })}
				className="fixed right-3 bottom-3 z-[9999] flex h-6 w-6 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--card)]/90 text-[10px] text-[var(--muted-foreground)] shadow backdrop-blur transition-transform hover:scale-105"
			>
				<span className="icon-[solar--eye-linear] h-3.5 w-3.5" />
			</button>
		);
	}

	const listening =
		sessionId !== null || duplexOn || localRecording || localBusy || speechStatus?.phase === "listening";
	const busy = activity.busy || (runtime?.companion.isBusy() ?? false);
	const displayLevels = levelsForDisplay(levels);
	const subtitle = activity.partial || activity.lastText || t("capsule.hint");
	const positionStyle = position ? { left: position.x, top: position.y } : undefined;
	const expandedLayout = prefs.collapsed ? "" : "flex flex-col items-end gap-2";
	const rootClassName = `fixed z-[9999] ${expandedLayout} ${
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
					className="farsight-orb flex h-11 w-11 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--card)]/90 text-[var(--foreground)] shadow-lg backdrop-blur transition-transform hover:scale-105 active:scale-95"
				>
					<span
						className={`${busy ? "icon-[solar--eye-scan-linear]" : "icon-[solar--eye-linear]"} h-5 w-5 ${
							listening ? "text-[var(--primary)]" : ""
						}`}
					/>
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
				className={`farsight-pill flex h-12 max-w-[calc(100vw-24px)] items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--card)]/92 pr-2 pl-2 text-[var(--foreground)] shadow-xl backdrop-blur ${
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
					className="flex min-w-0 flex-1 cursor-grab items-center gap-2 rounded-full py-1 pr-1 pl-1 text-left active:cursor-grabbing"
				>
					<span className="farsight-orb relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--background)]/70">
						<span
							className={`${busy ? "icon-[solar--eye-scan-linear]" : "icon-[solar--eye-linear]"} h-4 w-4 ${
								listening ? "text-[var(--primary)]" : "text-[var(--muted-foreground)]"
							}`}
						/>
					</span>
					<span className="flex min-w-0 flex-col">
						<span className="flex items-center gap-1.5">
							<span className="truncate text-[13px] font-semibold">{t("tab.label")}</span>
							<span className="rounded-full bg-[var(--muted)] px-1.5 py-0.5 text-[10px] text-[var(--muted-foreground)]">
								{busy ? t("capsule.executing") : listening ? t("capsule.listening") : t("panel.idle")}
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
						<span className="truncate text-[11px] text-[var(--muted-foreground)]">{subtitle}</span>
					</span>
				</button>

				<div className="flex shrink-0 items-center gap-1" data-farsight-no-drag="">
					<button
						type="button"
						onClick={() => void toggleMic()}
						aria-label={listening ? t("capsule.micStop") : t("capsule.micStart")}
						title={listening ? t("capsule.micStop") : t("capsule.micStart")}
						className={`flex h-8 w-8 items-center justify-center rounded-full transition-colors ${
							listening
								? "bg-[#f87171] text-white"
								: "bg-[var(--primary)] text-[var(--primary-foreground)] hover:opacity-90"
						}`}
					>
						<span
							className={`${listening ? "icon-[solar--stop-circle-linear]" : "icon-[solar--microphone-3-linear]"} h-4 w-4`}
						/>
					</button>
					<button
						type="button"
						aria-label={t("capsule.collapse")}
						title={t("capsule.collapse")}
						onClick={() => {
							setDrawerOpen(false);
							writeFarsightPrefs({ collapsed: true });
						}}
						className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--muted-foreground)] hover:bg-[var(--foreground)]/[0.07] hover:text-[var(--foreground)]"
					>
						<span className="icon-[solar--minimize-square-minimalistic-linear] h-4 w-4" />
					</button>
					<button
						type="button"
						aria-label={t("capsule.hide")}
						title={t("capsule.hide")}
						onClick={() => {
							setDrawerOpen(false);
							writeFarsightPrefs({ hidden: true });
						}}
						className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--muted-foreground)] hover:bg-[var(--foreground)]/[0.07] hover:text-[var(--foreground)]"
					>
						<span className="icon-[solar--close-circle-linear] h-4 w-4" />
					</button>
				</div>
			</div>

			{drawerOpen && (
				<div className="farsight-drawer w-[340px] max-w-[calc(100vw-24px)] rounded-2xl border border-[var(--border)] bg-[var(--card)]/95 p-3 text-[var(--foreground)] shadow-xl backdrop-blur">
					<div className="min-h-[40px] rounded-lg bg-[var(--background)] px-3 py-2 text-[13px]">
						{activity.partial || activity.lastText || (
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
							className="h-8 min-w-0 flex-1 rounded-full bg-[var(--foreground)]/[0.05] px-3 text-[13px] outline-none placeholder:text-[var(--muted-foreground)]"
						/>
						<button
							type="button"
							onClick={() => void submitDraft()}
							disabled={draft.trim().length === 0}
							aria-label={t("capsule.submit")}
							title={t("capsule.submit")}
							className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--primary)] text-[var(--primary-foreground)] disabled:opacity-40"
						>
							<span className="icon-[solar--plain-2-linear] h-4 w-4" />
						</button>
					</div>

					<div className="mt-2.5 flex flex-wrap items-center gap-1.5">
						<button
							type="button"
							onClick={cycleMode}
							className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--foreground)]/[0.06] px-2.5 text-[12px]"
						>
							<span className="icon-[solar--widget-2-linear] h-3.5 w-3.5" />
							{t(`capsule.mode.${prefs.mode === "dry-run" ? "dryRun" : prefs.mode}`)}
						</button>
						<button
							type="button"
							aria-pressed={prefs.screenControl}
							onClick={() => {
								const next = !prefs.screenControl;
								writeFarsightPrefs({ screenControl: next });
								if (!next) runtime?.store.pushEvent({ type: "service", text: t("capsule.screenOff") });
							}}
							className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[12px] ${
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
							className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[12px] ${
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
							className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[12px] ${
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
							className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[12px] ${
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
