import { useActiveConversation, useActivityTab, useTranslation } from "@astravia-org/plugin-sdk";
import { SegmentedControl } from "@astravia-org/theme-ui/plugin-ui";
import { Button, ButtonGroup } from "@astravia-org/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { countChanges, parseStatus } from "../git/parseStatus";
import { initRepo, resolveRepoRoot, statusPorcelain } from "../git/run";
import { getGitCommand, invalidateGitTabProbe, onRefreshSignal } from "../git/runtime";
import { isGitAvailable } from "../git/tab-visibility";
import { onReviewRequest, takeReviewRequest, turnFileGroups } from "../git/turnReview";
import type { StatusGroups } from "../git/types";
import { BranchBar } from "./BranchBar";
import { acquireDiffHighlighter } from "./diffHighlighterLifecycle";
import { GitActions } from "./GitActions";
import { GitChanges } from "./GitChanges";
import { GraphView } from "./graph/GraphView";
import { GitIcon, RefreshIcon } from "./icons";
import { InitRepoCta } from "./InitRepoCta";
import { NoGitCta } from "./NoGitCta";
import type { ReviewFocus } from "./TurnReviewView";
import { TurnReviewView } from "./TurnReviewView";
import { useTurnReview } from "./useTurnReview";

type ViewTab = "review" | "changes" | "graph";

type State =
	| { kind: "loading" }
	| { kind: "no-cwd" }
	| { kind: "not-repo" }
	| { kind: "no-git" }
	| { kind: "ready"; root: string; groups: StatusGroups }
	| { kind: "error"; message: string };

