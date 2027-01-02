import { useState } from "react";
import { Check, ChevronDown, ChevronRight, CircleDot, GitBranch, GitPullRequest, XCircle } from "lucide-react";
import { useTr } from "../../../../app/i18n";
import { Icon } from "../../../../app/ui";
import type { HostPanelTab, HostSession } from "../data";
import "./github-thread.css";

type GhFilter = "all" | "fail" | "review";
type GhCheckState = "pass" | "fail" | "pending";
type GhStatus = "失败" | "待审阅" | "通过";

type GhCheck = {
	name: string;
	state: GhCheckState;
};

type GhItem = {
	id: string;
	title: string;
	status: GhStatus;
	repo: string;
	kind: "PR" | "Issue";
	detail: string;
	review: string;
	checks: readonly GhCheck[];
};

const FILTERS: readonly { id: GhFilter; label: string }[] = [
	{ id: "all", label: "全部" },
	{ id: "fail", label: "失败" },
	{ id: "review", label: "待审阅" },
];

const GITHUB_ITEMS: readonly GhItem[] = [
	{
		id: "#164",
		title: "会话面板分屏",
		status: "失败",
		repo: "open-astravia",
		kind: "PR",
		detail: "feat(shell): split session panel — typecheck fails in SessionPanel.tsx",
		review: "Review: changes requested",
		checks: [
			{ name: "typecheck", state: "fail" },
			{ name: "lint", state: "pass" },
			{ name: "unit tests", state: "pending" },
		],
	},
	{
		id: "#158",
		title: "主题切换下的按钮对比度",
		status: "待审阅",
		repo: "open-astravia",
		kind: "PR",
		detail: "fix(theme): button contrast under light and dark tokens",
		review: "Review: awaiting 1 approval",
		checks: [
			{ name: "typecheck", state: "pass" },
			{ name: "lint", state: "pass" },
			{ name: "visual diff", state: "pending" },
		],
	},
	{
		id: "#231",
		title: "关于本地模型接入的提问",
		status: "待审阅",
		repo: "open-astravia",
		kind: "Issue",
		detail: "Question about wiring a local OpenAI-compatible model",
		review: "Mentioned in issue · reply drafted",
		checks: [],
	},
	{
		id: "#207",
		title: "能力市场版本筛选",
		status: "通过",
		repo: "open-astravia",
		kind: "PR",
		detail: "feat(marketplace): filter capability versions",
		review: "Review: approved",
		checks: [
			{ name: "typecheck", state: "pass" },
			{ name: "lint", state: "pass" },
			{ name: "unit tests", state: "pass" },
		],
	},
];

function matchesFilter(item: GhItem, filter: GhFilter): boolean {
	if (filter === "fail") return item.status === "失败";
	if (filter === "review") return item.status === "待审阅";
	return true;
}

function checkIcon(state: GhCheckState) {
	if (state === "fail") return <XCircle size={12} aria-hidden="true" />;
	if (state === "pending") return <CircleDot size={11} aria-hidden="true" />;
	return <Check size={11} strokeWidth={2.6} aria-hidden="true" />;
}

function checkLabel(t: (zh: string) => string, state: GhCheckState): string {
	if (state === "fail") return t("失败");
	if (state === "pass") return t("通过");
	return "pending";
}

