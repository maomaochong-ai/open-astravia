import type { SessionInfo } from "@shared/store/atoms";

const CONVERSATION_FILE_SUFFIX = ".conversation.jsonl";

/**
 * 会话的真实 ID。会话文件名就是 base64url 编码的会话 ID，优先从它取：侧栏条目的 `id` 不总是会话 ID，
 * 批量任务的条目放的是任务 ID。「对话」的运行目录名也是 UUID，但那是工作目录，与会话 ID 无关。
 * 旧格式的会话文件不这样命名，沿用条目的 `id`。
 */
export function resolveSessionId(session: Pick<SessionInfo, "id" | "path">): string {
	const fileName = session.path.split(/[\\/]/).pop() ?? "";
	if (!fileName.endsWith(CONVERSATION_FILE_SUFFIX)) return session.id;
	const encoded = fileName.slice(0, -CONVERSATION_FILE_SUFFIX.length);
	try {
		const binary = atob(encoded.replace(/-/g, "+").replace(/_/g, "/"));
		const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
		return new TextDecoder("utf-8", { fatal: true }).decode(bytes) || session.id;
	} catch {
		return session.id;
	}
}

/** 侧栏会话的来源。worktree 会话归它的项目。 */
export type SessionKind = "project" | "conversation" | "automation" | "batch" | "claw";

/** 复制给用户的 ID 前缀，一眼看出是哪类会话；去掉前缀就是真实会话 ID。 */
const SESSION_ID_PREFIX: Record<SessionKind, string> = {
	project: "proj",
	conversation: "conv",
	automation: "auto",
	batch: "batch",
	claw: "claw",
};

export function classifySession(facts: {
	readonly inClaw: boolean;
	readonly inBatch: boolean;
	/** 自动化「每次新建会话」产生的；用户绑定给自动化的会话仍按它原本的归属算。 */
	readonly createdByAutomation: boolean;
	readonly inProject: boolean;
}): SessionKind {
	if (facts.inClaw) return "claw";
	if (facts.inBatch) return "batch";
	// 自动化也会在项目里新建会话，来源比所在位置更能说明它是什么。
	if (facts.createdByAutomation) return "automation";
	return facts.inProject ? "project" : "conversation";
}

export function formatSessionId(kind: SessionKind, session: Pick<SessionInfo, "id" | "path">): string {
	return `${SESSION_ID_PREFIX[kind]}-${resolveSessionId(session)}`;
}
