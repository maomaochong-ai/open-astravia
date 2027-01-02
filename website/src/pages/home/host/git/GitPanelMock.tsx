import {
	AlignJustify,
	ArrowUpDown,
	Check,
	Columns2,
	ChevronDown,
	ChevronRight,
	FileText,
	GitBranch,
	List,
	ListTree,
	MessageSquare,
	Minus,
	RefreshCw,
	RotateCcw,
	Send,
	Sparkles,
	Undo2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTr } from "../../../../app/i18n";
import type { HostSession } from "../data";
import "./git-panel.css";

type GitViewMode = "review" | "changes" | "graph";
type GraphScope = "local" | "remote";
type ListMode = "flat" | "tree";
type ChangeState = "M" | "A";
type DiffKind = "ctx" | "add" | "del" | "hunk";

type DiffLine = {
	kind: DiffKind;
	oldNo: number | null;
	newNo: number | null;
	text: string;
};

type ReviewNote = {
	id: string;
	line: number;
	author: string;
	/** 中文原文 key 或英文评审内容，渲染时统一走 t()。 */
	body: string;
	excerpt: string;
};

type FileChange = {
	name: string;
	path: string;
	state: ChangeState;
	add: number;
	remove: number;
	lines: readonly DiffLine[];
	notes: readonly ReviewNote[];
};

type CommitFile = {
	name: string;
	state: ChangeState;
	add: number;
	remove: number;
};

type CommitEntry = {
	hash: string;
	msg: string;
	when: string;
	author: string;
	refs: readonly string[];
	files: readonly CommitFile[];
};

const DRAFT_MESSAGE = "fix(desktop): clamp command palette selection";
const NO_MATCHES_NOTE = "「No matches」写成常量吧，测试里也要用到同一个字符串。";

const BRANCHES: readonly string[] = ["dev", "main", "origin/main"];

/** 把带 +/−/空格 前缀的 unified diff 片段转换成带行号的行模型。 */
function diff(startOld: number, startNew: number, raw: readonly string[]): DiffLine[] {
	let oldNo = startOld;
	let newNo = startNew;
	const out: DiffLine[] = [];
	for (const text of raw) {
		if (text.startsWith("@@")) {
			out.push({ kind: "hunk", oldNo: null, newNo: null, text });
			continue;
		}
		if (text.startsWith("+")) {
			out.push({ kind: "add", oldNo: null, newNo, text: text.slice(1) });
			newNo += 1;
			continue;
		}
		if (text.startsWith("-")) {
			out.push({ kind: "del", oldNo, newNo: null, text: text.slice(1) });
			oldNo += 1;
			continue;
		}
		out.push({ kind: "ctx", oldNo, newNo, text: text.slice(1) });
		oldNo += 1;
		newNo += 1;
	}
	return out;
}

/** 本轮审阅的文件与行数，口径与 GitTurnCard / 会话对话保持一致。 */
const ROUND_FILES: readonly FileChange[] = [
	{
		name: "CommandPalette.tsx",
		path: "apps/desktop/src/renderer",
		state: "M",
		add: 2,
		remove: 2,
		lines: diff(12, 12, [
			"@@ -12,7 +12,7 @@",
			"   const results = filterCommands(query, items);",
			"-  const first = results[0];",
			"-  const rest = results.slice(1);",
			"+  const [first, ...rest] = results;",
			'+  const label = first?.title ?? "No matches";',
			"   renderResults(palette, first, rest, label);",
		]),
		notes: [
			{
				id: "palette-14",
				line: 14,
				author: "scout",
				body: NO_MATCHES_NOTE,
				excerpt: 'const label = first?.title ?? "No matches";',
			},
		],
	},
	{
		name: "shortcut.ts",
		path: "apps/desktop/src/renderer",
		state: "M",
		add: 6,
		remove: 0,
		lines: diff(4, 4, [
			"@@ -4,5 +4,9 @@",
			" export const SHORTCUTS = {",
			'   palette: "mod+k",',
			'   settings: "mod+,",',
			'+  review: "mod+shift+r",',
			'+  commit: "mod+enter",',
			'+  discard: "mod+backspace",',
			'   terminal: "mod+`",',
			" };",
		]),
		notes: [
			{
				id: "shortcut-7",
				line: 7,
				author: "scout",
				body: "Move the shortcut into the shared keybinding map so user overrides apply.",
				excerpt: 'review: "mod+shift+r",',
			},
		],
	},
	{
		name: "app.test.tsx",
		path: "apps/desktop/src/test",
		state: "M",
		add: 14,
		remove: 0,
		lines: diff(16, 16, [
			"@@ -16,6 +16,10 @@",
			' it("filters commands by query", () => {',
			"   render(<CommandPalette commands={commands} />);",
			'   const rows = screen.getAllByRole("option");',
			"-  expect(rows).toHaveLength(4);",
			"+  expect(rows).toHaveLength(4);",
			'+  fireEvent.keyDown(screen.getByRole("listbox"), { key: "ArrowDown" });',
			'+  expect(rows[1]).toHaveAttribute("aria-selected", "true");',
			'+  expect(screen.getByRole("option", { selected: true })).toBeVisible();',
			" });",
		]),
		notes: [
			{
				id: "test-20",
				line: 20,
				author: "scout",
				body: "Assert the highlighted row stays visible after the list filters down.",
				excerpt: 'fireEvent.keyDown(screen.getByRole("listbox"), { key: "ArrowDown" });',
			},
		],
	},
];

