import { Button } from "@astravia-org/ui/button";
import { cn } from "@astravia-org/ui/utils";
import type { JSX, ReactNode } from "react";

export type BackgroundTaskStatus = "running" | "completed" | "failed" | "killed";

export type SubagentWorkStatus = "queued" | "pending" | "running" | "completed" | "failed" | "interrupted";
export type McpTaskWorkStatus = "working" | "input_required" | "completed" | "failed" | "cancelled";

export type BackgroundWorkStatus = BackgroundTaskStatus | SubagentWorkStatus | McpTaskWorkStatus;

/** Bash background task row (run_in_background). */
export interface BackgroundTaskViewItem {
	kind?: "bash";
	id: string;
	command: string;
	cwd?: string;
	processGroupId?: number;
	status: BackgroundTaskStatus;
	tail: string;
	exitCode?: number;
	statusIcon: string;
	statusLabel: string;
	statusClassName: string;
	durationLabel: string;
	/** Replaces the default `bash` badge, e.g. for processes a command left running. */
	badgeLabel?: string;
	badgeTitle?: string;
}

/** Subagent child row (explorer / future types) — same tab, same compact row geometry. */
export interface SubagentWorkViewItem {
	kind: "subagent";
	id: string;
	agentType: string;
	taskName: string;
	path: string;
	status: SubagentWorkStatus;
	taskPreview: string;
	finalText?: string;
	errorLabel?: string;
	errorDetail?: string;
	progressLabel?: string;
	usageLabel: string;
	statusIcon: string;
	statusLabel: string;
	statusClassName: string;
	durationLabel: string;
}

/** MCP 2026 Tasks extension row. It is not a local process or subagent. */
export interface McpTaskWorkViewItem {
	kind: "mcp";
	id: string;
	serverName: string;
	toolName: string;
	status: McpTaskWorkStatus;
	statusMessage?: string;
	statusIcon: string;
	statusLabel: string;
	statusClassName: string;
	durationLabel: string;
}

export type BackgroundWorkViewItem = BackgroundTaskViewItem | SubagentWorkViewItem | McpTaskWorkViewItem;

export interface BackgroundTasksTabPanelViewProps {
	items: readonly BackgroundWorkViewItem[];
	emptyLabel: string;
	/** Top-left summary count on the same toolbar row as clearFinished (e.g. "4 个任务"). */
	taskCountLabel?: string;
	/** Null when there are no finished tasks (hide clear button). */
	clearFinishedLabel: string | null;
	onClearFinished: () => void;
	/** Label for the per-task stop button (running tasks only). */
	stopLabel: string;
	/** Bash: task id; Subagent: child id / path; MCP: task id. */
	onStop: (id: string, kind: "bash" | "subagent" | "mcp") => void;
	/** Called when a user clicks a task row to inspect full details and output. */
	onSelectItem?: (item: BackgroundWorkViewItem) => void;
}

export function isBackgroundWorkActive(item: BackgroundWorkViewItem): boolean {
	if (item.kind === "subagent") {
		return item.status === "queued" || item.status === "pending" || item.status === "running";
	}
	if (item.kind === "mcp") {
		return item.status === "working" || item.status === "input_required";
	}
	return item.status === "running";
}

function isStatusMuted(status: BackgroundWorkStatus): boolean {
	return status === "killed" || status === "interrupted" || status === "cancelled";
}

function statusDotClassName(status: BackgroundWorkStatus): string {
	switch (status) {
		case "running":
		case "working":
			return "bg-emerald-400 astravia-live-dot";
		case "input_required":
			return "bg-amber-400 astravia-live-dot";
		case "completed":
			return "bg-emerald-400";
		case "failed":
			return "bg-destructive";
		case "queued":
		case "pending":
		case "killed":
		case "interrupted":
		case "cancelled":
			return "bg-muted-foreground/60";
	}
}

/** Shared dot + text status indicator used in both compact list rows and the detail stage. */
export function BackgroundTaskStatusIndicator({
	status,
	label,
	className,
}: {
	readonly status: BackgroundWorkStatus;
	readonly label: string;
	readonly className: string;
}): JSX.Element {
	return (
		<span className={cn("inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[11px] font-medium", className)}>
			<span aria-hidden className={cn("h-1.5 w-1.5 shrink-0 rounded-full", statusDotClassName(status))} />
			<span>{label}</span>
		</span>
	);
}

/**
 * Leading identity badge styled after PortsTabPanelView's `PortBadge`:
 * foreground-tinted fill instead of `bg-muted` so it stays distinct on every theme surface.
 */
export function BackgroundTaskKindBadge({
	tone,
	active = false,
	muted = false,
	title,
	children,
}: {
	readonly tone: "neutral" | "primary";
	readonly active?: boolean;
	readonly muted?: boolean;
	readonly title?: string;
	readonly children: ReactNode;
}): JSX.Element {
	return (
		<span
			title={title}
			className={cn(
				"inline-flex h-5 shrink-0 items-center rounded-md px-1.5 font-mono text-[11px] font-semibold uppercase tracking-wide",
				active
					? "bg-primary text-primary-foreground"
					: muted
						? "bg-foreground/[0.06] text-muted-foreground"
						: tone === "primary"
							? "bg-primary/10 text-primary"
							: "bg-foreground/10 text-foreground",
			)}
		>
			{children}
		</span>
	);
}

