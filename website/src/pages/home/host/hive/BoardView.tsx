import type { CSSProperties, ReactNode } from "react";
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { useTr } from "../../../../app/i18n";
import { BeeAvatar } from "../BeeAvatar";
import { ownerColor } from "../TaskList";
import type { HostSession } from "../data";
import {
	formatHiveCost,
	HIVE_INTENT_LABELS,
	HIVE_POSTS,
	HIVE_SYSTEM_TAGS,
	hiveOwners,
	hivePostWorker,
	hiveStateLabel,
	hiveStatusDetail,
	hiveSystemText,
	hiveWorkerInfo,
	type HiveBoardPost,
} from "./hive-data";
import "./hive-board.css";

function speakerColor(owner: string): string {
	return `color-mix(in oklab, ${ownerColor(owner)} 72%, var(--host-fg))`;
}

/** 把 @member 提及渲染成高亮标签。 */
function renderMentions(text: string): ReactNode[] {
	const parts = text.split(/(@[A-Za-z0-9_-]+)/g);
	return parts.map((part, index) =>
		part.startsWith("@") ? (
			<span className="host-board__mention" key={`${part}-${index}`}>
				{part}
			</span>
		) : (
			part
		),
	);
}

function scopedPosts(session: HostSession): { readonly posts: readonly HiveBoardPost[]; readonly owners: readonly string[] } {
	const sessionOwners = new Set(hiveOwners(session));
	const scoped = HIVE_POSTS.filter((post) => {
		if (post.kind === "system") return sessionOwners.has(post.event.worker);
		return sessionOwners.has(post.from) || post.to.some((target) => sessionOwners.has(target));
	});
	const posts = scoped.length > 0 ? scoped : HIVE_POSTS;
	const authors = [...new Set(posts.map((post) => hivePostWorker(post)))];
	const owners = scoped.length > 0 ? authors.filter((owner) => sessionOwners.has(owner)) : authors;
	return { posts, owners };
}

/**
 * 留言板：从旧到新展示完整留言、系统事件与 @ 提及，按成员筛选；
 * 点击留言会展开回复并切换到底部对应的工蜂记录。
 */