export function GitPanel(): JSX.Element {
	const { cwd } = useActivityTab();
	const { t } = useTranslation();
	const [state, setState] = useState<State>({ kind: "loading" });
	const [view, setView] = useState<ViewTab>("changes");
	// 从「最近提交」点进历史时要直接打开的提交；从标签切过去时没有。
	const [openHash, setOpenHash] = useState<string | null>(null);
	const [graphReloadToken, setGraphReloadToken] = useState(0);
	const [reviewFocus, setReviewFocus] = useState<ReviewFocus>({ path: null, token: 0 });
	const loadIdRef = useRef(0);
	useEffect(() => acquireDiffHighlighter(), []);
	const focusReview = useCallback((path: string, jump: boolean) => {
		setReviewFocus((prev) => ({ path, token: jump ? prev.token + 1 : prev.token }));
	}, []);
	// 面板跟着活动面板的工作空间走，本轮审阅还要看是哪个会话：同一目录的会话各有一份。
	const conversation = useActiveConversation();
	const review = useTurnReview({ id: conversation.id, cwd, sessionPath: conversation.sessionPath });
	const reviewKey = review?.key;

	// 会话里的 turn 卡点「审阅」或某个文件：切到本轮视图并定位到那个文件。
	// 面板可能是被这次点击才打开的，挂载时先领一次停放的请求。
	useEffect(() => {
		const claim = (): void => {
			const request = takeReviewRequest(reviewKey);
			if (!request) return;
			setView("review");
			if (request.path) focusReview(request.path, true);
		};
		claim();
		return onReviewRequest(claim);
	}, [reviewKey, focusReview]);

	// 本轮视图跟着审阅走：新一轮开始（或没有改动）时它消失，回到变更视图。
	const activeView: ViewTab = view === "review" && !review ? "changes" : view;
	// 不是 Git 仓库的目录（SVN 检出、普通文件夹）也有本轮审阅，快照存在影子仓库里；
	// 那里没有变更列表和历史可看，面板只剩「本轮」一个视图。
	const shadowReview = review?.repo.kind === "shadow" && (state.kind === "not-repo" || state.kind === "no-git") ? review : null;

	const load = useCallback(async (): Promise<void> => {
		const id = ++loadIdRef.current;
		if (!cwd) {
			setState({ kind: "no-cwd" });
			return;
		}
		try {
			const root = await resolveRepoRoot(cwd);
			if (id !== loadIdRef.current) return;
			if (!root) {
				// rev-parse 失败既可能是「不是仓库」，也可能是没装 git；后者给安装引导而不是「初始化仓库」。
				const available = await isGitAvailable(getGitCommand(), cwd);
				if (id !== loadIdRef.current) return;
				setState({ kind: available ? "not-repo" : "no-git" });
				return;
			}
			const raw = await statusPorcelain(root);
			if (id !== loadIdRef.current) return;
			setState({ kind: "ready", root, groups: parseStatus(raw) });
		} catch (err) {
			if (id !== loadIdRef.current) return;
			setState({ kind: "error", message: err instanceof Error ? err.message : String(err) });
		}
	}, [cwd]);

	// Initial + cwd change.
	useEffect(() => {
		setState({ kind: "loading" });
		void load();
	}, [load]);

	// Refresh on global signals (agent turn-end) and when the window regains focus.
	useEffect(() => {
		const off = onRefreshSignal(() => void load());
		const onFocus = (): void => void load();
		window.addEventListener("focus", onFocus);
		return () => {
			off();
			window.removeEventListener("focus", onFocus);
		};
	}, [load]);

	const handleInit = useCallback(async (): Promise<void> => {
		if (!cwd) return;
		await initRepo(cwd);
		// 仓库刚被初始化：标签卡要从未上栏的「+」池挪到栏上，探测结论必须重算。
		invalidateGitTabProbe(cwd);
		await load();
		await load();
	}, [cwd, load]);

	const switchView = useCallback((next: ViewTab) => {
		setOpenHash(null);
		setView(next);
	}, []);
	const openCommit = useCallback((hash: string) => {
		setOpenHash(hash);
		setView("graph");
	}, []);

	const count = state.kind === "ready" ? countChanges(state.groups) : null;

	const handleRefresh = useCallback(() => {
		if (activeView === "graph") setGraphReloadToken((n) => n + 1);
		else void load();
	}, [activeView, load]);

	// 视图切换用宿主的 SegmentedControl，外观由 git-tabs 改成幽灵按钮。
	// 「本轮」只在上一轮确实改了文件时出现，排在最前：它是刚发生的事。
	const viewItems = useMemo(
		() => [
			...(review ? [{ key: "review" as ViewTab, label: t("view.tabReview"), count: turnFileGroups(review).listed.length }] : []),
			{ key: "changes" as ViewTab, label: t("view.tabChanges"), count: count ?? undefined },
			{ key: "graph" as ViewTab, label: t("view.tabGraph") },
		],
		[review, count, t],
	);

	return (
		<div className="git-panel flex h-full flex-col bg-panel">
			<div className="@container shrink-0">
				<div className="flex h-11 items-center gap-2 px-2">
					{state.kind === "ready" ? (
						<>
							<SegmentedControl items={viewItems} value={activeView} onChange={switchView} className="git-tabs" />
							<ButtonGroup blur={false} className="ml-auto">
								<BranchBar root={state.root} />
								<GitActions root={state.root} onRefresh={handleRefresh} />
							</ButtonGroup>
						</>
					) : (
						<>
							<div className="flex items-center gap-2 pl-1 text-[13px] font-medium text-foreground">
								{!shadowReview && <GitIcon className="h-3.5 w-3.5 text-muted-foreground" />}
								{t(shadowReview ? "view.tabReview" : "panel.title")}
							</div>
							<Button type="button" variant="ghost" size="icon-xs" onClick={handleRefresh} title={t("action.refresh")} className="ml-auto">
								<RefreshIcon className="h-3.5 w-3.5" />
							</Button>
						</>
					)}
				</div>
			</div>

			{state.kind === "loading" && <div className="px-4 py-4 text-[12px] text-muted-foreground">{t("state.loading")}</div>}
			{state.kind === "no-cwd" && <div className="px-4 py-4 text-[12px] text-muted-foreground">{t("state.noCwd")}</div>}
			{state.kind === "error" && <div className="px-4 py-4 text-[12px] text-destructive">{state.message}</div>}
			{shadowReview ? (
				<TurnReviewView review={shadowReview} focus={reviewFocus} onFocus={focusReview} />
			) : (
				<>
					{state.kind === "not-repo" && <InitRepoCta onInit={handleInit} />}
					{state.kind === "no-git" && <NoGitCta onRecheck={load} />}
				</>
			)}
			{state.kind === "ready" &&
				(activeView === "graph" ? (
					<GraphView root={state.root} reloadToken={graphReloadToken} initialHash={openHash} />
				) : activeView === "review" && review ? (
					<TurnReviewView review={review} focus={reviewFocus} onFocus={focusReview} />
				) : (
					<GitChanges root={state.root} groups={state.groups} onOpenCommit={openCommit} />
				))}
		</div>
	);
}
