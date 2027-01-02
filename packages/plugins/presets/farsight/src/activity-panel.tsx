import { Markdown } from "@astravia-org/theme-ui/plugin-ui";
import { ButtonGroup, ButtonGroupItem } from "@astravia-org/ui";
import { useFarsightTranslation } from "./i18n";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { JSX } from "react";
import type { FarsightHostReplyStream } from "./activity-store";
import { getFarsightActivityStore, subscribeFarsightActivityStore } from "./activity-store";
import { FarsightListeningView } from "./listening-view";
import { ModelLibraryView } from "./model-library-view";
import type {
	ActiveExecution,
	FarsightActivityEvent,
	FarsightExecutionRecord,
	FarsightMode,
	OperationStatus,
	OperationStep,
} from "./model";
import { readFarsightPrefs, subscribeFarsightPrefs } from "./preferences";
import { getFarsightRepository } from "./repository";
import { getFarsightRuntime } from "./runtime";

type ViewId = "overview" | "listen" | "board" | "landings";

export const FARSIGHT_ACTIVITY_VIEW_STORAGE_KEY = "astravia.farsight.activity-view";
const VIEW_IDS: readonly ViewId[] = ["overview", "listen", "board", "landings"];

function isViewId(value: string | null): value is ViewId {
	return value !== null && (VIEW_IDS as readonly string[]).includes(value);
}

function readStoredView(): ViewId {
	try {
		const stored = window.localStorage.getItem(FARSIGHT_ACTIVITY_VIEW_STORAGE_KEY);
		if (stored === "feed" || stored === "operations") return "board";
		if (stored === "history") return "landings";
		return isViewId(stored) ? stored : "overview";
	} catch {
		return "overview";
	}
}

function storeView(view: ViewId): void {
	try {
		window.localStorage.setItem(FARSIGHT_ACTIVITY_VIEW_STORAGE_KEY, view);
	} catch {
		// 受限环境忽略存储失败，当前会话内仍保留 state。
	}
}

const RECORD_OP_ICON: Record<OperationStatus, string> = {
	pending: "icon-[solar--clock-circle-linear] text-[var(--muted-foreground)]",
	done: "icon-[solar--check-circle-linear] text-[#34d399]",
	confirm: "icon-[solar--danger-circle-linear] text-[#fbbf24]",
	running: "icon-[solar--restart-linear] text-[#2dd4bf]",
	failed: "icon-[solar--close-circle-linear] text-[#f87171]",
};

const FARSIGHT_TEXT = "color-mix(in oklab, #f5b82e 78%, var(--foreground))";

