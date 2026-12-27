import type { ChatConversationItem } from "@shared/store/atoms";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

/** 蜂巢内核在模型上下文里给留言板帖子套的外层信封。 */
const BOARD_POST_ENVELOPE = /<board_post seq="(\d+)" from="([^"]*)" intent="([^"]*)">\n([\s\S]*?)\n<\/board_post>/g;

/** 本地留言板投递格式：`[#12 @api intent=question] 正文`。 */
const BOARD_POST_LINE = /^\[#(\d+) @([^\s\]]+) intent=([^\s\]]+)\]\s*([\s\S]*)$/u;

/** 旧记录首条消息可能带着子代理任务信封。 */
const SUBAGENT_TASK_ENVELOPE = /^\s*<subagent_task>\n([\s\S]*?)\n<\/subagent_task>\n*([\s\S]*)$/u;

/** 帖子外层信封展示给用户时使用的字段名。 */
export interface BoardPostLabels {
	/** 蜂后的名字；信封里写作 `@coordinator`。 */
	readonly queen: string;
	readonly intent: (intent: string) => string;
}

function readablePost(seq: string, from: string, intent: string, body: string, labels: BoardPostLabels): string {
	const author = from === "@coordinator" || from === "coordinator" ? labels.queen : from;
	return `${author} · ${labels.intent(intent)} · #${seq}\n${body}`;
}

/**
 * 旧版本蜂巢工蜂的首条消息被套了 `<subagent_task>` 信封；查看记录时只去掉蜂巢工蜂
 * 自己的信封，让简报正文直接显示，与当前版本新建工蜂记录一致。
 */
export function stripSwarmSubagentTaskEnvelope(text: string): string {
	const match = SUBAGENT_TASK_ENVELOPE.exec(text);
	if (!match) return text;
	const header = match[1] ?? "";
	if (!/(^|\n)type: swarm-worker(\n|$)/u.test(header)) return text;
	return (match[2] ?? "").trimStart();
}

/**
 * 工蜂看到的是留言板帖子信封；给用户看的记录里把每条帖子变成
 * 「作者 · 意图 · #序号」一行加正文，普通文本原样保留。
 */
export function displayBoardPosts(text: string, labels: BoardPostLabels): string {
	if (text.includes("<board_post")) {
		return text.replace(BOARD_POST_ENVELOPE, (_match, seq: string, from: string, intent: string, body: string) =>
			readablePost(seq, from, intent, body, labels),
		);
	}
	const match = BOARD_POST_LINE.exec(text.trim());
	if (!match) return text;
	const [, seq, from, intent, body] = match;
	if (seq === undefined || from === undefined || intent === undefined || body === undefined) return text;
	return readablePost(seq, from, intent, body, labels);
}

/** 子代理会话的消息：把投递给工蜂的留言板帖子变成可读标题行。 */
export function useReadableBoardPosts(messages: readonly ChatConversationItem[]): ChatConversationItem[] {
	const { t } = useTranslation("agent-swarm");
	return useMemo(
		() =>
			messages.map((item) => {
				if (item.kind !== "user") return item;
				const trimmed = item.text.trimStart();
				const isTaskEnvelope = trimmed.startsWith("<subagent_task");
				if (!isTaskEnvelope && !item.text.includes("<board_post") && !trimmed.startsWith("[#")) return item;
				const stripped = isTaskEnvelope ? stripSwarmSubagentTaskEnvelope(item.text) : item.text;
				return {
					...item,
					text: displayBoardPosts(stripped, {
						queen: t("coordinator.name"),
						intent: (intent) => t(`intent.${intent}` as "intent.question", { defaultValue: intent }),
					}),
				};
			}),
		[messages, t],
	);
}