function StopAction({ label, onClick }: { readonly label: string; readonly onClick: () => void }): JSX.Element {
	return (
		<span className="pointer-events-none absolute right-2.5 top-2 z-10 flex items-center bg-gradient-to-l from-70% from-accent to-transparent pl-8 opacity-0 transition-opacity group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100">
			<Button
				type="button"
				variant="ghost"
				size="xs"
				onClick={onClick}
				title={label}
				aria-label={label}
				className="h-6 gap-1 rounded-md bg-destructive/10 px-2 text-[11px] font-medium text-destructive hover:bg-destructive/15 hover:text-destructive"
			>
				<span aria-hidden className="icon-[solar--stop-circle-linear] h-3.5 w-3.5" />
				<span>{label}</span>
			</Button>
		</span>
	);
}

/**
 * Row layout modeled after `PortsTabPanelView`'s `PortRow`:
 * borderless rounded hover surface (`rounded-xl px-3 py-2.5 hover:bg-accent`),
 * line 1 carries the kind badge + primary identity + optional pill + duration + dot/text status,
 * line 2 carries a single muted detail line, and running rows reveal Stop on hover.
 */
function WorkRow({
	status,
	statusLabel,
	statusClassName,
	durationLabel,
	badge,
	identity,
	pill,
	detail,
	action,
	onSelect,
}: {
	readonly status: BackgroundWorkStatus;
	readonly statusLabel: string;
	readonly statusClassName: string;
	readonly durationLabel: string;
	readonly badge: ReactNode;
	readonly identity: ReactNode;
	readonly pill?: ReactNode;
	readonly detail?: ReactNode;
	readonly action?: ReactNode;
	readonly onSelect?: () => void;
}): JSX.Element {
	const hasHoverAction = action !== undefined;
	return (
		<li className="group relative rounded-xl transition-colors hover:bg-accent focus-within:bg-accent">
			<button
				type="button"
				onClick={onSelect}
				className="block w-full rounded-xl px-3 py-2.5 text-left outline-none focus-visible:ring-1 focus-visible:ring-ring"
			>
				<div className="flex min-w-0 items-center gap-2.5">
					<span className="flex min-w-0 flex-1 items-center gap-1.5">
						{badge}
						{identity}
						{pill}
					</span>
					<span
						className={cn(
							"flex shrink-0 items-center gap-2.5 transition-opacity",
							hasHoverAction && "group-focus-within:opacity-0 group-hover:opacity-0",
						)}
					>
						<span className="whitespace-nowrap font-mono text-[11px] tabular-nums text-muted-foreground/50">
							{durationLabel}
						</span>
						<BackgroundTaskStatusIndicator status={status} label={statusLabel} className={statusClassName} />
					</span>
				</div>
				{detail ? <div className="mt-1 min-w-0">{detail}</div> : null}
			</button>
			{action}
		</li>
	);
}

function BashTaskRow({
	task,
	stopLabel,
	onStop,
	onSelect,
}: {
	readonly task: BackgroundTaskViewItem;
	readonly stopLabel: string;
	readonly onStop: (taskId: string) => void;
	readonly onSelect?: () => void;
}): JSX.Element {
	const running = task.status === "running";
	const muted = isStatusMuted(task.status);
	return (
		<WorkRow
			status={task.status}
			statusLabel={task.statusLabel}
			statusClassName={task.statusClassName}
			durationLabel={task.durationLabel}
			onSelect={onSelect}
			badge={
				<BackgroundTaskKindBadge tone="neutral" active={running} muted={muted} title={task.badgeTitle}>
					{task.badgeLabel ?? "bash"}
				</BackgroundTaskKindBadge>
			}
			identity={
				<span className="truncate font-mono text-[13px] font-medium text-foreground" title={task.id}>
					{task.id}
				</span>
			}
			pill={
				task.exitCode !== undefined ? (
					<span className="shrink-0 rounded-full bg-foreground/[0.06] px-1.5 font-mono text-[10px] leading-4 tabular-nums text-muted-foreground">
						exit {task.exitCode}
					</span>
				) : undefined
			}
			detail={
				<p className="truncate font-mono text-[11px] text-muted-foreground/60" title={task.command}>
					$ {task.command}
				</p>
			}
			action={running ? <StopAction label={stopLabel} onClick={() => onStop(task.id)} /> : undefined}
		/>
	);
}

