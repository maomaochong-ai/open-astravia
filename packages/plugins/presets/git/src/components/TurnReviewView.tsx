import type { DiffLineAnnotation, SelectedLineRange } from "@pierre/diffs";
import { useTranslation } from "@astravia-org/plugin-sdk";
import { Button } from "@astravia-org/ui";
import type { KeyboardEvent, ReactNode } from "react";
import { useCallback, useMemo, useState } from "react";
import { sortForList } from "../git/fileTree";
import { turnFileVersions } from "../git/fileVersions";
import { buildReviewPrompt, excerptFromPatch } from "../git/reviewPrompt";
import { getConversationApi, notifyError, resizePanel } from "../git/runtime";
import type { ReviewComment, TurnReview } from "../git/turnReview";
import { addReviewComment, clearReviewFeedback, removeReviewComment, setReviewNote, turnFileGroups } from "../git/turnReview";
import type { TurnFileChange } from "../git/turnSnapshot";
import { snapshotFileDiff } from "../git/turnSnapshot";
import { DiffSection } from "./DiffSection";
import { DiffStack } from "./DiffStack";
import { FileRow } from "./FileRow";
import { FileRows, useFileRows } from "./FileRows";
import { RedoIcon, UndoIcon } from "./icons";
import { LineCounts } from "./LineCounts";
import { ListModeButton } from "./ListModeButton";
import { IDLE_ACTION, MessageComposer } from "./MessageComposer";
import type { CommentRange } from "./ReviewAnnotations";
import { ReviewCommentComposer, ReviewCommentNote } from "./ReviewAnnotations";
import { SplitHandle } from "./SplitHandle";
import { StatusBadge } from "./StatusBadge";
import { SummaryBar } from "./SummaryBar";
import type { DiffStyle } from "./useDiffStyle";
import { useDiffStyle } from "./useDiffStyle";
import { useElementWidth } from "./useElementWidth";
import { useListMode } from "./useListMode";
import { usePatch } from "./usePatch";
import { useTurnFileActions } from "./useTurnFileActions";

// 与变更视图同一套宽窄阈值：宽到放得下「列表 + 一屏能读的 diff」才并排。
const DIFF_MIN_WIDTH = 560;
const LIST_DEFAULT_WIDTH = 264;
const LIST_MIN_WIDTH = 180;
const DIFF_RESERVED_WIDTH = 260;

/** The file to show; a higher `token` asks to scroll to it even if it is already current. */
export interface ReviewFocus {
	path: string | null;
	token: number;
}

type AnnotationData = { kind: "comment"; comment: ReviewComment } | { kind: "draft"; range: CommentRange };

function toCommentRange(range: SelectedLineRange): CommentRange {
	return {
		side: range.side ?? range.endSide ?? "additions",
		start: Math.min(range.start, range.end),
		end: Math.max(range.start, range.end),
	};
}

/**
 * The panel's "last turn" view: every file the turn changed, its diff between
 * the two turn snapshots, and a way to answer it — put files back, comment on
 * lines, then hand the comments to the agent as one message. Files something
 * else changed during the turn follow in their own section, to read only.
 */