const CHANGES: readonly FileChange[] = ROUND_FILES;

const COMMITS: readonly CommitEntry[] = [
	{
		hash: "a1c3f2e",
		msg: "feat(shell): reuse host activity tabs",
		when: "刚刚",
		author: "cover",
		refs: ["main", "origin/main"],
		files: [
			{ name: "TaskPanel.tsx", state: "M", add: 42, remove: 18 },
			{ name: "ActivityTabs.tsx", state: "A", add: 96, remove: 0 },
			{ name: "home-cover.ts", state: "M", add: 6, remove: 2 },
		],
	},
	{
		hash: "7db90a4",
		msg: "fix(cover): seat mascot on snow edge",
		when: "2 小时前",
		author: "window",
		refs: [],
		files: [
			{ name: "cover.css", state: "M", add: 24, remove: 8 },
			{ name: "Cover.tsx", state: "M", add: 12, remove: 4 },
		],
	},
	{
		hash: "e05f6c1",
		msg: "docs(site): sync plugin docs",
		when: "昨天",
		author: "i18n",
		refs: [],
		files: [{ name: "README.md", state: "M", add: 18, remove: 3 }],
	},
	{
		hash: "3f8b21d",
		msg: "refactor(host-ui): share task list rows",
		when: "上周",
		author: "scout",
		refs: [],
		files: [
			{ name: "TaskList.tsx", state: "M", add: 30, remove: 22 },
			{ name: "Sidebar.tsx", state: "M", add: 8, remove: 6 },
		],
	},
];

function commitSubject(msg: string): string {
	return msg.replace(/^[a-z]+(?:\([^)]*\))?:\s*/, "");
}

function NoteBubble({
	note,
	collapsed,
	onToggle,
	t,
}: {
	note: ReviewNote;
	collapsed: boolean;
	onToggle: () => void;
	t: (zh: string) => string;
}) {
	return (
		<div className="host-git__note" role="note">
			<button
				className="host-git__note-head"
				type="button"
				aria-expanded={!collapsed}
				aria-label={t("行内意见")}
				title={t("行内意见")}
				onClick={onToggle}
			>
				<MessageSquare size={11} aria-hidden="true" />
				<span className="host-git__note-author">{note.author}</span>
				<span className="host-git__note-line">{`L${note.line}`}</span>
				<ChevronDown className="host-git__note-chevron" size={11} aria-hidden="true" />
			</button>
			{collapsed ? null : (
				<div className="host-git__note-body">
					<p className="host-git__note-text">{t(note.body)}</p>
					<code className="host-git__note-code">{note.excerpt}</code>
				</div>
			)}
		</div>
	);
}

type SplitCell = { no: number | null; text: string; kind: "ctx" | "add" | "del" | "empty" };

function buildSplitRows(lines: readonly DiffLine[]): { old: SplitCell; next: SplitCell; hunk?: string }[] {
	const rows: { old: SplitCell; next: SplitCell; hunk?: string }[] = [];
	let index = 0;
	while (index < lines.length) {
		const line = lines[index];
		if (line.kind === "hunk") {
			rows.push({
				old: { no: null, text: "", kind: "empty" },
				next: { no: null, text: "", kind: "empty" },
				hunk: line.text,
			});
			index += 1;
			continue;
		}
		if (line.kind === "del") {
			const add = lines[index + 1]?.kind === "add" ? lines[index + 1] : null;
			rows.push({
				old: { no: line.oldNo, text: line.text, kind: "del" },
				next: add
					? { no: add.newNo, text: add.text, kind: "add" }
					: { no: null, text: "", kind: "empty" },
			});
			index += add ? 2 : 1;
			continue;
		}
		if (line.kind === "add") {
			rows.push({
				old: { no: null, text: "", kind: "empty" },
				next: { no: line.newNo, text: line.text, kind: "add" },
			});
			index += 1;
			continue;
		}
		rows.push({
			old: { no: line.oldNo, text: line.text, kind: "ctx" },
			next: { no: line.newNo, text: line.text, kind: "ctx" },
		});
		index += 1;
	}
	return rows;
}

