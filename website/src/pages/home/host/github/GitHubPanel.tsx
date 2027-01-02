import {
	Check,
	Circle,
	CircleDot,
	CircleX,
	Clock,
	ExternalLink,
	FileText,
	GitBranch,
	MessageSquare,
	RefreshCw,
	Search,
	X,
} from "lucide-react";
import { useState } from "react";
import { useTr } from "../../../../app/i18n";
import { Icon } from "../../../../app/ui";
import { HostButtonGroup } from "../HostButtonGroup";
import type { HostSession } from "../data";
import "./github-panel.css";

type GhFilter = "待我审阅" | "提到我" | "已分配" | "参与";
type GhStatus = "失败" | "待审阅" | "通过";
type GhDetailTab = "overview" | "files" | "ci";
type GhCheckState = "pass" | "fail" | "skip";

type GhCheck = {
	name: string;
	state: GhCheckState;
	note: string;
};

type GhFile = {
	path: string;
	add: number;
	remove: number;
};

type GhComment = {
	author: string;
	when: string;
	body: string;
};

type GhItem = {
	filter: GhFilter;
	id: string;
	title: string;
	repo: string;
	status: GhStatus;
	author: string;
	branch: string;
	base: string;
	updated: string;
	body: string;
	checks: GhCheck[];
	files: GhFile[];
	thread: GhComment[];
	secondary?: { label: string; done: string };
};

const GITHUB_FILTERS: readonly GhFilter[] = ["待我审阅", "提到我", "已分配", "参与"];

const DETAIL_TABS: readonly { key: GhDetailTab; label: string }[] = [
	{ key: "overview", label: "概览" },
	{ key: "files", label: "文件" },
	{ key: "ci", label: "CI" },
];

const GITHUB_ITEMS: readonly GhItem[] = [
	{
		filter: "待我审阅",
		id: "#164",
		title: "会话面板分屏",
		repo: "open-astravia",
		status: "失败",
		author: "scout",
		branch: "fix/164-split-pane",
		base: "main",
		updated: "2 min ago",
		body: "我先打开了 CI 失败的 #164，确认是类型检查挂了，可以在本地克隆目录里直接开新会话修。",
		checks: [
			{ name: "lint", state: "pass", note: "biome check · 0 diagnostics" },
			{
				name: "typecheck",
				state: "fail",
				note: "TS2322 src/pages/home/host/TaskPanel.tsx(346,12): Type 'string' is not assignable to type 'HostPanelTab'.",
			},
			{ name: "test", state: "skip", note: "skipped after typecheck failure" },
		],
		files: [
			{ path: "src/pages/home/host/SplitPane.tsx", add: 86, remove: 0 },
			{ path: "src/pages/home/host/TaskPanel.tsx", add: 42, remove: 8 },
			{ path: "test/home-interactions.test.tsx", add: 24, remove: 2 },
		],
		thread: [
			{
				author: "cover",
				when: "1 min ago",
				body: "Split handles at 360px still clip the detail footer — can you re-check after the type fix?",
			},
			{
				author: "scout",
				when: "just now",
				body: "Reproduced locally; handing the type error to the Agent first.",
			},
		],
	},
	{
		filter: "待我审阅",
		id: "#158",
		title: "主题切换下的按钮对比度",
		repo: "open-astravia",
		status: "待审阅",
		author: "i18n",
		branch: "fix/158-button-contrast",
		base: "main",
		updated: "18 min ago",
		body: "对比了深浅两套令牌，发现主按钮和分段控件的对比度还差一档。",
		checks: [
			{ name: "lint", state: "pass", note: "biome check · 0 diagnostics" },
			{ name: "typecheck", state: "pass", note: "tsc --noEmit · 0 errors" },
			{ name: "test", state: "pass", note: "vitest · 128 passed" },
		],
		files: [
			{ path: "src/app/theme/tokens.css", add: 14, remove: 6 },
			{ path: "src/components/button.css", add: 8, remove: 4 },
		],
		thread: [
			{
				author: "design",
				when: "12 min ago",
				body: "Light theme primary button is now 4.6:1 against the surface. Dark theme looks good too.",
			},
		],
		secondary: { label: "Approve", done: "Approved" },
	},
	{
		filter: "提到我",
		id: "#231",
		title: "关于本地模型接入的提问",
		repo: "open-astravia",
		status: "待审阅",
		author: "window",
		branch: "docs/231-local-model-faq",
		base: "main",
		updated: "1 h ago",
		body: "Asked how to connect a local model through an OpenAI-compatible endpoint. Suggest adding short examples for both the desktop app and the CLI.",
		checks: [
			{ name: "lint", state: "pass", note: "biome check · 0 diagnostics" },
			{ name: "typecheck", state: "pass", note: "tsc --noEmit · 0 errors" },
			{ name: "test", state: "pass", note: "vitest · 64 passed" },
		],
		files: [
			{ path: "docs/models/local.md", add: 32, remove: 0 },
			{ path: "docs/models/cli.md", add: 18, remove: 2 },
		],
		thread: [
			{
				author: "writer",
				when: "40 min ago",
				body: "Draft reply is ready — it points to the model settings page and the --base-url flag.",
			},
		],
		secondary: { label: "Reply", done: "Replied" },
	},
	{
		filter: "已分配",
		id: "#207",
		title: "能力市场版本筛选",
		repo: "open-astravia",
		status: "通过",
		author: "git",
		branch: "feat/207-version-filter",
		base: "main",
		updated: "yesterday",
		body: "Version filter narrows the marketplace list by release channel. All checks are green and the diff is small, ready to land.",
		checks: [
			{ name: "lint", state: "pass", note: "biome check · 0 diagnostics" },
			{ name: "typecheck", state: "pass", note: "tsc --noEmit · 0 errors" },
			{ name: "test", state: "pass", note: "vitest · 212 passed" },
		],
		files: [
			{ path: "src/components/market-filter.tsx", add: 64, remove: 10 },
			{ path: "src/i18n/en.json", add: 4, remove: 0 },
			{ path: "src/i18n/zh.json", add: 4, remove: 0 },
		],
		thread: [
			{
				author: "scout",
				when: "yesterday",
				body: "Tested on 360px width and desktop; the filter reset button stays reachable.",
			},
		],
		secondary: { label: "Merge", done: "Merged" },
	},
	{
		filter: "参与",
		id: "#112",
		title: "设计画布导出 PDF 的分辨率",
		repo: "open-ai-canvas",
		status: "通过",
		author: "design",
		branch: "fix/112-pdf-scale",
		base: "main",
		updated: "2 days ago",
		body: "PDF export now respects the frame scale and keeps crisp vector shapes. Verified a 2x export of the 1440 × 1024 pricing frame.",
		checks: [
			{ name: "lint", state: "pass", note: "biome check · 0 diagnostics" },
			{ name: "typecheck", state: "pass", note: "tsc --noEmit · 0 errors" },
			{ name: "test", state: "pass", note: "vitest · 37 passed" },
		],
		files: [
			{ path: "frames/PricingFrame.tsx", add: 22, remove: 6 },
			{ path: "export/pdf.ts", add: 40, remove: 12 },
		],
		thread: [
			{
				author: "export",
				when: "2 days ago",
				body: "Exported at 1x and 2x and compared the page boxes — both match the canvas size.",
			},
		],
		secondary: { label: "Merge", done: "Merged" },
	},
];

