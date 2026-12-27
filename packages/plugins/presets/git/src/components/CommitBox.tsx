import { useTranslation } from "@astravia-org/plugin-sdk";
import { Button } from "@astravia-org/ui";
import type { KeyboardEvent } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { resolveDiffScope } from "../git/aiContext";
import { generateCommitMessage } from "../git/aiMessage";
import { loadDraft, saveDraft } from "../git/draftStore";
import { planCommit } from "../git/commitFlow";
import { readMergeMessage } from "../git/mergeMsg";
import { gitCommit, gitPush, headCommitMessage } from "../git/run";
import { emitRefreshSignal, notifyError, onCommitRequest } from "../git/runtime";
import type { StatusGroups } from "../git/types";
import { CommitActionRow } from "./CommitActionRow";
import { ConfirmDialog } from "./ConfirmDialog";
import { SparkleIcon } from "./icons";
import { MessageComposer } from "./MessageComposer";
import { useGitSettings } from "./useGitSettings";

/** Draft writes are debounced so typing does not hit storage on every keystroke. */
const DRAFT_SAVE_DEBOUNCE_MS = 500;

type Pending = "commit" | "commitPush" | "amend" | null;

/**
 * Message box + commit controls, pinned above the change sections.
 *
 * It deliberately sits in the same column as the file list: committing is an
 * action on that list, and in the narrow panel (the common case) the two are the
 * only things on screen.
 */
