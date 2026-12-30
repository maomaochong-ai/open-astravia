import { useTranslation } from "@astravia-org/plugin-sdk";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { JSX } from "react";
import { getFarsightActivityStore } from "./activity-store";
import { ModelLibraryEntry, ModelLibraryView } from "./model-library-view";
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

function SegmentedTabs({
	items,
	active,
	onChange,
}: {
	items: readonly { key: string; label: string; icon: string }[];
	active: string;
	onChange: (key: string) => void;
}): JSX.Element {
	return (
		<div className="inline-flex items-center rounded-full bg-[var(--foreground)]/[0.06] p-0.5">
			{items.map((item) => {
				const isActive = active === item.key;
				return (
					<button
						key={item.key}
						type="button"
						onClick={() => onChange(item.key)}
						aria-pressed={isActive}
						className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium whitespace-nowrap transition-colors ${
							isActive ? "bg-[var(--foreground)]/[0.1] text-[var(--foreground)]" : "text-[var(--foreground)] hover:bg-[var(--foreground)]/[0.07]"
						}`}
					>
						<span className={`${item.icon} h-4 w-4`} />
						{item.label}
					</button>
				);
			})}
		</div>
	);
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

const EMPTY_ACTIVITY_STATE: { active: ActiveExecution | null; events: readonly FarsightActivityEvent[] } = {
	active: null,
	events: [],
};

function useActivitySnapshot(): { active: ActiveExecution | null; events: readonly FarsightActivityEvent[] } {
	const store = getFarsightActivityStore();
	const snapshot = useSyncExternalStore(
		(listener) => (store ? store.subscribe(listener) : () => undefined),
		() => store?.getState() ?? EMPTY_ACTIVITY_STATE,
		() => EMPTY_ACTIVITY_STATE,
	);
	return snapshot;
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
		void repository
			.list()
			.then((result) => {
				if (!cancelled) setRecords(result);
			})
			.catch(() => {
				if (!cancelled) setRecords([]);
			});
		return () => {
			cancelled = true;
		};
	}, []);
	return records;
}

function StepRow({ step, interactive }: { step: OperationStep; interactive: boolean }): JSX.Element {
	const { t } = useTranslation();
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
							onClick={() => void companion?.resolveConfirm(step.id ?? "", true)}
							className="h-6 rounded-full bg-[var(--primary)] px-2.5 text-[11px] font-medium text-[var(--primary-foreground)]"
						>
							{t("action.confirm")}
						</button>
						<button
							type="button"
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
							onClick={() => void companion?.retryStep(step.id ?? "")}
							className="inline-flex h-6 items-center gap-1 rounded-full bg-[var(--foreground)]/[0.07] px-2.5 text-[11px]"
						>
							<span className="icon-[solar--refresh-circle-linear] h-3.5 w-3.5" />
							{t("action.retry")}
						</button>
						<button
							type="button"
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
	onOpenModels,
}: {
	active: ActiveExecution | null;
	onOpenModels: () => void;
}): JSX.Element {
	const { t } = useTranslation();
	const prefs = readFarsightPrefs();
	const runtime = getFarsightRuntime();
	const [permissions, setPermissions] = useState<{
		microphone: boolean;
		accessibility: boolean;
		screenRecording: boolean;
	} | null>(null);
	useEffect(() => {
		let cancelled = false;
		void runtime?.companion.getPermissionStatus().then((status) => {
			if (!cancelled && status) {
				setPermissions({
					microphone: status.microphone,
					accessibility: status.accessibility,
					screenRecording: status.screenRecording,
				});
			}
		});
		return () => {
			cancelled = true;
		};
	}, [runtime]);
	const statusCards = (
		<div className="grid grid-cols-2 gap-2">
			<div className="rounded-lg bg-[var(--card)] px-3 py-2">
				<div className="text-[11px] text-[var(--muted-foreground)]">{t("overview.controlMode")}</div>
				<div className="mt-0.5 text-[13px]">{t(`capsule.mode.${prefs.mode === "dry-run" ? "dryRun" : prefs.mode}`)}</div>
			</div>
			<div className="rounded-lg bg-[var(--card)] px-3 py-2">
				<div className="text-[11px] text-[var(--muted-foreground)]">{t("overview.engine")}</div>
				<div className="mt-0.5 text-[13px]">{t(`capsule.engine.${prefs.sttEngine}`)}</div>
			</div>
			<div className="rounded-lg bg-[var(--card)] px-3 py-2">
				<div className="text-[11px] text-[var(--muted-foreground)]">{t("overview.vision")}</div>
				<div className="mt-0.5 truncate text-[13px]">
					{prefs.visionModel.startsWith("builtin-local") ? t("overview.vision.local") : prefs.visionModel}
				</div>
			</div>
			<div className="rounded-lg bg-[var(--card)] px-3 py-2">
				<div className="text-[11px] text-[var(--muted-foreground)]">{t("overview.controlStatus")}</div>
				<div className="mt-0.5 text-[13px]">
					{t(prefs.screenControl ? "overview.controlOn" : "overview.controlOff")}
				</div>
			</div>
		</div>
	);
	const permissionCard = (
		<div className="rounded-lg bg-[var(--card)] px-3 py-2.5">
			<div className="text-[11px] text-[var(--muted-foreground)]">{t("overview.permissions")}</div>
			<div className="mt-1.5 flex flex-wrap gap-1.5">
				{[
					{ label: t("perm.mic"), kind: "mic" as const, granted: permissions?.microphone ?? true },
					{ label: t("perm.accessibility"), kind: "accessibility" as const, granted: permissions?.accessibility ?? false },
					{ label: t("perm.screen"), kind: "screen" as const, granted: permissions?.screenRecording ?? false },
				].map((item) => (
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
		</div>
	);
	if (!active) {
		return (
			<div className="flex flex-1 flex-col">
				<EmptyState icon="icon-[solar--eye-linear]" title={t("overview.empty")} hint={t("overview.emptyHint")} />
				<div className="flex flex-col gap-2 px-3 pb-3">
					{statusCards}
					{permissionCard}
					<ModelLibraryEntry onOpen={onOpenModels} />
				</div>
			</div>
		);
	}
	const done = active.steps.filter((step) => step.status === "done").length;
	const confirm = active.steps.filter((step) => step.status === "confirm").length;
	const failed = active.steps.filter((step) => step.status === "failed").length;
	return (
		<div className="flex flex-col gap-3 px-3 py-3">
			<div className="rounded-xl bg-[var(--card)] px-3.5 py-3">
				<div className="text-[11px] text-[var(--muted-foreground)]">{t("overview.goalDecomposition")}</div>
				<div className="mt-1 text-sm font-medium">{active.goal}</div>
				<div className="mt-2.5 grid grid-cols-4 gap-2">
					{[
						[t("stat.executed"), done],
						[t("stat.pending"), confirm],
						[t("stat.failed"), failed],
						[t("stat.round"), active.round],
					].map(([label, value]) => (
						<div key={String(label)} className="rounded-lg bg-[var(--background)] px-2 py-1.5">
							<div className="text-[11px] text-[var(--muted-foreground)]">{label}</div>
							<div className="text-base font-semibold">{value}</div>
						</div>
					))}
				</div>
			</div>
			{statusCards}
			{permissionCard}
			<ModelLibraryEntry onOpen={onOpenModels} />
			<div>
				<SectionTitle>{t("overview.execution")}</SectionTitle>
				<div className="mt-1.5 flex flex-col gap-1.5">
					{active.steps.length === 0 ? (
						<p className="text-xs text-[var(--muted-foreground)]">{t("operations.empty")}</p>
					) : (
						active.steps.map((step, index) => <StepRow key={step.id ?? index} step={step} interactive />)
					)}
				</div>
			</div>
		</div>
	);
}

function OperationsView({ active }: { active: ActiveExecution | null }): JSX.Element {
	const { t } = useTranslation();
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

function FeedView({ events }: { events: readonly FarsightActivityEvent[] }): JSX.Element {
	const { t } = useTranslation();
	if (events.length === 0) {
		return <EmptyState icon="icon-[solar--chat-round-line-linear]" title={t("feed.empty")} />;
	}
	return (
		<div className="flex flex-col px-3 py-3">
			{[...events].reverse().map((event, index) => {
				const last = index === events.length - 1;
				const label =
					event.type === "transcript"
						? t(`feed.transcriptSource.${event.source}`)
						: event.type === "command"
							? t(`feed.via.${event.via}`)
							: event.type === "safety"
								? t(event.decision === "confirmed" ? "feed.confirmed" : "feed.skipped")
								: t("feed.serviceEvent");
				return (
					<div key={event.id} className="flex gap-2.5">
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

function HistoryView({ records, onOpen }: { records: FarsightExecutionRecord[]; onOpen: (id: string) => void }): JSX.Element {
	const { t } = useTranslation();
	if (records.length === 0) {
		return <EmptyState icon="icon-[solar--history-linear]" title={t("history.empty")} hint={t("history.emptyHint")} />;
	}
	return (
		<div className="flex flex-col gap-2 px-3 py-3">
			<p className="px-1 text-[11px] text-[var(--muted-foreground)]">{t("history.hint")}</p>
			{records.map((record) => {
				const failed = record.steps.filter((step) => step.status === "failed").length;
				const done = record.steps.filter((step) => step.status === "done").length;
				return (
					<button
						key={record.id}
						type="button"
						onClick={() => onOpen(record.id)}
						className="flex flex-col gap-1.5 rounded-lg bg-[var(--card)] px-3.5 py-3 text-left transition-colors hover:bg-[var(--accent)]/50"
					>
						<div className="flex items-center justify-between">
							<span className="text-xs text-[var(--muted-foreground)]">{formatDuration(record.durationMs)}</span>
							<span
								className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
									record.status === "partial" ? "bg-[#fbbf24]/10 text-[#fbbf24]" : record.status === "failed" ? "bg-[#f87171]/10 text-[#f87171]" : "bg-[#34d399]/10 text-[#34d399]"
								}`}
							>
								{record.status === "partial" ? t("history.partial") : record.status === "failed" ? t("status.failed") : t("history.done")}
							</span>
						</div>
						<div className="truncate text-sm">{record.goal}</div>
						<div className="flex items-center gap-3 text-xs text-[var(--muted-foreground)]">
							<span>{t("history.steps", { n: record.steps.length })}</span>
							<span>{t("history.completed", { n: done })}</span>
							{failed > 0 && <span className="text-[#f87171]">{t("history.failedCount", { n: failed })}</span>}
						</div>
					</button>
				);
			})}
		</div>
	);
}

