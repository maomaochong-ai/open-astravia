import {
	type CodemodeRun,
	formatCompactCount,
	scriptStats,
	tokensKeptOut,
	totalCodemodeRuns,
} from "@shared/conversation/codemode-runs";
import { SyntaxHighlightedCode } from "@shared/components/SyntaxHighlightedCode";
import { resolvedThemeAtom } from "@shared/store/atoms";
import { ScrollFade, StageDialogContent } from "@astravia-org/theme-ui/shared";
import { useAtomValue } from "jotai";
import { Dialog } from "radix-ui";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CodemodeCallRow } from "../blocks/tool-views/shared/CodemodeCallRow";
import { formatDurationCompact } from "../blocks/tool-views/shared/format";
import { CodemodeBadge } from "./CodemodeBadge";
import { CodemodeStateLabel } from "./CodemodeStateLabel";

/**
 * What one script did: the script itself, the calls it made, the error that stopped it and what the model got back.
 * The detail stage draws it in a scrolling column; an exported page draws it inline.
 */
export function CodemodeRunArtwork({ run }: { run: CodemodeRun }): JSX.Element {
	const { t } = useTranslation("chat");
	const theme = useAtomValue(resolvedThemeAtom);
	const finished = run.state !== "running";
	const script = run.code === null ? null : scriptStats(run.code);
	return (
		<div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
			{run.code !== null ? (
				<section className="grid min-w-0 gap-1.5">
					<div className="flex items-center gap-2 text-[11px] text-muted-foreground">
						<span className="font-medium">{t("codemodeView.script")}</span>
						<span className="tabular-nums text-muted-foreground/70">
							{script?.lines} {t("textPreview.lineUnit")} · {script?.chars} {t("textPreview.characterUnit")}
						</span>
					</div>
					<div className="max-h-[360px] overflow-auto rounded-md bg-muted/40">
						{run.code.length > 0 ? (
							<SyntaxHighlightedCode code={run.code} lang="javascript" theme={theme} />
						) : (
							<div className="px-5 py-3 text-[12px] text-muted-foreground">{t("textPreview.emptyLabel")}</div>
						)}
					</div>
				</section>
			) : null}
			{run.calls.length > 0 ? (
				<section className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1">
					<div className="text-[11px] font-medium text-muted-foreground">{t("codemodeView.calls")}</div>
					{run.calls.map((call, index) => (
						<CodemodeCallRow key={`${index}-${call.toolName}`} call={call} />
					))}
				</section>
			) : finished && run.state !== "aborted" ? (
				<div className="text-[12px] text-muted-foreground/70">{t("codemodeView.noCalls")}</div>
			) : null}
			{run.error ? (
				<div className="text-[12px] text-destructive/80">
					<span className="font-medium">{t(`codemodeView.errorKind.${run.error.kind}`)}</span>
					<span>{`: ${run.error.message}`}</span>
				</div>
			) : null}
			{run.result !== undefined ? (
				<section className="grid min-w-0 gap-1.5">
					<div className="text-[11px] font-medium text-muted-foreground">{t("codemodeView.output")}</div>
					<pre className="max-h-[300px] overflow-auto whitespace-pre-wrap break-words text-[12px] leading-[1.55] text-muted-foreground">
						{run.result.trim().length > 0 ? run.result : t("codemodeView.noOutput")}
					</pre>
				</section>
			) : null}
		</div>
	);
}

function Fact({ label, children }: { label: string; children: ReactNode }): JSX.Element {
	return (
		<div className="flex items-baseline justify-between gap-3">
			<dt className="shrink-0 text-muted-foreground">{label}</dt>
			<dd className="truncate font-medium tabular-nums text-foreground">{children}</dd>
		</div>
	);
}

