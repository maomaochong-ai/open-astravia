import { useTranslation } from "@astravia-org/plugin-sdk";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { JSX } from "react";
import { AMPHION_LIVE_WS_URL, type AmphionLiveHandle, startAmphionLiveSession } from "./duplex-client";
import { readFarsightPrefs, subscribeFarsightPrefs, writeFarsightPrefs } from "./preferences";
import { getFarsightRuntime } from "./runtime";
import { getHostSpeechInput, type HostSpeechInputEvent, type HostSpeechInputStatus } from "./speech";
import type { FarsightMode, FarsightPrefs } from "./model";

const POSITION_KEY = "astravia.farsight.orb-position";

function usePrefs(): FarsightPrefs {
	return useSyncExternalStore(subscribeFarsightPrefs, readFarsightPrefs, readFarsightPrefs);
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
	const [duplexOn, setDuplexOn] = useState(false);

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
				return;
			}
			if (event.type === "final") {
				const engine = readFarsightPrefs().sttEngine;
				void runtime?.companion.handleTranscript(event.text, engine === "duplex" ? "duplex" : engine === "local" ? "local" : "stream");
			}
		};
		const dispose = speech.onEvent(onEvent);
		return () => {
			dispose();
			duplexRef.current?.stop();
			duplexRef.current = null;
		};
	}, [runtime]);

	const toggleMic = useCallback(async () => {
		const speech = getHostSpeechInput();
		if (duplexRef.current) {
			duplexRef.current.stop();
			duplexRef.current = null;
			setDuplexOn(false);
			return;
		}
		if (!speech) return;
		if (sessionId) {
			await speech.stop(sessionId).catch(() => undefined);
			setSessionId(null);
			return;
		}
		if (readFarsightPrefs().duplex) {
			try {
				const handle = await startAmphionLiveSession({
					wsUrl: AMPHION_LIVE_WS_URL,
					locale: navigator.language || "zh-CN",
					sceneInstructions: t("capsule.duplexScene"),
					onReady: () => setDuplexOn(true),
					onReplyText: () => undefined,
					onDelegate: (text) => void runtime?.companion.handleTranscript(text, "duplex"),
					onYield: () => undefined,
					onFallback: () => {
					duplexRef.current = null;
					setDuplexOn(false);
					runtime?.store.pushEvent({ type: "service", text: t("capsule.duplexFallback") });
				},
				});
				duplexRef.current = handle;
				setDuplexOn(true);
				return;
			} catch {
				duplexRef.current = null;
				setDuplexOn(false);
				runtime?.store.pushEvent({ type: "service", text: t("capsule.duplexFallback") });
			}
		}
		try {
			const started = await speech.start();
			setSessionId(started.sessionId);
		} catch {
			setSessionId(null);
		}
	}, [sessionId, runtime, t]);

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

	const listening = sessionId !== null || duplexOn || speechStatus?.phase === "listening";
	const busy = runtime?.companion.isBusy() ?? false;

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
					aria-pressed={prefs.duplex}
					onClick={() => writeFarsightPrefs({ duplex: !prefs.duplex, sttEngine: !prefs.duplex ? "duplex" : "stream" })}
					className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[12px] ${
						prefs.duplex ? "bg-[var(--primary)]/15 text-[var(--primary)]" : "bg-[var(--foreground)]/[0.06] text-[var(--muted-foreground)]"
					}`}
				>
					<span className="icon-[solar--sound-wave-linear] h-3.5 w-3.5" />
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