function SubagentTaskRow({
	item,
	stopLabel,
	onStop,
	onSelect,
}: {
	readonly item: SubagentWorkViewItem;
	readonly stopLabel: string;
	readonly onStop: (id: string) => void;
	readonly onSelect?: () => void;
}): JSX.Element {
	const active = isBackgroundWorkActive(item);
	const muted = isStatusMuted(item.status);
	return (
		<WorkRow
			status={item.status}
			statusLabel={item.statusLabel}
			statusClassName={item.statusClassName}
			durationLabel={item.durationLabel}
			onSelect={onSelect}
			badge={
				<BackgroundTaskKindBadge tone="primary" active={active} muted={muted}>
					{item.agentType}
				</BackgroundTaskKindBadge>
			}
			identity={
				<span className="truncate text-[13px] font-medium text-foreground" title={item.taskName}>
					{item.taskName}
				</span>
			}
			pill={
				item.progressLabel || item.errorLabel ? (
					<>
						{item.progressLabel ? (
							<span className="shrink-0 rounded-full bg-primary/10 px-1.5 font-mono text-[10px] leading-4 tabular-nums text-primary">
								{item.progressLabel}
							</span>
						) : null}
						{item.errorLabel ? (
							<span
								className="shrink-0 truncate rounded-full bg-destructive/10 px-1.5 text-[10px] leading-4 text-destructive"
								title={item.errorLabel}
							>
								{item.errorLabel}
							</span>
						) : null}
					</>
				) : undefined
			}
			detail={
				<p className="truncate text-[11px] text-muted-foreground/60" title={item.taskPreview}>
					{item.taskPreview}
				</p>
			}
			action={active ? <StopAction label={stopLabel} onClick={() => onStop(item.id)} /> : undefined}
		/>
	);
}

function McpTaskRow({
	item,
	stopLabel,
	onStop,
	onSelect,
}: {
	readonly item: McpTaskWorkViewItem;
	readonly stopLabel: string;
	readonly onStop: (id: string) => void;
	readonly onSelect?: () => void;
}): JSX.Element {
	const active = isBackgroundWorkActive(item);
	const muted = isStatusMuted(item.status);
	return (
		<WorkRow
			status={item.status}
			statusLabel={item.statusLabel}
			statusClassName={item.statusClassName}
			durationLabel={item.durationLabel}
			onSelect={onSelect}
			badge={
				<BackgroundTaskKindBadge tone="primary" active={active} muted={muted}>
					MCP
				</BackgroundTaskKindBadge>
			}
			identity={
				<span
					className="truncate text-[13px] font-medium text-foreground"
					title={`${item.serverName}: ${item.toolName}`}
				>
					{item.serverName}: {item.toolName}
				</span>
			}
			detail={
				item.statusMessage ? (
					<p className="truncate text-[11px] text-muted-foreground/60" title={item.statusMessage}>
						{item.statusMessage}
					</p>
				) : undefined
			}
			action={active ? <StopAction label={stopLabel} onClick={() => onStop(item.id)} /> : undefined}
		/>
	);
}

export function BackgroundTasksTabPanelView({
	items,
	emptyLabel,
	taskCountLabel,
	clearFinishedLabel,
	onClearFinished,
	stopLabel,
	onStop,
	onSelectItem,
}: BackgroundTasksTabPanelViewProps): JSX.Element {
	if (items.length === 0) {
		return (
			<div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
				<span aria-hidden className="icon-[solar--server-square-cloud-linear] h-7 w-7 text-muted-foreground/30" />
				<span className="text-[13px] text-foreground/80">{emptyLabel}</span>
			</div>
		);
	}

	return (
		<div className="flex min-h-0 min-w-0 flex-1 flex-col">
			<div className="flex shrink-0 items-center justify-between gap-2 px-4 pt-2.5 pb-1.5">
				<span className="truncate text-[11px] font-medium tabular-nums text-muted-foreground/70">
					{taskCountLabel ?? String(items.length)}
				</span>
				{clearFinishedLabel !== null ? (
					<Button
						type="button"
						variant="ghost"
						size="xs"
						onClick={onClearFinished}
						className="h-6 max-w-full shrink-0 rounded-lg px-2 text-[11px] text-muted-foreground hover:text-foreground"
					>
						<span className="icon-[solar--trash-bin-minimalistic-linear] h-3 w-3 shrink-0" />
						<span className="truncate">{clearFinishedLabel}</span>
					</Button>
				) : (
					<span className="h-6" aria-hidden />
				)}
			</div>
			<div className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden px-2.5 pb-4">
				<ul className="space-y-1">
					{items.map((item) =>
						item.kind === "subagent" ? (
							<SubagentTaskRow
								key={`subagent:${item.id}`}
								item={item}
								stopLabel={stopLabel}
								onStop={(id) => onStop(id, "subagent")}
								onSelect={onSelectItem ? () => onSelectItem(item) : undefined}
							/>
						) : item.kind === "mcp" ? (
							<McpTaskRow
								key={`mcp:${item.id}`}
								item={item}
								stopLabel={stopLabel}
								onStop={(id) => onStop(id, "mcp")}
								onSelect={onSelectItem ? () => onSelectItem(item) : undefined}
							/>
						) : (
							<BashTaskRow
								key={`bash:${item.id}`}
								task={item}
								stopLabel={stopLabel}
								onStop={(id) => onStop(id, "bash")}
								onSelect={onSelectItem ? () => onSelectItem(item) : undefined}
							/>
						),
					)}
				</ul>
			</div>
		</div>
	);
}
