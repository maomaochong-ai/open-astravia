import { type CodemodeRun } from "@shared/conversation/codemode-runs";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { formatDurationCompact } from "../blocks/tool-views/shared/format";
import { CodemodeBadge } from "./CodemodeBadge";
import { CodemodeRunArtwork, CodemodeRunStage } from "./CodemodeRunStage";
import { CodemodeStateLabel } from "./CodemodeStateLabel";

export interface CodemodeEntryCardProps {
	readonly run: CodemodeRun;
	/** What the running script is doing right now, such as "Running bash". */
	readonly phase?: string;
	/** An exported page has no stage to open, so the details are drawn inline. */
	readonly exportMode?: boolean;
}

function CodemodeEntryHead({ run, phase }: { run: CodemodeRun; phase?: string }): JSX.Element {
	const { t } = useTranslation("chat");
	const running = run.state === "running";
	const stats = [
		...(running ? [] : [t("codemodeTurn.calls", { count: run.calls.length })]),
		...(run.durationMs !== null ? [formatDurationCompact(run.durationMs)] : []),
	].join(" · ");
	return (
		<>
			<span className="icon-[solar--code-linear] size-4 shrink-0 text-muted-foreground" aria-hidden />
			<span className="shrink-0 font-mono font-medium text-foreground">Codemode</span>
			<CodemodeBadge />
			<span className="min-w-0 flex-1 truncate text-muted-foreground" title={run.title || undefined}>
				{run.title || t("codemodeTurn.untitled")}
			</span>
			{stats ? <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground/70">{stats}</span> : null}
			{running ? (
				<span className="flex shrink-0 items-center gap-1.5 text-[11px] font-medium text-amber-500/90">
					<span className="icon-[solar--refresh-linear] size-3 animate-spin" aria-hidden />
					{phase || t("codemodeTurn.state.running")}
				</span>
			) : (
				<CodemodeStateLabel state={run.state} className="shrink-0 text-[11px]" />
			)}
		</>
	);
}

/**
 * A codemode call in the message list: one flat line that opens the detail stage,
 * the way an approved plan stands as its own entry instead of a tool row.
 */
export function CodemodeEntryCard({ run, phase, exportMode = false }: CodemodeEntryCardProps): JSX.Element {
	const [open, setOpen] = useState(false);
	if (exportMode) {
		return (
			<div className="my-1 grid gap-3 text-[12px]">
				<div className="flex min-w-0 items-center gap-2 px-2">
					<CodemodeEntryHead run={run} phase={phase} />
				</div>
				<div className="px-2">
					<CodemodeRunArtwork run={run} />
				</div>
			</div>
		);
	}
	return (
		<>
			<button
				type="button"
				aria-haspopup="dialog"
				onClick={() => setOpen(true)}
				className="my-1 flex w-full max-w-xl min-w-0 items-center gap-2 rounded-md px-2 py-2 text-left text-[12px] outline-none transition-colors hover:bg-accent/40 focus-visible:bg-accent/40"
			>
				<CodemodeEntryHead run={run} phase={phase} />
			</button>
			<CodemodeRunStage runs={[run]} open={open} onOpenChange={setOpen} />
		</>
	);
}