export function HiveBoardView({ session }: { session: HostSession }) {
	const t = useTr();
	const [opened, setOpened] = useState<number | null>(null);
	const [filter, setFilter] = useState<string | null>(null);
	const [selectedWorker, setSelectedWorker] = useState<string | null>(null);
	const [recordOpen, setRecordOpen] = useState(false);

	const { posts, owners } = scopedPosts(session);
	const visible = filter ? posts.filter((post) => hivePostWorker(post) === filter) : posts;
	const selectedInfo = selectedWorker ? hiveWorkerInfo(session, selectedWorker, false, false) : null;
	const selectedDetail = selectedInfo ? hiveStatusDetail(selectedInfo, t) : null;

	const openPost = (post: Extract<HiveBoardPost, { kind: "message" }>): void => {
		setOpened((current) => (current === post.seq ? null : post.seq));
		setSelectedWorker(post.from);
		setRecordOpen(true);
	};

	return (
		<section className="host-hive__view host-board" aria-label={t("留言板")}>
			<header className="host-board__head">
				<p className="host-board__title">{t("留言板")}</p>
				<span className="host-board__count">{String(visible.length).padStart(2, "0")}</span>
			</header>
			<div className="host-board__filters" role="group" aria-label={t("成员")}>
				<button
					className={filter === null ? "host-board__filter is-active" : "host-board__filter"}
					type="button"
					aria-pressed={filter === null}
					onClick={() => setFilter(null)}
				>
					{t("全部")}
				</button>
				{owners.map((owner) => {
					const active = filter === owner;
					return (
						<button
							key={owner}
							className={active ? "host-board__filter is-active" : "host-board__filter"}
							type="button"
							aria-pressed={active}
							style={{ "--av": ownerColor(owner) } as CSSProperties}
							onClick={() => setFilter(active ? null : owner)}
						>
							<span className="host-board__dot" aria-hidden="true" />
							{`@${owner}`}
						</button>
					);
				})}
			</div>
			<ul className="host-board__list">
				{visible.map((post) => {
					if (post.kind === "system") {
						return (
							<li
								className="host-board__system"
								key={`system-${post.seq}`}
								data-event={post.event.kind}
							>
								<span className="host-board__system-tag">
									{t(HIVE_SYSTEM_TAGS[post.event.kind])}
								</span>
								<span className="host-board__system-text">
									{renderMentions(hiveSystemText(post.event, t))}
								</span>
								<span className="host-board__time">{t(post.time)}</span>
							</li>
						);
					}
					const open = opened === post.seq;
					const selected = selectedWorker === post.from;
					const color = speakerColor(post.from);
					const state = hiveWorkerInfo(session, post.from, false, false).state;
					return (
						<li
							className={[
								"host-board__item",
								open ? "is-open" : "",
								selected ? "is-selected" : "",
							]
								.filter(Boolean)
								.join(" ")}
							key={`message-${post.seq}`}
						>
							<button
								className="host-board__btn"
								type="button"
								aria-expanded={open}
								onClick={() => openPost(post)}
							>
								<BeeAvatar color={ownerColor(post.from)} size={24} state={state} />
								<span className="host-board__body">
									<span className="host-board__meta">
										<span className="host-board__who" style={{ color }}>
											{`@${post.from}`}
										</span>
										<span
											className="host-board__intent"
											data-intent={post.intent}
										>
											{t(HIVE_INTENT_LABELS[post.intent])}
										</span>
										{post.to
											.filter((target) => target !== "queen")
											.map((target) => (
												<span className="host-board__mention" key={target}>
													{`@${target}`}
												</span>
											))}
										<span className="host-board__time">{t(post.time)}</span>
										<ChevronDown
											className={
												open ? "host-board__chevron is-open" : "host-board__chevron"
											}
											size={12}
											aria-hidden="true"
										/>
									</span>
									<p className="host-board__text">{renderMentions(t(post.text))}</p>
								</span>
							</button>
							{open && post.reply ? (
								<div className="host-board__reply">
									<span className="host-board__who" style={{ color }}>
										{`@${post.from}`}
									</span>
									<p className="host-board__text">{renderMentions(t(post.reply))}</p>
								</div>
							) : null}
						</li>
					);
				})}
			</ul>
			{selectedInfo && selectedWorker ? (
				<section className="host-board__record" aria-label={t("工蜂详情")}>
					<div className="host-board__record-head">
						<button
							className="host-board__record-avatar"
							type="button"
							aria-label={t("查看记录")}
							title={t("查看记录")}
							onClick={() => setRecordOpen((open) => !open)}
						>
							<BeeAvatar
								color={ownerColor(selectedWorker)}
								size={32}
								state={selectedInfo.state}
							/>
						</button>
						<div className="host-board__record-who">
							<strong style={{ color: speakerColor(selectedWorker) }}>
								{`@${selectedWorker}`}
							</strong>
							<span>
								{hiveStateLabel(selectedInfo.state, t)}
								{selectedDetail ? ` · ${selectedDetail}` : ""}
								{` · ${selectedInfo.todo.done}/${selectedInfo.todo.total} · ${formatHiveCost(
									selectedInfo.costUsd,
								)}`}
							</span>
						</div>
						<button
							className="host-board__record-toggle"
							type="button"
							aria-expanded={recordOpen}
							onClick={() => setRecordOpen((open) => !open)}
						>
							{recordOpen ? t("收起记录") : t("查看记录")}
						</button>
					</div>
					{recordOpen ? (
						<ul className="host-worker-record">
							<li>
								<span>{t("读取相关文件并整理结论")}</span>
							</li>
							{selectedInfo.todos.map((todo) => (
								<li key={todo.content}>
									<span>{t(todo.content)}</span>
								</li>
							))}
						</ul>
					) : null}
				</section>
			) : null}
		</section>
	);
}
