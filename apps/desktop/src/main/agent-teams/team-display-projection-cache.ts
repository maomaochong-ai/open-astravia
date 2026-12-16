import type { TeamSessionDocument } from "@astravia/agent-team";
import type { DesktopTeamConversationDisplay } from "../../preload/api-types/team-conversation-display.js";

export type TeamDisplayProjection = (
	session: TeamSessionDocument,
) => DesktopTeamConversationDisplay | Promise<DesktopTeamConversationDisplay>;

/**
 * 同一份文档在这么短的时间内被重复投影，基本只会是「打开会话」那对连续请求。
 * 成员的上下文用量由 `desktop.team-context-usage` 事件独立推送，所以复用这点时间里的
 * 投影不会让界面停在上一个数值上。
 */
const DISPLAY_PROJECTION_REUSE_MS = 3_000;

/**
 * 打开一个团队会话会投影同一份文档两次：`get-session` 一次，紧接着订阅的初始快照
 * （或预热完成后的 `session-snapshot`）再一次。每次投影都要把每个成员的完整历史读出来，
 * 再扫一遍发布时间线抽出工具执行与耗时——这是切换会话时主进程最重的一段工作。
 *
 * 复用条件是 `session.id` 与 `session.revision` 都相同：任一成员产生新消息、改模型或换
 * 执行模式都会推进 revision，因此不会把旧内容当成新的发出去。只保留最近一份，
 * 缓存不参与任何跨会话的判定。
 */
export function memoizeTeamDisplayProjection(
	project: TeamDisplayProjection,
	options: { readonly reuseMs?: number; readonly now?: () => number } = {},
): TeamDisplayProjection {
	const reuseMs = options.reuseMs ?? DISPLAY_PROJECTION_REUSE_MS;
	const now = options.now ?? Date.now;
	// 来回切换几个团队会话时，每个会话的投影都可能在 3 秒内被再次用到；只留最近一份会让
	// 交替切换每次重算。按 sessionId + revision 保留少量条目，仍受同一复用窗口约束。
	const entries = new Map<
		string,
		{
			readonly projectedAt: number;
			readonly value: Promise<DesktopTeamConversationDisplay>;
		}
	>();
	const MAX_ENTRIES = 8;
	return (session) => {
		const projectedAt = now();
		const key = `${session.id}\u0000${session.revision}`;
		const existing = entries.get(key);
		if (existing && projectedAt - existing.projectedAt <= reuseMs) {
			return existing.value;
		}
		const value = (async () => await project(session))();
		const entry = { projectedAt, value };
		entries.set(key, entry);
		while (entries.size > MAX_ENTRIES) {
			const oldest = entries.keys().next();
			if (oldest.done) break;
			entries.delete(oldest.value);
		}
		// 失败不能留在缓存里：否则这份文档后续每次投影都会拿到同一个 rejection。
		void value.catch(() => {
			if (entries.get(key) === entry) entries.delete(key);
		});
		return value;
	};
}