function RunHeading({ run, index }: { run: CodemodeRun; index: number }): JSX.Element {
	const { t } = useTranslation("chat");
	const stats = [
		...(run.state !== "running" ? [t("codemodeTurn.calls", { count: run.calls.length })] : []),
		...(run.durationMs !== null ? [formatDurationCompact(run.durationMs)] : []),
	].join(" · ");
	return (
		<div className="flex min-w-0 items-baseline gap-2 text-[13px]">
			<span className="shrink-0 font-mono tabular-nums text-muted-foreground/60">{index + 1}</span>
			<span className="min-w-0 flex-1 truncate font-medium text-foreground" title={run.title || undefined}>
				{run.title || t("codemodeTurn.untitled")}
			</span>
			{stats ? <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground/70">{stats}</span> : null}
			<CodemodeStateLabel state={run.state} className="shrink-0 text-[11px]" />
		</div>
	);
}

export interface CodemodeRunStageProps {
	/** One call from its timeline entry, or every call of the turn from the turn card. */
	readonly runs: readonly CodemodeRun[];
	readonly open: boolean;
	readonly onOpenChange: (open: boolean) => void;
}

/** Full-window detail stage for codemode calls; the caller owns whether it is open. */
export function CodemodeRunStage({ runs, open, onOpenChange }: CodemodeRunStageProps): JSX.Element {
	const { t } = useTranslation("chat");
	const tokens = (count: number): string =>
		t("codemodeStage.tokens", { count: Math.round(count), formatted: formatCompactCount(Math.round(count)) });
	const single = runs.length === 1 ? runs[0] : undefined;
	const totals = totalCodemodeRuns(runs);
	return (
		<Dialog.Root open={open} onOpenChange={onOpenChange}>
			{open ? (
				<StageDialogContent
					closeLabel={t("codemodeStage.close")}
					onOpenAutoFocus={(event) => event.preventDefault()}
					artwork={
						<ScrollFade
							edges="both"
							fadeSize={24}
							className="max-h-[calc(100vh-112px)] w-[min(640px,calc(100vw-64px))] overflow-y-auto"
						>
							<div className="grid gap-12 p-1">
								{runs.map((run, index) => (
									<section key={run.id} className="grid min-w-0 gap-4">
										{single ? null : <RunHeading run={run} index={index} />}
										<CodemodeRunArtwork run={run} />
									</section>
								))}
							</div>
						</ScrollFade>
					}
				>
					<Dialog.Title className="flex flex-wrap items-center gap-2 text-[20px] font-semibold text-foreground">
						Codemode
						<CodemodeBadge />
					</Dialog.Title>
					<Dialog.Description className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
						{single
							? single.description || t("codemodeStage.fallbackDescription")
							: t("codemodeStage.turnDescription", { count: runs.length })}
					</Dialog.Description>
					<dl className="mt-6 flex flex-col gap-2.5 text-[12px]">
						{single ? (
							<Fact label={t("codemodeStage.status")}>
								<CodemodeStateLabel state={single.state} />
							</Fact>
						) : (
							<Fact label={t("codemodeStage.scripts")}>{totals.scripts}</Fact>
						)}
						<Fact label={t("codemodeStage.roundTrips")}>
							{t("codemodeStage.roundTripsValue", { count: totals.scripts, calls: totals.calls })}
						</Fact>
						{totals.durationMs > 0 ? (
							<Fact label={t("codemodeStage.duration")}>{formatDurationCompact(totals.durationMs)}</Fact>
						) : null}
						{totals.tokens ? (
							<Fact label={t("codemodeStage.keptOut")}>{tokens(tokensKeptOut(totals.tokens))}</Fact>
						) : null}
					</dl>
					{totals.tokens ? (
						<p className="mt-4 text-[11px] leading-relaxed text-muted-foreground/80">
							{t("codemodeStage.keptOutNote", {
								toolOutput: tokens(totals.tokens.toolOutput),
								returned: tokens(totals.tokens.returned),
								script: tokens(totals.tokens.script),
							})}
						</p>
					) : null}
				</StageDialogContent>
			) : null}
		</Dialog.Root>
	);
}
