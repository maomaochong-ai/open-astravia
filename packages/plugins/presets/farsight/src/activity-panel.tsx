import { useFarsightTranslation } from "./i18n";
import { SegmentedControl } from "@astravia-org/theme-ui/plugin-ui";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { JSX } from "react";
import { getFarsightActivityStore } from "./activity-store";
import { ModelLibraryView } from "./model-library-view";
import type { ActiveExecution, FarsightActivityEvent, FarsightExecutionRecord, OperationStatus, OperationStep } from "./model";
import { readFarsightPrefs } from "./preferences";
import { getFarsightRepository } from "./repository";
import { getFarsightRuntime } from "./runtime";

type ViewId = "overview" | "operations" | "feed" | "history" | "models";

const STATUS_TEXT: Record<OperationStatus, string> = {
	pending: "text-[var(--muted-foreground)]",
	done: "text-[#34d399]",
	confirm: "text-[#fbbf24]",
	running: "text-[#60a5fa]",
	failed: "text-[#f87171]",
};

const STATUS_DOT: Record<OperationStatus, string> = {
	pending: "bg-[var(--muted-foreground)]",
	done: "bg-[#34d399]",
	confirm: "bg-[#fbbf24]",
	running: "bg-[#60a5fa]",
	failed: "bg-[#f87171]",
};

const RECORD_OP_ICON: Record<OperationStatus, string> = {
	pending: "icon-[solar--clock-circle-linear] text-[var(--muted-foreground)]",
	done: "icon-[solar--check-circle-linear] text-[#34d399]",
	confirm: "icon-[solar--danger-circle-linear] text-[#fbbf24]",
	running: "icon-[solar--restart-linear] text-[#60a5fa]",
	failed: "icon-[solar--close-circle-linear] text-[#f87171]",
};

function SectionTitle({ children }: { children: string }): JSX.Element {
	return <h2 className="text-xs font-medium text-[var(--muted-foreground)]">{children}</h2>;
}


function EmptyState({ icon, title, hint }: { icon: string; title: string; hint?: string }): JSX.Element {
	return (
		<div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
			<span className={`${icon} h-8 w-8 text-[var(--muted-foreground)]`} />
			<p className="text-[13px] text-[var(--muted-foreground)]">{title}</p>
			{hint && <p className="max-w-[240px] text-xs text-[var(--muted-foreground)]/80">{hint}</p>}
		</div>
	);
}

function formatDuration(ms: number): string {
	const seconds = Math.round(ms / 1000);
	if (seconds < 60) return `${seconds}s`;
	return `${Math.floor(seconds / 60)}m${seconds % 60}s`;
}

const EMPTY_ACTIVITY_STATE: {
	active: ActiveExecution | null;
	events: readonly FarsightActivityEvent[];
	listening: boolean;
	partial: string;
} = {
	active: null,
	events: [],
	listening: false,
	partial: "",
};

const noop = (): void => undefined;