function DiffLines({
	file,
	collapsedNotes,
	onToggleNote,
	split,
	t,
}: {
	file: FileChange;
	collapsedNotes: readonly string[];
	onToggleNote: (id: string) => void;
	split?: boolean;
	t: (zh: string) => string;
}) {
	if (split) {
		const rows = buildSplitRows(file.lines);
		return (
			<div className="host-git__diff-lines is-split">
				{rows.map((row, index) => {
					const notes = file.notes.filter((note) => {
						if (row.hunk) return false;
						return note.line === row.old.no || note.line === row.next.no;
					});
					const cell = (side: "old" | "next", value: SplitCell) => (
						<span
							className={
								value.kind === "add"
									? "host-git__split-col is-add"
									: value.kind === "del"
										? "host-git__split-col is-del"
										: value.kind === "ctx"
											? "host-git__split-col is-ctx"
											: "host-git__split-col is-empty"
							}
						>
							<span className="host-git__split-no">{value.no ?? ""}</span>
							<span className="host-git__split-sign">
								{value.kind === "add" ? "+" : value.kind === "del" ? "−" : " "}
							</span>
							<code className="host-git__split-code">{side === "old" && value.text === "" ? "" : value.text}</code>
						</span>
					);
					return (
						<div key={`${file.name}-split-${index}`}>
							{row.hunk ? (
								<div className="host-git__hunk">{row.hunk}</div>
							) : (
								<div className="host-git__split-row">
									{cell("old", row.old)}
									{cell("next", row.next)}
								</div>
							)}
							{notes.map((note) => (
								<NoteBubble
									key={note.id}
									note={note}
									collapsed={collapsedNotes.includes(note.id)}
									onToggle={() => onToggleNote(note.id)}
									t={t}
								/>
							))}
						</div>
					);
				})}
			</div>
		);
	}
	return (
		<div className="host-git__diff-lines">
			{file.lines.map((line, index) => {
				const lineNo = line.newNo ?? line.oldNo;
				const notes = line.kind === "hunk" ? [] : file.notes.filter((note) => note.line === lineNo);
				return (
					<div key={`${file.name}-${index}`}>
						{line.kind === "hunk" ? (
							<div className="host-git__hunk">{line.text}</div>
						) : (
							<div
								className={
									line.kind === "add"
										? "host-git__diff-line is-add"
										: line.kind === "del"
											? "host-git__diff-line is-del"
											: "host-git__diff-line is-ctx"
								}
							>
								<span className="host-git__ln">{line.oldNo ?? ""}</span>
								<span className="host-git__ln">{line.newNo ?? ""}</span>
								<span className="host-git__sign">{line.kind === "add" ? "+" : line.kind === "del" ? "−" : " "}</span>
								<code className="host-git__code">{line.text}</code>
							</div>
						)}
						{notes.map((note) => (
							<NoteBubble
								key={note.id}
								note={note}
								collapsed={collapsedNotes.includes(note.id)}
								onToggle={() => onToggleNote(note.id)}
								t={t}
							/>
						))}
					</div>
				);
			})}
		</div>
	);
}

function GraphLane({ index, onBranch }: { index: number; onBranch: boolean }) {
	if (onBranch) {
		return (
			<svg className="host-git__lanes" width="40" height="34" viewBox="0 0 40 34" aria-hidden="true">
				<line className="host-git__lane-main" x1="12" y1="0" x2="12" y2="34" />
				<line className="host-git__lane-branch" x1="28" y1="0" x2="28" y2="17" />
				<circle className="host-git__dot-branch" cx="28" cy="17" r="3.5" />
			</svg>
		);
	}
	if (index === 0) {
		return (
			<svg className="host-git__lanes" width="40" height="34" viewBox="0 0 40 34" aria-hidden="true">
				<line className="host-git__lane-main" x1="12" y1="17" x2="12" y2="34" />
				<path className="host-git__lane-branch" d="M28 34 C28 22 12 29 12 17" fill="none" />
				<circle className="host-git__dot-main" cx="12" cy="17" r="4" />
			</svg>
		);
	}
	return (
		<svg className="host-git__lanes" width="40" height="34" viewBox="0 0 40 34" aria-hidden="true">
			<line className="host-git__lane-main" x1="12" y1="0" x2="12" y2="34" />
			<circle className="host-git__dot-main" cx="12" cy="17" r="3.5" />
		</svg>
	);
}