function RecordView({ record, onBack }: { record: FarsightExecutionRecord; onBack: () => void }): JSX.Element {
	const { t } = useTranslation();
	return (
		<div className="flex flex-col px-4 py-3">
			<button type="button" onClick={onBack} className="mb-3 flex items-center gap-1 text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]">
				<span className="icon-[solar--alt-arrow-left-linear] h-4 w-4" />
				{t("record.title")}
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

			<section className="mt-4">
				<SectionTitle>{t("record.voiceCommand")}</SectionTitle>
				<div className="mt-1.5 flex items-center gap-2 rounded-lg bg-[var(--card)] px-3 py-2.5">
					<span className="icon-[solar--microphone-3-linear] h-4 w-4 shrink-0 text-[#fbbf24]" />
					<span className="text-sm">{record.goal}</span>
				</div>
			</section>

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
									<span className="text-sm">{step.text}</span>
									{step.note && <div className="text-[11px] text-[var(--muted-foreground)]">{step.note}</div>}
								</div>
							</div>
						);
					})}
				</div>
			</section>

			{record.agentReply && (
				<section className="mt-4">
					<SectionTitle>{t("record.agentReply")}</SectionTitle>
					<div className="mt-1.5 rounded-lg bg-[var(--card)] px-3.5 py-3">
						<div className="flex items-center gap-2">
							<span className="h-5 w-5 rounded-full bg-[var(--primary)] text-center text-[11px] leading-5 text-[var(--primary-foreground)]">A</span>
							<span className="text-xs text-[var(--muted-foreground)]">Agent</span>
						</div>
						<p className="mt-2 text-sm leading-6 whitespace-pre-wrap">{record.agentReply}</p>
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
	const { t } = useTranslation();
	const [view, setView] = useState<ViewId>("overview");
	const records = useHistoryRecords();
	const { active, events } = useActivitySnapshot();
	const [openRecordId, setOpenRecordId] = useState<string | null>(null);

	const openRecord = records.find((record) => record.id === openRecordId) ?? null;
	const openModels = (): void => setView("models");
	if (openRecord) {
		return <RecordView record={openRecord} onBack={() => setOpenRecordId(null)} />;
	}

	return (
		<div className="flex h-full flex-col bg-[var(--background)] text-[var(--foreground)]">
			<header className="flex shrink-0 items-center justify-between px-4 pt-3 pb-1">
				<div className="flex items-center gap-2">
					<span className="icon-[solar--eye-linear] h-5 w-5 text-[var(--muted-foreground)]" />
					<span className="text-sm font-semibold">{t("tab.label")}</span>
					<span className="rounded-full bg-[var(--muted)] px-2 py-0.5 text-[11px] text-[var(--muted-foreground)]">
						{active ? t("panel.watching") : t("panel.idle")}
					</span>
				</div>
			</header>

			<div className="flex shrink-0 items-center overflow-x-auto px-4 pb-2 [scrollbar-width:none]">
				<SegmentedTabs
					items={VIEW_TABS.map((tab) => ({ key: tab.key, label: t(tab.label), icon: tab.icon }))}
					active={view}
					onChange={(key) => setView(key as ViewId)}
				/>
			</div>

			<div className="flex min-h-0 flex-1 flex-col overflow-auto">
				{view === "overview" && <OverviewView active={active} onOpenModels={openModels} />}
				{view === "operations" && <OperationsView active={active} />}
				{view === "feed" && <FeedView events={events} />}
				{view === "history" && <HistoryView records={records} onOpen={setOpenRecordId} />}
				{view === "models" && <ModelLibraryView />}
			</div>
		</div>
	);
}
