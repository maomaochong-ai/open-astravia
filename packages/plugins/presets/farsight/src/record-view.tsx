import type { PluginRecordMessage, PluginRecordViewProps } from "@astravia-org/plugin-sdk";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { JSX } from "react";
import type {
	FarsightActiveExecution,
	FarsightActivityState,
	FarsightHostReplyStream,
} from "./activity-store";
import { getFarsightActivityStore, subscribeFarsightActivityStore } from "./activity-store";
import { useFarsightTranslation } from "./i18n";
import type {
	FarsightActivityEvent,
	FarsightExecutionRecord,
	OperationStep,
} from "./model";
import { getFarsightRepository } from "./repository";

const EMPTY_ACTIVITY_STATE: FarsightActivityState = {
	active: null,
	events: [],
	hostStreams: [],
	annotations: [],
	answer: null,
	listening: false,
	partial: "",
	conversationId: null,
	levels: [],
};

function useActivitySnapshot(): FarsightActivityState {
	return useSyncExternalStore(
		subscribeFarsightActivityStore,
		() => getFarsightActivityStore()?.getState() ?? EMPTY_ACTIVITY_STATE,
		() => EMPTY_ACTIVITY_STATE,
	);
}

function displayStepTarget(
	t: (key: string, params?: Record<string, string | number>) => string,
	target: string | undefined,
	stepText?: string,
): string {
	if (!target || target === "-" || target === stepText) return "";
	if (target === "own-window") return t("capsule.targetOwn");
	if (target === "frontmost") return t("capsule.targetFrontmost");
	return target;
}

function eventLabel(
	t: (key: string, params?: Record<string, string | number>) => string,
	event: FarsightActivityEvent,
): string {
	switch (event.type) {
		case "transcript":
			return t(`feed.transcriptSource.${event.source}`);
		case "command":
			return t(`feed.via.${event.via}`);
		case "safety":
			return t(event.decision === "confirmed" ? "feed.confirmed" : "feed.skipped");
		case "service":
			return t("feed.serviceEvent");
	}
}

function dedupeEvents(events: readonly FarsightActivityEvent[] | undefined): FarsightActivityEvent[] {
	const seenIds = new Set<string>();
	const seenContent = new Set<string>();
	const result: FarsightActivityEvent[] = [];
	for (const event of events ?? []) {
		if (!event || typeof event.text !== "string") continue;
		if (event.id) {
			if (seenIds.has(event.id)) continue;
			seenIds.add(event.id);
		}
		const contentKey = `${event.type}|${event.at}|${event.text}`;
		if (seenContent.has(contentKey)) continue;
		seenContent.add(contentKey);
		result.push(event);
	}
	return result;
}

function recordMessages(
	record: FarsightExecutionRecord,
	t: (key: string, params?: Record<string, string | number>) => string,
): PluginRecordMessage[] {
	const messages: PluginRecordMessage[] = [
		{ id: `${record.id}-user`, role: "user", text: record.goal },
	];
	const steps = record.steps ?? [];
	if (steps.length > 0) {
		const header = t("companion.reply.completedSummary", { count: steps.length });
		const lines = steps.map((step: OperationStep, index: number) => {
			const target = displayStepTarget(t, step.target, step.text);
			return `${index + 1}. ${step.text}${target ? ` → ${target}` : ""}${step.note ? ` (${step.note})` : ""}`;
		});
		messages.push({
			id: `${record.id}-steps`,
			role: "assistant",
			text: [header, ...lines].join("\n"),
		});
	}
	for (const [index, entry] of (record.trace ?? []).entries()) {
		if (entry.kind !== "model" || !entry.text.trim()) continue;
		const text = entry.text.trim();
		if (
			messages.some(
				(message) => message.role === "assistant" && message.text.trim() === text,
			)
		) {
			continue;
		}
		messages.push({
			id: `${record.id}-trace-${index}`,
			role: "assistant",
			text: entry.text,
			streaming: entry.status === "streaming",
		});
	}
	const reply = (record.agentReply ?? "").trim();
	if (
		reply &&
		!messages.some(
			(message) => message.role === "assistant" && message.text.trim() === reply,
		)
	) {
		messages.push({
			id: `${record.id}-reply`,
			role: "assistant",
			text: reply,
			streaming: record.status === "partial",
		});
	}
	const events = dedupeEvents(record.events);
	if (events.length > 0) {
		const lines = events.map((event) => {
			const text = event.text.replace(/\s+/g, " ").trim();
			return `- ${eventLabel(t, event)} · ${text}`;
		});
		messages.push({
			id: `${record.id}-events`,
			role: "assistant",
			text: lines.join("\n"),
		});
	}
	return messages;
}