function FarsightMark({ size = "sm", className = "" }: { size?: "sm" | "md" | "hero"; className?: string }): JSX.Element {
	const box = size === "hero" ? "h-11 w-11 rounded-xl" : size === "md" ? "h-8 w-8 rounded-lg" : "h-6 w-6 rounded-lg";
	const icon = size === "hero" ? "h-6 w-6" : size === "md" ? "h-4 w-4" : "h-3.5 w-3.5";
	const tone = size === "hero" ? "bg-black/10 text-[#1b1720]" : "bg-[#f5b82e]/15 text-[#f5b82e]";
	return (
		<span className={`flex shrink-0 items-center justify-center ${box} ${tone} ${className}`}>
			<span className={`icon-[tabler--eye-spark] ${icon}`} />
		</span>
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

const EMPTY_ACTIVITY_STATE: {
	active: ActiveExecution | null;
	events: readonly FarsightActivityEvent[];
	hostStreams: readonly FarsightHostReplyStream[];
	listening: boolean;
	partial: string;
	conversationId: string | null;
	levels: readonly number[];
} = {
	active: null,
	events: [],
	hostStreams: [],
	listening: false,
	partial: "",
	conversationId: null,
	levels: [],
};

function useActivitySnapshot(): {
	active: ActiveExecution | null;
	events: readonly FarsightActivityEvent[];
	hostStreams: readonly FarsightHostReplyStream[];
	listening: boolean;
	partial: string;
	conversationId: string | null;
	levels: readonly number[];
} {
	return useSyncExternalStore(
		subscribeFarsightActivityStore,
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
		// 执行完成落盘（repository.subscribe）和活动执行开始/结束刷新历史；步骤流式更新不重复读盘，
		// 否则概览会随每步 store 通知反复 setState 造成闪烁。
		const unsubscribeRepository = repository.subscribe?.(load);
		let store = getFarsightActivityStore();
		let lastActiveKey = "";
		const onStoreChange = (): void => {
			const active = store?.getState().active ?? null;
			const nextKey = active ? `active:${active.id}` : "idle";
			if (nextKey === lastActiveKey) return;
			lastActiveKey = nextKey;
			load();
		};
		let unsubscribeStore = store?.subscribe(onStoreChange);
		const storeTimer = window.setInterval(() => {
			const next = getFarsightActivityStore();
			if (next === store) return;
			unsubscribeStore?.();
			store = next;
			lastActiveKey = "";
			unsubscribeStore = store?.subscribe(onStoreChange);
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

function statusLabel(
	t: (key: string, params?: Record<string, string | number>) => string,
	status: "running" | "done" | "partial" | "failed",
): string {
	if (status === "running") return t("capsule.executing");
	if (status === "partial") return t("history.partial");
	if (status === "failed") return t("status.failed");
	return t("history.done");
}

function Caption({ children }: { children: string }): JSX.Element {
	return <h3 className="mb-2 text-[12px] leading-4 text-[var(--muted-foreground)]">{children}</h3>;
}

function actionTag(step: OperationStep): string {
	const kind = step.kind?.trim();
	if (!kind) return "@step";
	const map: Record<string, string> = {
		launchApp: "@launch",
		open_os: "@launch",
		click: "@click",
		el_click: "@click",
		double: "@double",
		key: "@key",
		type: "@type",
		el_type: "@type",
		scroll: "@scroll",
		drag: "@drag",
		wait: "@wait",
		plan: "@plan",
		observe: "@observe",
		file: "@markdown",
		agent: "@agent",
		browser: "@browser",
		builtin_open: "@browser",
		browser_open: "@browser",
		browser_click: "@browser",
		builtin_click: "@browser",
		browser_fill: "@browser",
		builtin_fill: "@browser",
		browser_type: "@browser",
		builtin_type: "@browser",
		browser_press: "@browser",
		builtin_press: "@browser",
		browser_scroll: "@browser",
		builtin_scroll: "@browser",
		browser_back: "@browser",
		builtin_back: "@browser",
		browser_reload: "@browser",
		builtin_reload: "@browser",
		agent_stop: "@agent",
		agent_send: "@agent",
		agent_restart: "@agent",
		agent_task: "@agent",
	};
	return map[kind] ?? `@${kind.replace(/[^a-zA-Z0-9_]/g, "").slice(0, 12) || "step"}`;
}

type LandingFilter = "all" | "today" | "7d" | "30d";

function landingFileNames(record: FarsightExecutionRecord): string[] {
	return record.steps
		.filter((step) => step.kind === "file" && step.status === "done" && step.target?.trim())
		.map((step) => step.target ?? "");
}

function isLandingRecord(record: FarsightExecutionRecord): boolean {
	return landingFileNames(record).length > 0 || Boolean(record.agentSessionPath?.trim());
}

function filterLandingRecords(
	records: readonly FarsightExecutionRecord[],
	filter: LandingFilter,
	now = Date.now(),
): FarsightExecutionRecord[] {
	if (filter === "all") return [...records];
	const todayStart = new Date(now);
	todayStart.setHours(0, 0, 0, 0);
	const todayEnd = todayStart.getTime() + 86_400_000;
	const start = todayStart.getTime();
	const lower = filter === "today" ? start : filter === "7d" ? start - 6 * 86_400_000 : start - 29 * 86_400_000;
	return records.filter((record) => {
		const started = new Date(record.startedAt).getTime();
		return !Number.isNaN(started) && started >= lower && started < todayEnd;
	});
}

function StepsMini({ steps }: { steps: readonly OperationStep[]; compact?: boolean }): JSX.Element {
	const { t } = useFarsightTranslation();
	if (steps.length === 0) return <div className="text-[12px] text-[var(--muted-foreground)]">{t("operations.empty")}</div>;
	return (
		<ul className="-mx-2 flex flex-col">
			{steps.map((step, index) => {
				const detail = [displayStepTarget(t, step.target, step.text), step.note ?? ""].filter(Boolean).join(" · ");
				return (
					<li key={step.id ?? index} className="flex min-w-0 items-start gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-foreground/[0.05]">
						<span className={`${RECORD_OP_ICON[step.status]} mt-0.5 h-4 w-4 shrink-0`} />
						<div className="min-w-0 flex-1">
							<div className="text-[13px] leading-5 break-words text-foreground">{step.text}</div>
							{detail && <div className="truncate text-[12px] leading-4 text-muted-foreground">{detail}</div>}
						</div>
						<span className="shrink-0 font-mono text-[12px] leading-5 text-muted-foreground">{actionTag(step)}</span>
					</li>
				);
			})}
		</ul>
	);
}

function OverviewView({
	active,
	latestRecord,
	liveStream,
}: {
	active: ActiveExecution | null;
	latestRecord: FarsightExecutionRecord | null;
	liveStream?: FarsightHostReplyStream;
}): JSX.Element {
	const { t } = useFarsightTranslation();
	const prefs = readFarsightPrefs();
	const [permissions, setPermissions] = useState<{
		microphone: boolean;
		accessibility: boolean;
		screenRecording: boolean;
	} | null>(null);
	const [permissionsChecked, setPermissionsChecked] = useState(false);
	useEffect(() => {
		let cancelled = false;
		const commit = (next: { microphone: boolean; accessibility: boolean; screenRecording: boolean }): void => {
			setPermissions((previous) => {
				if (
					previous &&
					previous.microphone === next.microphone &&
					previous.accessibility === next.accessibility &&
					previous.screenRecording === next.screenRecording
				) {
					return previous;
				}
				return next;
			});
			setPermissionsChecked(true);
		};
		const refresh = (): void => {
			const companion = getFarsightRuntime()?.companion;
			if (!companion) return;
			void Promise.resolve()
				.then(() => companion.getPermissionStatus())
				.then((status) => {
					if (cancelled) return;
					if (!status) {
						commit({ microphone: false, accessibility: false, screenRecording: false });
						return;
					}
					commit({
						microphone: status.microphone,
						accessibility: status.accessibility,
						screenRecording: status.screenRecording,
					});
				})
				.catch(() => {
					if (cancelled) return;
					// 首次探测失败也要给出明确状态；已有有效快照时保持上一份，避免瞬时失败造成闪烁。
					setPermissions((previous) =>
						previous ?? { microphone: false, accessibility: false, screenRecording: false },
					);
					setPermissionsChecked(true);
				});
		};
		refresh();
		// 权限状态变化很慢，降低轮询频率并在窗口不可见时跳过，回到前台时立即刷新。
		const timer = window.setInterval(() => {
			if (document.hidden) return;
			refresh();
		}, 15_000);
		const onVisibilityChange = (): void => {
			if (!document.hidden) refresh();
		};
		window.addEventListener("focus", refresh);
		document.addEventListener("visibilitychange", onVisibilityChange);
		return () => {
			cancelled = true;
			window.clearInterval(timer);
			window.removeEventListener("focus", refresh);
			document.removeEventListener("visibilitychange", onVisibilityChange);
		};
	}, []);
	const permissionItems = [
		{ label: t("perm.mic"), granted: permissions?.microphone ?? false },
		...(prefs.controlTarget === "frontmost" && prefs.screenControl
			? [
					{ label: t("perm.accessibility"), granted: permissions?.accessibility ?? false },
					{ label: t("perm.screen"), granted: permissions?.screenRecording ?? false },
				]
			: []),
	];
	const missingPermissions = permissionItems.filter((item) => !item.granted);
	const goal = active?.goal ?? latestRecord?.goal ?? "";
	const steps = active?.steps ?? latestRecord?.steps ?? [];
	const total = steps.length;
	const done = steps.filter((step) => step.status === "done").length;
	const trace = active?.trace ?? latestRecord?.trace ?? [];
	const liveModelText =
		[...trace].reverse().find((entry) => entry.kind === "model" && entry.text.trim().length > 0)?.text ?? "";
	const streamText = liveStream?.text ?? "";
	const liveReply = streamText.trim() ? streamText : (active?.agentReply ?? "");
	const waitingHost = liveStream?.status === "streaming" && !streamText.trim();
	return (
		<div className="flex flex-col gap-6 px-[18px] py-4">
			{goal ? (
				<section data-farsight-goal-card className="flex min-h-[84px] shrink-0 flex-col justify-center gap-1.5 py-1">
					<span className="sr-only">{t("panel.goal", { goal })}</span>
					<div className="flex items-start justify-between gap-3">
						<div className="min-w-0">
							<h3 className="text-[12px] leading-4 font-medium text-muted-foreground">
								{t("overview.goalLabel")}
							</h3>
							<p
								data-farsight-goal
								className="mt-1.5 line-clamp-2 overflow-hidden text-[19px] leading-[1.35] font-semibold tracking-[-0.01em] break-words text-foreground"
								title={goal}
							>
								{goal}
							</p>
						</div>
						<span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-foreground/[0.04] text-muted-foreground">
							<span className="icon-[tabler--eye-spark] h-4 w-4" />
						</span>
					</div>
				</section>
			) : (
				<section data-farsight-goal-card>
					<Caption>{t("overview.goalLabel")}</Caption>
					<p className="text-[15px] leading-[1.5] font-semibold text-foreground">{t("overview.empty")}</p>
					<p className="mt-1 max-w-[320px] text-[13px] leading-5 text-muted-foreground">{t("overview.emptyHint")}</p>
				</section>
			)}

			{permissionsChecked && missingPermissions.length > 0 ? (
				<section>
					<Caption>{t("overview.permissions")}</Caption>
					<div className="flex flex-wrap gap-x-3 gap-y-1">
						{permissionItems.map((item) => (
							<span
								key={item.label}
								className={`inline-flex items-center gap-1 text-[13px] ${
									item.granted ? "text-[#34d399]" : "text-[#fbbf24]"
								}`}
							>
								<span className={`${item.granted ? "icon-[solar--check-circle-bold]" : "icon-[solar--shield-warning-bold]"} h-4 w-4`} />
								{item.label} · {t(item.granted ? "perm.granted" : "perm.needed")}
							</span>
						))}
					</div>
				</section>
			) : null}

			{(active || liveStream) && liveReply ? (
				<section data-farsight-streaming-reply={liveStream?.recordId}>
					<Caption>{t("feed.entry.reply")}</Caption>
					<div className="line-clamp-6">
						<Markdown text={liveReply} className="farsight-markdown text-foreground" />
					</div>
				</section>
			) : waitingHost ? (
				<section data-farsight-streaming-reply={liveStream?.recordId}>
					<Caption>{t("feed.entry.reply")}</Caption>
					<div className="text-[12px] text-muted-foreground">{t("record.waitingHost")}</div>
				</section>
			) : liveModelText && (active || !latestRecord?.agentReply?.trim()) ? (
				<section>
					<Caption>{t("overview.agentThinking")}</Caption>
					<div className="line-clamp-4">
						<Markdown
							text={liveModelText}
							className="farsight-markdown farsight-markdown--secondary text-muted-foreground"
						/>
					</div>
				</section>
			) : null}

			{!active && !liveStream && latestRecord?.agentReply?.trim() ? (
				<section data-farsight-latest-reply>
					<Caption>{t("feed.entry.reply")}</Caption>
					<div className="line-clamp-4">
						<Markdown text={latestRecord.agentReply} className="farsight-markdown text-foreground" />
					</div>
				</section>
			) : null}

			{total > 0 && (
				<section>
					<div className="flex items-baseline justify-between gap-3">
						<Caption>{t("overview.goalDecomposition")}</Caption>
						<span className="text-[13px] text-muted-foreground tabular-nums">
							<b className="font-semibold text-foreground">{done}</b> / {total}
						</span>
					</div>
					<StepsMini steps={steps.slice(0, 10)} />
					{steps.length > 10 && (
						<div className="px-2 text-[12px] text-muted-foreground">+{steps.length - 10}</div>
					)}
				</section>
			)}
		</div>
	);
}

function formatClock(value: number | string | undefined): string {
	if (value === undefined) return "";
	const date = typeof value === "number" ? new Date(value) : new Date(value);
	return Number.isNaN(date.getTime()) ? "" : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function FilterBar({
	filter,
	onChange,
	label,
	count,
}: {
	filter: LandingFilter;
	onChange: (filter: LandingFilter) => void;
	label: string;
	count: number;
}): JSX.Element {
	const { t } = useFarsightTranslation();
	return (
		<div className="flex items-center gap-3">
			<ButtonGroup variant="flat" className="shrink-0" role="tablist" aria-label={label}>
				{(
					[
						{ key: "all", label: t("history.filter.all") },
						{ key: "today", label: t("history.filter.today") },
						{ key: "7d", label: t("history.filter.7d") },
						{ key: "30d", label: t("history.filter.30d") },
					] as const
				).map((item) => (
					<ButtonGroupItem
						key={item.key}
						label={item.label}
						active={filter === item.key}
						aria-pressed={filter === item.key}
						onClick={() => onChange(item.key)}
					/>
				))}
			</ButtonGroup>
			<span className="ml-auto shrink-0 text-[12px] tabular-nums text-muted-foreground">{count}</span>
		</div>
	);
}

function groupRecordsByDay(
	records: readonly FarsightExecutionRecord[],
): Array<{ key: string; records: FarsightExecutionRecord[] }> {
	const groups = new Map<string, FarsightExecutionRecord[]>();
	const todayStart = new Date();
	todayStart.setHours(0, 0, 0, 0);
	const todayMs = todayStart.getTime();
	for (const record of records) {
		const started = new Date(record.startedAt);
		const start = new Date(started);
		start.setHours(0, 0, 0, 0);
		const days = Math.max(0, Math.round((todayMs - start.getTime()) / 86_400_000));
		const key = days === 0 ? "today" : days === 1 ? "yesterday" : days < 7 ? "week" : "earlier";
		groups.set(key, [...(groups.get(key) ?? []), record]);
	}
	return ["today", "yesterday", "week", "earlier"]
		.map((key) => ({ key, records: groups.get(key) ?? [] }))
		.filter((group) => group.records.length > 0);
}

function BoardView({
	records,
	active,
	events,
	streams,
	onOpenRecord,
}: {
	records: FarsightExecutionRecord[];
	active: ActiveExecution | null;
	events: readonly FarsightActivityEvent[];
	streams: readonly FarsightHostReplyStream[];
	onOpenRecord: (id: string) => void;
}): JSX.Element {
	const { t } = useFarsightTranslation();
	const [filter, setFilter] = useState<LandingFilter>("all");
	const activeStream = active?.recordId
		? streams.find((stream) => stream.recordId === active.recordId)
		: undefined;
	const activeReply = activeStream?.text.trim() ? activeStream.text : (active?.agentReply ?? "");
	const pendingStreams = streams.filter((stream) => stream.recordId !== active?.recordId);
	const serviceEvents = useMemo(
		() => events.filter((event) => event.type === "service").slice(-5),
		[events],
	);
	const auditRecord = useMemo(
		() => records.find((record) => (record.events?.length ?? 0) > 0) ?? null,
		[records],
	);
	const historyEvents = useMemo(() => {
		const seen = new Set(serviceEvents.map((event) => event.id));
		const list: FarsightActivityEvent[] = [];
		for (const event of auditRecord?.events ?? []) {
			if (seen.has(event.id)) continue;
			seen.add(event.id);
			list.push(event);
		}
		return list;
	}, [auditRecord, serviceEvents]);
	if (!active && records.length === 0 && serviceEvents.length === 0) {
		return <EmptyState icon="icon-[solar--chat-round-line-linear]" title={t("feed.empty")} />;
	}
	const filtered = filterLandingRecords(records, filter);
	const groups = groupRecordsByDay(filtered);
	const liveSteps = active?.steps ?? [];
	const liveStatus = active ? "running" : "done";
	return (
		<div className="flex flex-col gap-4 px-[18px] py-4" data-farsight-board-thread>
			{active ? (
				<section
					data-farsight-live-execution
					className="flex flex-col gap-2 rounded-xl bg-foreground/[0.03] px-3 py-3"
				>
					<div className="flex items-center gap-2">
						<FarsightMark />
						<span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-foreground">
							{active.goal}
						</span>
						<span className="shrink-0 text-[12px] font-medium text-[#2dd4bf]">
							{statusLabel(t, liveStatus)}
						</span>
					</div>
					{liveSteps.length > 0 ? <StepsMini steps={liveSteps.slice(0, 6)} /> : null}
					{liveSteps.some((step) => step.status === "confirm") ? (
						<div className="flex flex-col gap-1.5">
							{liveSteps
								.filter((step) => step.status === "confirm" && step.id)
								.map((step) => (
									<div
										key={step.id}
										data-farsight-confirm={step.id}
										className="flex items-center gap-2 rounded-lg bg-[#fbbf24]/10 px-2.5 py-2 text-[12px]"
									>
										<span className="min-w-0 flex-1 break-words text-foreground">{step.text}</span>
										<button
											type="button"
											data-farsight-confirm-accept={step.id}
											onClick={() => {
												if (step.id) void getFarsightRuntime()?.companion.resolveConfirm(step.id, true);
											}}
											className="shrink-0 rounded-md bg-[var(--primary)] px-2 py-1 text-[11px] font-medium text-[var(--primary-foreground)] outline-none transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring"
										>
											{t("action.confirm")}
										</button>
										<button
											type="button"
											data-farsight-confirm-skip={step.id}
											onClick={() => {
												if (step.id) void getFarsightRuntime()?.companion.resolveConfirm(step.id, false);
											}}
											className="shrink-0 rounded-md bg-foreground/[0.06] px-2 py-1 text-[11px] font-medium text-foreground outline-none transition-colors hover:bg-foreground/[0.1] focus-visible:ring-2 focus-visible:ring-ring"
										>
											{t("action.skip")}
										</button>
									</div>
								))}
						</div>
					) : null}
					{activeReply.trim() ? (
						<div
							data-farsight-streaming-reply={activeStream?.recordId}
							className="min-w-0"
						>
							<Markdown text={activeReply} className="farsight-markdown text-foreground" />
							{activeStream?.status === "streaming" ? (
								<div className="mt-1 text-[11px] text-muted-foreground">{t("overview.agentStreaming")}</div>
							) : null}
						</div>
					) : (
						<div className="text-[12px] text-muted-foreground">{t("overview.agentThinking")}…</div>
					)}
				</section>
			) : null}
			{pendingStreams.map((stream) => {
				const record = records.find((item) => item.id === stream.recordId);
				const text = stream.text.trim();
				return (
					<section
						key={stream.recordId}
						data-farsight-live-reply={stream.recordId}
						className="flex flex-col gap-2 rounded-xl bg-foreground/[0.03] px-3 py-3"
					>
						<div className="flex items-center gap-2">
							<FarsightMark />
							<span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-foreground">
								{record?.goal ?? stream.recordId}
							</span>
							<span className="shrink-0 text-[12px] font-medium text-[#2dd4bf]">
								{t("capsule.executing")}
							</span>
						</div>
						{text ? (
							<div data-farsight-streaming-reply={stream.recordId} className="min-w-0">
								<Markdown text={stream.text} className="farsight-markdown text-foreground" />
								<div className="mt-1 text-[11px] text-muted-foreground">{t("overview.agentStreaming")}</div>
							</div>
						) : (
							<div className="text-[12px] text-muted-foreground">{t("record.waitingHost")}</div>
						)}
					</section>
				);
			})}
			{serviceEvents.length > 0 ? (
				<section data-farsight-board-events className="flex flex-col gap-1">
					<div className="flex items-center justify-between px-2">
						<Caption>{t("feed.serviceEvent")}</Caption>
						<span className="text-[12px] tabular-nums text-muted-foreground">{serviceEvents.length}</span>
					</div>
					<ul className="flex flex-col">
						{serviceEvents.map((event) => (
							<li
								key={event.id}
								data-farsight-board-event={event.id}
								className="flex min-w-0 items-start gap-2 rounded-lg px-2 py-1.5"
							>
								<span className="mt-0.5 icon-[solar--bolt-circle-linear] h-3.5 w-3.5 shrink-0 text-muted-foreground" />
								<span className="min-w-0 flex-1 break-words text-[12px] leading-[18px] text-foreground">
									{event.text}
								</span>
								<span className="shrink-0 font-mono text-[11px] leading-[18px] tabular-nums text-muted-foreground">
									{formatClock(event.at)}
								</span>
							</li>
						))}
					</ul>
				</section>
			) : null}
			{auditRecord && (auditRecord.events?.length ?? 0) > 0 ? (
				<section
					data-farsight-board-history-events={auditRecord.id}
					className="flex flex-col gap-1"
				>
					<div className="flex items-center justify-between gap-2 px-2">
						<Caption>{t("feed.historyEvents")}</Caption>
						<span className="min-w-0 flex-1 truncate text-right text-[12px] text-muted-foreground">
							{auditRecord.goal}
						</span>
						<span className="shrink-0 text-[12px] tabular-nums text-muted-foreground">
							{auditRecord.events?.length ?? 0}
						</span>
					</div>
					{historyEvents.length > 0 ? (
						<ul className="flex flex-col">
							{historyEvents.map((event) => (
								<li
									key={event.id}
									data-farsight-board-event={event.id}
									className="flex min-w-0 items-start gap-2 rounded-lg px-2 py-1.5"
								>
									<span className="mt-0.5 icon-[solar--clipboard-list-linear] h-3.5 w-3.5 shrink-0 text-muted-foreground" />
									<span className="min-w-0 flex-1 break-words text-[12px] leading-[18px] text-foreground">
										{event.text}
									</span>
									<span className="shrink-0 font-mono text-[11px] leading-[18px] tabular-nums text-muted-foreground">
										{formatClock(event.at)}
									</span>
								</li>
							))}
						</ul>
					) : null}
				</section>
			) : null}
			{records.length > 0 ? (
				<FilterBar filter={filter} onChange={setFilter} label={t("tabs.board")} count={filtered.length} />
			) : null}
			{records.length > 0 && filtered.length === 0 ? (
				<EmptyState icon="icon-[solar--document-text-linear]" title={t("history.filterEmpty")} />
			) : null}
			{groups.map((group) => (
				<section key={group.key} className="flex flex-col gap-2">
					<div className="flex items-center justify-between px-2">
						<Caption>{t(`history.group.${group.key}`)}</Caption>
						<span className="text-[12px] tabular-nums text-muted-foreground">{group.records.length}</span>
					</div>
					<ul className="-mx-2 flex flex-col gap-1">
						{group.records.map((record) => {
							const done = record.steps.filter((step) => step.status === "done").length;
							const failed = record.steps.filter((step) => step.status === "failed").length;
							return (
								<li key={record.id}>
									<button
										type="button"
										data-farsight-board-record={record.id}
										onClick={() => onOpenRecord(record.id)}
										className="flex w-full items-start gap-3 rounded-xl px-2 py-2 text-left outline-none transition-colors hover:bg-foreground/[0.05] focus-visible:bg-foreground/[0.05] focus-visible:ring-2 focus-visible:ring-ring"
									>
										<FarsightMark size="md" />
										<div className="min-w-0 flex-1">
											<div className="flex min-h-5 items-baseline gap-2">
												<span
													className="min-w-0 truncate text-[13px] font-semibold"
													style={{ color: FARSIGHT_TEXT }}
												>
													{t("plugin.name")}
												</span>
												<span className="shrink-0 text-[12px] tabular-nums text-muted-foreground">
													{formatClock(record.startedAt)}
												</span>
												<span className="ml-auto shrink-0 text-[12px] text-muted-foreground">
													{statusLabel(t, record.status)}
												</span>
											</div>
											<div className="text-[12px] leading-[18px] break-words text-muted-foreground">
												{record.goal}
											</div>
											<div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-muted-foreground">
												<span>{formatDuration(record.durationMs)}</span>
												<span>·</span>
												<span>{t("history.steps", { n: record.steps.length })}</span>
												<span>{t("history.completed", { n: done })}</span>
												{failed > 0 && (
													<span className="text-[#f87171]">
														{t("history.failedCount", { n: failed })}
													</span>
												)}
												{(record.events?.length ?? 0) > 0 && (
													<span data-farsight-board-event-count={record.events?.length}>
														{t("history.events", { n: record.events?.length ?? 0 })}
													</span>
												)}
											</div>
										</div>
										<span className="mt-0.5 icon-[solar--alt-arrow-right-linear] h-4 w-4 shrink-0 text-muted-foreground" />
									</button>
								</li>
							);
						})}
					</ul>
				</section>
			))}
		</div>
	);
}

function LandingsView({ records }: { records: FarsightExecutionRecord[] }): JSX.Element {
	const { t } = useFarsightTranslation();
	const [filter, setFilter] = useState<LandingFilter>("all");
	const landings = records.filter(isLandingRecord);
	if (landings.length === 0) {
		return (
			<EmptyState
				icon="icon-[solar--document-text-linear]"
				title={t("history.landingsEmpty")}
				hint={t("history.landingsEmptyHint")}
			/>
		);
	}
	const filtered = filterLandingRecords(landings, filter);
	const groups = groupRecordsByDay(filtered);
	return (
		<div className="flex flex-col gap-4 px-[18px] py-4">
			<FilterBar filter={filter} onChange={setFilter} label={t("tabs.landings")} count={filtered.length} />
			{filtered.length === 0 ? (
				<EmptyState icon="icon-[solar--document-text-linear]" title={t("history.filterEmpty")} />
			) : null}
			{groups.map((group) => (
				<section key={group.key} className="flex flex-col gap-2">
					<div className="flex items-center justify-between px-2">
						<Caption>{t(`history.group.${group.key}`)}</Caption>
						<span className="text-[12px] tabular-nums text-muted-foreground">{group.records.length}</span>
					</div>
					<ul className="-mx-2 flex flex-col gap-3">
						{group.records.map((record) => {
							const files = landingFileNames(record);
							const previewGroup = files.map((file) => ({
								path: file,
								name: file.split(/[\\/]/).pop() ?? file,
							}));
							const failed = record.steps.filter((step) => step.status === "failed").length;
							const done = record.steps.filter((step) => step.status === "done").length;
							return (
								<li
									key={record.id}
									data-farsight-landing={record.id}
									className="flex items-start gap-3 rounded-xl px-2 py-2"
								>
									<FarsightMark size="md" />
									<div className="min-w-0 flex-1">
										<div className="flex min-h-5 items-baseline gap-2">
											<span
												className="min-w-0 truncate text-[13px] font-semibold"
												style={{ color: FARSIGHT_TEXT }}
											>
												{t("plugin.name")}
											</span>
											<span className="shrink-0 text-[12px] tabular-nums text-muted-foreground">
												{formatClock(record.startedAt)}
											</span>
											<span className="ml-auto shrink-0 text-[12px] text-muted-foreground">
												{statusLabel(t, record.status)}
											</span>
										</div>
										<div className="text-[12px] leading-[18px] break-words text-muted-foreground">
											{record.goal}
										</div>
										<div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-muted-foreground">
											<span>{formatDuration(record.durationMs)}</span>
											<span>·</span>
											<span>{t("history.steps", { n: record.steps.length })}</span>
											<span>{t("history.completed", { n: done })}</span>
											{failed > 0 && (
												<span className="text-[#f87171]">
													{t("history.failedCount", { n: failed })}
												</span>
											)}
										</div>
										{files.length > 0 ? (
											<div className="mt-2 flex flex-col gap-1">
												{files.map((file) => {
													const name = file.split(/[\\/]/).pop() ?? file;
													return (
														<button
															key={file}
															type="button"
															data-farsight-deliverable-file={file}
															onClick={() =>
																getFarsightRuntime()?.previewFile?.(
																	{ path: file, name },
																	previewGroup,
																)
															}
															className="flex w-full items-center gap-2 rounded-lg bg-foreground/[0.04] px-2.5 py-1.5 text-left text-[12px] text-foreground outline-none transition-colors hover:bg-foreground/[0.08] focus-visible:ring-2 focus-visible:ring-ring"
														>
															<span className="icon-[solar--document-text-linear] h-3.5 w-3.5 shrink-0 text-[#fbbf24]" />
															<span className="min-w-0 flex-1 truncate">{name}</span>
															<span className="icon-[solar--arrow-right-up-linear] h-3 w-3 shrink-0 text-muted-foreground" />
														</button>
													);
												})}
											</div>
										) : null}
										{record.agentSessionPath ? (
											<button
												type="button"
												data-farsight-deliverable-session={record.agentSessionPath}
												onClick={() =>
													getFarsightRuntime()?.openSessionRecord?.(
														record.agentSessionPath ?? "",
														record.goal,
													)
												}
												className="mt-2 flex w-full items-center gap-2 rounded-lg bg-foreground/[0.04] px-2.5 py-1.5 text-left text-[12px] text-foreground outline-none transition-colors hover:bg-foreground/[0.08] focus-visible:ring-2 focus-visible:ring-ring"
											>
												<span className="icon-[solar--chat-round-line-linear] h-3.5 w-3.5 shrink-0 text-[#2dd4bf]" />
												<span className="min-w-0 flex-1 truncate">{t("history.agentSession")}</span>
												<span className="icon-[solar--arrow-right-up-linear] h-3 w-3 shrink-0 text-muted-foreground" />
											</button>
										) : null}
									</div>
								</li>
							);
						})}
					</ul>
				</section>
			))}
		</div>
	);
}

const VIEW_TABS = [
	{ key: "overview", label: "tabs.overview" },
	{ key: "listen", label: "tabs.listen" },
	{ key: "board", label: "tabs.board" },
	{ key: "landings", label: "tabs.landings" },
] as const;

export function FarsightActivityPanel(): JSX.Element {
	const { t } = useFarsightTranslation();
	const [view, setViewState] = useState<ViewId>(readStoredView);
	const [modelsOpen, setModelsOpen] = useState(false);
	const [columns, setColumns] = useState<1 | 2>(1);
	const [prefsMode, setPrefsMode] = useState<FarsightMode>(() => readFarsightPrefs().mode);
	useEffect(() => subscribeFarsightPrefs((next) => setPrefsMode(next.mode)), []);
	const rootRef = useRef<HTMLDivElement | null>(null);
	const setView = (next: ViewId): void => {
		storeView(next);
		setViewState(next);
		setModelsOpen(false);
	};
	const allRecords = useHistoryRecords();
	const snapshot = useActivitySnapshot();
	const { listening, partial, conversationId, levels, events, hostStreams } = snapshot;
	const liveStreams = useMemo(
		() =>
			hostStreams.filter(
				(stream) =>
					stream.status === "streaming" &&
					(stream.conversationId === conversationId || stream.conversationId === null),
			),
		[hostStreams, conversationId],
	);
	const latestStream = liveStreams.at(-1);
	const active =
		snapshot.active &&
		(snapshot.active.sessionId === undefined || snapshot.active.sessionId === conversationId)
			? snapshot.active
			: null;
	const records = useMemo(
		() =>
			conversationId
				? allRecords.filter((record) => record.sessionId === conversationId)
				: allRecords.filter((record) => !record.sessionId),
		[allRecords, conversationId],
	);
	const lastTranscript = useMemo(() => {
		for (let index = events.length - 1; index >= 0; index -= 1) {
			const event = events[index];
			if (event?.type === "transcript") return event.text;
		}
		return "";
	}, [events]);

	const viewRef = useRef(view);
	viewRef.current = view;
	const wasListeningRef = useRef(listening);
	useEffect(() => {
		const wasListening = wasListeningRef.current;
		wasListeningRef.current = listening;
		if (!listening || wasListening) return;
		// 仅在首次进入聆听且用户仍停留在概览时切到顺风耳，不抢占用户正在查看的页签。
		if (viewRef.current !== "overview") return;
		storeView("listen");
		setViewState("listen");
		setModelsOpen(false);
	}, [listening]);

	useEffect(() => {
		const root = rootRef.current;
		if (!root) return;
		const fit = (width: number): void => {
			if (width > 0) setColumns(width >= 880 ? 2 : 1);
		};
		fit(root.getBoundingClientRect().width);
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(([entry]) => {
			if (entry) fit(entry.contentRect.width);
		});
		observer.observe(root);
		return () => observer.disconnect();
	}, [modelsOpen]);

	const openRecord = (id: string): void => {
		getFarsightRuntime()?.openRecordView?.("execution", id);
	};
	if (modelsOpen) {
		return (
			<div className="flex h-full flex-col bg-[var(--background)] text-[var(--foreground)]">
				<header className="flex shrink-0 items-center gap-2 px-[18px] pt-3 pb-2">
					<button
						type="button"
						onClick={() => setModelsOpen(false)}
						aria-label={t("action.back")}
						className="flex items-center gap-1 rounded-md px-1.5 py-1 text-[12px] text-[var(--muted-foreground)] hover:bg-foreground/[0.05] hover:text-[var(--foreground)]"
					>
						<span className="icon-[solar--alt-arrow-left-linear] h-3.5 w-3.5" />
						{t("action.back")}
					</button>
					<span className="text-[13px] font-semibold">{t("tabs.models")}</span>
				</header>
				<div className="min-h-0 flex-1 overflow-auto">
					<ModelLibraryView />
				</div>
			</div>
		);
	}

	const latest = records[0] ?? null;
	const steps = active?.steps ?? latest?.steps ?? [];
	const done = steps.filter((step) => step.status === "done").length;
	const round = active?.round ?? latest?.rounds ?? 0;
	const streamingHost = liveStreams.length > 0;
	const status: "running" | "done" | "partial" | "failed" =
		active || streamingHost ? "running" : (latest?.status ?? "done");
	const overviewStream = active?.recordId
		? hostStreams.find((stream) => stream.recordId === active.recordId)
		: (latestStream ?? (latest ? hostStreams.find((stream) => stream.recordId === latest.id) : undefined));
	const footer = (
		<div
			data-farsight-footer
			className="flex shrink-0 items-center gap-2 px-[18px] py-2 text-[12px] text-[var(--muted-foreground)]"
		>
			<span className="min-w-0 flex-1 truncate tabular-nums">
				{statusLabel(t, status)} · {t("stat.round")} {round} · {done}/{steps.length}
			</span>
			{active ? (
				<button
					type="button"
					onClick={() => getFarsightRuntime()?.companion.cancel()}
					className="shrink-0 rounded-md bg-foreground/[0.06] px-2 py-1 text-[12px] text-[var(--foreground)] transition-colors hover:bg-foreground/[0.1]"
				>
					{t("action.stop")}
				</button>
			) : null}
		</div>
	);

	const renderView = (target: ViewId): JSX.Element => {
		if (target === "listen") {
			return (
				<FarsightListeningView
					listening={listening}
					partial={partial}
					lastText={lastTranscript}
					levels={levels}
					active={active}
					mode={prefsMode}
				/>
			);
		}
		if (target === "board") {
			return (
				<BoardView
					records={records}
					active={active}
					events={events}
					streams={liveStreams}
					onOpenRecord={openRecord}
				/>
			);
		}
		if (target === "landings") return <LandingsView records={records} />;
		return <OverviewView active={active} latestRecord={latest} liveStream={overviewStream} />;
	};

	const header = (
		<header className="flex shrink-0 items-center justify-between gap-2 px-[18px] pt-3 pb-1">
			<div className="flex min-w-0 items-center gap-2">
				<span className="icon-[tabler--eye-spark] h-4.5 w-4.5 shrink-0 text-[var(--primary)]" />
				<span className="truncate text-[14px] font-semibold">{t("tab.label")}</span>
			</div>
			<div className="flex shrink-0 items-center gap-2">
				<button
					type="button"
					onClick={() => setModelsOpen(true)}
					aria-label={t("tabs.models")}
					title={t("tabs.models")}
					className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-foreground/[0.05] hover:text-[var(--foreground)]"
				>
					<span className="icon-[solar--database-linear] h-3.5 w-3.5" />
				</button>
				<span
					className={`inline-flex items-center gap-1.5 text-[12px] font-medium ${
						active
							? "text-[#2dd4bf]"
							: streamingHost
								? "text-[#2dd4bf]"
								: listening
									? "text-[#f5b82e]"
									: "text-[var(--muted-foreground)]"
					}`}
				>
					<span
						className={`h-1.5 w-1.5 rounded-full ${
							active || streamingHost
								? "animate-pulse bg-[#2dd4bf]"
								: listening
									? "bg-[#34d399]"
									: "bg-[var(--muted-foreground)]/60"
						}`}
					/>
					{active
						? t("panel.watching")
						: streamingHost
							? t("panel.waitingHost")
							: listening
								? t("capsule.listening")
								: t("panel.idle")}
				</span>
			</div>
		</header>
	);

	if (columns === 2) {
		const rightView: ViewId = view === "landings" ? "landings" : view === "listen" ? "listen" : "board";
		return (
			<div
				ref={rootRef}
				data-farsight-panel
				data-farsight-columns="2"
				className="flex h-full flex-col bg-[var(--background)] text-[var(--foreground)]"
			>
				{header}
				<div className="flex min-h-0 flex-1">
					<div className="flex min-h-0 w-[38%] max-w-[400px] shrink-0 flex-col">
						<div className="min-h-0 flex-1 overflow-auto">{renderView("overview")}</div>
						{footer}
					</div>
					<div className="flex min-h-0 min-w-0 flex-1 gap-3 pt-3 pr-3 pb-3">
						<section
							data-farsight-side-card
							className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl bg-foreground/[0.03]"
						>
							<div className="flex h-12 shrink-0 items-center px-3">
								<ButtonGroup variant="flat" className="shrink-0" role="tablist" aria-label={t("tab.label")}>
									{VIEW_TABS.filter((tab) => tab.key !== "overview").map((tab) => (
										<ButtonGroupItem
											key={tab.key}
											label={t(tab.label)}
											active={rightView === tab.key}
											aria-pressed={rightView === tab.key}
											onClick={() => setView(tab.key as ViewId)}
										/>
									))}
								</ButtonGroup>
							</div>
							<div className="min-h-0 flex-1 overflow-auto">{renderView(rightView)}</div>
						</section>
					</div>
				</div>
			</div>
		);
	}

	return (
		<div
			ref={rootRef}
			data-farsight-panel
			data-farsight-columns="1"
			className="flex h-full flex-col bg-[var(--background)] text-[var(--foreground)]"
		>
			{header}
			<div className="flex shrink-0 items-center gap-3 px-[18px] pt-1.5 pb-2">
				<ButtonGroup variant="flat" className="shrink-0" role="tablist" aria-label={t("tab.label")}>
					{VIEW_TABS.map((tab) => (
						<ButtonGroupItem
							key={tab.key}
							label={t(tab.label)}
							active={view === tab.key}
							aria-pressed={view === tab.key}
							onClick={() => setView(tab.key as ViewId)}
						/>
					))}
				</ButtonGroup>
			</div>
			<div className="min-h-0 flex-1 overflow-auto">{renderView(view)}</div>
			{footer}
		</div>
	);
}
