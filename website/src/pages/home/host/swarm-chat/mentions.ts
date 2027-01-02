import type { HostSession } from "../data";

/** 蜂巢成员在输入框 @ 补全与工蜂回复卡里共用的最小描述。 */
export interface ComposerMentionMember {
	/** 工蜂 handle，不含 @。 */
	readonly name: string;
	/** 派工顺序，决定蜜蜂颜色。 */
	readonly dispatchIndex: number;
	/** 该工蜂当前负责的任务文案（中文 key，展示时过 t）。 */
	readonly task?: string;
}

/** 光标前正在输入的一个 `@` 提及片段。 */
export interface MentionQuery {
	/** `@` 在整段文本里的起始下标。 */
	readonly start: number;
	/** 当前光标位置，替换范围到光标为止。 */
	readonly end: number;
	/** `@` 之后已经输入的查询词。 */
	readonly query: string;
}

/** 从会话任务里按 owner 去重生成蜂巢成员列表，顺序与派工顺序一致。 */
export function swarmMembersFromSession(session: HostSession): ComposerMentionMember[] {
	const owners: string[] = [];
	for (const task of session.tasks) {
		if (!owners.includes(task.owner)) owners.push(task.owner);
	}
	return owners.map((name, dispatchIndex) => {
		const own = session.tasks.filter((task) => task.owner === name);
		const task = own.find((item) => item.status === "doing") ?? own[0];
		return task ? { name, dispatchIndex, task: task.label } : { name, dispatchIndex };
	});
}

/** 找出光标前以空白或行首开头的 `@query`；没有则返回 null。 */
export function findMentionQuery(text: string, caret: number): MentionQuery | null {
	const upto = text.slice(0, Math.max(0, Math.min(caret, text.length)));
	const match = /(?:^|\s)@([^\s@]*)$/.exec(upto);
	if (!match) return null;
	const query = match[1] ?? "";
	const start = upto.length - query.length - 1;
	if (start < 0 || upto[start] !== "@") return null;
	return { start, end: upto.length, query };
}

/** 按名称或当前任务过滤成员，保持原有派工顺序。 */
export function filterMentionMembers(
	members: readonly ComposerMentionMember[],
	query: string,
): ComposerMentionMember[] {
	const keyword = query.trim().toLowerCase();
	if (!keyword) return [...members];
	return members.filter((member) => {
		if (member.name.toLowerCase().includes(keyword)) return true;
		return member.task ? member.task.toLowerCase().includes(keyword) : false;
	});
}

/** 用选中的成员替换 `@query`，返回新文本与光标位置。 */
export function applyMention(
	text: string,
	mention: MentionQuery,
	memberName: string,
): { readonly text: string; readonly caret: number } {
	const before = text.slice(0, mention.start);
	const after = text.slice(mention.end);
	const inserted = `@${memberName} `;
	return { text: `${before}${inserted}${after}`, caret: before.length + inserted.length };
}

/** 在正文里找到第一个被点名的蜂巢成员（不区分大小写）。 */
export function findDirectMention(
	text: string,
	members: readonly ComposerMentionMember[],
): ComposerMentionMember | null {
	if (members.length === 0) return null;
	for (const match of text.matchAll(/(?:^|\s)@([^\s@]+)/g)) {
		const handle = match[1] ?? "";
		const found = members.find((member) => member.name.toLowerCase() === handle.toLowerCase());
		if (found) return found;
	}
	return null;
}

/** 去掉消息里用于点名的那段 `@owner`，得到给工蜂的指示正文。 */
export function instructionFromDirective(text: string, memberName: string): string {
	const escaped = memberName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const stripped = text
		.replace(new RegExp(`(^|\\s)@${escaped}(?=\\s|$)`, "i"), "$1")
		.replace(/\s+/g, " ")
		.trim();
	return stripped || text.trim();
}

/** 直接私信工蜂时的模拟回复文案，保持与现有样例一致的口吻。 */
export function createDirectiveReplyText(t: (zh: string) => string): string {
	return t("收到，已按你的指示处理，进度和记录都同步到蜂巢面板。");
}
