import { useState } from "react";
import { Check, ChevronDown, GitBranch, GitCommitHorizontal, MessageSquare, Redo2, Undo2 } from "lucide-react";
import { useTr } from "../../../../app/i18n";
import type { HostPanelTab, HostSession } from "../data";
import "./git-chat.css";

type TurnFile = {
	name: string;
	path: string;
	status: "M" | "A";
	add: number;
	remove: number;
	comments: number;
};

/** 本轮改动的 3 个文件，口径与 SessionCard / TaskPanel GIT_FILES 一致。 */
const TURN_FILES: readonly TurnFile[] = [
	{ name: "CommandPalette.tsx", path: "apps/desktop/src/renderer", status: "M", add: 2, remove: 2, comments: 1 },
	{ name: "shortcut.ts", path: "apps/desktop/src/renderer", status: "M", add: 6, remove: 0, comments: 0 },
	{ name: "app.test.tsx", path: "apps/desktop/src/test", status: "M", add: 14, remove: 0, comments: 0 },
];

const TOTAL_ADD = TURN_FILES.reduce((sum, file) => sum + file.add, 0);
const TOTAL_REMOVE = TURN_FILES.reduce((sum, file) => sum + file.remove, 0);

/** 对话区里的「本轮改动」turn 卡（mock 宿主 Git 插件的无边框卡片）。 */
export function GitTurnCard({
	session,
	onOpenPanel,
}: {
	session: HostSession;
	onOpenPanel: (tab: HostPanelTab) => void;
}) {
	const t = useTr();
	const [reverted, setReverted] = useState<readonly string[]>([]);
	const [committed, setCommitted] = useState(false);
	const [summaryOpen, setSummaryOpen] = useState(false);

	const allReverted = reverted.length === TURN_FILES.length;

	const toggleFile = (name: string): void => {
		setCommitted(false);
		setReverted((prev) => (prev.includes(name) ? prev.filter((item) => item !== name) : [...prev, name]));
	};

	const toggleAll = (): void => {
		setCommitted(false);
		setReverted((prev) => (prev.length === TURN_FILES.length ? [] : TURN_FILES.map((file) => file.name)));
	};

	const commitTurn = (): void => {
		if (committed) {
			setCommitted(false);
			return;
		}
		if (allReverted) return;
		setCommitted(true);
		onOpenPanel("git");
	};

	return (
		<div className="git-turn" data-session={session.id}>
			<div className="git-turn__head">
				<GitBranch className="git-turn__icon" size={14} aria-hidden="true" />
				<button
					className="git-turn__title"
					type="button"
					title={t("打开 Git 面板")}
					onClick={() => onOpenPanel("git")}
				>
					{t("本轮改动 3 个文件")}
				</button>
				{reverted.length > 0 ? (
					<span className="git-turn__reverted">
						{t("已撤回 {n} 个").replace("{n}", String(reverted.length))}
					</span>
				) : null}
				<span className="git-turn__stats">
					<span className="git-turn__stat git-turn__stat--add">{`+${TOTAL_ADD}`}</span>
					<span className="git-turn__stat git-turn__stat--del">{`−${TOTAL_REMOVE}`}</span>
				</span>
			</div>

			<ul className="host-feature__list git-turn__list">
				{TURN_FILES.map((file) => {
					const isReverted = reverted.includes(file.name);
					const toggleLabel = isReverted ? t("恢复") : t("撤回");
					return (
						<li
							className={isReverted ? "git-turn__item is-reverted" : "git-turn__item"}
							key={file.name}
						>
							<div className="host-feature__row git-turn__row">
								<button
									className="git-turn__open"
									type="button"
									title={`${file.path}/${file.name}`}
									onClick={() => onOpenPanel("git")}
								>
									<span className="git-turn__badge">{file.status}</span>
									<span className="git-turn__file">
										<span className="git-turn__name">{file.name}</span>
										<span className="host-feature__text host-feature__text--mono git-turn__path">
											{file.path}
										</span>
									</span>
									{file.comments > 0 ? (
										<span
											className="git-turn__comments"
											title={t("行内意见")}
											aria-label={t("行内意见")}
										>
											<MessageSquare size={11} aria-hidden="true" />
											{file.comments}
										</span>
									) : null}
									<span className="git-turn__delta">
										<span className="git-turn__stat git-turn__stat--add">{`+${file.add}`}</span>
										<span className="git-turn__stat git-turn__stat--del">{`−${file.remove}`}</span>
									</span>
								</button>
								<button
									className="git-turn__toggle"
									type="button"
									title={toggleLabel}
									aria-label={toggleLabel}
									aria-pressed={isReverted}
									onClick={() => toggleFile(file.name)}
								>
									{isReverted ? (
										<Redo2 size={13} aria-hidden="true" />
									) : (
										<Undo2 size={13} aria-hidden="true" />
									)}
								</button>
							</div>
						</li>
					);
				})}
			</ul>

			<div className="git-turn__foot">
				<button className="git-turn__action" type="button" onClick={() => onOpenPanel("git")}>
					<MessageSquare size={12} aria-hidden="true" />
					{t("审阅")}
				</button>
				<button className="git-turn__action" type="button" onClick={toggleAll}>
					{allReverted ? (
						<Redo2 size={12} aria-hidden="true" />
					) : (
						<Undo2 size={12} aria-hidden="true" />
					)}
					{allReverted ? t("全部恢复") : t("全部撤回")}
				</button>
				<button
					className={committed ? "git-turn__commit is-done" : "git-turn__commit"}
					type="button"
					aria-pressed={committed}
					disabled={allReverted && !committed}
					onClick={commitTurn}
				>
					{committed ? (
						<Check size={12} aria-hidden="true" />
					) : (
						<GitCommitHorizontal size={12} aria-hidden="true" />
					)}
					{committed ? t("已提交") : t("提交本轮改动")}
				</button>
			</div>

			<div className="git-turn__summary">
				<button
					className="git-turn__summary-toggle"
					type="button"
					aria-expanded={summaryOpen}
					aria-label={summaryOpen ? t("收起审阅摘要") : t("展开审阅摘要")}
					title={summaryOpen ? t("收起审阅摘要") : t("展开审阅摘要")}
					onClick={() => setSummaryOpen((open) => !open)}
				>
					<span className="git-turn__summary-label">{t("审阅摘要")}</span>
					<span className="git-turn__summary-hint">CommandPalette.tsx:14</span>
					<ChevronDown
						className={summaryOpen ? "git-turn__chevron is-open" : "git-turn__chevron"}
						size={12}
						aria-hidden="true"
					/>
				</button>
				{summaryOpen ? (
					<div className="git-turn__panel">
						<div className="git-turn__diff" role="group" aria-label={t("审阅摘要")}>
							<span className="git-turn__line git-turn__line--ctx">
								{"  const [first, ...rest] = results;"}
							</span>
							<span className="git-turn__line git-turn__line--del">
								{' - const label = first?.title ?? "No matches";'}
							</span>
							<span className="git-turn__line git-turn__line--add">
								{"+ const label = first?.title ?? NO_MATCHES;"}
							</span>
						</div>
						<p className="git-turn__comment">
							<MessageSquare size={11} aria-hidden="true" />
							<span>{t("「No matches」写成常量吧，测试里也要用到同一个字符串。")}</span>
						</p>
					</div>
				) : null}
			</div>
		</div>
	);
}
