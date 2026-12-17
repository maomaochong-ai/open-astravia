import { useTranslation } from "@astravia-org/plugin-sdk";
import { useCallback, useState } from "react";
import { notifyError } from "../git/runtime";
import { applyTurnFiles, getTurnReviewByKey } from "../git/turnReview";
import { ConfirmDialog } from "./ConfirmDialog";

/** Files listed by name in the overwrite confirmation before it says "and N more". */
const CONFLICT_PREVIEW = 5;

interface PendingConflict {
	paths: string[];
	direction: "revert" | "restore";
	edited: string[];
}

function FileList({ paths }: { paths: readonly string[] }): JSX.Element {
	const { t } = useTranslation();
	return (
		<ul className="max-h-32 overflow-y-auto rounded border border-border bg-muted/40 px-2 py-1 text-[11px] text-muted-foreground">
			{paths.slice(0, CONFLICT_PREVIEW).map((path) => (
				<li key={path} className="git-mono truncate">
					{path}
				</li>
			))}
			{paths.length > CONFLICT_PREVIEW && <li className="italic">{t("discard.more", { count: paths.length - CONFLICT_PREVIEW })}</li>}
		</ul>
	);
}

/**
 * Revert / restore turn files, shared by the turn card and the review view.
 *
 * Neither direction asks first: both are undoable from the same row. Two cases
 * do ask, because putting a file back would silently drop someone's edits: a
 * file edited after the turn ended, and reverting a file something else also
 * changed during the turn.
 */
export function useTurnFileActions(reviewKey: string | null | undefined): {
	busy: boolean;
	apply: (paths: readonly string[], direction: "revert" | "restore") => void;
	dialog: JSX.Element;
} {
	const { t } = useTranslation();
	const [busy, setBusy] = useState(false);
	const [conflict, setConflict] = useState<PendingConflict | null>(null);
	const [mixed, setMixed] = useState<{ paths: string[]; shared: string[] } | null>(null);

	const run = useCallback(
		async (paths: readonly string[], direction: "revert" | "restore", force: boolean): Promise<void> => {
			if (!reviewKey) return;
			setBusy(true);
			try {
				const result = await applyTurnFiles(reviewKey, paths, direction, force);
				if (result.status === "conflict") setConflict({ paths: [...paths], direction, edited: result.paths });
			} catch (error) {
				notifyError(t(direction === "revert" ? "review.revertFailed" : "review.restoreFailed"), error);
			} finally {
				setBusy(false);
			}
		},
		[reviewKey, t],
	);

	const apply = useCallback(
		(paths: readonly string[], direction: "revert" | "restore") => {
			if (busy) return;
			const review = direction === "revert" ? getTurnReviewByKey(reviewKey) : null;
			const wanted = new Set(paths);
			const shared = review?.files.filter((file) => file.source === "mixed" && wanted.has(file.path)).map((file) => file.path) ?? [];
			if (shared.length > 0) setMixed({ paths: [...paths], shared });
			else void run(paths, direction, false);
		},
		[busy, reviewKey, run],
	);

	const dialog = (
		<>
			<ConfirmDialog
				open={mixed !== null}
				destructive
				title={t("review.mixedRevertTitle", { count: mixed?.shared.length ?? 0 })}
				description={t("review.mixedRevertDescription")}
				detail={mixed && <FileList paths={mixed.shared} />}
				confirmLabel={t("review.mixedRevertConfirm")}
				onConfirm={() => {
					const target = mixed;
					setMixed(null);
					if (target) void run(target.paths, "revert", false);
				}}
				onCancel={() => setMixed(null)}
			/>
			<ConfirmDialog
				open={conflict !== null}
				destructive
				title={t("review.conflictTitle", { count: conflict?.edited.length ?? 0 })}
				description={t(conflict?.direction === "restore" ? "review.conflictRestoreDescription" : "review.conflictRevertDescription")}
				detail={conflict && <FileList paths={conflict.edited} />}
				confirmLabel={t(conflict?.direction === "restore" ? "review.conflictRestoreConfirm" : "review.conflictRevertConfirm")}
				onConfirm={() => {
					const target = conflict;
					setConflict(null);
					if (target) void run(target.paths, target.direction, true);
				}}
				onCancel={() => setConflict(null)}
			/>
		</>
	);

	return { busy, apply, dialog };
}
