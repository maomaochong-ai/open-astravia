import { useTranslation } from "@astravia-org/plugin-sdk";
import {
	ButtonGroupItem,
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@astravia-org/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import {
	aheadBehind,
	currentBranch,
	defaultRemote,
	diffStat,
	gitFetch,
	gitPublishBranch,
	gitPull,
	gitPush,
	gitSync,
	hasUpstream,
} from "../git/run";
import { emitRefreshSignal, notifyError, onRefreshSignal } from "../git/runtime";
import { ConfirmDialog } from "./ConfirmDialog";
import { ChevronIcon, FetchIcon, PullIcon, PushIcon, RefreshIcon, SyncIcon } from "./icons";

type ActionKind = "fetch" | "pull" | "push" | "sync";

/** A branch with no upstream, pending the user's go-ahead to publish it. */
interface PendingPublish {
	branch: string;
	remote: string;
}

/**
 * Everything between this branch and its remote, at the end of the panel's top
 * bar: one press syncs, the menu holds the single steps. The counts say how far
 * apart the two are and reload on the shared refresh signal. Renders items for
 * the `ButtonGroup` it sits in.
 */
export function GitActions({ root, onRefresh }: { root: string; onRefresh: () => void }): JSX.Element {
	const { t } = useTranslation();
	const [ab, setAb] = useState<{ ahead: number; behind: number } | null>(null);
	const [stat, setStat] = useState({ additions: 0, deletions: 0, untrackedTruncated: false });
	const [busy, setBusy] = useState<ActionKind | null>(null);
	const [pendingPublish, setPendingPublish] = useState<PendingPublish | null>(null);
	// Reloads overlap (refresh signal + post-action), and they finish out of order;
	// only the newest one may write state.
	const reloadIdRef = useRef(0);

	const reload = useCallback(() => {
		const id = ++reloadIdRef.current;
		aheadBehind(root)
			.then((value) => {
				if (id === reloadIdRef.current) setAb(value);
			})
			.catch(() => {
				if (id === reloadIdRef.current) setAb(null);
			});
		diffStat(root)
			.then((value) => {
				if (id === reloadIdRef.current) setStat(value);
			})
			.catch(() => {});
	}, [root]);

	useEffect(() => {
		reload();
		return onRefreshSignal(reload);
	}, [reload]);

	/**
	 * Run one toolbar action with the shared busy/error handling. `fn` may return
	 * "deferred" to hand control to a dialog instead of finishing the action.
	 */
	const runAction = useCallback(
		(kind: ActionKind, fn: () => Promise<"done" | "deferred">) => {
			if (busy) return;
			setBusy(kind);
			fn()
				.then((outcome) => {
					if (outcome !== "done") return;
					emitRefreshSignal();
					reload();
				})
				.catch((err: unknown) => notifyError(String(err instanceof Error ? err.message : err), err))
				.finally(() => setBusy(null));
		},
		[busy, reload],
	);

	/**
	 * Pushing an unpublished branch: bare `git push` fails outright ("has no
	 * upstream branch"), which every freshly created branch would hit. Resolve the
	 * branch + remote and ask, rather than silently writing tracking config.
	 */
	const preflightPush = useCallback(async (): Promise<"done" | "deferred"> => {
		if (await hasUpstream(root)) return "done";
		const [branch, remote] = await Promise.all([currentBranch(root), defaultRemote(root)]);
		if (!branch) throw new Error(t("error.detachedHead"));
		if (!remote) throw new Error(t("error.noRemote"));
		setPendingPublish({ branch, remote });
		return "deferred";
	}, [root, t]);

	const handlePush = useCallback(() => {
		runAction("push", async () => {
			const outcome = await preflightPush();
			if (outcome !== "done") return outcome;
			await gitPush(root);
			return "done";
		});
	}, [runAction, preflightPush, root]);

	// Syncing an unpublished branch has nothing to pull; publishing IS the sync.
	const handleSync = useCallback(() => {
		runAction("sync", async () => {
			const outcome = await preflightPush();
			if (outcome !== "done") return outcome;
			await gitSync(root);
			return "done";
		});
	}, [runAction, preflightPush, root]);

	const confirmPublish = useCallback(() => {
		const target = pendingPublish;
		if (!target) return;
		setPendingPublish(null);
		runAction("push", async () => {
			await gitPublishBranch(root, target.remote, target.branch);
			return "done";
		});
	}, [pendingPublish, runAction, root]);

	const entries: Array<{ label: string; icon: JSX.Element; count?: string; onSelect: () => void }> = [
		{ label: t("action.fetch"), icon: <FetchIcon className="size-3.5" />, onSelect: () => runAction("fetch", async () => (await gitFetch(root), "done")) },
		{
			label: t("action.pull"),
			icon: <PullIcon className="size-3.5" />,
			count: ab && ab.behind > 0 ? `↓${ab.behind}` : undefined,
			onSelect: () => runAction("pull", async () => (await gitPull(root), "done")),
		},
		{ label: t("action.push"), icon: <PushIcon className="size-3.5" />, count: ab && ab.ahead > 0 ? `↑${ab.ahead}` : undefined, onSelect: handlePush },
	];

	return (
		<>
			<ButtonGroupItem
				icon={<SyncIcon className={`size-3.5 ${busy ? "animate-spin" : ""}`} />}
				label={
					<span className="flex items-center gap-1.5 tabular-nums">
						{/* 窄面板里只留图标和数字。 */}
						<span className="@max-[520px]:hidden">{t("action.syncLabel")}</span>
						{ab && ab.behind > 0 && <span className="text-sky-500">↓{ab.behind}</span>}
						{ab && ab.ahead > 0 && <span className="text-[var(--git-added)]">↑{ab.ahead}</span>}
					</span>
				}
				disabled={busy !== null}
				title={t("action.sync")}
				aria-label={t("action.sync")}
				onClick={handleSync}
				className="px-2.5 text-[12px]"
			/>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<ButtonGroupItem
						icon={<ChevronIcon className="size-3.5" />}
						disabled={busy !== null}
						title={t("action.syncMore")}
						aria-label={t("action.syncMore")}
						className="w-7"
					/>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end" data-astravia-plugin-root="git">
					{entries.map(({ label, icon, count, onSelect }) => (
						<DropdownMenuItem key={label} onSelect={onSelect}>
							{icon}
							{label}
							{count && <span className="ml-auto pl-6 text-[11px] tabular-nums text-muted-foreground">{count}</span>}
						</DropdownMenuItem>
					))}
					<DropdownMenuSeparator />
					<DropdownMenuItem onSelect={onRefresh}>
						<RefreshIcon className="size-3.5" />
						{t("action.refresh")}
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>

			{stat.additions > 0 && (
				<span
					className="text-[11px] font-medium leading-none tabular-nums text-emerald-500/90"
					title={stat.untrackedTruncated ? t("stat.untrackedTruncated") : undefined}
				>
					+{stat.additions}
					{stat.untrackedTruncated && "+"}
				</span>
			)}
			{stat.deletions > 0 && (
				<span className="text-[11px] font-medium leading-none tabular-nums text-rose-500/90">−{stat.deletions}</span>
			)}

			<ConfirmDialog
				open={pendingPublish !== null}
				title={t("publish.title")}
				description={
					pendingPublish
						? t("publish.description", { branch: pendingPublish.branch, remote: pendingPublish.remote })
						: undefined
				}
				confirmLabel={t("publish.confirm")}
				onConfirm={confirmPublish}
				onCancel={() => setPendingPublish(null)}
			/>
		</>
	);
}
