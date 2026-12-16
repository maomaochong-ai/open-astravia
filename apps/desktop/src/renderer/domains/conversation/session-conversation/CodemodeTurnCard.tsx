import { type CodemodeRun, collectLatestTurnRuns, sameCodemodeRuns } from "@shared/conversation/codemode-runs";
import { conversationFeedAtom } from "@shared/store/chat-atoms";
import { useAtomValue } from "jotai";
import { selectAtom } from "jotai/utils";
import { memo, useState } from "react";
import { useTranslation } from "react-i18next";
import { CodemodeBadge } from "../components/codemode/CodemodeBadge";
import { CodemodeRunStage } from "../components/codemode/CodemodeRunStage";

/** The codemode runs of the latest turn; stays the same array while unrelated text streams in. */
const latestCodemodeRunsAtom = selectAtom(
	conversationFeedAtom,
	(feed) => collectLatestTurnRuns(feed.items),
	sameCodemodeRuns,
);

/**
 * One short line under the latest turn, such as "完成 3 次 Codemode 任务 [实验功能]".
 * The scripts themselves, failures included, are listed on the stage it opens, not in the card.
 */
export function CodemodeTurnCardView({ runs }: { runs: readonly CodemodeRun[] }): JSX.Element | null {
	const { t } = useTranslation("chat");
	const [open, setOpen] = useState(false);
	if (runs.length === 0) return null;

	const running = runs.some((run) => run.state === "running");
	return (
		<div className="py-1">
			<button
				type="button"
				aria-haspopup="dialog"
				onClick={() => setOpen(true)}
				className="inline-flex max-w-full items-center gap-1.5 rounded-md px-2 py-1 text-[12px] text-muted-foreground outline-none transition-colors hover:bg-accent/40 hover:text-foreground focus-visible:bg-accent/40"
			>
				<span
					className={`${running ? "icon-[solar--refresh-linear] animate-spin text-amber-500/90" : "icon-[solar--code-linear]"} size-3.5 shrink-0`}
					aria-hidden
				/>
				<span className="shrink-0">
					{running ? t("codemodeTurn.runningPrefix") : t("codemodeTurn.donePrefix", { count: runs.length })}
				</span>
				<span className="shrink-0 font-mono font-medium text-foreground">Codemode</span>
				<span className="shrink-0">{t("codemodeTurn.suffix", { count: runs.length })}</span>
				<CodemodeBadge />
			</button>
			<CodemodeRunStage runs={runs} open={open} onOpenChange={setOpen} />
		</div>
	);
}

/** Turn card under the latest turn: a summary of its codemode scripts, running or done, that opens them all. */
export const CodemodeTurnCard = memo(function CodemodeTurnCard(): JSX.Element | null {
	const runs = useAtomValue(latestCodemodeRunsAtom);
	return <CodemodeTurnCardView runs={runs} />;
});
