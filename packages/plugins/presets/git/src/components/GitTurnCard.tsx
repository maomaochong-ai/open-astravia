import { useActiveConversation, useTranslation } from "@astravia-org/plugin-sdk";
import { useCallback, useState } from "react";
import { parseStatus } from "../git/parseStatus";
import { stagePaths, statusPorcelain, unstageAll } from "../git/run";
import { emitRefreshSignal, notifyError, openPanel, requestCommit } from "../git/runtime";
import { requestReview, turnFileGroups } from "../git/turnReview";
import { touchedPaths } from "../git/turnSnapshot";
import { ConfirmDialog } from "./ConfirmDialog";
import { CommitIcon, GitIcon, ReviewIcon, UndoIcon } from "./icons";
import { TurnFileRow } from "./TurnFileRow";
import { useTurnFileActions } from "./useTurnFileActions";
import { useTurnReview } from "./useTurnReview";

/** Most items the card shows inline; beyond this it collapses to a "view all" row. */
const MAX_ITEMS = 8;

const FOOTER_BUTTON =
	"inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-1.5 text-[12px] font-medium outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50";

// 卡片变窄时次要操作依次收成图标，留给「提交本轮」完整的文字；`!` 用来盖过宿主的同名工具类。
const REVERT_LABEL = "@max-[300px]/turn-card:hidden!";
const REVIEW_LABEL = "@max-[236px]/turn-card:hidden!";

/**
 * 消息列表底部的「本轮改动」卡（turn 卡，不绑定 tool 调用）。
 *
 * 只列**这一轮**改过内容的文件：回合开始与结束各给工作区拍一次内容快照（见
 * turnReview），两棵树之间的差异就是本轮改动——之前已改未提交的文件不会混进来。
 * 回合期间同目录里别的 Agent、编辑器写的文件不算本会话的（见 turnAttribution）：
 * 只在末尾折成一行，点开到面板里看；本会话改过、别人也动过的文件标「混合」，
 * 撤回前要确认，也不进整轮撤回与只提交本轮。
 * 每一行可以单独撤回 / 恢复；底部是审阅、整轮撤回与只提交本轮。
 * turn 进行中隐藏，切会话再切回来仍能复显。
 */