function buildLiveRecord(
	active: FarsightActiveExecution,
	events: readonly FarsightActivityEvent[],
	now = Date.now(),
): FarsightExecutionRecord {
	const baseline = new Set(active.eventBaseline ?? []);
	return {
		id: active.recordId ?? active.id,
		goal: active.goal,
		...(active.source ? { source: active.source } : {}),
		startedAt: new Date(active.startedAt).toISOString(),
		durationMs: Math.max(0, now - active.startedAt),
		rounds: active.round,
		// 活动执行沿用 partial 状态，记录页据此把最终回复视为仍在流式输出。
		status: "partial",
		steps: active.steps.map((step) => ({ ...step })),
		...(active.agentReply !== undefined ? { agentReply: active.agentReply } : {}),
		trace: (active.trace ?? []).map((entry) => ({ ...entry })),
		events: events.filter((event) => !baseline.has(event.id)).map((event) => ({ ...event })),
		...(active.sessionId !== undefined ? { sessionId: active.sessionId } : {}),
		...(active.submissionKind ? { submissionKind: active.submissionKind } : {}),
	};
}

/** 把宿主流式回复快照叠到已落盘/实时记录上，保证流式阶段与落盘瞬间都不闪回占位文本。 */
function applyHostReplyStream(
	record: FarsightExecutionRecord,
	stream: FarsightHostReplyStream | undefined,
	waitingText: string,
): FarsightExecutionRecord {
	if (!stream) return record;
	const streaming = stream.status === "streaming";
	const text = stream.text.trim() ? stream.text : streaming ? waitingText : record.agentReply ?? "";
	const nextStatus = streaming ? "partial" : record.status === "partial" ? "done" : record.status;
	const trace = (record.trace ?? []).map((entry) =>
		entry.kind === "reply"
			? { ...entry, text, status: streaming ? ("streaming" as const) : ("done" as const) }
			: { ...entry },
	);
	if (!trace.some((entry) => entry.kind === "reply") && text.trim()) {
		trace.push({
			id: `trace-${trace.length + 1}-reply`,
			kind: "reply",
			text,
			status: streaming ? "streaming" : "done",
		});
	}
	return { ...record, agentReply: text, status: nextStatus, trace };
}

function FallbackMessages({ messages }: { messages: readonly PluginRecordMessage[] }): JSX.Element {
	return (
		<div className="mx-auto flex w-full max-w-[860px] flex-col gap-4 px-6 py-8">
			{messages.map((message) => (
				<p
					key={message.id}
					className={
						message.role === "user"
							? "self-end whitespace-pre-wrap rounded-2xl bg-foreground/[0.06] px-4 py-2 text-[14px]"
							: "whitespace-pre-wrap text-[14px] leading-relaxed"
					}
				>
					{message.text}
				</p>
			))}
		</div>
	);
}

function RecordContent({
	record,
	renderMessageList,
}: {
	record: FarsightExecutionRecord;
	renderMessageList?: PluginRecordViewProps["renderMessageList"];
}): JSX.Element {
	const { t } = useFarsightTranslation();
	const messages = useMemo(() => recordMessages(record, t), [record, t]);
	if (renderMessageList) return <>{renderMessageList(messages)}</>;
	return <FallbackMessages messages={messages} />;
}

