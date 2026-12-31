import { BashTerminal } from "@astravia-org/theme-ui/chat/BashTerminalCard";
import { useTranslation } from "react-i18next";
import { formatPhases, formatStartedAt, formatDurationPrecise } from "./shared/format";
import { CopyIconButton } from "./shared/CopyIconButton";

/** Local shapes — avoid @shared/store so inventory is not dataHeavy. */
type ToolStatus = "pending" | "success" | "error" | "cancelled";
interface PhaseInfo {
	label: string;
	atMs: number;
}
interface BgTask {
	id: string;
	status: string;
	tail?: string;
	exitCode?: number;
}

const STATUS_LABEL_KEYS = {
	pending: "bashTerminalCard.executing",
	success: "bashTerminalCard.executed",
	error: "bashTerminalCard.failed",
	cancelled: "bashTerminalCard.cancelled",
} as const;

function backgroundTaskLabelKey(status: string) {
	if (status === "completed") return "bashTerminalCard.backgroundCompleted" as const;
	if (status === "killed") return "bashTerminalCard.backgroundKilled" as const;
	return "bashTerminalCard.backgroundFailed" as const;
}

function BackgroundTaskTail({ task }: { task: BgTask }): JSX.Element {
	const { t } = useTranslation("chat");
	const statusLine =
		task.status === "running" ? (
			<>
				<span className="astravia-live-spin h-3 w-3" />
				<span className="tool-call-shimmer-text">{t("bashTerminalCard.backgroundRunning", { id: task.id })}</span>
			</>
		) : (
			<>
				<span
					className={
						task.status === "completed"
							? "icon-[solar--check-circle-linear] h-3 w-3 text-muted-foreground/70"
							: task.status === "killed"
								? "icon-[solar--stop-circle-linear] h-3 w-3"
								: "icon-[solar--close-circle-linear] h-3 w-3 text-destructive"
					}
				/>
				<span>
					{t(backgroundTaskLabelKey(task.status), { id: task.id })}
					{task.exitCode !== undefined ? ` (exit ${task.exitCode})` : ""}
				</span>
			</>
		);
	return (
		<BashTerminal.BackgroundTaskTail taskId={task.id} status={task.status} tail={task.tail}>
			{statusLine}
		</BashTerminal.BackgroundTaskTail>
	);
}

export function BashTerminalCard({
	command,
	result,
	status,
	isError,
	startedAt,
	durationMs,
	phases,
	backgroundTask,
}: {
	command: string;
	result: string | undefined;
	status: ToolStatus;
	isError: boolean | undefined;
	startedAt: number | undefined;
	durationMs: number | undefined;
	phases: PhaseInfo[] | undefined;
	backgroundTask?: BgTask;
}): JSX.Element {
	const { t } = useTranslation("chat");
	const pending = status === "pending";
	return (
		<BashTerminal.Root
			command={command}
			result={result}
			status={status}
			isError={isError}
			startedAt={startedAt}
			startedAtLabel={startedAt !== undefined ? formatStartedAt(startedAt) : undefined}
			durationLabel={durationMs !== undefined ? formatDurationPrecise(durationMs) : undefined}
			phasesLabel={
				phases && phases.length > 0 && durationMs !== undefined ? formatPhases(phases, durationMs) : undefined
			}
			headerLabel={t(STATUS_LABEL_KEYS[isError ? "error" : status])}
			labels={{
				metaDescription: t("bashTerminalCard.metaDescription"),
			}}
		>
			<BashTerminal.Card>
				<BashTerminal.Header>
					<BashTerminal.StatusIcon />
					<BashTerminal.HeaderLabel />
					<BashTerminal.Meta />
					<BashTerminal.CopyAction>
						<CopyIconButton getText={() => command} label={t("bashTerminalCard.copyCommand")} />
					</BashTerminal.CopyAction>
				</BashTerminal.Header>
				<BashTerminal.Command />
				<BashTerminal.Result />
				{!pending && backgroundTask ? <BackgroundTaskTail task={backgroundTask} /> : null}
			</BashTerminal.Card>
		</BashTerminal.Root>
	);
}
