import { Fragment, useEffect, useState } from "react";
import { ChevronRight, Copy, LoaderCircle, RotateCcw, Sparkles } from "lucide-react";
import { useTr } from "../../../app/i18n";
import { useLang } from "../../../app/lang";
import { ChatDoodleBackdrop } from "./ChatDoodleBackdrop";
import { Composer } from "./Composer";
import type { HostPanelTab, HostSession, HostSessionKind } from "./data";
import { SessionCard } from "./SessionCard";
import { SwarmReplyCards } from "./swarm-chat/SwarmReplyCards";
import {
	createDirectiveReplyText,
	findDirectMention,
	instructionFromDirective,
	swarmMembersFromSession,
} from "./swarm-chat/mentions";
import "./chat-panel.css";

type ReplyStage = "thinking" | "streaming" | "done";

type DirectDirective = {
	readonly worker: string;
	readonly dispatchIndex: number;
	readonly instruction: string;
	readonly reply: string;
};

type SentMessage = {
	id: number;
	user: string;
	reply: string;
	stage: ReplyStage;
	waited: number;
	revealed: number;
	directive?: DirectDirective;
};

type Suggestion = { prompt: string; reply: string; panel?: HostPanelTab };

const SUGGESTIONS_BY_KIND: Partial<Record<HostSessionKind, Suggestion[]>> = {
	git: [
		{
			prompt: "把第 14 行的意见发给 Agent",
			reply: "已把 CommandPalette.tsx 第 14 行的意见发给 Agent，并附上被评论的代码片段。",
			panel: "git",
		},
		{
			prompt: "起草提交信息",
			reply: "已按仓库风格生成提交信息：fix(desktop): clamp command palette selection。可在 Git 面板的提交框里继续修改。",
			panel: "git",
		},
		{
			prompt: "查看本轮改动",
			reply: "已打开 Git 面板的本轮视图：3 个文件、+22 −2，共 1 条行内意见。",
			panel: "git",
		},
	],
	swarm: [
		{
			prompt: "做到哪一步了？",
			reply: "蜂后已经拆成 4 块：2 块完成、1 块进行中，还有 2 块在排队。留言板里有最新同步。",
			panel: "hive",
		},
		{
			prompt: "再加一个法语",
			reply: "好的，我把法语加进计划，交给 @i18n 负责翻译和校对。",
		},
	],
	github: [
		{
			prompt: "把 CI 失败的 #164 交给 Agent",
			reply: "已把 #164 交给 Agent 开新会话修复，本地克隆目录是 open-astravia。",
			panel: "github",
		},
		{
			prompt: "查看待审 PR",
			reply: "待我审阅里还有 2 个 PR：#164 会话面板分屏、#158 主题切换下的按钮对比度。",
			panel: "github",
		},
	],
	design: [
		{
			prompt: "雪道页加上缆车排队时间",
			reply: "雪道页已加上缆车排队时间：晨光道 6 分钟、云杉坡 12 分钟，数据每十分钟更新。",
			panel: "design",
		},
		{
			prompt: "再做一个浅色版本",
			reply: "浅色版本已经铺在画布右侧：雪面用暖白，雪道和缆车信息保持足够对比度。",
			panel: "design",
		},
	],
	poster: [
		{
			prompt: "再做一张方形的社交图",
			reply: "已按方图 1080 × 1080 重新排版，主标题和版本号都保留为真实文字。",
			panel: "files",
		},
		{
			prompt: "换成浅色背景试试",
			reply: "浅色背景版本已生成，像素风主视觉和文字对比度都重新校对过。",
			panel: "files",
		},
	],
};

const DEFAULT_SUGGESTIONS: Suggestion[] = [
	{
		prompt: "总结这一轮改动",
		reply: "这一轮完成了 3 个文件的修改，任务列表里 2 项已完成、1 项进行中。",
	},
	{
		prompt: "继续检查移动端",
		reply: "收到，我继续检查移动端布局，完成后同步结果。",
	},
];