export function GitTurnCard(): JSX.Element | null {
	const conversation = useActiveConversation();
	const { cwd } = conversation;
	const { t } = useTranslation();
	// 同一目录的每个会话各有一份审阅：卡片只显示当前会话自己的。
	const review = useTurnReview(conversation);
	const files = useTurnFileActions(review?.key);
	const [committing, setCommitting] = useState(false);
	// 暂存区里已经有别的文件，等用户裁决是「一并提交」还是「只提交本轮」。
	const [askMixed, setAskMixed] = useState<{ root: string; paths: string[] } | null>(null);

	/**
	 * Stage exactly this turn's files, then hand over to the panel's commit box.
	 *
	 * The turn card is the only surface that knows which files belong to THIS turn
	 * (the panel only sees every uncommitted file), which is what makes a one-click
	 * atomic commit possible here.
	 */
	const stageAndCommit = useCallback(async (root: string, paths: string[], resetIndexFirst: boolean): Promise<void> => {
		setCommitting(true);
		try {
			if (resetIndexFirst) await unstageAll(root);
			await stagePaths(root, paths);
			emitRefreshSignal();
			openPanel();
			requestCommit(root);
		} catch (error) {
			notifyError(t("turnCard.commitFailed"), error);
		} finally {
			setCommitting(false);
		}
	}, [t]);

	const groups = review ? turnFileGroups(review) : null;
	const kept = groups?.revertable ?? [];
	// 非 Git 目录的快照存在影子仓库里：能审阅、能撤回，但没有可提交的仓库。
	const repoRoot = review?.repo.kind === "repo" ? review.repo.root : null;

	const commitThisTurn = useCallback((): void => {
		if (!repoRoot || committing || kept.length === 0) return;
		const paths = touchedPaths(kept);
		void (async () => {
			try {
				const groups = parseStatus(await statusPorcelain(repoRoot));
				// 暂存区里已经躺着别的文件：直接提交会把它们一起带走，违背原子提交。
				if (groups.staged.length > 0) {
					setAskMixed({ root: repoRoot, paths });
					return;
				}
				await stageAndCommit(repoRoot, paths, false);
			} catch (error) {
				notifyError(t("turnCard.commitFailed"), error);
			}
		})();
	}, [repoRoot, committing, kept, stageAndCommit, t]);

	if (!review || !groups || !cwd) return null;

	const { listed: sorted, others } = groups;
	const mixedCount = sorted.filter((file) => file.source === "mixed").length;
	const overflow = sorted.length > MAX_ITEMS;
	const shown = overflow ? sorted.slice(0, MAX_ITEMS - 1) : sorted;
	const remaining = sorted.length - shown.length;
	const revertedCount = review.reverted.size;
	const allReverted = kept.length === 0;
	const showReview = (path: string | null = null): void => {
		openPanel();
		requestReview(review.key, path);
	};

	return (
		// 去线留白：卡片用 card 背景与内边距分块，不加边框与分隔线。
		<div className="@container/turn-card rounded-lg bg-card p-2 text-[12px]">
			<div className="flex items-center gap-2 px-1 py-0.5">
				<GitIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
				<button
					type="button"
					onClick={() => showReview()}
					title={t("turnCard.open")}
					className="min-w-0 truncate text-left font-medium text-foreground hover:underline"
				>
					{t("turnCard.summary", { count: sorted.length })}
				</button>
				{revertedCount > 0 && (
					<span className="shrink-0 text-[11px] text-muted-foreground">{t("turnCard.revertedCount", { count: revertedCount })}</span>
				)}
				<span className="ml-auto flex shrink-0 items-center gap-1.5 font-medium tabular-nums">
					<span className="text-emerald-500/90">+{review.additions}</span>
					<span className="text-rose-500/90">−{review.deletions}</span>
				</span>
			</div>

			<div className="mt-1.5 flex flex-col">
				{shown.map((file) => (
					<TurnFileRow
						key={file.path}
						file={file}
						reverted={review.reverted.has(file.path)}
						commentCount={review.comments.filter((comment) => comment.path === file.path).length}
						busy={files.busy}
						onOpen={() => showReview(file.path)}
						onToggle={() => files.apply([file.path], review.reverted.has(file.path) ? "restore" : "revert")}
					/>
				))}
				{overflow && (
					<button
						type="button"
						onClick={() => showReview()}
						className="rounded-md px-1 py-1 text-left text-muted-foreground transition-colors hover:bg-accent/40 hover:text-foreground"
					>
						{t("turnCard.viewAll", { count: remaining })}
					</button>
				)}
				{others.length > 0 && (
					<button
						type="button"
						onClick={() => showReview(others[0]?.path ?? null)}
						title={t("review.otherHint")}
						className="rounded-md px-1 py-1 text-left text-muted-foreground transition-colors hover:bg-accent/40 hover:text-foreground"
					>
						{t("turnCard.otherSources", { count: others.length })}
					</button>
				)}
				{review.unverified && <p className="px-1 py-1 text-[11px] text-muted-foreground">{t("turnCard.unverified")}</p>}
			</div>

			<div className="mt-1.5 flex items-center gap-0.5 px-0.5">
				<button
					type="button"
					onClick={() => showReview()}
					title={t("turnCard.review")}
					aria-label={t("turnCard.review")}
					className={`${FOOTER_BUTTON} text-foreground hover:bg-accent/50`}
				>
					<ReviewIcon className="h-3.5 w-3.5" />
					<span className={REVIEW_LABEL}>{t("turnCard.review")}</span>
				</button>
				{allReverted ? null : (
					<button
						type="button"
						disabled={files.busy}
						onClick={() => files.apply(kept.map((file) => file.path), "revert")}
						title={t("turnCard.revertAll")}
						aria-label={t("turnCard.revertAll")}
						className={`${FOOTER_BUTTON} text-muted-foreground hover:bg-accent/50 hover:text-foreground`}
					>
						<UndoIcon className="h-3.5 w-3.5" />
						<span className={REVERT_LABEL}>{t("turnCard.revertAll")}</span>
					</button>
				)}
				{repoRoot ? (
					<button
						type="button"
						disabled={committing || allReverted}
						onClick={commitThisTurn}
						title={mixedCount > 0 ? t("turnCard.commitSkipsMixed", { count: mixedCount }) : undefined}
						className={`${FOOTER_BUTTON} ml-auto min-w-0 shrink! text-sky-500 hover:bg-sky-500/10 hover:text-sky-400`}
					>
						<CommitIcon className="h-3.5 w-3.5 shrink-0" />
						<span className="truncate">{t("turnCard.commitTurn")}</span>
					</button>
				) : null}
			</div>

			{files.dialog}

			{/* 默认「仅提交本轮」：取消暂存只动索引、不丢改动，错了点两下就回来；
			    「一并提交」错了则要改历史。默认值必须站在可逆的那一侧。 */}
			<ConfirmDialog
				open={askMixed !== null}
				title={t("turnCard.mixedTitle")}
				description={t("turnCard.mixedDescription")}
				confirmLabel={t("turnCard.mixedOnlyTurn")}
				detail={
					<button
						type="button"
						className="w-full rounded border border-border px-2 py-1.5 text-left text-[12px] text-muted-foreground transition-colors hover:bg-accent"
						onClick={() => {
							const target = askMixed;
							setAskMixed(null);
							if (target) void stageAndCommit(target.root, target.paths, false);
						}}
					>
						{t("turnCard.mixedIncludeAll")}
					</button>
				}
				onConfirm={() => {
					const target = askMixed;
					setAskMixed(null);
					if (target) void stageAndCommit(target.root, target.paths, true);
				}}
				onCancel={() => setAskMixed(null)}
			/>
		</div>
	);
}
