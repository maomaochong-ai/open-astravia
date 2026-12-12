/**
 * 团队发送队列（outbox）的纯逻辑。
 *
 * 普通会话的排队由 kernel 的 `SessionInputQueue` 负责，它同样只活在内存里——重启即丢。
 * 团队会话不会把用户消息交给那条队列：一轮团队请求必须先落成自己 requestId 的成员
 * 尝试（见 `team-turn-coordinator`），否则重开会话时两次回复会被并成一条。所以团队
 * 自己的 outbox 就是「和普通会话一致」的那个实现：同样在内存里、同样在忙碌时入队。
 */

export const TEAM_BUSY_SEND_STATUSES = ["sending", "streaming", "cancelling"] as const;

export function shouldQueueTeamSend(input: {
	readonly status: string;
	readonly hasInFlightSend: boolean;
	readonly behavior?: "steer" | "followUp";
	readonly hasSession: boolean;
}): boolean {
	// 「引导」本来就要插进正在跑的那一轮，不排队。
	if (input.behavior === "steer") return false;
	if (!input.hasSession) return false;
	return input.hasInFlightSend || (TEAM_BUSY_SEND_STATUSES as readonly string[]).includes(input.status);
}

export function enqueueTeamOutbox<E extends { readonly requestId: string }>(
	queue: readonly E[],
	entry: E,
): readonly E[] {
	return [...queue, entry];
}

/** 取出队首，其余原样返回；空队时 head 为 undefined。 */
export function takeTeamOutboxHead<E extends { readonly requestId: string }>(
	queue: readonly E[],
): { readonly head?: E; readonly rest: readonly E[] } {
	const [head, ...rest] = queue;
	return head ? { head, rest } : { rest: [] };
}

export function removeTeamOutboxEntry<E extends { readonly requestId: string }>(
	queue: readonly E[],
	id: string,
): readonly E[] {
	return queue.filter((entry) => entry.requestId !== id);
}