export function ChatThread({
	session,
	onOpenPanel,
}: {
	session: HostSession;
	onOpenPanel?: (tab: HostPanelTab) => void;
}) {
	const t = useTr();
	const { lang } = useLang();
	const [replyOpen, setReplyOpen] = useState(true);
	const [artExpanded, setArtExpanded] = useState(false);
	const [sent, setSent] = useState<SentMessage[]>([]);
	const suggestions = SUGGESTIONS_BY_KIND[session.kind] ?? DEFAULT_SUGGESTIONS;
	const pending = sent.some((item) => item.stage !== "done");
	const done = session.tasks.filter((task) => task.status === "done").length;
	const total = session.tasks.length;
	const swarmMembers = session.kind === "swarm" ? swarmMembersFromSession(session) : [];

	useEffect(() => {
		if (!pending) return;
		const timer = window.setInterval(() => {
			setSent((prev) =>
				prev.map((item) => {
					if (item.stage === "done") return item;
					if (item.directive) {
						const waited = item.waited + 80;
						return waited >= 640
							? {
									...item,
									waited,
									stage: "done",
									reply: item.directive.reply,
									revealed: item.directive.reply.length,
								}
							: { ...item, waited };
					}
					if (item.stage === "thinking") {
						const waited = item.waited + 80;
						return waited >= 640 ? { ...item, waited, stage: "streaming" } : { ...item, waited };
					}
					const revealed = Math.min(item.reply.length, item.revealed + 2);
					return revealed >= item.reply.length
						? { ...item, revealed, stage: "done" }
						: { ...item, revealed };
				}),
			);
		}, 80);
		return () => window.clearInterval(timer);
	}, [pending]);

	const sendMessage = (value: string): void => {
		const text = value.trim();
		if (!text) return;
		const mentioned = findDirectMention(text, swarmMembers);
		if (mentioned) {
			const directive: DirectDirective = {
				worker: mentioned.name,
				dispatchIndex: mentioned.dispatchIndex,
				instruction: instructionFromDirective(text, mentioned.name),
				reply: createDirectiveReplyText(t),
			};
			setSent((prev) => [
				...prev,
				{
					id: prev.length + 1,
					user: text,
					reply: "",
					stage: "thinking",
					waited: 0,
					revealed: 0,
					directive,
				},
			]);
			return;
		}
		const suggestion = suggestions.find((item) => t(item.prompt) === text);
		const reply = suggestion ? t(suggestion.reply) : t("收到，我接着在项目里处理。");
		setSent((prev) => [
			...prev,
			{
				id: prev.length + 1,
				user: text,
				reply,
				stage: "thinking",
				waited: 0,
				revealed: 0,
			},
		]);
	};

	return (
		<div className="host-chat">
			<ChatDoodleBackdrop />
			<div className="host-chat__feed">
				<div className="host-chat__message host-chat__message--user">
					<div className="host-chat__bubble-row">
						<p className="host-chat__bubble">{t(session.user)}</p>
					</div>
					<div className="host-chat__actions" aria-hidden="true">
						<span className="host-chat__action">
							<Copy size={12} />
						</span>
					</div>
				</div>

				<div className="host-chat__message host-chat__message--assistant">
					<div className="host-chat__author">
						<span className="host-chat__avatar">
							<img src="/logo-m.png" width="20" height="20" alt="" />
						</span>
						<span className="host-chat__head-main">
							<span className="host-chat__name">Astravia</span>
							<span className="host-chat__meta">{session.time}</span>
							<span className="host-chat__meta">{session.duration}</span>
						</span>
						<button
							className="host-chat__done"
							type="button"
							aria-expanded={replyOpen}
							onClick={() => setReplyOpen((open) => !open)}
						>
							<span>{t("已完成")}</span>
							<ChevronRight size={13} aria-hidden="true" />
						</button>
					</div>
					{session.kind !== "poster" && session.kind !== "design" ? (
						<div className="host-chat__context">
							<span className="host-chat__context-chip">{session.project}</span>
							<span className="host-chat__context-chip">{`${t("完成进度")} ${done}/${total}`}</span>
						</div>
					) : null}
					<div className={replyOpen ? "host-chat__reply" : "host-chat__reply is-collapsed"}>
						{session.reply.map((paragraph) => (
							<p key={paragraph}>{t(paragraph)}</p>
						))}
					</div>
					<div className="host-chat__stats">
						{session.stats ? (
							session.stats.map((stat, index) => (
								<Fragment key={stat}>
									{index > 0 ? <span aria-hidden="true">·</span> : null}
									<span className="host-chat__stat">{t(stat)}</span>
								</Fragment>
							))
						) : (
							<>
								<span className="host-chat__stat">{session.duration}</span>
								<span aria-hidden="true">·</span>
								<span className="host-chat__stat">{`${done}/${total}`}</span>
							</>
						)}
						<div className="host-chat__actions" aria-hidden="true">
							<span className="host-chat__action">
								<Copy size={12} />
							</span>
							<span className="host-chat__action">
								<RotateCcw size={12} />
							</span>
						</div>
					</div>
					<span className="host-chat__ago">{t("5 分钟前")}</span>

					{session.kind === "poster" ? (
						<figure className={artExpanded ? "host-chat__release-art is-expanded" : "host-chat__release-art"}>
							<button
								className="host-chat__release-btn"
								type="button"
								aria-expanded={artExpanded}
								onClick={() => setArtExpanded((value) => !value)}
							>
								<img
									src={
										lang === "zh"
											? "/images/release-notes/whats-new-0.6.58-zh.webp"
											: "/images/release-notes/whats-new-0.6.58-en.webp"
									}
									width="1200"
									height="630"
									alt={t("Astravia 0.6.58 更新亮点插图")}
									loading="lazy"
									decoding="async"
								/>
							</button>
							<figcaption>
								{artExpanded ? t("点击收起插图") : t("点击展开 0.6.58 发布笔记插图")}
							</figcaption>
						</figure>
					) : null}

					<SessionCard session={session} onOpenPanel={onOpenPanel ?? (() => undefined)} />
				</div>

				{sent.map((item) => (
					<div className="host-chat__sent" key={item.id}>
						<div className="host-chat__message host-chat__message--user">
							<div className="host-chat__bubble-row">
								<p className="host-chat__bubble">{item.user}</p>
							</div>
						</div>
						{item.directive ? (
							<SwarmReplyCards
								exchanges={[
									{
										id: `direct-${item.id}`,
										worker: item.directive.worker,
										dispatchIndex: item.directive.dispatchIndex,
										instruction: item.directive.instruction,
										reply: item.stage === "done" ? item.directive.reply : null,
										status: item.stage === "done" ? "resolved" : "pending",
									},
								]}
								onOpenRecord={() => onOpenPanel?.("hive")}
							/>
						) : (
							<div className="host-chat__message host-chat__message--assistant">
								<div className="host-chat__author">
									<span className="host-chat__avatar">
										<img src="/logo-m.png" width="20" height="20" alt="" />
									</span>
									<span className="host-chat__head-main">
										<span className="host-chat__name">Astravia</span>
										{item.stage === "thinking" ? (
											<span className="host-chat__thinking-label">
												<LoaderCircle
													size={12}
													className="host-task__spin"
													aria-hidden="true"
												/>
												{t("正在思考…")}
											</span>
										) : (
											<span className="host-chat__meta">
												{item.stage === "streaming"
													? t("正在回复…")
													: t("已完成")}
											</span>
										)}
									</span>
									{item.stage === "thinking" ? null : (
										<span
											className={
												item.stage === "done"
													? "host-chat__status is-done"
													: "host-chat__status is-streaming"
											}
										>
											{item.stage === "streaming" ? t("正在回复…") : t("已完成")}
										</span>
									)}
								</div>
								{item.stage === "thinking" ? (
									<div className="host-chat__thinking-row">
										<LoaderCircle
											size={13}
											className="host-task__spin host-chat__thinking-spin"
											aria-hidden="true"
										/>
										<div className="host-chat__typing" aria-label={t("正在思考…")}>
											<span />
											<span />
											<span />
										</div>
									</div>
								) : (
									<div className="host-chat__reply">
										<p>
											{item.reply.slice(0, item.revealed)}
											{item.stage === "streaming" ? (
												<span className="host-chat__caret" aria-hidden="true" />
											) : null}
										</p>
									</div>
								)}
							</div>
						)}
					</div>
				))}

				{session.kind === "swarm" ? (
					<SwarmReplyCards
						session={session}
						onOpenRecord={() => onOpenPanel?.("hive")}
					/>
				) : null}

				{!pending ? (
					<div className="host-chat__suggestions" aria-label={t("继续追问")}>
						{suggestions.map((item) => (
							<button
								key={item.prompt}
								className="host-chat__suggestion"
								type="button"
								onClick={() => {
									if (item.panel) onOpenPanel?.(item.panel);
									sendMessage(t(item.prompt));
								}}
							>
								<Sparkles size={13} aria-hidden="true" />
								<span>{t(item.prompt)}</span>
							</button>
						))}
					</div>
				) : null}
			</div>
			<Composer
				onSend={sendMessage}
				placeholder={`Tab ⇥  ${t(suggestions[0]?.prompt ?? "")}`}
				mentionMembers={swarmMembers.length > 0 ? swarmMembers : undefined}
			/>
		</div>
	);
}