export function TurnReviewView({
	review,
	focus,
	onFocus,
}: {
	review: TurnReview;
	/** Follows the turn card's row clicks as well as this view's own list. */
	focus: ReviewFocus;
	/** `jump` scrolls to the file; without it the file merely became the current one. */
	onFocus: (path: string, jump: boolean) => void;
}): JSX.Element {
	const { t } = useTranslation();
	const files = useTurnFileActions(review.key);
	const [measureRef, containerWidth] = useElementWidth();
	const [diffStyle, toggleDiffStyle] = useDiffStyle();
	const [listMode, toggleListMode] = useListMode();
	const [listWidth, setListWidth] = useState(LIST_DEFAULT_WIDTH);
	const [sending, setSending] = useState(false);

	const wide = containerWidth >= DIFF_MIN_WIDTH;
	const { listed: sorted, others, revertable: kept } = useMemo(() => turnFileGroups(review), [review]);
	const items = useMemo(
		() => [sorted, others].flatMap((group) => sortForList(group, listMode)).map((file) => ({ key: file.path, file })),
		[sorted, others, listMode],
	);
	const own = useFileRows(sorted, listMode);
	const foreign = useFileRows(others, listMode);
	const active = (items.find((item) => item.key === focus.path) ?? items[0])?.file;
	const commentCounts = useMemo(() => {
		const counts = new Map<string, number>();
		for (const comment of review.comments) counts.set(comment.path, (counts.get(comment.path) ?? 0) + 1);
		return counts;
	}, [review.comments]);

	const openFile = (path: string): void => {
		onFocus(path, true);
		if (!wide) resizePanel("max");
	};
	const onActiveChange = useCallback((path: string) => onFocus(path, false), [onFocus]);

	const isReverted = (file: TurnFileChange): boolean => review.reverted.has(file.path);
	const toggleFile = (file: TurnFileChange): void => files.apply([file.path], isReverted(file) ? "restore" : "revert");
	// 快照里没有大文件的内容：既撤不回也恢复不了；别人的改动只给看。
	const canToggle = (file: TurnFileChange): boolean => !file.skipped && file.source !== "other";

	const renderRow = (file: TurnFileChange, depth: number | undefined): JSX.Element => {
		const reverted = isReverted(file);
		const toggleLabel = t(reverted ? "review.restoreFile" : "review.revertFile");
		return (
			<FileRow
				key={file.path}
				path={file.path}
				origPath={file.origPath}
				depth={depth}
				active={wide && active?.path === file.path}
				dimmed={reverted}
				meta={<RowMeta file={file} reverted={reverted} comments={commentCounts.get(file.path) ?? 0} />}
				action={
					canToggle(file) && (
						<Button
							type="button"
							variant="ghost"
							size="icon-xs"
							disabled={files.busy}
							onClick={() => toggleFile(file)}
							title={toggleLabel}
							aria-label={toggleLabel}
						>
							{reverted ? <RedoIcon className="h-3.5 w-3.5" /> : <UndoIcon className="h-3.5 w-3.5" />}
						</Button>
					)
				}
				onClick={() => openFile(file.path)}
			/>
		);
	};

	const renderRows = ({ rows, toggleDir }: typeof own): JSX.Element => (
		<FileRows rows={rows} mode={listMode} activePath={wide ? (active?.path ?? null) : null} onToggleDir={toggleDir} renderFile={renderRow} />
	);

	const onSplitDrag = useCallback(
		(deltaX: number) => {
			setListWidth((w) => {
				const max = Math.max(LIST_MIN_WIDTH, containerWidth - DIFF_RESERVED_WIDTH);
				return Math.max(LIST_MIN_WIDTH, Math.min(max, w + deltaX));
			});
		},
		[containerWidth],
	);

	const send = useCallback(async (): Promise<void> => {
		const prompt = buildReviewPrompt(review, t);
		if (!prompt || sending) return;
		setSending(true);
		try {
			const result = await getConversationApi().sendPrompt(prompt);
			if (result.status === "failed") throw new Error(result.error?.message ?? "sendPrompt failed");
			clearReviewFeedback(review.key);
		} catch (error) {
			notifyError(t("review.sendFailed"), error);
		} finally {
			setSending(false);
		}
	}, [review, sending, t]);

	const hasFeedback = review.note.trim().length > 0 || review.comments.length > 0;

	const onNoteKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
		if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
			event.preventDefault();
			void send();
		}
	};

	const restoring = kept.length === 0;
	const revertAllLabel = t(restoring ? "review.restoreAll" : "review.revertAll");

	return (
		<div ref={measureRef} className="flex min-h-0 flex-1 overflow-hidden">
			<div
				className={
					wide
						? "relative flex min-h-0 shrink-0 flex-col overflow-hidden"
						: "flex min-h-0 flex-1 flex-col overflow-hidden"
				}
				style={wide ? { width: listWidth } : undefined}
			>
				<MessageComposer
					value={review.note}
					onChange={(event) => setReviewNote(review.key, event.target.value)}
					onKeyDown={onNoteKeyDown}
					aria-label={t("review.feedbackTitle")}
					placeholder={t("review.notePlaceholder")}
					notice={
						review.comments.length > 0 && (
							<span className="text-[var(--git-note)]">{t("review.commentCount", { count: review.comments.length })}</span>
						)
					}
					action={
						<Button
							type="button"
							disabled={!hasFeedback || sending}
							onClick={() => void send()}
							className={`w-full text-[12.5px] ${hasFeedback ? "" : IDLE_ACTION}`}
						>
							<span aria-hidden className="icon-[solar--plain-linear] size-3.5" />
							{sending ? t("review.sending") : t("review.send")}
						</Button>
					}
				/>
				<SummaryBar
					label={t("list.files", { count: sorted.length })}
					counts={<LineCounts additions={review.additions} deletions={review.deletions} />}
					action={
						<>
							<ListModeButton mode={listMode} onToggle={toggleListMode} />
							{sorted.length > 0 && (
								<Button
									type="button"
									size="icon-xs"
									variant="ghost"
									disabled={files.busy}
									title={revertAllLabel}
									aria-label={revertAllLabel}
									onClick={() => files.apply((restoring ? sorted : kept).map((file) => file.path), restoring ? "restore" : "revert")}
								>
									{restoring ? <RedoIcon className="size-3.5" /> : <UndoIcon className="size-3.5" />}
								</Button>
							)}
						</>
					}
				/>
				<div className="min-h-0 flex-1 overflow-y-auto pb-1">
					{renderRows(own)}
					{review.unverified && <p className="m-0 px-3 py-1.5 text-[11px] text-muted-foreground">{t("turnCard.unverified")}</p>}
					{others.length > 0 && (
						<>
							<div className="px-3 pb-1 pt-3 text-[11px] font-semibold text-muted-foreground" title={t("review.otherHint")}>
								{t("review.otherSection", { count: others.length })}
							</div>
							{renderRows(foreign)}
						</>
					)}
				</div>
				{wide && <SplitHandle onDrag={onSplitDrag} />}
			</div>

			{wide && (
				<div className="flex min-w-0 flex-1 flex-col">
					<DiffStack
						items={items}
						activeKey={active?.path ?? null}
						focusToken={focus.token}
						onActiveChange={onActiveChange}
						renderItem={({ file }, state) => (
							<TurnDiff
								// 换了一轮就是另一份 diff，没写完的批注也不该留着。
								key={`${review.before}:${review.after}`}
								review={review}
								file={file}
								{...state}
								diffStyle={diffStyle}
								onToggleDiffStyle={toggleDiffStyle}
								actions={
									canToggle(file) && (
										<Button type="button" size="xs" variant="ghost" disabled={files.busy} onClick={() => toggleFile(file)}>
											{isReverted(file) ? <RedoIcon className="size-3.5" /> : <UndoIcon className="size-3.5" />}
											{t(isReverted(file) ? "review.restoreFile" : "review.revertFile")}
										</Button>
									)
								}
							/>
						)}
					/>
				</div>
			)}
			{files.dialog}
		</div>
	);
}