/** 对话区里的 GitHub 工作台摘要卡：队列筛选、PR 展开详情与交给 Agent 的操作。 */
export function GitHubThreadCard({
	session,
	onOpenPanel,
}: {
	session: HostSession;
	onOpenPanel: (tab: HostPanelTab) => void;
}) {
	const t = useTr();
	const [filter, setFilter] = useState<GhFilter>("all");
	const [picked, setPicked] = useState<string | null>(null);
	const [handled, setHandled] = useState<readonly string[]>([]);

	const visible = GITHUB_ITEMS.filter((item) => matchesFilter(item, filter));
	const failedCount = GITHUB_ITEMS.filter((item) => item.status === "失败").length;

	const changeFilter = (next: GhFilter): void => {
		setFilter(next);
		setPicked((current) => {
			if (!current) return current;
			const item = GITHUB_ITEMS.find((entry) => entry.id === current);
			return item && matchesFilter(item, next) ? current : null;
		});
	};

	return (
		<div className="host-feature host-gh-card" data-session={session.id}>
			<div className="host-gh-card__head">
				<span className="host-gh-card__mark" aria-hidden="true">
					<Icon.GitHub size={14} />
				</span>
				<span className="host-gh-card__title">GitHub</span>
				<span className="host-gh-card__count">{t("4 个待处理")}</span>
			</div>

			<div className="host-gh-card__repo">
				<span className="host-gh-card__pill">
					<GitPullRequest size={10} aria-hidden="true" />
					open-astravia
				</span>
				<span className="host-gh-card__pill">
					<GitBranch size={10} aria-hidden="true" />
					main
				</span>
			</div>

			<div className="host-gh-card__filters" role="group" aria-label={t("GitHub 队列")}>
				{FILTERS.map((item) => (
					<button
						key={item.id}
						className={item.id === filter ? "host-gh-card__filter is-active" : "host-gh-card__filter"}
						type="button"
						aria-pressed={item.id === filter}
						onClick={() => changeFilter(item.id)}
					>
						{t(item.label)}
					</button>
				))}
			</div>

			<ul className="host-gh-card__list">
				{visible.map((item) => {
					const open = picked === item.id;
					const done = handled.includes(item.id);
					const detailId = `gh-gh-detail-${item.id.replace("#", "")}`;
					return (
						<li className={open ? "host-gh-card__item is-open" : "host-gh-card__item"} key={item.id}>
							<button
								className={open ? "host-gh-card__row is-open" : "host-gh-card__row"}
								type="button"
								aria-expanded={open}
								aria-controls={open ? detailId : undefined}
								onClick={() => setPicked(open ? null : item.id)}
							>
								<span
									className={
										item.status === "失败"
											? "host-gh-card__dot is-fail"
											: item.status === "待审阅"
												? "host-gh-card__dot is-review"
												: "host-gh-card__dot is-pass"
									}
									aria-hidden="true"
								/>
								<span className="host-gh-card__body">
									<span className="host-gh-card__line">
										<span className="host-gh-card__id">{item.id}</span>
										<span className="host-gh-card__name">{t(item.title)}</span>
									</span>
									<span className="host-gh-card__meta">{`${item.kind} · ${item.repo}`}</span>
								</span>
								<span
									className={
										item.status === "失败"
											? "host-gh-card__tag is-fail"
											: item.status === "待审阅"
												? "host-gh-card__tag is-review"
												: "host-gh-card__tag is-pass"
									}
								>
									{t(item.status)}
								</span>
								<ChevronDown size={12} className="host-gh-card__chevron" aria-hidden="true" />
							</button>
							{open ? (
								<div className="host-gh-card__detail" id={detailId}>
									<p className="host-gh-card__detail-text">{item.detail}</p>
									{item.checks.length > 0 ? (
										<ul className="host-gh-card__checks">
											{item.checks.map((check) => (
												<li className="host-gh-card__check" key={check.name}>
													<span
														className={
															check.state === "fail"
																? "host-gh-card__check-icon is-fail"
																: check.state === "pending"
																	? "host-gh-card__check-icon is-pending"
																	: "host-gh-card__check-icon is-pass"
														}
													>
														{checkIcon(check.state)}
													</span>
													<span className="host-gh-card__check-name">{check.name}</span>
													<span className="host-gh-card__check-state">
														{checkLabel(t, check.state)}
													</span>
												</li>
											))}
										</ul>
									) : null}
									<div className="host-gh-card__review">
										<span className="host-gh-card__review-label">{item.review}</span>
									</div>
									<div className="host-gh-card__actions">
										<button
											className="host-gh-card__action"
											type="button"
											disabled={done}
											onClick={() =>
												setHandled((prev) =>
													prev.includes(item.id) ? prev : [...prev, item.id],
												)
											}
										>
											{done ? t("已在新会话中处理") : t("交给 Agent")}
										</button>
									</div>
								</div>
							) : null}
						</li>
					);
				})}
			</ul>

			<div className="host-gh-card__foot">
				<span className="host-gh-card__summary">{`${failedCount} failing · ${GITHUB_ITEMS.length} open`}</span>
				<button
					className="host-feature__open host-gh-card__open"
					type="button"
					onClick={() => onOpenPanel("github")}
				>
					{t("打开 GitHub 工作台")}
					<ChevronRight size={13} aria-hidden="true" />
				</button>
			</div>
		</div>
	);
}