function checkStateLabel(state: GhCheckState): string {
	return state === "fail" ? "FAIL" : state === "pass" ? "PASS" : "SKIP";
}

/** GitHub 工作台：仓库栏、扁平队列筛选、队列列表与可交互详情面板。 */
export function GitHubPanel({ session }: { session: HostSession }) {
	const t = useTr();
	const [filter, setFilter] = useState<GhFilter>(GITHUB_FILTERS[0]);
	const [picked, setPicked] = useState<string>(GITHUB_ITEMS[0].id);
	const [handled, setHandled] = useState<readonly string[]>([]);
	const [resolved, setResolved] = useState<readonly string[]>([]);
	const [detailTab, setDetailTab] = useState<GhDetailTab>("overview");
	const [searchOpen, setSearchOpen] = useState(false);
	const [query, setQuery] = useState("");
	const [refreshing, setRefreshing] = useState(false);

	const repoName = session.project;
	const queue = GITHUB_ITEMS.filter((item) => item.filter === filter);
	const needle = query.trim().toLowerCase();
	const items = needle
		? queue.filter((item) =>
				`${item.id} ${item.title} ${t(item.title)} ${item.repo} ${item.branch}`
					.toLowerCase()
					.includes(needle),
			)
		: queue;
	const current = GITHUB_ITEMS.find((item) => item.id === picked) ?? GITHUB_ITEMS[0];
	const isHandled = handled.includes(current.id);
	const isResolved = resolved.includes(current.id);
	const failedCheck = current.checks.find((check) => check.state === "fail");
	const passCount = current.checks.filter((check) => check.state === "pass").length;
	const additions = current.files.reduce((sum, file) => sum + file.add, 0);
	const deletions = current.files.reduce((sum, file) => sum + file.remove, 0);

	const pickFilter = (next: GhFilter) => {
		setFilter(next);
		const first = GITHUB_ITEMS.find((item) => item.filter === next);
		if (first) setPicked(first.id);
		setDetailTab("overview");
	};

	const pickItem = (id: string) => {
		setPicked(id);
		setDetailTab("overview");
	};

	const markHandled = () => {
		setHandled((prev) => (prev.includes(current.id) ? prev : [...prev, current.id]));
	};

	const markResolved = () => {
		setResolved((prev) => (prev.includes(current.id) ? prev : [...prev, current.id]));
	};

	const refresh = () => {
		setRefreshing(true);
		window.setTimeout(() => setRefreshing(false), 700);
	};

	const tabItems = DETAIL_TABS.map((tab) => ({
		key: tab.key,
		label: tab.key === "ci" ? `CI · ${passCount}/${current.checks.length}` : t(tab.label),
		active: tab.key === detailTab,
		onClick: () => setDetailTab(tab.key),
	}));

	return (
		<div className="host-hive__view host-gh">
			<header className="host-gh__bar">
				<span className="host-gh__mark" aria-hidden="true">
					<Icon.GitHub size={15} />
				</span>
				<span className="host-gh__repo-head">
					<span className="host-gh__repo-name">{repoName}</span>
					<span className="host-gh__sync">
						<GitBranch size={11} aria-hidden="true" />
						<span>{`main · ${refreshing ? "syncing" : "synced"}`}</span>
					</span>
				</span>
				<span className="host-gh__tools">
					<button
						className={searchOpen ? "host-gh__tool is-on" : "host-gh__tool"}
						type="button"
						aria-label="Search"
						title="Search"
						aria-pressed={searchOpen}
						onClick={() => {
							setSearchOpen((open) => !open);
							if (searchOpen) setQuery("");
						}}
					>
						<Search size={13} aria-hidden="true" />
					</button>
					<button
						className="host-gh__tool"
						type="button"
						aria-label="Refresh"
						title="Refresh"
						onClick={refresh}
					>
						<RefreshCw
							size={13}
							className={refreshing ? "host-gh__spin" : undefined}
							aria-hidden="true"
						/>
					</button>
					<a
						className="host-gh__tool"
						href={`https://github.com/maomaochong-ai/${repoName}`}
						target="_blank"
						rel="noopener noreferrer"
						aria-label="Open on GitHub"
						title="Open on GitHub"
					>
						<ExternalLink size={13} aria-hidden="true" />
					</a>
				</span>
			</header>

			{searchOpen ? (
				<div className="host-gh__search">
					<Search size={12} aria-hidden="true" />
					<input
						className="host-gh__search-input"
						type="search"
						value={query}
						placeholder="Search issues and pull requests"
						aria-label="Search issues and pull requests"
						onChange={(event) => setQuery(event.target.value)}
					/>
					{query ? (
						<button
							className="host-gh__search-clear"
							type="button"
							aria-label="Clear search"
							onClick={() => setQuery("")}
						>
							<X size={12} aria-hidden="true" />
						</button>
					) : null}
				</div>
			) : null}

			<div className="host-gh__filters" role="tablist" aria-label={t("GitHub 队列")}>
				{GITHUB_FILTERS.map((item) => {
					const count = GITHUB_ITEMS.filter((entry) => entry.filter === item).length;
					const active = item === filter;
					return (
						<button
							key={item}
							className={active ? "host-gh__filter is-active" : "host-gh__filter"}
							type="button"
							role="tab"
							aria-selected={active}
							title={`${t(item)} · ${count}`}
							onClick={() => pickFilter(item)}
						>
							<span className="host-gh__filter-label">{t(item)}</span>
							<span className="host-gh__count">{count}</span>
						</button>
					);
				})}
			</div>

			<ul className="host-gh__list" aria-label={t("GitHub 队列")}>
				{items.map((item) => {
					const active = item.id === current.id;
					const done = handled.includes(item.id);
					return (
						<li key={item.id}>
							<button
								className={active ? "host-gh__row is-active" : "host-gh__row"}
								type="button"
								aria-pressed={active}
								onClick={() => pickItem(item.id)}
							>
								<span
									className={
										item.status === "失败"
											? "host-gh__status is-fail"
											: item.status === "通过"
												? "host-gh__status is-pass"
												: "host-gh__status is-review"
									}
									aria-hidden="true"
								>
									{item.status === "失败" ? (
										<CircleX size={15} />
									) : item.status === "通过" ? (
										<Check size={13} />
									) : (
										<CircleDot size={13} />
									)}
								</span>
								<span className="host-gh__text">
									<span className="host-gh__title">
										<span className="host-gh__id">{item.id}</span>
										{t(item.title)}
									</span>
									<span className="host-gh__repo">{`${item.repo} · ${item.branch}`}</span>
									{done ? (
										<span className="host-gh__row-note">{t("已在新会话中处理")}</span>
									) : null}
								</span>
								<span
									className={
										item.status === "失败"
											? "host-gh__tag is-fail"
											: item.status === "通过"
												? "host-gh__tag is-pass"
												: "host-gh__tag is-review"
									}
								>
									{t(item.status)}
								</span>
							</button>
						</li>
					);
				})}
			</ul>
			{items.length === 0 ? <p className="host-gh__empty">No matching items</p> : null}

			<section className="host-gh__detail" aria-label={t(current.title)}>
				<div className="host-gh__detail-head">
					<div className="host-gh__detail-top">
						<span
							className={
								current.status === "失败"
									? "host-gh__tag is-fail"
									: current.status === "通过"
										? "host-gh__tag is-pass"
										: "host-gh__tag is-review"
							}
						>
							{t(current.status)}
						</span>
						<span className="host-gh__detail-id">{current.id}</span>
						<span className="host-gh__detail-repo">
							{`${current.repo} · ${current.branch} → ${current.base}`}
						</span>
					</div>
					<h3 className="host-gh__detail-title">{t(current.title)}</h3>
					<div className="host-gh__meta">
						<span className="host-gh__meta-item">{`@${current.author}`}</span>
						<span className="host-gh__meta-item">{`${current.files.length} files`}</span>
						<span className="host-gh__meta-add">{`+${additions}`}</span>
						<span className="host-gh__meta-del">{`−${deletions}`}</span>
						<span className="host-gh__meta-item">
							<Clock size={11} aria-hidden="true" />
							{current.updated}
						</span>
					</div>
				</div>

				<HostButtonGroup items={tabItems} ariaLabel="Detail views" className="host-gh__tabs" />

				{detailTab === "overview" ? (
					<div className="host-gh__panel">
						{failedCheck ? (
							<div className="host-gh__alert">
								<CircleX size={14} aria-hidden="true" />
								<span className="host-gh__alert-text">
									<strong className="host-gh__alert-title">{`CI · ${failedCheck.name} failed`}</strong>
									<span className="host-gh__alert-body">{failedCheck.note}</span>
								</span>
							</div>
						) : null}
						<p className="host-gh__copy">{t(current.body)}</p>
						<div className="host-gh__thread">
							<div className="host-gh__section-head">
								<MessageSquare size={12} aria-hidden="true" />
								<span>{`Comments · ${current.thread.length}`}</span>
							</div>
							{current.thread.map((comment, index) => (
								<article className="host-gh__comment" key={`${comment.author}-${index}`}>
									<div className="host-gh__comment-head">
										<span className="host-gh__avatar" aria-hidden="true">
											{comment.author.slice(0, 1).toUpperCase()}
										</span>
										<strong className="host-gh__comment-author">{`@${comment.author}`}</strong>
										<span className="host-gh__comment-when">{comment.when}</span>
									</div>
									<p className="host-gh__comment-body">{comment.body}</p>
								</article>
							))}
						</div>
					</div>
				) : null}

				{detailTab === "files" ? (
					<ul className="host-gh__files">
						{current.files.map((file) => (
							<li className="host-gh__file" key={file.path}>
								<FileText size={12} aria-hidden="true" />
								<span className="host-gh__file-name">{file.path}</span>
								<span className="host-gh__file-add">{`+${file.add}`}</span>
								<span className="host-gh__file-del">{`−${file.remove}`}</span>
							</li>
						))}
					</ul>
				) : null}

				{detailTab === "ci" ? (
					<ul className="host-gh__checks">
						{current.checks.map((check) => (
							<li className="host-gh__check" key={check.name}>
								<span
									className={
										check.state === "fail"
											? "host-gh__check-icon is-fail"
											: check.state === "pass"
												? "host-gh__check-icon is-pass"
												: "host-gh__check-icon is-skip"
									}
									aria-hidden="true"
								>
									{check.state === "fail" ? (
										<X size={12} />
									) : check.state === "pass" ? (
										<Check size={12} />
									) : (
										<Circle size={11} />
									)}
								</span>
								<span className="host-gh__check-text">
									<span className="host-gh__check-name">{check.name}</span>
									<span className="host-gh__check-note">{check.note}</span>
								</span>
								<span className="host-gh__check-state">{checkStateLabel(check.state)}</span>
							</li>
						))}
					</ul>
				) : null}

				<footer className="host-gh__actions">
					<button className="host-gh__action" type="button" disabled={isHandled} onClick={markHandled}>
						{isHandled ? t("已在新会话中处理") : t("交给 Agent")}
					</button>
					{current.secondary ? (
						<button
							className="host-gh__secondary"
							type="button"
							disabled={isResolved}
							onClick={markResolved}
						>
							{isResolved ? current.secondary.done : current.secondary.label}
						</button>
					) : null}
				</footer>
			</section>
		</div>
	);
}