/** What the end of a file's row says: its comments, its line counts or why it has none, then its status letter. */
function RowMeta({ file, reverted, comments }: { file: TurnFileChange; reverted: boolean; comments: number }): JSX.Element {
	const { t } = useTranslation();
	const state = (): ReactNode => {
		// 已撤回的行已经划掉，不再重复写字。
		if (reverted) return null;
		if (file.source === "other") return <span title={t("review.otherHint")}>{t("review.otherTag")}</span>;
		if (file.skipped) return <span title={t("review.skippedBanner")}>{t("review.skippedTag")}</span>;
		return <LineCounts additions={file.additions} deletions={file.deletions} />;
	};
	return (
		<>
			{comments > 0 && <span className="text-[var(--git-note)]">{t("review.commentCount", { count: comments })}</span>}
			{file.source === "mixed" && !reverted && (
				<span className="text-[var(--git-note)]" title={t("review.mixedHint")}>
					{t("review.mixedTag")}
				</span>
			)}
			{state()}
			<span className={`flex ${reverted ? "opacity-40" : ""}`} title={reverted ? t("review.revertedTag") : undefined}>
				<StatusBadge code={file.code} />
			</span>
		</>
	);
}

/** One file's change during the turn, with comments laid under the lines they are about. */
function TurnDiff({
	review,
	file,
	active,
	near,
	diffStyle,
	onToggleDiffStyle,
	actions,
}: {
	review: TurnReview;
	file: TurnFileChange;
	active: boolean;
	near: boolean;
	diffStyle: DiffStyle;
	onToggleDiffStyle: () => void;
	actions: ReactNode;
}): JSX.Element {
	const { t } = useTranslation();
	const [draft, setDraft] = useState<CommentRange | null>(null);
	const { repo, before, after } = review;
	const load = useCallback(() => snapshotFileDiff(repo, before, after, file), [repo, before, after, file]);
	const state = usePatch(load, !file.skipped && (active || near));
	const { patch } = state;
	const binaryVersions = useMemo(() => turnFileVersions(repo, before, after, file), [repo, before, after, file]);

	const comments = useMemo(() => review.comments.filter((comment) => comment.path === file.path), [review.comments, file.path]);

	const annotations = useMemo<DiffLineAnnotation<AnnotationData>[]>(() => {
		const out: DiffLineAnnotation<AnnotationData>[] = comments.map((comment) => ({
			side: comment.side,
			lineNumber: comment.end,
			metadata: { kind: "comment", comment },
		}));
		if (draft) out.push({ side: draft.side, lineNumber: draft.end, metadata: { kind: "draft", range: draft } });
		return out;
	}, [comments, draft]);

	const onCommentRange = useCallback((range: SelectedLineRange) => setDraft(toCommentRange(range)), []);

	const renderAnnotation = useCallback(
		(annotation: DiffLineAnnotation<AnnotationData>) => {
			const data = annotation.metadata;
			if (data.kind === "comment") {
				return <ReviewCommentNote comment={data.comment} onRemove={() => removeReviewComment(review.key, data.comment.id)} />;
			}
			return (
				<ReviewCommentComposer
					range={data.range}
					onCancel={() => setDraft(null)}
					onSubmit={(body) => {
						addReviewComment(review.key, {
							path: file.path,
							side: data.range.side,
							start: data.range.start,
							end: data.range.end,
							body,
							excerpt: patch ? excerptFromPatch(patch, data.range.side, data.range.start, data.range.end) : [],
						});
						setDraft(null);
					}}
				/>
			);
		},
		[review.key, file.path, patch],
	);

	const reverted = review.reverted.has(file.path);
	// 撤回后 diff 仍是「本轮改了什么」，只是提示它眼下不在工作区里。
	const banner = file.skipped
		? t("review.skippedBanner")
		: file.source === "other"
			? t("review.otherBanner")
			: reverted
				? t("review.revertedBanner")
				: file.source === "mixed"
					? t("review.mixedBanner")
					: null;

	return (
		<DiffSection<AnnotationData>
			path={file.path}
			origPath={file.origPath}
			active={active}
			state={state}
			diffStyle={diffStyle}
			onToggleDiffStyle={onToggleDiffStyle}
			actions={actions}
			banner={banner}
			hideDiff={file.skipped}
			binaryVersions={binaryVersions}
			annotations={annotations}
			renderAnnotation={renderAnnotation}
			onCommentRange={file.binary ? undefined : onCommentRange}
		/>
	);
}