/** 跟随当前全局活动 store；插件热重载替换 store 后自动重新订阅。 */
function subscribeLiveActivityStore(onChange: () => void): () => void {
	let store = getFarsightActivityStore();
	let unsubscribe = store?.subscribe(onChange) ?? noop;
	const timer = window.setInterval(() => {
		const next = getFarsightActivityStore();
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

function useActivitySnapshot(): {
	active: ActiveExecution | null;
	events: readonly FarsightActivityEvent[];
	listening: boolean;
	partial: string;
} {
	return useSyncExternalStore(
		subscribeLiveActivityStore,
		() => getFarsightActivityStore()?.getState() ?? EMPTY_ACTIVITY_STATE,
		() => EMPTY_ACTIVITY_STATE,
	);
}

function useHistoryRecords(): FarsightExecutionRecord[] {
	const [records, setRecords] = useState<FarsightExecutionRecord[]>([]);
	useEffect(() => {
		const repository = getFarsightRepository();
		if (!repository) {
			setRecords([]);
			return;
		}
		let cancelled = false;
		let requestSeq = 0;
		const load = (): void => {
			const request = ++requestSeq;
			void repository
				.list()
				.then((result) => {
					if (!cancelled && request === requestSeq) setRecords(result);
				})
				.catch(() => {
					if (!cancelled && request === requestSeq) setRecords([]);
				});
		};
		load();
		// 执行完成落盘（repository.subscribe）、active 状态变化（active/重试/删除）与存储/焦点回归都会刷新历史。
		const unsubscribeRepository = repository.subscribe?.(load);
		let store = getFarsightActivityStore();
		let unsubscribeStore = store?.subscribe(load);
		const storeTimer = window.setInterval(() => {
			const next = getFarsightActivityStore();
			if (next === store) return;
			unsubscribeStore?.();
			store = next;
			unsubscribeStore = store?.subscribe(load);
			load();
		}, 500);
		const onFocus = (): void => load();
		window.addEventListener("focus", onFocus);
		return () => {
			cancelled = true;
			unsubscribeRepository?.();
			unsubscribeStore?.();
			window.clearInterval(storeTimer);
			window.removeEventListener("focus", onFocus);
		};
	}, []);
	return records;
}

function StepRow({ step, interactive }: { step: OperationStep; interactive: boolean }): JSX.Element {
	const { t } = useFarsightTranslation();
	const runtime = getFarsightRuntime();
	const companion = runtime?.companion;
	return (
		<div className="flex items-start gap-2.5 rounded-lg bg-[var(--card)] px-3 py-2">
			<span className={`mt-0.5 h-4 w-4 shrink-0 ${RECORD_OP_ICON[step.status]}`} />
			<div className="min-w-0 flex-1">
				<div className="flex items-center justify-between gap-2">
					<span className="truncate text-[13px]">{step.text}</span>
					<span className={`shrink-0 text-[11px] font-medium ${STATUS_TEXT[step.status]}`}>
						{t(`status.${step.status}`)}
					</span>
				</div>
				<div className="mt-0.5 flex items-center gap-2 text-[11px] text-[var(--muted-foreground)]">
					{step.kind && <span className="rounded bg-[var(--foreground)]/[0.06] px-1.5 py-0.5">{step.kind}</span>}
					<span>{step.target}</span>
					{step.note && <span className="truncate">{step.note}</span>}
				</div>
				{interactive && step.status === "confirm" && step.id && (
					<div className="mt-1.5 flex items-center gap-1.5">
						<button
							type="button"
							data-farsight-confirm=""
							onClick={() => void companion?.resolveConfirm(step.id ?? "", true)}
							className="h-6 rounded-full bg-[var(--primary)] px-2.5 text-[11px] font-medium text-[var(--primary-foreground)]"
						>
							{t("action.confirm")}
						</button>
						<button
							type="button"
							data-farsight-confirm=""
							onClick={() => void companion?.resolveConfirm(step.id ?? "", false)}
							className="h-6 rounded-full bg-[var(--foreground)]/[0.07] px-2.5 text-[11px]"
						>
							{t("action.skip")}
						</button>
					</div>
				)}
				{interactive && step.status === "failed" && step.id && (
					<div className="mt-1.5 flex flex-wrap items-center gap-1.5">
						<button
							type="button"
							data-farsight-confirm=""
							onClick={() => void companion?.retryStep(step.id ?? "")}
							className="inline-flex h-6 items-center gap-1 rounded-full bg-[var(--foreground)]/[0.07] px-2.5 text-[11px]"
						>
							<span className="icon-[solar--refresh-circle-linear] h-3.5 w-3.5" />
							{t("action.retry")}
						</button>
						<button
							type="button"
							data-farsight-confirm=""
							onClick={() => void companion?.recoverWithAgent(step.id ?? "")}
							className="inline-flex h-6 items-center gap-1 rounded-full bg-[var(--foreground)]/[0.07] px-2.5 text-[11px]"
						>
							<span className="icon-[solar--code-square-linear] h-3.5 w-3.5" />
							{t("action.recover")}
						</button>
					</div>
				)}
			</div>
		</div>
	);
}

function OverviewView({
	active,
	listening,
	partial,
}: {
	active: ActiveExecution | null;
	listening: boolean;
	partial: string;
}): JSX.Element {
	const { t } = useFarsightTranslation();
	const prefs = readFarsightPrefs();
	const [permissions, setPermissions] = useState<{
		microphone: boolean;
		accessibility: boolean;
		screenRecording: boolean;
	} | null>(null);
	useEffect(() => {
		let cancelled = false;
		const refresh = (): void => {
			const companion = getFarsightRuntime()?.companion;
			if (!companion) {
				setPermissions(null);
				return;
			}
			void Promise.resolve()
				.then(() => companion.getPermissionStatus())
				.then((status) => {
					if (cancelled) return;
					setPermissions(
						status
							? {
									microphone: status.microphone,
									accessibility: status.accessibility,
									screenRecording: status.screenRecording,
								}
							: null,
					);
				})
				.catch(() => {
					if (!cancelled) setPermissions(null);
				});
		};
		refresh();
		const timer = window.setInterval(refresh, 3000);
		window.addEventListener("focus", refresh);
		return () => {
			cancelled = true;
			window.clearInterval(timer);
			window.removeEventListener("focus", refresh);
		};
	}, []);

	const visionLabel =
		prefs.visionModel === "host-agent"
			? t("overview.vision.host")
			: prefs.visionModel.startsWith("builtin-local")
				? t("overview.vision.local")
				: prefs.visionModel;
	const sessionRows = [
		{ label: t("overview.engine"), value: t(`capsule.engine.${prefs.sttEngine}`) },
		{ label: t("overview.vision"), value: visionLabel },
		{ label: t("overview.controlMode"), value: t(`capsule.mode.${prefs.mode === "dry-run" ? "dryRun" : prefs.mode}`) },
	];
	const permissionItems = [
		{ label: t("perm.mic"), kind: "mic" as const, granted: permissions?.microphone ?? false },
		{ label: t("perm.accessibility"), kind: "accessibility" as const, granted: permissions?.accessibility ?? false },
		{ label: t("perm.screen"), kind: "screen" as const, granted: permissions?.screenRecording ?? false },
	];
	const missingPermissions = permissionItems.filter((item) => !item.granted);
	const sessionSection = (
		<section>
			<SectionTitle>{t("overview.currentSession")}</SectionTitle>
			<div className="mt-2 flex flex-col gap-2.5 px-0.5">
				{sessionRows.map((row) => (
					<div key={row.label} className="flex items-center justify-between gap-3 text-[13px]">
						<span className="text-[var(--muted-foreground)]">{row.label}</span>
						<span className="truncate text-right font-medium">{row.value}</span>
					</div>
				))}
			</div>
		</section>
	);
	const permissionSection =
		missingPermissions.length > 0 ? (
			<section className="rounded-xl bg-[var(--card)] px-3 py-2.5">
				<div className="text-[11px] text-[var(--muted-foreground)]">{t("overview.permissions")}</div>
				<div className="mt-1.5 flex flex-wrap gap-1.5">
					{permissionItems.map((item) => (
						<span
							key={item.kind}
							className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] ${
								item.granted ? "bg-[#34d399]/10 text-[#34d399]" : "bg-[#fbbf24]/10 text-[#fbbf24]"
							}`}
						>
							<span className={`${item.granted ? "icon-[solar--check-circle-linear]" : "icon-[solar--shield-warning-linear]"} h-3.5 w-3.5`} />
							{item.label} · {t(item.granted ? "perm.granted" : "perm.needed")}
						</span>
					))}
				</div>
			</section>
		) : null;

	const steps = active?.steps ?? [];
	const total = steps.length;
	const done = steps.filter((step) => step.status === "done").length;
	const confirm = steps.filter((step) => step.status === "confirm").length;
	const failed = steps.filter((step) => step.status === "failed").length;
	const round = active?.round ?? 0;
	const segmentColor = (status: OperationStatus): string =>
		status === "done"
			? "bg-[#34d399]"
			: status === "failed"
				? "bg-[#f87171]"
				: status === "running"
					? "bg-[var(--primary)]"
					: status === "confirm"
						? "bg-[#fbbf24]"
						: "bg-[var(--foreground)]/15";
	const stats = [
		{ label: t("stat.executed"), value: done, tone: "text-[var(--foreground)]" },
		{ label: t("stat.pending"), value: confirm, tone: confirm > 0 ? "text-[#fbbf24]" : "text-[var(--foreground)]" },
		{ label: t("stat.failed"), value: failed, tone: failed > 0 ? "text-[#f87171]" : "text-[var(--foreground)]" },
		{ label: t("stat.round"), value: round, tone: "text-[var(--foreground)]" },
	];
	const liveModelText =
		[...(active?.trace ?? [])]
			.reverse()
			.find((entry) => entry.kind === "model" && entry.text.trim().length > 0)?.text ?? "";
	const headline = active ? t("panel.goal", { goal: active.goal }) : null;
	return (
		<div className="flex flex-col gap-5 px-4 py-4">
			{headline ? (
				<div className="text-[13px] leading-relaxed text-[var(--muted-foreground)]">{headline}</div>
			) : null}
			{listening ? (
				<section className="rounded-xl bg-[var(--card)] px-3.5 py-3">
					<div className="flex items-center gap-2 text-[11px] font-medium text-[var(--muted-foreground)]">
						<span className="icon-[solar--microphone-3-linear] h-3.5 w-3.5 text-[#fbbf24]" />
						{t("overview.liveVoice")}
					</div>
					<p className="mt-1.5 text-sm leading-relaxed break-words whitespace-pre-wrap">
						{partial || t("capsule.listening")}
					</p>
				</section>
			) : null}
			{liveModelText ? (
				<section className="rounded-xl bg-[var(--card)] px-3.5 py-3">
					<div className="flex items-center gap-2 text-[11px] font-medium text-[var(--muted-foreground)]">
						<span className="icon-[solar--magic-stick-3-linear] h-3.5 w-3.5 text-[var(--primary)]" />
						{t("overview.agentThinking")}
					</div>
					<div className="mt-1.5 font-mono text-[12px] leading-5 break-words whitespace-pre-wrap text-[var(--foreground)]/85 select-text">
						{liveModelText}
					</div>
				</section>
			) : null}

			<section>
				<SectionTitle>{t("overview.goalDecomposition")}</SectionTitle>
				<div className="mt-2 flex items-end gap-2">
					<span className="text-[40px] font-semibold leading-none tracking-tight tabular-nums">
						{done}/{total}
					</span>
					<span className="pb-1.5 text-[13px] text-[var(--muted-foreground)]">{t("overview.stepsDone")}</span>
				</div>
				<div
					className="mt-4 grid gap-1.5"
					style={{ gridTemplateColumns: `repeat(${Math.max(1, total)}, minmax(0, 1fr))` }}
				>
					{total === 0 ? (
						<span className="h-1.5 rounded-full bg-[var(--foreground)]/12" />
					) : (
						steps.map((step, index) => (
							<span
								key={step.id ?? index}
								className={`h-1.5 rounded-full ${segmentColor(step.status)}`}
							/>
						))
					)}
				</div>
				<div className="mt-4 flex flex-col">
					{total === 0 ? (
						<div className="flex flex-col items-center gap-1 py-4 text-center">
							<span className="icon-[tabler--eye-spark] h-6 w-6 text-[var(--muted-foreground)]" />
							<p className="text-[13px] text-[var(--muted-foreground)]">{t("overview.empty")}</p>
							<p className="max-w-[240px] text-xs text-[var(--muted-foreground)]/80">{t("overview.emptyHint")}</p>
						</div>
					) : (
						steps.map((step, index) => (
							<div key={step.id ?? index} className="flex items-center gap-3 py-2.5">
								<span className={`h-4 w-4 shrink-0 ${RECORD_OP_ICON[step.status]}`} />
								<span className="min-w-0 flex-1 truncate text-[14px]">{step.text}</span>
								<span className="shrink-0 text-[12px] text-[var(--muted-foreground)]">
									{step.kind ?? step.target}
								</span>
							</div>
						))
					)}
				</div>
			</section>

			<section>
				<SectionTitle>{t("overview.executionOverview")}</SectionTitle>
				<div className="mt-2 grid grid-cols-4 divide-x divide-[var(--border)] rounded-2xl bg-[var(--card)] py-3.5">
					{stats.map((item) => (
						<div key={item.label} className="flex flex-col items-center gap-1 px-2">
							<span className={`text-[24px] font-semibold leading-none tabular-nums ${item.tone}`}>
								{item.value}
							</span>
							<span className="text-[11px] text-[var(--muted-foreground)]">{item.label}</span>
						</div>
					))}
				</div>
			</section>

			{sessionSection}
			{permissionSection}
		</div>
	);
}

function OperationsView({ active }: { active: ActiveExecution | null }): JSX.Element {
	const { t } = useFarsightTranslation();
	if (!active || active.steps.length === 0) {
		return <EmptyState icon="icon-[solar--list-linear]" title={t("operations.empty")} />;
	}
	const rounds = new Map<number, OperationStep[]>();
	for (const step of active.steps) {
		const round = step.round ?? 1;
		rounds.set(round, [...(rounds.get(round) ?? []), step]);
	}
	return (
		<div className="flex flex-col gap-3 px-3 py-3">
			{[...rounds.entries()]
				.sort((a, b) => a[0] - b[0])
				.map(([round, steps]) => (
					<div key={round}>
						<div className="mb-1.5 flex items-center gap-2">
							<span className="text-[11px] font-medium text-[var(--muted-foreground)]">{t("ops.round", { n: round })}</span>
							<span className="h-px flex-1 bg-[var(--border)]" />
						</div>
						<div className="flex flex-col gap-1.5">
							{steps.map((step, index) => (
								<StepRow key={step.id ?? index} step={step} interactive />
							))}
						</div>
					</div>
				))}
		</div>
	);
}

const FEED_ICON: Record<FarsightActivityEvent["type"], string> = {
	transcript: "icon-[solar--microphone-3-linear] text-[#fbbf24]",
	command: "icon-[solar--bolt-circle-linear] text-[var(--primary)]",
	safety: "icon-[solar--shield-check-linear] text-[#60a5fa]",
	service: "icon-[solar--server-square-linear] text-[var(--muted-foreground)]",
};

type FeedEntryKind = "voice" | "thinking" | "action" | "reply";

interface FeedEntry {
	key: string;
	kind: FeedEntryKind;
	text: string;
	detail?: string;
}

const FEED_ENTRY_META: Record<FeedEntryKind, { label: string; icon: string }> = {
	voice: { label: "feed.entry.voice", icon: "icon-[solar--microphone-3-linear] text-[#fbbf24]" },
	thinking: { label: "feed.entry.thinking", icon: "icon-[solar--magic-stick-3-linear] text-[var(--primary)]" },
	action: { label: "feed.entry.action", icon: "icon-[solar--bolt-circle-linear] text-[#60a5fa]" },
	reply: { label: "feed.entry.reply", icon: "icon-[solar--document-text-linear] text-[#34d399]" },
};

function recordFeedEntries(record: FarsightExecutionRecord): FeedEntry[] {
	const entries: FeedEntry[] = [
		{ key: `${record.id}-voice`, kind: "voice", text: record.goal },
	];
	for (const entry of record.trace ?? []) {
		if (entry.kind !== "model" || !entry.text.trim()) continue;
		entries.push({
			key: entry.id,
			kind: "thinking",
			text: entry.text,
			detail: entry.round ? `${entry.round}` : undefined,
		});
	}
	for (const [index, step] of record.steps.entries()) {
		const detail = [
			step.target && step.target !== "-" && step.target !== "frontmost" ? step.target : "",
			step.note ?? "",
		].filter(Boolean).join(" · ");
		entries.push({
			key: step.id ?? `${record.id}-step-${index}`,
			kind: "action",
			text: step.text,
			...(detail ? { detail } : {}),
		});
	}
	if (record.agentReply) {
		entries.push({ key: `${record.id}-reply`, kind: "reply", text: record.agentReply });
	}
	return entries;
}

function FeedEntryRow({ entry }: { entry: FeedEntry }): JSX.Element {
	const { t } = useFarsightTranslation();
	const meta = FEED_ENTRY_META[entry.kind];
	return (
		<div className="flex gap-2.5">
			<div className="flex w-4 flex-col items-center pt-0.5">
				<span className={`${meta.icon} h-3.5 w-3.5 shrink-0`} />
			</div>
			<div className="min-w-0 flex-1">
				<div className="text-[10px] font-medium text-[var(--muted-foreground)]">{t(meta.label)}</div>
				<div
					className={`mt-0.5 text-[12px] leading-relaxed break-words whitespace-pre-wrap ${
						entry.kind === "thinking" ? "font-mono text-[var(--foreground)]/80" : ""
					}`}
				>
					{entry.text}
				</div>
				{entry.detail && (
					<div className="mt-0.5 break-all text-[11px] text-[var(--muted-foreground)]">{entry.detail}</div>
				)}
			</div>
		</div>
	);
}

function LegacyEventTimeline({ events }: { events: readonly FarsightActivityEvent[] }): JSX.Element {
	const { t } = useFarsightTranslation();
	// 最新的活动排在最上面，时间线向下连接更早的事件；最底部那条不再向下画连接线。
	const ordered = [...events].reverse();
	return (
		<div className="flex flex-col px-3 py-3">
			{ordered.map((event, index) => {
				const last = index === ordered.length - 1;
				const label =
					event.type === "transcript"
						? t(`feed.transcriptSource.${event.source}`)
						: event.type === "command"
							? t(`feed.via.${event.via}`)
							: event.type === "safety"
								? t(event.decision === "confirmed" ? "feed.confirmed" : "feed.skipped")
								: t("feed.serviceEvent");
				return (
					<div key={event.id} data-farsight-feed-event={event.id} className="flex gap-2.5">
						<div className="flex w-5 flex-col items-center">
							<span className={`${FEED_ICON[event.type]} h-4 w-4 shrink-0`} />
							{!last && <span className="w-px flex-1 bg-[var(--border)]" />}
						</div>
						<div className={`min-w-0 flex-1 ${last ? "" : "pb-3"}`}>
							<div className="flex items-center gap-2 text-[11px] text-[var(--muted-foreground)]">
								<span>{label}</span>
								<span>{new Date(event.at).toLocaleTimeString()}</span>
							</div>
							<div className="text-[13px] break-words">{event.text}</div>
						</div>
					</div>
				);
			})}
		</div>
	);
}

function FeedView({
	records,
	active,
	events,
	listening,
	partial,
	onOpen,
}: {
	records: FarsightExecutionRecord[];
	active: ActiveExecution | null;
	events: readonly FarsightActivityEvent[];
	listening: boolean;
	partial: string;
	onOpen: (id: string) => void;
}): JSX.Element {
	const { t } = useFarsightTranslation();
	const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
	const toggle = (id: string): void => {
		setExpanded((prev) => {
			const next = new Set(prev);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	};
	if (records.length === 0 && !active && !listening) {
		return events.length > 0 ? <LegacyEventTimeline events={events} /> : <EmptyState icon="icon-[solar--chat-round-line-linear]" title={t("feed.empty")} />;
	}
	const activeEntries: FeedEntry[] = [];
	if (active) {
		activeEntries.push({ key: `${active.id}-voice`, kind: "voice", text: active.goal });
		for (const entry of active.trace ?? []) {
			if (entry.kind === "model" && entry.text.trim()) {
				activeEntries.push({ key: entry.id, kind: "thinking", text: entry.text });
			}
		}
		for (const [index, step] of active.steps.entries()) {
			activeEntries.push({
				key: step.id ?? `${active.id}-step-${index}`,
				kind: "action",
				text: step.text,
				...(step.note ? { detail: step.note } : {}),
			});
		}
	}
	const renderCard = (
		id: string,
		goal: string,
		entries: FeedEntry[],
		record: FarsightExecutionRecord | null,
	): JSX.Element => {
		const isExpanded = expanded.has(id);
		const hiddenCount = Math.max(0, entries.length - 3);
		const shown = isExpanded || hiddenCount === 0 ? entries : entries.slice(0, 3);
		return (
			<div
				key={id}
				role="button"
				tabIndex={0}
				onClick={() => record && onOpen(record.id)}
				onKeyDown={(event) => {
					if (record && (event.key === "Enter" || event.key === " ")) {
						event.preventDefault();
						onOpen(record.id);
					}
				}}
				className="flex cursor-pointer flex-col gap-2 rounded-xl bg-[var(--card)] px-3.5 py-3 text-left transition-colors hover:bg-[var(--accent)]/50"
			>
				<div className="flex items-start justify-between gap-2">
					<div className="min-w-0 flex-1">
						<div className="flex items-center gap-1.5">
							<span className="truncate text-sm font-medium">{goal}</span>
							{record?.agentSessionPath && (
								<span className="shrink-0 rounded-full bg-[var(--primary)]/12 px-1.5 py-0.5 text-[10px] font-medium text-[var(--primary)]">
									{t("history.agentSession")}
								</span>
							)}
						</div>
						<div className="mt-0.5 text-[10px] text-[var(--muted-foreground)]">
							{record ? new Date(record.startedAt).toLocaleString() : t("feed.active")}
						</div>
					</div>
					<span
						className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
							!record
								? "bg-[var(--primary)]/12 text-[var(--primary)]"
								: record.status === "partial"
									? "bg-[#fbbf24]/10 text-[#fbbf24]"
									: record.status === "failed"
										? "bg-[#f87171]/10 text-[#f87171]"
										: "bg-[#34d399]/10 text-[#34d399]"
						}`}
					>
						{!record
							? t("capsule.executing")
							: record.status === "partial"
								? t("history.partial")
								: record.status === "failed"
									? t("status.failed")
									: t("history.done")}
					</span>
				</div>
				<div className="flex flex-col gap-2 border-t border-[var(--border)]/60 pt-2">
					{shown.map((entry) => (
						<FeedEntryRow key={entry.key} entry={entry} />
					))}
				</div>
				{hiddenCount > 0 && (
					<button
						type="button"
						onClick={(event) => {
							event.stopPropagation();
							toggle(id);
						}}
						className="self-start text-[11px] font-medium text-[var(--primary)]"
					>
						{isExpanded ? t("feed.collapse") : t("feed.expand", { count: hiddenCount })}
					</button>
				)}
				{record && (
					<div className="text-right text-[11px] text-[var(--muted-foreground)]">
						{record.agentSessionPath ? t("feed.viewConversation") : t("feed.viewDetail")}
					</div>
				)}
			</div>
		);
	};
	return (
		<div className="flex flex-col gap-2.5 px-3 py-3">
			<p className="px-1 text-[11px] text-[var(--muted-foreground)]">{t("feed.hint")}</p>
			{listening && (
				<div className="rounded-xl bg-[var(--card)] px-3.5 py-3">
					<div className="text-[10px] font-medium text-[var(--muted-foreground)]">{t("feed.liveVoice")}</div>
					<div className="mt-1 text-sm break-words">{partial || t("capsule.listening")}</div>
				</div>
			)}
			{active && renderCard(`active-${active.id}`, active.goal, activeEntries, null)}
			{records.map((record) => renderCard(record.id, record.goal, recordFeedEntries(record), record))}
		</div>
	);
}

function HistoryView({ records, onOpen }: { records: FarsightExecutionRecord[]; onOpen: (id: string) => void }): JSX.Element {
	const { t } = useFarsightTranslation();
	const [filter, setFilter] = useState<"all" | "today" | "7d" | "30d">("all");
	if (records.length === 0) {
		return <EmptyState icon="icon-[solar--history-linear]" title={t("history.empty")} hint={t("history.emptyHint")} />;
	}
	const now = Date.now();
	const startOfToday = new Date();
	startOfToday.setHours(0, 0, 0, 0);
	const todayMs = startOfToday.getTime();
	const filtered = records.filter((record) => {
		const started = new Date(record.startedAt).getTime();
		if (Number.isNaN(started)) return filter === "all";
		const diff = todayMs - started;
		if (filter === "today") return started >= todayMs;
		if (filter === "7d") return diff < 7 * 86_400_000;
		if (filter === "30d") return diff < 30 * 86_400_000;
		return true;
	});
	const groups = new Map<string, FarsightExecutionRecord[]>();
	for (const record of filtered) {
		const started = new Date(record.startedAt);
		const start = new Date(started);
		start.setHours(0, 0, 0, 0);
		const days = Math.max(0, Math.round((todayMs - start.getTime()) / 86_400_000));
		const key = days === 0 ? "today" : days === 1 ? "yesterday" : days < 7 ? "week" : "earlier";
		groups.set(key, [...(groups.get(key) ?? []), record]);
	}
	const groupOrder = ["today", "yesterday", "week", "earlier"];
	return (
		<div className="flex flex-col gap-3 px-3 py-3">
			<p className="px-1 text-[11px] text-[var(--muted-foreground)]">{t("history.hint")}</p>
			<SegmentedControl
				items={[
					{ key: "all", label: t("history.filter.all") },
					{ key: "today", label: t("history.filter.today") },
					{ key: "7d", label: t("history.filter.7d") },
					{ key: "30d", label: t("history.filter.30d") },
				]}
				value={filter}
				onChange={(key) => setFilter(key as "all" | "today" | "7d" | "30d")}
				className="rounded-full"
			/>
			{filtered.length === 0 ? (
				<EmptyState icon="icon-[solar--history-linear]" title={t("history.filterEmpty")} />
			) : null}
			{groupOrder.map((groupKey) => {
				const group = groups.get(groupKey);
				if (!group || group.length === 0) return null;
				return (
					<section key={groupKey} className="flex flex-col gap-2">
						<div className="flex items-center gap-2 px-1 pt-1">
							<span className="text-[11px] font-medium text-[var(--muted-foreground)]">
								{t(`history.group.${groupKey}`)}
							</span>
							<span className="h-px flex-1 bg-[var(--border)]" />
							<span className="text-[10px] text-[var(--muted-foreground)]">{group.length}</span>
						</div>
						{group.map((record) => {
							const failed = record.steps.filter((step) => step.status === "failed").length;
							const done = record.steps.filter((step) => step.status === "done").length;
							const started = new Date(record.startedAt);
							const timeLabel = Number.isNaN(started.getTime())
								? ""
								: started.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
							const artifacts = [
								...(record.agentSessionPath ? [t("history.artifactAgent")] : []),
								...record.steps
									.filter((step) => /^https?:\/\//i.test(step.target ?? ""))
									.map((step) => step.target ?? ""),
							];
							return (
								<button
									key={record.id}
									type="button"
									onClick={() => onOpen(record.id)}
									className="flex flex-col gap-1.5 rounded-xl bg-[var(--card)] px-3.5 py-3 text-left transition-colors hover:bg-[var(--accent)]/50"
								>
									<div className="flex items-center justify-between gap-2">
										<span className="text-xs text-[var(--muted-foreground)]">
											{timeLabel} · {formatDuration(record.durationMs)}
										</span>
										<span
											className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
												record.status === "partial"
													? "bg-[#fbbf24]/10 text-[#fbbf24]"
													: record.status === "failed"
														? "bg-[#f87171]/10 text-[#f87171]"
														: "bg-[#34d399]/10 text-[#34d399]"
											}`}
										>
											{record.status === "partial"
												? t("history.partial")
												: record.status === "failed"
													? t("status.failed")
													: t("history.done")}
										</span>
									</div>
									<div className="flex items-center gap-1.5">
										<span className="truncate text-sm">{record.goal}</span>
										{record.agentSessionPath && (
											<span className="shrink-0 rounded-full bg-[var(--primary)]/12 px-1.5 py-0.5 text-[10px] font-medium text-[var(--primary)]">
												{t("history.agentSession")}
											</span>
										)}
									</div>
									{record.agentReply && (
										<div className="line-clamp-2 break-words text-xs leading-relaxed text-[var(--muted-foreground)]">
											{record.agentReply}
										</div>
									)}
									{artifacts.length > 0 && (
										<div className="flex items-center gap-1.5 text-[11px] text-[var(--muted-foreground)]">
											<span className="shrink-0">{t("history.artifacts")}</span>
											<span className="truncate">{artifacts.join(" · ")}</span>
										</div>
									)}
									<div className="flex items-center gap-3 text-xs text-[var(--muted-foreground)]">
										<span>{t("history.steps", { n: record.steps.length })}</span>
										<span>{t("history.completed", { n: done })}</span>
										{failed > 0 && <span className="text-[#f87171]">{t("history.failedCount", { n: failed })}</span>}
									</div>
								</button>
							);
						})}
					</section>
				);
			})}
		</div>
	);
}

function RecordView({ record, onBack }: { record: FarsightExecutionRecord; onBack: () => void }): JSX.Element {
	const { t } = useFarsightTranslation();
	const modelEntries = (record.trace ?? []).filter((entry) => entry.kind === "model");
	const reply =
		record.agentReply ??
		(record.steps.length > 0
			? [
					`${t("companion.reply.completedSummary", { count: record.steps.length })}`,
					...record.steps.map((step, index) => {
						const target = step.target && step.target !== "-" && step.target !== "frontmost" ? ` → ${step.target}` : "";
						return `${index + 1}. ${step.text}${target}${step.note ? `（${step.note}）` : ""}`;
					}),
				].join("\n")
			: undefined);
	return (
		<div className="flex flex-col px-4 py-3">
			<button type="button" onClick={onBack} className="mb-3 flex items-center gap-1 text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]">
				<span className="icon-[solar--alt-arrow-left-linear] h-4 w-4" />
				{t("action.back")}
			</button>

			<div className="rounded-lg bg-[var(--card)] px-3.5 py-3">
				<div className="flex items-center justify-between">
					<span className="text-xs text-[var(--muted-foreground)]">
						{t("record.meta", { duration: formatDuration(record.durationMs), rounds: record.rounds })}
					</span>
					<span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${record.status === "partial" ? "bg-[#fbbf24]/10 text-[#fbbf24]" : record.status === "failed" ? "bg-[#f87171]/10 text-[#f87171]" : "bg-[#34d399]/10 text-[#34d399]"}`}>
						{record.status === "partial" ? t("history.partial") : record.status === "failed" ? t("status.failed") : t("history.done")}
					</span>
				</div>
				<div className="mt-1.5 text-sm">{record.goal}</div>
			</div>

			{record.agentSessionPath && (
				<section className="mt-4">
					<button
						type="button"
						onClick={() => getFarsightRuntime()?.openSessionRecord?.(record.agentSessionPath ?? "", record.goal)}
						className="flex w-full items-center justify-between gap-3 rounded-lg bg-[var(--primary)] px-3.5 py-3 text-left text-[var(--primary-foreground)]"
					>
						<span>
							<span className="block text-sm font-medium">{t("record.openConversation")}</span>
							<span className="mt-0.5 block text-[11px] opacity-80">{t("record.openConversationHint")}</span>
						</span>
						<span className="icon-[solar--alt-arrow-right-linear] h-4 w-4 shrink-0" />
					</button>
				</section>
			)}

			<section className="mt-4">
				<SectionTitle>{t("record.voiceCommand")}</SectionTitle>
				<div className="mt-1.5 flex items-center gap-2 rounded-lg bg-[var(--card)] px-3 py-2.5">
					<span className="icon-[solar--microphone-3-linear] h-4 w-4 shrink-0 text-[#fbbf24]" />
					<span className="text-sm">{record.goal}</span>
				</div>
			</section>

			{modelEntries.length > 0 && (
				<section className="mt-4">
					<SectionTitle>{t("record.agentThinking")}</SectionTitle>
					<div className="mt-1.5 flex flex-col gap-2">
						{modelEntries.map((entry) => (
							<div key={entry.id} className="rounded-lg bg-[var(--card)] px-3.5 py-3">
								<div className="flex items-center gap-2">
									<span className="h-5 w-5 rounded-full bg-[var(--primary)] text-center text-[11px] leading-5 text-[var(--primary-foreground)]">A</span>
									<span className="text-xs text-[var(--muted-foreground)]">
										{t("record.agent")}
										{entry.round ? ` · ${t("record.planRound", { n: entry.round })}` : ""}
									</span>
								</div>
								<div className="mt-2 font-mono text-[12px] leading-5 break-words whitespace-pre-wrap text-[var(--foreground)]/85 select-text">
									{entry.text || t("record.thinking")}
								</div>
							</div>
						))}
					</div>
				</section>
			)}

			<section className="mt-4">
				<SectionTitle>{t("record.execution")}</SectionTitle>
				<div className="mt-1.5 flex flex-col">
					{record.steps.map((step, i) => {
						const last = i === record.steps.length - 1;
						return (
							<div key={step.id ?? i} className="flex gap-3">
								<div className="flex w-4 flex-col items-center">
									<span className={`h-4 w-4 shrink-0 ${RECORD_OP_ICON[step.status]}`} />
									{!last && <span className="w-px flex-1 bg-[var(--border)]" />}
								</div>
								<div className={`min-w-0 flex-1 ${last ? "" : "pb-2.5"}`}>
									<span className="text-sm break-words">{step.text}</span>
									{step.target &&
										step.target !== "-" &&
										step.target !== "frontmost" &&
										step.target !== step.text && (
											<div className="mt-0.5 break-all text-[11px] text-[var(--muted-foreground)] select-text">
												{step.target}
											</div>
										)}
									{step.note && <div className="text-[11px] text-[var(--muted-foreground)]">{step.note}</div>}
								</div>
							</div>
						);
					})}
				</div>
			</section>

			{reply && (
				<section className="mt-4">
					<SectionTitle>{t("record.agentReply")}</SectionTitle>
					<div className="mt-1.5 rounded-lg bg-[var(--card)] px-3.5 py-3">
						<div className="flex items-center gap-2">
							<span className="h-5 w-5 rounded-full bg-[var(--primary)] text-center text-[11px] leading-5 text-[var(--primary-foreground)]">A</span>
							<span className="text-xs text-[var(--muted-foreground)]">{t("record.agent")}</span>
						</div>
						<p className="mt-2 text-sm leading-6 break-words whitespace-pre-wrap select-text">{reply}</p>
					</div>
				</section>
			)}
		</div>
	);
}

const VIEW_TABS = [
	{ key: "overview", label: "tabs.overview", icon: "icon-[solar--widget-2-linear]" },
	{ key: "operations", label: "tabs.operations", icon: "icon-[solar--list-linear]" },
	{ key: "feed", label: "tabs.feed", icon: "icon-[solar--chat-round-line-linear]" },
	{ key: "history", label: "tabs.history", icon: "icon-[solar--history-linear]" },
	{ key: "models", label: "tabs.models", icon: "icon-[solar--database-linear]" },
] as const;

export function FarsightActivityPanel(): JSX.Element {
	const { t } = useFarsightTranslation();
	const [view, setView] = useState<ViewId>("overview");
	const records = useHistoryRecords();
	const { active, events, listening, partial } = useActivitySnapshot();
	const [openRecordId, setOpenRecordId] = useState<string | null>(null);

	const openHistoryRecord = (id: string): void => {
		const target = records.find((record) => record.id === id);
		if (target?.agentSessionPath) {
			const opener = getFarsightRuntime()?.openSessionRecord;
			if (opener) {
				opener(target.agentSessionPath, target.goal);
				return;
			}
		}
		setOpenRecordId(id);
	};
	const openRecord = records.find((record) => record.id === openRecordId) ?? null;
	if (openRecord) {
		return <RecordView record={openRecord} onBack={() => setOpenRecordId(null)} />;
	}

	return (
		<div className="flex h-full flex-col bg-[var(--background)] text-[var(--foreground)]">
			<header className="flex shrink-0 items-center justify-between px-4 pt-3 pb-1">
				<div className="flex items-center gap-2">
					<span className="icon-[tabler--eye-spark] h-5 w-5 text-[var(--muted-foreground)]" />
					<span className="text-sm font-semibold">{t("tab.label")}</span>
					<span className="rounded-full bg-[var(--muted)] px-2 py-0.5 text-[11px] text-[var(--muted-foreground)]">
						{active ? t("panel.watching") : listening ? t("capsule.listening") : t("panel.idle")}
					</span>
				</div>
			</header>

			<div className="flex shrink-0 items-center overflow-x-auto px-4 pb-2 [scrollbar-width:none]">
				<SegmentedControl
					items={VIEW_TABS.map((tab) => ({ key: tab.key, label: t(tab.label), icon: tab.icon }))}
					value={view}
					onChange={(key) => setView(key as ViewId)}
					className="rounded-full"
				/>
			</div>

			<div className="flex min-h-0 flex-1 flex-col overflow-auto">
				{view === "overview" && <OverviewView active={active} listening={listening} partial={partial} />}
				{view === "operations" && <OperationsView active={active} />}
				{view === "feed" && (
					<FeedView
						records={records}
						active={active}
						events={events}
						listening={listening}
						partial={partial}
						onOpen={openHistoryRecord}
					/>
				)}
				{view === "history" && <HistoryView records={records} onOpen={openHistoryRecord} />}
				{view === "models" && <ModelLibraryView />}
			</div>
		</div>
	);
}
