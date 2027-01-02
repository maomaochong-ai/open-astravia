import { useState } from "react";
import { useTr } from "../../../../app/i18n";
import { BeeAvatar } from "../BeeAvatar";
import type { HostSession } from "../data";
import { ownerColor } from "../TaskList";
import "./swarm-chat.css";

export type SwarmReplyStatus = "pending" | "resolved";

/** 一条用户直接私信工蜂的往返：指示 + 工蜂回复（未回复时为 null）。 */
export interface SwarmReplyExchange {
	readonly id: string;
	/** 工蜂 handle，不含 @。 */
	readonly worker: string;
	/** 派工顺序，决定头像与名称颜色。 */
	readonly dispatchIndex: number;
	/** 用户直接发给它的指示。 */
	readonly instruction: string;
	/** 工蜂的回复正文；null 表示还在等回复。 */
	readonly reply: string | null;
	/** 当前任务文案（中文 key，展示时过 t）。 */
	readonly task?: string;
	/** 不传时按 reply 是否存在推导。 */
	readonly status?: SwarmReplyStatus;
}

export interface SwarmReplyCardsProps {
	/** 没有显式传入 exchanges 时，按会话任务的 owner 生成 1–2 条示例交换。 */
	readonly session?: HostSession;
	/** 显式交换列表，优先于 session 示例（例如输入框 @owner 后生成的实时回复）。 */
	readonly exchanges?: readonly SwarmReplyExchange[];
	/** 点击「查看记录」时通知宿主打开蜂巢面板或记录。 */
	readonly onOpenRecord?: (worker: string) => void;
	readonly className?: string;
}

const STATUS_RANK: Record<string, number> = { done: 0, doing: 1, todo: 2 };

/** 按当前会话的任务 owner 生成贴合任务的示例交换；优先展示已有结果的工蜂。 */
export function createSwarmReplyExchanges(
	session: HostSession,
	t: (zh: string) => string,
): SwarmReplyExchange[] {
	const owners: string[] = [];
	for (const task of session.tasks) {
		if (!owners.includes(task.owner)) owners.push(task.owner);
	}
	if (owners.length === 0) return [];
	const entries = owners.map((owner, dispatchIndex) => {
		const tasks = session.tasks.filter((task) => task.owner === owner);
		const task =
			tasks.find((item) => item.status === "doing") ??
			tasks.find((item) => item.status === "done") ??
			tasks[0];
		return { owner, dispatchIndex, task };
	});
	const ranked = [...entries]
		.sort((left, right) => {
			const leftRank = STATUS_RANK[left.task?.status ?? "todo"] ?? 2;
			const rightRank = STATUS_RANK[right.task?.status ?? "todo"] ?? 2;
			return leftRank - rightRank || left.dispatchIndex - right.dispatchIndex;
		})
		.slice(0, 2)
		.sort((left, right) => left.dispatchIndex - right.dispatchIndex);
	return ranked.map(({ owner, dispatchIndex, task }) => {
		const taskLabel = task ? t(task.label) : t("同步进度到留言板");
		const instruction = t("请把「{task}」的进展发给我").replace("{task}", taskLabel);
		if (!task || task.status !== "done") {
			return {
				id: `sample-${owner}`,
				worker: owner,
				dispatchIndex,
				instruction,
				reply: null,
				...(task ? { task: task.label } : {}),
				status: "pending",
			};
		}
		return {
			id: `sample-${owner}`,
			worker: owner,
			dispatchIndex,
			instruction,
			reply: t("已完成「{task}」，改动已写回工作区，可以合并。").replace("{task}", taskLabel),
			task: task.label,
			status: "resolved",
		};
	});
}

/** 一张工蜂回复卡：头像、名称、状态、指示、回复正文与查看记录。 */
export function SwarmWorkerReplyCard({
	exchange,
	onOpenRecord,
}: {
	readonly exchange: SwarmReplyExchange;
	readonly onOpenRecord?: (worker: string) => void;
}) {
	const t = useTr();
	const [expanded, setExpanded] = useState(false);
	const status: SwarmReplyStatus = exchange.status ?? (exchange.reply ? "resolved" : "pending");
	const resolved = status === "resolved" && Boolean(exchange.reply);
	const color = ownerColor(exchange.worker);
	return (
		<section className="host-swarm-reply" data-swarm-reply={exchange.worker} data-status={status}>
			<header className="host-swarm-reply__head">
				<BeeAvatar color={color} size={24} state={resolved ? "idle" : "working"} />
				<span
					className="host-swarm-reply__name"
					style={{ color: `color-mix(in oklab, ${color} 72%, var(--host-fg))` }}
				>
					{t("{name} 回复").replace("{name}", `@${exchange.worker}`)}
				</span>
				<span
					className={
						resolved
							? "host-swarm-reply__status is-resolved"
							: "host-swarm-reply__status is-pending"
					}
				>
					{resolved ? t("已完成") : t("待处理")}
				</span>
				<button
					className="host-swarm-reply__open"
					type="button"
					aria-expanded={expanded}
					onClick={() => {
						setExpanded((open) => !open);
						onOpenRecord?.(exchange.worker);
					}}
				>
					{expanded ? t("收起记录") : t("查看记录")}
				</button>
			</header>
			<div className="host-swarm-reply__instruction">
				<span className="host-swarm-reply__label">{t("你的指示")}</span>
				<span className="host-swarm-reply__text" title={exchange.instruction}>
					{exchange.instruction}
				</span>
			</div>
			<div className="host-swarm-reply__body">
				{resolved && exchange.reply ? (
					<p>{exchange.reply}</p>
				) : (
					<p className="host-swarm-reply__pending">{t("正在回复…")}</p>
				)}
			</div>
			{expanded ? (
				<ul className="host-swarm-reply__record">
					<li>{t("读取相关文件并整理结论")}</li>
					<li>{exchange.task ? t(exchange.task) : t("同步进度到留言板")}</li>
				</ul>
			) : null}
		</section>
	);
}

/**
 * 蜂巢会话对话末尾的工蜂直接回复区：用户私信工蜂的指示与它们的回答，
 * 默认按会话任务 owner 生成贴合当前会话的 1–2 条示例。
 */
export function SwarmReplyCards({
	session,
	exchanges,
	onOpenRecord,
	className,
}: SwarmReplyCardsProps) {
	const t = useTr();
	const items = exchanges ?? (session ? createSwarmReplyExchanges(session, t) : []);
	if (items.length === 0) return null;
	return (
		<div className={className ? `host-swarm-replies ${className}` : "host-swarm-replies"}>
			{items.map((exchange) => (
				<SwarmWorkerReplyCard key={exchange.id} exchange={exchange} onOpenRecord={onOpenRecord} />
			))}
		</div>
	);
}