export function CommitBox({ root, groups }: { root: string; groups: StatusGroups }): JSX.Element {
	const { t } = useTranslation();
	const settings = useGitSettings();
	const [message, setMessage] = useState("");
	const [pending, setPending] = useState<Pending>(null);
	const [generating, setGenerating] = useState(false);
	const [askOverwrite, setAskOverwrite] = useState(false);
	const abortRef = useRef<AbortController | null>(null);
	const textareaRef = useRef<HTMLTextAreaElement>(null);
	// Guards the draft effect from writing back the draft it just loaded.
	const hydratedRef = useRef(false);

	const hasStaged = groups.staged.length > 0;
	const hasConflicts = groups.conflict.length > 0;
	const hasAnyChange = groups.staged.length + groups.unstaged.length > 0;
	// 「能不能提交」「要不要顺手全暂存」只在 git/commitFlow.ts 里定一次，顶栏气泡用的是同一份判断。
	const { stageAll, blocked } = planCommit(groups, message);

	// 载入该仓库的草稿；没有草稿时用 git 为进行中的合并准备好的 MERGE_MSG 兜底。
	useEffect(() => {
		let alive = true;
		hydratedRef.current = false;
		void (async () => {
			const draft = await loadDraft(root);
			const initial = draft.length > 0 ? draft : ((await readMergeMessage(root)) ?? "");
			if (!alive) return;
			setMessage(initial);
			hydratedRef.current = true;
		})();
		return () => {
			alive = false;
		};
	}, [root]);

	useEffect(() => {
		if (!hydratedRef.current) return;
		const timer = setTimeout(() => void saveDraft(root, message), DRAFT_SAVE_DEBOUNCE_MS);
		return () => clearTimeout(timer);
	}, [root, message]);

	const disabledReason = blocked === "conflict" ? t("commit.blockedByConflicts") : blocked === "empty" ? t("commit.nothingToCommit") : null;
	const canCommit = pending === null && disabledReason === null && message.trim().length > 0;

	const run = useCallback(
		(kind: Exclude<Pending, null>, task: () => Promise<void>) => {
			setPending(kind);
			task()
				.then(async () => {
					setMessage("");
					await saveDraft(root, "");
					emitRefreshSignal();
				})
				.catch((err: unknown) => notifyError(t("commit.failed"), err))
				.finally(() => setPending(null));
		},
		[root, t],
	);

	const commit = useCallback(() => {
		if (!canCommit) return;
		run("commit", async () => {
			await gitCommit(root, message, { stageAll });
			// 配置开了「提交后自动推送」时，主按钮就等于提交并推送。
			if (settings.pushAfterCommit) await gitPush(root);
		});
	}, [canCommit, run, root, message, stageAll, settings.pushAfterCommit]);

	const commitAndPush = useCallback(() => {
		if (!canCommit) return;
		run("commitPush", async () => {
			await gitCommit(root, message, { stageAll });
			await gitPush(root);
		});
	}, [canCommit, run, root, message, stageAll]);

	const amend = useCallback(() => {
		if (pending !== null || hasConflicts) return;
		run("amend", async () => {
			// Amending with an empty box would wipe the previous message; reuse it.
			const text = message.trim().length > 0 ? message : await headCommitMessage(root);
			await gitCommit(root, text, { stageAll, amend: true });
		});
	}, [pending, hasConflicts, run, root, message, stageAll]);

	/**
	 * Generate into the box. The scope comes from the same function the commit path
	 * uses, so the message always describes exactly what the button will commit.
	 */
	const generate = useCallback(() => {
		if (generating || pending !== null || !hasAnyChange) return;
		const controller = new AbortController();
		abortRef.current = controller;
		setGenerating(true);
		void generateCommitMessage({
			root,
			scope: resolveDiffScope(hasStaged),
			template: settings.messageTemplate,
			modelKey: settings.modelKey ?? undefined,
			signal: controller.signal,
			// 流式回填：生成期间 textarea 只读，避免光标与流入的文本打架。
			onDelta: (text) => setMessage(text),
		})
			.then((text) => setMessage(text))
			.catch((err: unknown) => {
				if (controller.signal.aborted) return;
				const raw = err instanceof Error ? err.message : String(err);
				if (raw === "empty-diff") notifyError(t("ai.emptyDiff"));
				else notifyError(t("ai.failed"), err);
			})
			.finally(() => {
				abortRef.current = null;
				setGenerating(false);
			});
	}, [generating, pending, hasAnyChange, root, hasStaged, settings.messageTemplate, settings.modelKey, t]);

	// 已有内容时先问一句，避免一键抹掉用户手写的信息。
	const requestGenerate = useCallback(() => {
		if (message.trim().length > 0) setAskOverwrite(true);
		else generate();
	}, [message, generate]);

	// turn 卡把本轮文件暂存好之后会点过来：聚焦输入框并顺手起一份草稿。
	useEffect(
		() =>
			onCommitRequest((requestedRoot) => {
				if (requestedRoot !== root) return;
				textareaRef.current?.focus();
				requestGenerate();
			}),
		[root, requestGenerate],
	);

	const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
		if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
			event.preventDefault();
			commit();
		}
	};

	const label =
		pending !== null
			? t("commit.running")
			: stageAll
				? t("commit.stageAllAndCommit")
				: settings.pushAfterCommit
					? t("commit.andPush")
					: t("commit.action");

	return (
		<>
			<MessageComposer
				ref={textareaRef}
				value={message}
				readOnly={generating}
				onChange={(event) => setMessage(event.target.value)}
				onKeyDown={onKeyDown}
				aria-label={t("commit.title")}
				placeholder={t("commit.placeholder")}
				// pre-commit 钩子可能跑很久，必须给出「还在跑」的明确信号。
				notice={pending !== null ? t("commit.hookHint") : undefined}
				tool={
					<Button
						type="button"
						variant="ghost"
						size="icon-xs"
						disabled={pending !== null || (!generating && !hasAnyChange)}
						title={generating ? t("ai.stop") : t("ai.generateHint")}
						aria-label={generating ? t("ai.stop") : t("ai.generate")}
						onClick={() => (generating ? abortRef.current?.abort() : requestGenerate())}
						className={generating ? "git-ai-accent" : undefined}
					>
						{/* 生成中变色并呼吸：它是「正在写」的信号，再点一下就停。 */}
						<SparkleIcon className={`size-4 ${generating ? "animate-pulse" : ""}`} />
					</Button>
				}
				action={
					<CommitActionRow
						label={label}
						moreLabel={t("commit.more")}
						canCommit={canCommit}
						busy={pending !== null}
						disabledReason={disabledReason}
						extras={[
							{ id: "commit-push", label: t("commit.andPush"), onSelect: commitAndPush, disabled: !canCommit },
							{ id: "amend", label: t("commit.amend"), onSelect: amend, disabled: pending !== null || hasConflicts },
						]}
						onCommit={commit}
					/>
				}
			/>

			<ConfirmDialog
				open={askOverwrite}
				title={t("ai.overwriteTitle")}
				description={t("ai.overwriteDescription")}
				confirmLabel={t("ai.overwriteConfirm")}
				onConfirm={() => {
					setAskOverwrite(false);
					generate();
				}}
				onCancel={() => setAskOverwrite(false)}
			/>
		</>
	);
}
