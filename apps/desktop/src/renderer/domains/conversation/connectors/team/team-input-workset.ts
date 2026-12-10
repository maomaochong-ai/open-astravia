import type { SerializedMemberMention } from "@shared/lib/input-tokens";
import type { TeamAttachmentViewModel } from "./teamChatModel";

/**
 * 团队输入框的工作集：草稿、历史、附件、@ 提及。
 *
 * 放在模块级而不是组件 state 里，是因为切到别的会话、成员会话或标签页时团队页会被卸载；
 * 回来重新挂载后 state 归零，用户写了一半的消息、@ 过的成员、贴上的附件就全没了。
 * 普通会话有 `session-input-draft` 这份按作用域的存储，团队这边一直没有对应物。
 *
 * 作用域仍是 team 维度：同一团队在页面切换之间保留输入状态，不同团队彼此隔离。
 * 内存态，随窗口生命周期结束。
 */
interface TeamInputWorkSet {
	drafts: Readonly<Record<string, string>>;
	history: Readonly<Record<string, readonly string[]>>;
	attachments: Readonly<Record<string, readonly TeamAttachmentViewModel[]>>;
	memberMentions: Readonly<Record<string, readonly SerializedMemberMention[]>>;
}

const workSet: TeamInputWorkSet = {
	drafts: {},
	history: {},
	attachments: {},
	memberMentions: {},
};

export function readTeamDrafts(): Readonly<Record<string, string>> {
	return workSet.drafts;
}

export function writeTeamDrafts(next: Readonly<Record<string, string>>): Readonly<Record<string, string>> {
	workSet.drafts = next;
	return next;
}

export function readTeamHistory(): Readonly<Record<string, readonly string[]>> {
	return workSet.history;
}

export function writeTeamHistory(
	next: Readonly<Record<string, readonly string[]>>,
): Readonly<Record<string, readonly string[]>> {
	workSet.history = next;
	return next;
}

export function readTeamAttachments(): Readonly<Record<string, readonly TeamAttachmentViewModel[]>> {
	return workSet.attachments;
}

export function writeTeamAttachments(
	next: Readonly<Record<string, readonly TeamAttachmentViewModel[]>>,
): Readonly<Record<string, readonly TeamAttachmentViewModel[]>> {
	workSet.attachments = next;
	return next;
}

export function readTeamMemberMentions(): Readonly<Record<string, readonly SerializedMemberMention[]>> {
	return workSet.memberMentions;
}

export function writeTeamMemberMentions(
	next: Readonly<Record<string, readonly SerializedMemberMention[]>>,
): Readonly<Record<string, readonly SerializedMemberMention[]>> {
	workSet.memberMentions = next;
	return next;
}

/** 测试用：清空工作集，避免用例之间互相串草稿。 */
export function resetTeamInputWorkSet(): void {
	workSet.drafts = {};
	workSet.history = {};
	workSet.attachments = {};
	workSet.memberMentions = {};
}