/** 宿主对话区记录页里挂载的千里眼记录组件，按 recordId 读取已落盘记录或实时活动执行。 */
export function FarsightRecordView({ recordId, renderMessageList }: PluginRecordViewProps): JSX.Element {
	const { t } = useFarsightTranslation();
	const [loaded, setLoaded] = useState<{
		recordId: string;
		record: FarsightExecutionRecord | null;
	} | null>(null);
	const snapshot = useActivitySnapshot();
	const active = snapshot.active;
	const liveActive = active && active.recordId === recordId ? active : null;
	const liveActiveRef = useRef<FarsightActiveExecution | null>(null);
	liveActiveRef.current = liveActive;
	const loadRef = useRef<(() => void) | null>(null);
	const liveFallbackRef = useRef<{ recordId: string; record: FarsightExecutionRecord } | null>(null);
	const liveSeenRef = useRef<string | null>(null);
	if (liveSeenRef.current !== null && liveSeenRef.current !== recordId) liveSeenRef.current = null;
	if (liveFallbackRef.current && liveFallbackRef.current.recordId !== recordId) {
		liveFallbackRef.current = null;
	}
	const live = useMemo(
		() => (liveActive ? buildLiveRecord(liveActive, snapshot.events) : null),
		[liveActive, snapshot.events],
	);
	if (live) {
		liveFallbackRef.current = { recordId, record: live };
		liveSeenRef.current = recordId;
	}
	const fallback = liveFallbackRef.current?.recordId === recordId ? liveFallbackRef.current.record : null;
	const liveSeen = liveSeenRef.current === recordId;

	useEffect(() => {
		let cancelled = false;
		let requestSeq = 0;
		const repository = getFarsightRepository();
		if (!repository) {
			setLoaded({ recordId, record: null });
			return;
		}
		const load = (): void => {
			const startedWhileLive = liveActiveRef.current !== null;
			const request = ++requestSeq;
			void repository
				.read(recordId)
				.then((next) => {
					if (cancelled || request !== requestSeq) return;
					setLoaded({ recordId, record: next });
					if (!startedWhileLive && liveActiveRef.current === null && liveSeenRef.current === recordId) {
						liveSeenRef.current = null;
					}
				})
				.catch(() => {
					if (cancelled || request !== requestSeq) return;
					setLoaded({ recordId, record: null });
					if (!startedWhileLive && liveActiveRef.current === null && liveSeenRef.current === recordId) {
						liveSeenRef.current = null;
					}
				});
		};
		loadRef.current = load;
		load();
		const unsubscribeRepository = repository.subscribe?.(load);
		return () => {
			cancelled = true;
			unsubscribeRepository?.();
			if (loadRef.current === load) loadRef.current = null;
		};
	}, [recordId]);

	const hadLiveActiveRef = useRef(false);
	useEffect(() => {
		const hadLive = hadLiveActiveRef.current;
		const hasLive = liveActive !== null;
		hadLiveActiveRef.current = hasLive;
		if (hadLive && !hasLive) loadRef.current?.();
	}, [liveActive]);

	const saved = loaded?.recordId === recordId ? loaded.record : null;
	const loadedCurrent = loaded?.recordId === recordId;
	const stream = snapshot.hostStreams.find((candidate) => candidate.recordId === recordId);
	const baseRecord = live ?? (liveSeen ? fallback : (saved ?? fallback));
	const displayRecord = baseRecord
		? applyHostReplyStream(baseRecord, stream, t("record.waitingHost"))
		: null;
	const loading = !displayRecord && !live && !loadedCurrent;

	if (loading) {
		return (
			<div className="flex h-full min-h-0 flex-1 items-center justify-center p-8 text-[13px] text-muted-foreground">
				…
			</div>
		);
	}
	if (!displayRecord) {
		return (
			<div
				data-farsight-record-missing
				className="flex h-full min-h-0 flex-1 items-center justify-center p-8 text-[13px] text-muted-foreground"
			>
				{t("history.empty")}
			</div>
		);
	}
	return (
		<div className="flex h-full min-h-0 flex-1 flex-col" data-farsight-record-view={displayRecord.id}>
			<RecordContent record={displayRecord} renderMessageList={renderMessageList} />
		</div>
	);
}
