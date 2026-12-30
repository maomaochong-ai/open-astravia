import { useTranslation } from "@astravia-org/plugin-sdk";
import { useCallback, useEffect, useRef, useState } from "react";
import type { JSX } from "react";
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

function usePrefs(): FarsightPrefs {
	const [prefs, setPrefs] = useState<FarsightPrefs>(readFarsightPrefs);
	useEffect(() => subscribeFarsightPrefs(setPrefs), []);
	return prefs;
}

function useActivityStatus(): { listening: boolean; partial: string; lastText: string } {
	const runtime = getFarsightRuntime();
	const [state, setState] = useState({ listening: false, partial: "", lastText: "" });
	useEffect(() => {
		if (!runtime) return;
		let withText = "";
		const unsubscribe = runtime.store.subscribe((snapshot) => {
			const transcripts = snapshot.events.filter((event) => event.type === "transcript");
			const last = transcripts.at(-1);
			if (last && last.type === "transcript" && last.id !== withText) {
				withText = last.id;
				setState((prev) => ({ ...prev, lastText: last.text, partial: "" }));
			}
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

function readPosition(): { x: number; y: number } | null {
	try {
		const raw = window.localStorage.getItem(POSITION_KEY);
		if (!raw) return null;
		const parsed = JSON.parse(raw) as { x?: unknown; y?: unknown };
		if (typeof parsed.x === "number" && typeof parsed.y === "number") return { x: parsed.x, y: parsed.y };
	} catch {
		// ignore
	}
	return null;
}

export function FarsightCapsule(): JSX.Element | null {
	const { t } = useTranslation();
	const prefs = usePrefs();
	const runtime = getFarsightRuntime();
	const activity = useActivityStatus();
	const [speechStatus, setSpeechStatus] = useState<HostSpeechInputStatus | null>(null);
	const [sessionId, setSessionId] = useState<string | null>(null);
	const [draft, setDraft] = useState("");
	const [position, setPosition] = useState(() => readPosition() ?? { x: 0, y: 0 });
	const dragRef = useRef<{ startX: number; startY: number; baseX: number; baseY: number } | null>(null);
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

	const getDelegateQueue = useCallback((): DelegateQueue => {
		if (!delegateQueueRef.current) {
			delegateQueueRef.current = createDelegateQueue(async (text) => {
				await getFarsightRuntime()?.companion.handleTranscript(text, "duplex");
			});
		}
		return delegateQueueRef.current;
	}, []);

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
		} catch {
			setSessionId(null);
		}
	}, [t]);

	useEffect(() => {
		const speech = getHostSpeechInput();
		if (!speech) return;
		void speech.getStatus().then(setSpeechStatus).catch(() => undefined);
		const onEvent = (event: HostSpeechInputEvent): void => {
			if (event.type === "status") {
				setSpeechStatus(event.status);
				if (event.status.phase !== "listening") setSessionId(null);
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
			} catch {
				getFarsightRuntime()?.store.pushEvent({ type: "service", text: t("capsule.localFallback") });
			}
		}
		if (!speech) return;
		pendingTranscriptRef.current = "";
		consumedPartialRef.current = "";
		try {
			const started = await speech.start();
			setSessionId(started.sessionId);
		} catch {
			setSessionId(null);
		}
	}, [finishLocalCapture, getDelegateQueue, sessionId, t]);

	const submitDraft = useCallback(async () => {
		const text = draft.trim();
		if (!text) return;
		setDraft("");
		await runtime?.companion.handleTranscript(text, "local");
	}, [draft, runtime]);

	const cycleMode = (): void => {
		const order: FarsightMode[] = ["drive", "guide", "dry-run"];
		const next = order[(order.indexOf(prefs.mode) + 1) % order.length];
		writeFarsightPrefs({ mode: next });
	};

	const startDrag = (event: React.PointerEvent): void => {
		event.currentTarget.setPointerCapture?.(event.pointerId);
		dragRef.current = { startX: event.clientX, startY: event.clientY, baseX: position.x, baseY: position.y };
	};
	const moveDrag = (event: React.PointerEvent): void => {
		const drag = dragRef.current;
		if (!drag) return;
		setPosition({ x: drag.baseX + event.clientX - drag.startX, y: drag.baseY + event.clientY - drag.startY });
	};
	const endDrag = (): void => {
		if (!dragRef.current) return;
		dragRef.current = null;
		try {
			window.localStorage.setItem(POSITION_KEY, JSON.stringify(position));
		} catch {
			// ignore
		}
	};

	if (prefs.hidden) {
		return (
			<button
				type="button"
				aria-label={t("capsule.show")}
				onClick={() => writeFarsightPrefs({ hidden: false })}
				className="fixed right-2 bottom-2 z-[9999] h-5 w-5 rounded-full bg-[var(--card)]/80 text-[10px] text-[var(--muted-foreground)] shadow backdrop-blur"
			>
				●
			</button>
		);
	}

	const listening =
		sessionId !== null || duplexOn || localRecording || localBusy || speechStatus?.phase === "listening";
	const busy = runtime?.companion.isBusy() ?? false;
	const displayLevels = levelsForDisplay(levels);

	if (prefs.collapsed) {
		return (
			<button
				type="button"
				aria-label={t("tab.label")}
				onClick={() => writeFarsightPrefs({ collapsed: false })}
				onPointerDown={startDrag}
				onPointerMove={moveDrag}
				onPointerUp={endDrag}
				style={{ transform: `translate(${position.x}px, ${position.y}px)` }}
				className="fixed right-5 bottom-5 z-[9999] flex h-11 w-11 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--primary)] text-[var(--primary-foreground)] shadow-lg transition-transform hover:scale-105"
			>
				<span className={`${busy ? "icon-[solar--eye-scan-linear]" : "icon-[solar--eye-linear]"} h-5 w-5`} />
			</button>
		);
	}

	return (
		<div
			style={{ transform: `translate(${position.x}px, ${position.y}px)` }}
			className="fixed top-16 left-1/2 z-[9999] w-[360px] max-w-[calc(100vw-24px)] -translate-x-1/2 rounded-2xl border border-[var(--border)] bg-[var(--card)]/95 p-3 text-[var(--foreground)] shadow-xl backdrop-blur"
		>
			<div
				onPointerDown={startDrag}
				onPointerMove={moveDrag}
				onPointerUp={endDrag}
				className="flex cursor-grab items-center justify-between"
			>
				<div className="flex items-center gap-2">
					<span className="icon-[solar--eye-linear] h-4 w-4 text-[var(--muted-foreground)]" />
					<span className="text-[13px] font-semibold">{t("tab.label")}</span>
					<span className="rounded-full bg-[var(--muted)] px-2 py-0.5 text-[11px] text-[var(--muted-foreground)]">
						{busy ? t("capsule.executing") : listening ? t("capsule.listening") : t("panel.idle")}
					</span>
					{listening && displayLevels.length > 0 && (
						<span data-farsight-levels="" aria-hidden="true" className="inline-flex h-3.5 items-end gap-[2px]">
							{displayLevels.map((height, index) => (
								<span
									key={index}
									className="w-[3px] rounded-full bg-[var(--primary)]"
									style={{ height: `${height}%` }}
								/>
							))}
						</span>
					)}
				</div>
				<div className="flex items-center gap-1">
					<button
						type="button"
						aria-label={t("capsule.collapse")}
						onClick={() => writeFarsightPrefs({ collapsed: true })}
						className="rounded-md p-1 text-[var(--muted-foreground)] hover:bg-[var(--foreground)]/[0.07]"
					>
						<span className="icon-[solar--minimize-square-minimalistic-linear] h-4 w-4" />
					</button>
					<button
						type="button"
						aria-label={t("capsule.hide")}
						onClick={() => writeFarsightPrefs({ hidden: true })}
						className="rounded-md p-1 text-[var(--muted-foreground)] hover:bg-[var(--foreground)]/[0.07]"
					>
						<span className="icon-[solar--close-circle-linear] h-4 w-4" />
					</button>
				</div>
			</div>

			<div className="mt-3 min-h-[44px] rounded-lg bg-[var(--background)] px-3 py-2 text-[13px]">
				{activity.partial || activity.lastText || (
					<span className="text-[var(--muted-foreground)]">{t("capsule.hint")}</span>
				)}
			</div>

			<div className="mt-3 flex items-center gap-1.5">
				<button
					type="button"
					onClick={() => void toggleMic()}
					aria-label={listening ? t("capsule.micStop") : t("capsule.micStart")}
					className={`flex h-8 w-8 items-center justify-center rounded-full ${
						listening
							? "bg-[#f87171] text-white"
							: "bg-[var(--primary)] text-[var(--primary-foreground)]"
					}`}
				>
					<span className={`${listening ? "icon-[solar--stop-circle-linear]" : "icon-[solar--microphone-3-linear]"} h-4 w-4`} />
				</button>
				<input
					value={draft}
					onChange={(event) => setDraft(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter") void submitDraft();
					}}
					placeholder={t("capsule.inputPlaceholder")}
					className="h-8 min-w-0 flex-1 rounded-lg bg-[var(--foreground)]/[0.05] px-2.5 text-[13px] outline-none placeholder:text-[var(--muted-foreground)]"
				/>
				<button
					type="button"
					onClick={() => void submitDraft()}
					disabled={draft.trim().length === 0}
					aria-label={t("capsule.submit")}
					className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--primary)] text-[var(--primary-foreground)] disabled:opacity-40"
				>
					<span className="icon-[solar--plain-2-linear] h-4 w-4" />
				</button>
			</div>

			<div className="mt-3 flex flex-wrap items-center gap-1.5">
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
						prefs.screenControl ? "bg-[var(--primary)]/15 text-[var(--primary)]" : "bg-[var(--foreground)]/[0.06] text-[var(--muted-foreground)]"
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
						writeFarsightPrefs({ controlTarget: prefs.controlTarget === "frontmost" ? "own-window" : "frontmost" })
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
					onClick={() => writeFarsightPrefs({ duplex: !prefs.duplex, sttEngine: !prefs.duplex ? "duplex" : "stream" })}
					className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[12px] ${
						prefs.duplex ? "bg-[var(--primary)]/15 text-[var(--primary)]" : "bg-[var(--foreground)]/[0.06] text-[var(--muted-foreground)]"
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
						prefs.ttsOn ? "bg-[var(--primary)]/15 text-[var(--primary)]" : "bg-[var(--foreground)]/[0.06] text-[var(--muted-foreground)]"
					}`}
				>
					<span className="icon-[solar--volume-loud-linear] h-3.5 w-3.5" />
					{t("capsule.tts")}
				</button>
			</div>
		</div>
	);
}
