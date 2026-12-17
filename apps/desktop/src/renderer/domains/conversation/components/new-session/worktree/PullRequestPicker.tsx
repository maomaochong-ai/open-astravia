import { StagePickerListView, type StagePickerOptionView } from "@astravia-org/theme-ui/chat/StagePickerListView";
import type { TFunction } from "i18next";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { PullRequestListing, PullRequestSummary } from "@/shared/worktrees-ipc";

export interface PickedPullRequest {
	readonly number: number;
	readonly title: string | null;
	/** 检出后的本地分支；只填了编号、不知道详情时为 null。 */
	readonly branch: string | null;
}

interface PullRequestPickerProps {
	readonly projectCwd: string;
	readonly onBack: () => void;
	readonly onPick: (pr: PickedPullRequest) => void;
}

const SEARCH_THRESHOLD = 6;

/** 从 PR 开始（ADR-0172 第三期）：列出仓库的开放 PR；读不到列表时可以直接填编号。 */
export function PullRequestPicker({ projectCwd, onBack, onPick }: PullRequestPickerProps): JSX.Element {
	const { t } = useTranslation("chat");
	const [listing, setListing] = useState<PullRequestListing | null | "loading">("loading");
	const [query, setQuery] = useState("");
	const [manual, setManual] = useState("");

	const load = useCallback(() => {
		setListing("loading");
		return window.astravia.worktrees
			.listPullRequests(projectCwd)
			.catch(() => null)
			.then((next) => setListing(next));
	}, [projectCwd]);

	useEffect(() => {
		let cancelled = false;
		void window.astravia.worktrees
			.listPullRequests(projectCwd)
			.catch(() => null)
			.then((next) => {
				if (!cancelled) setListing(next);
			});
		return () => {
			cancelled = true;
		};
	}, [projectCwd]);

	const pulls = listing !== "loading" && listing?.status === "ok" ? listing.pulls : [];
	const normalized = query.trim().toLowerCase();
	const visible = pulls.filter(
		(pr) =>
			!normalized ||
			String(pr.number).includes(normalized.replace(/^#/, "")) ||
			pr.title.toLowerCase().includes(normalized) ||
			pr.headRef.toLowerCase().includes(normalized),
	);
	const options = visible.map<StagePickerOptionView>((pr) => ({
		key: String(pr.number),
		title: `#${pr.number} ${pr.title}`,
		subtitle: subtitleOf(pr, t),
		icon: "icon-[mdi--source-pull]",
		selected: false,
	}));

	const pick = (key: string | null) => {
		const pr = pulls.find((item) => String(item.number) === key);
		if (pr) onPick({ number: pr.number, title: pr.title || null, branch: branchOf(pr) });
	};

	const manualNumber = /^#?(\d{1,9})$/.exec(manual.trim())?.[1];
	const message =
		listing === "loading"
			? null
			: listing === null || listing.status === "no-github"
				? t("newSession.worktree.prNoGitHub")
				: listing.status === "unavailable"
					? t("newSession.worktree.prUnavailable", { repo: listing.repo })
					: null;
	const canEnterNumber = listing !== "loading" && listing !== null && listing.status !== "no-github";

	return (
		<div className="flex w-[min(380px,calc(100vw-64px))] flex-col gap-4">
			<h2 className="px-1.5 text-[20px] font-semibold text-foreground">{t("newSession.worktree.prTitle")}</h2>
			{message ? (
				<p className="px-1.5 text-[13px] text-muted-foreground">{message}</p>
			) : (
				<StagePickerListView
					status={listing === "loading" ? "loading" : "ready"}
					sections={[{ listLabel: t("newSession.worktree.prTitle"), options }]}
					labels={{
						searchPlaceholder: t("newSession.worktree.prSearch"),
						clear: t("newSession.worktree.back"),
						empty: pulls.length === 0 ? t("newSession.worktree.prNone") : t("newSession.worktree.empty"),
						loading: t("newSession.worktree.prLoading"),
					}}
					searchVisible={pulls.length >= SEARCH_THRESHOLD}
					query={query}
					clearVisible={false}
					onQueryChange={setQuery}
					onSelect={pick}
				/>
			)}
			{canEnterNumber ? (
				<form
					className="mx-1.5 flex items-center gap-2"
					onSubmit={(event) => {
						event.preventDefault();
						if (manualNumber) onPick({ number: Number(manualNumber), title: null, branch: null });
					}}
				>
					<input
						value={manual}
						inputMode="numeric"
						placeholder={t("newSession.worktree.prNumberPlaceholder")}
						aria-label={t("newSession.worktree.prNumberPlaceholder")}
						onChange={(event) => setManual(event.target.value)}
						className="h-10 min-w-0 flex-1 rounded-full bg-muted px-4 text-[13px] text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-card"
					/>
					<button
						type="submit"
						disabled={!manualNumber}
						className="h-9 shrink-0 rounded-full bg-foreground px-4 text-[13px] font-medium text-background transition-opacity disabled:opacity-40"
					>
						{t("newSession.worktree.prOpenNumber")}
					</button>
				</form>
			) : null}
			<div className="flex items-center justify-between px-1.5">
				<button
					type="button"
					onClick={onBack}
					className="text-[13px] text-muted-foreground transition-colors hover:text-foreground"
				>
					{t("newSession.worktree.back")}
				</button>
				{listing !== "loading" && listing?.status === "unavailable" ? (
					<button
						type="button"
						onClick={() => void load()}
						className="text-[13px] text-muted-foreground transition-colors hover:text-foreground"
					>
						{t("newSession.worktree.prRetry")}
					</button>
				) : null}
			</div>
		</div>
	);
}

function branchOf(pr: PullRequestSummary): string {
	return pr.crossRepository ? `pr/${pr.number}` : pr.headRef;
}

function subtitleOf(pr: PullRequestSummary, t: TFunction<"chat">): string {
	const parts = [pr.author ? `@${pr.author}` : null, branchOf(pr), pr.draft ? t("newSession.worktree.prDraft") : null];
	return parts.filter(Boolean).join(" · ");
}