/** 官网首页交互式壳里的宿主 Git 活动栏面板（mock，全部状态在组件内）。 */
export function GitPanelMock({ session }: { session: HostSession }) {
	const t = useTr();
	const [view, setView] = useState<GitViewMode>("changes");

	const [branch, setBranch] = useState("dev");
	const [branchOpen, setBranchOpen] = useState(false);
	const [spinning, setSpinning] = useState(false);
	const refreshTimer = useRef<number | null>(null);

	const [staged, setStaged] = useState<readonly string[]>([]);
	const [committed, setCommitted] = useState(false);
	const [message, setMessage] = useState("");
	const [selectedChange, setSelectedChange] = useState(CHANGES[0].name);
	const [listMode, setListMode] = useState<ListMode>("flat");
	const [diffSplit, setDiffSplit] = useState(false);
	const [stagedOpen, setStagedOpen] = useState(true);
	const [unstagedOpen, setUnstagedOpen] = useState(true);
	const [confirmDiscard, setConfirmDiscard] = useState<string | null>(null);
	const [discarded, setDiscarded] = useState<readonly string[]>([]);
	const [sentFiles, setSentFiles] = useState<readonly string[]>([]);

	const [collapsedNotes, setCollapsedNotes] = useState<readonly string[]>([]);

	const [roundNote, setRoundNote] = useState("");
	const [roundSent, setRoundSent] = useState(false);
	const [roundOpen, setRoundOpen] = useState<string | null>(ROUND_FILES[0].name);
	const [revertedRound, setRevertedRound] = useState<readonly string[]>([]);

	const [graphScope, setGraphScope] = useState<GraphScope>("local");
	const [selectedCommit, setSelectedCommit] = useState(COMMITS[0].hash);

	useEffect(
		() => () => {
			if (refreshTimer.current !== null) window.clearTimeout(refreshTimer.current);
		},
		[],
	);

	const handleRefresh = () => {
		setSpinning(true);
		if (refreshTimer.current !== null) window.clearTimeout(refreshTimer.current);
		refreshTimer.current = window.setTimeout(() => setSpinning(false), 650);
	};

	const liveFiles = CHANGES.filter((file) => !discarded.includes(file.name));
	const stagedFiles = liveFiles.filter((file) => staged.includes(file.name));
	const unstagedFiles = liveFiles.filter((file) => !staged.includes(file.name));
	const selectedFile = liveFiles.find((file) => file.name === selectedChange) ?? liveFiles[0];
	const addTotal = liveFiles.reduce((sum, file) => sum + file.add, 0);
	const removeTotal = liveFiles.reduce((sum, file) => sum + file.remove, 0);
	const canCommit = stagedFiles.length > 0 && !committed;

	const toggleStage = (name: string) => {
		setCommitted(false);
		setStaged((prev) => (prev.includes(name) ? prev.filter((item) => item !== name) : [...prev, name]));
	};

	const discardFile = () => {
		if (!confirmDiscard) return;
		const name = confirmDiscard;
		setDiscarded((prev) => (prev.includes(name) ? prev : [...prev, name]));
		setStaged((prev) => prev.filter((item) => item !== name));
		setConfirmDiscard(null);
		setCommitted(false);
	};

	const commitChanges = () => {
		if (!canCommit) return;
		if (message.trim().length === 0) setMessage(DRAFT_MESSAGE);
		setCommitted(true);
	};

	const generateDraft = () => {
		setMessage(DRAFT_MESSAGE);
		setCommitted(false);
	};

	const sendChangeFile = (name: string) => {
		setSentFiles((prev) => (prev.includes(name) ? prev : [...prev, name]));
	};

	const toggleNote = (id: string) => {
		setCollapsedNotes((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
	};

	const toggleRoundOpen = (name: string) => {
		setRoundOpen((prev) => (prev === name ? null : name));
	};

	const toggleRoundRevert = (name: string) => {
		setRevertedRound((prev) => (prev.includes(name) ? prev.filter((item) => item !== name) : [...prev, name]));
	};

	const sendRoundFeedback = () => {
		if (roundSent) return;
		if (roundNote.trim().length === 0 && !ROUND_FILES.some((file) => file.notes.length > 0)) return;
		setRoundSent(true);
	};

	const visibleCommits =
		graphScope === "remote" ? COMMITS.filter((commit) => commit.refs.some((ref) => ref.startsWith("origin/"))) : COMMITS;
	const activeCommit = visibleCommits.find((commit) => commit.hash === selectedCommit) ?? visibleCommits[0];

	const roundAdd = ROUND_FILES.reduce((sum, file) => sum + file.add, 0);
	const roundRemove = ROUND_FILES.reduce((sum, file) => sum + file.remove, 0);
	const roundCommentCount = ROUND_FILES.reduce((sum, file) => sum + file.notes.length, 0);

	const tabs: readonly { id: GitViewMode; label: string; count?: number }[] = [
		{ id: "review", label: t("本轮"), count: ROUND_FILES.length },
		{ id: "changes", label: t("变更"), count: liveFiles.length },
		{ id: "graph", label: t("提交图") },
	];

	const renderChangeRow = (file: FileChange, isStaged: boolean) => {
		const isSelected = selectedFile?.name === file.name;
		const isStagedRow = staged.includes(file.name);
		return (
			<li
				className={
					isSelected
						? isStagedRow
							? "host-git__row is-selected is-staged"
							: "host-git__row is-selected"
						: isStagedRow
							? "host-git__row is-staged"
							: "host-git__row"
				}
				key={file.name}
			>
				<div className="host-git__row-main">
					<button
						className="host-git__file"
						type="button"
						aria-pressed={isSelected}
						onClick={() => setSelectedChange(file.name)}
					>
						<FileText className="host-git__file-icon" size={12} aria-hidden="true" />
						<span className={file.state === "A" ? "host-git__state host-git__state--A" : "host-git__state host-git__state--M"}>{file.state}</span>
						<span className="host-git__name">{file.name}</span>
					</button>
					<span className="host-git__add">{`+${file.add}`}</span>
					<span className="host-git__remove">{`−${file.remove}`}</span>
					<span className="host-git__row-actions">
						{isStaged ? null : (
							<button
								className="host-git__discard"
								type="button"
								aria-label={t("丢弃")}
								title={t("丢弃")}
								onClick={() => setConfirmDiscard(file.name)}
							>
								<Undo2 size={11} aria-hidden="true" />
							</button>
						)}
						<button
							className={isStaged ? "host-git__stage is-on" : "host-git__stage"}
							type="button"
							aria-pressed={isStaged}
							aria-label={t("暂存")}
							title={t("暂存")}
							onClick={() => toggleStage(file.name)}
						>
							{isStaged ? <Minus size={9} aria-hidden="true" /> : <Check size={9} aria-hidden="true" />}
						</button>
					</span>
				</div>
				{confirmDiscard === file.name ? (
					<div className="host-git__confirm" role="alert">
						<span className="host-git__confirm-text">{`${t("丢弃")} ${file.name}?`}</span>
						<button className="host-git__confirm-yes" type="button" onClick={discardFile}>
							{t("丢弃")}
						</button>
						<button
							className="host-git__confirm-no"
							type="button"
							onClick={() => setConfirmDiscard(null)}
						>
							{t("取消")}
						</button>
					</div>
				) : null}
			</li>
		);
	};

	const renderFileList = (files: readonly FileChange[], isStaged: boolean) => {
		if (listMode === "flat") {
			return <ul className="host-git__list">{files.map((file) => renderChangeRow(file, isStaged))}</ul>;
		}
		const dirs = [...new Set(files.map((file) => file.path))];
		return (
			<div className="host-git__tree">
				{dirs.map((dir) => (
					<div className="host-git__tree-group" key={dir}>
						<div className="host-git__dir">{dir}</div>
						<ul className="host-git__list">
							{files.filter((file) => file.path === dir).map((file) => renderChangeRow(file, isStaged))}
						</ul>
					</div>
				))}
			</div>
		);
	};

	return (
		<div className="host-git" data-session={session.id}>
			<div className="host-git__bar">
				<div className="host-git__tabs" role="tablist" aria-label={t("Git 视图")}>
					{tabs.map((tab) => (
						<button
							key={tab.id}
							className={tab.id === view ? "host-git__tab is-active" : "host-git__tab"}
							type="button"
							role="tab"
							aria-selected={tab.id === view}
							data-count={tab.count === undefined ? undefined : tab.count}
							onClick={() => setView(tab.id)}
						>
							{tab.label}
						</button>
					))}
				</div>
				<div className="host-git__bar-right">
					<div className="host-git__branch-wrap">
						<button
							className="host-git__branch"
							type="button"
							aria-expanded={branchOpen}
							aria-haspopup="menu"
							onClick={() => setBranchOpen((open) => !open)}
						>
							<GitBranch size={11} aria-hidden="true" />
							<span className="host-git__branch-name">{branch}</span>
							<ChevronDown size={10} aria-hidden="true" />
						</button>
						{branchOpen ? (
							<div className="host-git__branch-menu" role="menu">
								{BRANCHES.map((name) => (
									<button
										key={name}
										className={name === branch ? "host-git__branch-item is-active" : "host-git__branch-item"}
										type="button"
										role="menuitemradio"
										aria-checked={name === branch}
										onClick={() => {
											setBranch(name);
											setBranchOpen(false);
										}}
									>
										{name}
									</button>
								))}
							</div>
						) : null}
					</div>
					<button
						className="host-git__refresh"
						type="button"
						aria-label={t("同步")}
						title={t("同步")}
						onClick={handleRefresh}
					>
						<ArrowUpDown size={12} aria-hidden="true" />
					</button>
					<button
						className={spinning ? "host-git__refresh is-spinning" : "host-git__refresh"}
						type="button"
						aria-label={t("刷新")}
						title={t("刷新")}
						onClick={handleRefresh}
					>
						<RefreshCw size={12} aria-hidden="true" />
					</button>
				</div>
			</div>

			<div className="host-git__body">
				{view === "changes" ? (
					<>
						<div className="host-git__commit">
							<textarea
								className="host-git__textarea"
								rows={2}
								value={message}
								placeholder={t("提交信息…")}
								aria-label={t("提交信息…")}
								onChange={(event) => {
									setMessage(event.target.value);
									if (committed) setCommitted(false);
								}}
							/>
							<div className="host-git__commit-foot">
								<button
									className="host-git__ai"
									type="button"
									aria-label={t("生成提交信息")}
									title={t("生成提交信息")}
									onClick={generateDraft}
								>
									<Sparkles size={13} aria-hidden="true" />
								</button>
								{committed ? (
									<span className="host-git__sent">
										<Check size={11} aria-hidden="true" />
										{t("已提交")}
									</span>
								) : null}
								<button className="host-git__btn" type="button" disabled={!canCommit} onClick={commitChanges}>
									{committed ? t("已提交") : t("提交")}
								</button>
							</div>
						</div>

						<div className="host-git__summary">
							<span className="host-git__summary-label">{t("已修改 3 个文件")}</span>
							<span className="host-git__summary-stat">
								<span className="host-git__add">{`+${addTotal}`}</span>
								<span className="host-git__remove">{`−${removeTotal}`}</span>
							</span>
							<button
								className="host-git__mode"
								type="button"
								aria-label={listMode === "flat" ? t("树形视图") : t("平铺视图")}
								title={listMode === "flat" ? t("树形视图") : t("平铺视图")}
								onClick={() => setListMode((mode) => (mode === "flat" ? "tree" : "flat"))}
							>
								{listMode === "flat" ? (
									<ListTree size={13} aria-hidden="true" />
								) : (
									<List size={13} aria-hidden="true" />
								)}
							</button>
							<button
								className="host-git__mode"
								type="button"
								aria-label={diffSplit ? t("统一视图") : t("并排视图")}
								title={diffSplit ? t("统一视图") : t("并排视图")}
								onClick={() => setDiffSplit((value) => !value)}
							>
								{diffSplit ? (
									<AlignJustify size={13} aria-hidden="true" />
								) : (
									<Columns2 size={13} aria-hidden="true" />
								)}
							</button>
						</div>

						{stagedFiles.length > 0 ? (
							<section className="host-git__group">
								<div className="host-git__group-head">
									<button
										className="host-git__group-toggle"
										type="button"
										aria-expanded={stagedOpen}
										onClick={() => setStagedOpen((open) => !open)}
									>
										<ChevronDown className="host-git__chevron" size={11} aria-hidden="true" />
										<span>{t("已暂存")}</span>
										<span className="host-git__group-count">{stagedFiles.length}</span>
									</button>
									<span className="host-git__group-actions">
										<button
											className="host-git__group-action"
											type="button"
											aria-label={t("全部取消暂存")}
											title={t("全部取消暂存")}
											onClick={() => {
												setStaged([]);
												setCommitted(false);
											}}
										>
											<Minus size={11} aria-hidden="true" />
										</button>
									</span>
								</div>
								{stagedOpen ? renderFileList(stagedFiles, true) : null}
							</section>
						) : null}

						{unstagedFiles.length > 0 ? (
							<section className="host-git__group">
								{stagedFiles.length > 0 ? (
									<div className="host-git__group-head">
										<button
											className="host-git__group-toggle"
											type="button"
											aria-expanded={unstagedOpen}
											onClick={() => setUnstagedOpen((open) => !open)}
										>
											<ChevronDown className="host-git__chevron" size={11} aria-hidden="true" />
											<span>{t("未暂存")}</span>
											<span className="host-git__group-count">{unstagedFiles.length}</span>
										</button>
										<span className="host-git__group-actions">
											<button
												className="host-git__group-action"
												type="button"
												aria-label={t("全部暂存")}
												title={t("全部暂存")}
												onClick={() => {
													setStaged(liveFiles.map((file) => file.name));
													setCommitted(false);
												}}
											>
												<Check size={11} aria-hidden="true" />
											</button>
											<button
												className="host-git__group-action"
												type="button"
												aria-label={t("全部丢弃")}
												title={t("全部丢弃")}
												onClick={() => {
													setDiscarded(liveFiles.map((file) => file.name));
													setStaged([]);
													setCommitted(false);
												}}
											>
												<Undo2 size={11} aria-hidden="true" />
											</button>
										</span>
									</div>
								) : null}
								{unstagedOpen ? renderFileList(unstagedFiles, false) : null}
							</section>
						) : null}

						{selectedFile ? (
							<div className="host-git__diff">
								<div className="host-git__diff-head">
									<span className="host-git__diff-path">{`${selectedFile.path}/${selectedFile.name}`}</span>
									<span className="host-git__diff-stat">
										<span className="host-git__add">{`+${selectedFile.add}`}</span>
										<span className="host-git__remove">{`−${selectedFile.remove}`}</span>
									</span>
								</div>
								<DiffLines
									file={selectedFile}
									collapsedNotes={collapsedNotes}
									onToggleNote={toggleNote}
									t={t}
								/>
								<div className="host-git__diff-actions">
									{sentFiles.includes(selectedFile.name) ? (
										<span className="host-git__sent">
											<Check size={11} aria-hidden="true" />
											{t("已发送")}
										</span>
									) : null}
									<button
										className="host-git__link"
										type="button"
										disabled={selectedFile.notes.length === 0 || sentFiles.includes(selectedFile.name)}
										onClick={() => sendChangeFile(selectedFile.name)}
									>
										<MessageSquare size={11} aria-hidden="true" />
										{t("交给 Agent")}
									</button>
									<button className="host-git__link" type="button" onClick={() => setView("review")}>
										{t("查看本轮")}
									</button>
								</div>
							</div>
						) : null}
					</>
				) : null}

				{view === "review" ? (
					<>
						<div className="host-git__compose">
							<textarea
								className="host-git__textarea"
								rows={2}
								value={roundNote}
								placeholder={t("写给 Agent 的意见…")}
								aria-label={t("写给 Agent 的意见…")}
								onChange={(event) => {
									setRoundNote(event.target.value);
									if (roundSent) setRoundSent(false);
								}}
							/>
							<div className="host-git__compose-foot">
								<span className="host-git__compose-meta">{`${roundCommentCount} · ${ROUND_FILES.length} ${t("文件")}`}</span>
								{roundSent ? (
									<span className="host-git__sent">
										<Check size={11} aria-hidden="true" />
										{t("已发送")}
									</span>
								) : null}
								<button
									className="host-git__send"
									type="button"
									disabled={roundSent}
									onClick={sendRoundFeedback}
								>
									<Send size={11} aria-hidden="true" />
									{roundSent ? t("已发送") : t("发送")}
								</button>
							</div>
						</div>

						<div className="host-git__summary">
							<span className="host-git__summary-label">{t("本轮改动 3 个文件")}</span>
							<span className="host-git__summary-stat">
								<span className="host-git__add">{`+${roundAdd}`}</span>
								<span className="host-git__remove">{`−${roundRemove}`}</span>
							</span>
						</div>

						<ul className="host-git__round-list">
							{ROUND_FILES.map((file) => {
								const reverted = revertedRound.includes(file.name);
								const open = roundOpen === file.name;
								return (
									<li
										className={
											reverted
												? open
													? "host-git__round is-open is-reverted"
													: "host-git__round is-reverted"
												: open
													? "host-git__round is-open"
													: "host-git__round"
										}
										key={file.name}
									>
										<div className="host-git__round-row">
											<button
												className="host-git__file"
												type="button"
												aria-expanded={open}
												onClick={() => toggleRoundOpen(file.name)}
											>
												<ChevronRight
													className="host-git__round-chevron"
													size={11}
													aria-hidden="true"
												/>
												<span className={file.state === "A" ? "host-git__state host-git__state--A" : "host-git__state host-git__state--M"}>{file.state}</span>
												<span className="host-git__name">{file.name}</span>
												{file.notes.length > 0 ? (
													<span className="host-git__note-count">
														<MessageSquare size={10} aria-hidden="true" />
														{file.notes.length}
													</span>
												) : null}
												<span className="host-git__add">{`+${file.add}`}</span>
												<span className="host-git__remove">{`−${file.remove}`}</span>
											</button>
											<button
												className="host-git__revert"
												type="button"
												aria-pressed={reverted}
												aria-label={reverted ? t("恢复") : t("撤回")}
												title={reverted ? t("恢复") : t("撤回")}
												onClick={() => toggleRoundRevert(file.name)}
											>
												{reverted ? (
													<RotateCcw size={12} aria-hidden="true" />
												) : (
													<Undo2 size={12} aria-hidden="true" />
												)}
											</button>
										</div>
										{open ? (
											<div className="host-git__diff host-git__diff--nested">
												<DiffLines
													file={file}
													collapsedNotes={collapsedNotes}
													onToggleNote={toggleNote}
													split={diffSplit}
													t={t}
												/>
											</div>
										) : null}
									</li>
								);
							})}
						</ul>
					</>
				) : null}

				{view === "graph" ? (
					<>
						<div className="host-git__scope-bar" role="group" aria-label={t("Git 视图")}>
							<button
								className={graphScope === "local" ? "host-git__scope is-active" : "host-git__scope"}
								type="button"
								aria-pressed={graphScope === "local"}
								onClick={() => setGraphScope("local")}
							>
								{t("本地")}
							</button>
							<button
								className={graphScope === "remote" ? "host-git__scope is-active" : "host-git__scope"}
								type="button"
								aria-pressed={graphScope === "remote"}
								onClick={() => setGraphScope("remote")}
							>
								{t("远端")}
							</button>
						</div>

						<ul className="host-git__history">
							{visibleCommits.map((commit) => {
								const selected = activeCommit?.hash === commit.hash;
								const refs = commit.refs;
								return (
									<li
										className={selected ? "host-git__commit-row is-selected" : "host-git__commit-row"}
										key={commit.hash}
									>
										<button
											className="host-git__commit-btn"
											type="button"
											aria-pressed={selected}
											title={commit.msg}
											onClick={() => setSelectedCommit(commit.hash)}
										>
											<GraphLane
												index={COMMITS.findIndex((item) => item.hash === commit.hash)}
												onBranch={commit.hash === "7db90a4"}
											/>
											<span className="host-git__commit-main">
												<span className="host-git__commit-top">
													<span className="host-git__msg">{commitSubject(commit.msg)}</span>
													<span className="host-git__when">{t(commit.when)}</span>
												</span>
												<span className="host-git__commit-bottom">
													<span className="host-git__hash">{commit.hash}</span>
													{refs.length > 0 ? (
														<span className="host-git__refs">
															{refs.map((ref) => (
																<span
																	key={ref}
																	className={
																		ref.startsWith("origin/")
																			? "host-git__ref host-git__ref--remote"
																			: "host-git__ref"
																	}
																>
																	{ref}
																</span>
															))}
														</span>
													) : null}
												</span>
											</span>
										</button>
									</li>
								);
							})}
						</ul>

						{activeCommit ? (
							<div className="host-git__detail">
								<div className="host-git__detail-head">
									<span className="host-git__detail-hash">{activeCommit.hash}</span>
									<span className="host-git__detail-time">{t(activeCommit.when)}</span>
								</div>
								<p className="host-git__detail-title">{activeCommit.msg}</p>
								<div className="host-git__detail-meta">
									<span className="host-git__avatar" aria-hidden="true">
										{activeCommit.author.slice(0, 1).toUpperCase()}
									</span>
									<span className="host-git__detail-author">{activeCommit.author}</span>
								</div>
								<ul className="host-git__detail-files">
									{activeCommit.files.map((file) => (
										<li className="host-git__detail-file" key={file.name}>
											<span className={file.state === "A" ? "host-git__state host-git__state--A" : "host-git__state host-git__state--M"}>{file.state}</span>
											<span className="host-git__name">{file.name}</span>
											<span className="host-git__add">{`+${file.add}`}</span>
											<span className="host-git__remove">{`−${file.remove}`}</span>
										</li>
									))}
								</ul>
							</div>
						) : null}
					</>
				) : null}
			</div>
		</div>
	);
}
