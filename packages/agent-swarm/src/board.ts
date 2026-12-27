import type {
	SwarmBoardDelivery,
	SwarmBoardIntent,
	SwarmBoardPost,
	SwarmBoardPostSource,
	SwarmBoardSystemEvent,
	SwarmSessionDocument,
} from "./contracts.js";

export const SWARM_COORDINATOR_MENTION = "coordinator";
export const SWARM_ALL_MENTION = "all";
/** 回送给蜂后的回复进入上下文前的截断长度。 */
export const SWARM_COORDINATOR_DELIVERY_LIMIT = 4_000;

export interface AppendBoardMessageInput {
	readonly id: string;
	readonly authorWorkerId: string;
	readonly text: string;
	readonly intent: SwarmBoardIntent;
	/** 点名对象：工蜂 handle、`coordinator` 或 `all`。缺省投递给 coordinator。 */
	readonly to?: readonly string[];
	readonly source?: SwarmBoardPostSource;
	readonly timestamp: number;
	/** 自动回送由内核生成，不受反向回声切断约束。 */
	readonly skipEchoCut?: boolean;
}

export interface AppendBoardMessageResult {
	readonly session: SwarmSessionDocument;
	readonly post: SwarmBoardPost;
}

/**
 * 往留言板追加一条帖子并计算逐收件人投递：
 * - 只追加；序号在蜂巢内单调递增；
 * - 点名展开（`all` 展开为除作者外的所有成员），未知成员整条拒绝；
 * - 回声切断（ADR-0141）：工蜂在处理蜂后派的工作时，若再对蜂后发 `question`，
 *   发给蜂后的投递降级为 `inform`，同帖其他收件人保持原意图。
 */
export function appendBoardMessage(
	session: SwarmSessionDocument,
	input: AppendBoardMessageInput,
): AppendBoardMessageResult {
	assertAuthor(session, input.authorWorkerId);
	const text = input.text.trim();
	if (text.length === 0) throw new Error("Swarm board post text must not be empty");
	const mentions = normalizeMentions(input.to);
	const recipients = resolveRecipients(session, input.authorWorkerId, mentions);
	const echoCutTarget = input.skipEchoCut ? undefined : findEchoCutTarget(session, input.authorWorkerId, input.intent);
	const deliveries: SwarmBoardDelivery[] = recipients.map((recipient) => {
		const downgraded = echoCutTarget !== undefined && recipient.id === echoCutTarget;
		return {
			recipientId: recipient.id,
			recipient: recipient.name,
			intent: downgraded ? "inform" : input.intent,
			status: "pending",
			...(downgraded ? { echoCut: true } : {}),
		};
	});
	const post: SwarmBoardPost = {
		id: input.id,
		seq: nextBoardSeq(session),
		authorWorkerId: input.authorWorkerId,
		text,
		intent: input.intent,
		to: mentions,
		deliveries,
		source: input.source ?? "model",
		timestamp: input.timestamp,
	};
	return { session: { ...session, board: [...session.board, post], updatedAt: input.timestamp }, post };
}

/** 往留言板追加一条只读系统事件；不作为成员发言投递给任何人。 */
export function appendBoardSystemEvent(
	session: SwarmSessionDocument,
	input: { readonly event: SwarmBoardSystemEvent; readonly timestamp: number; readonly id: string },
): SwarmSessionDocument {
	const post: SwarmBoardPost = {
		id: input.id,
		seq: nextBoardSeq(session),
		authorWorkerId: session.coordinator.id,
		text: boardSystemEventText(input.event),
		intent: "inform",
		to: [],
		deliveries: [],
		source: "system",
		system: input.event,
		timestamp: input.timestamp,
	};
	return { ...session, board: [...session.board, post], updatedAt: input.timestamp };
}

function boardSystemEventText(event: SwarmBoardSystemEvent): string {
	switch (event.kind) {
		case "landed":
			return `@${event.worker} landed ${event.files} file(s)`;
		case "discarded":
			return `@${event.worker} discarded its changes`;
		case "retired":
			return `@${event.worker} retired`;
		case "conflict":
			return `@${event.worker} has a landing conflict in ${event.files} file(s)`;
		case "directive":
			return `User → @${event.worker}: ${event.excerpt}`;
	}
}

/** 下一条帖子的序号：当前最大序号 + 1（空板从 1 开始）。 */
export function nextBoardSeq(session: SwarmSessionDocument): number {
	let max = 0;
	for (const post of session.board) {
		const seq = typeof post.seq === "number" ? post.seq : 0;
		if (seq > max) max = seq;
	}
	return max + 1;
}

/** 帖子的模型上下文展示文本；蜂后收到的投递截断到 4K 字符并注明完整帖子序号。 */
export function formatBoardPostForModel(
	session: SwarmSessionDocument,
	post: SwarmBoardPost,
	options: { readonly truncate?: boolean } = {},
): string {
	const seq = post.seq ?? 0;
	const text = options.truncate ? clipForCoordinator(post.text, seq) : post.text;
	const author =
		post.authorWorkerId === session.coordinator.id
			? SWARM_COORDINATOR_MENTION
			: (session.workers.find((worker) => worker.id === post.authorWorkerId)?.handle ?? post.authorWorkerId);
	return `[#${seq} @${author} intent=${post.intent}] ${text}`;
}

export function clipForCoordinator(text: string, seq: number): string {
	if (text.length <= SWARM_COORDINATOR_DELIVERY_LIMIT) return text;
	return `${text.slice(0, SWARM_COORDINATOR_DELIVERY_LIMIT)}\n…[truncated; read the full post with board_read • seq ${seq}]`;
}

export interface SwarmWorkerMention {
	readonly handle: string;
	readonly text: string;
}

/** 解析用户消息开头的 `@工蜂名` 指示：返回工蜂名与去掉点名后的正文；不是点名时返回 undefined。 */
export function parseWorkerMention(text: string): SwarmWorkerMention | undefined {
	const match = /^\s*@([a-z][a-z0-9_-]*)(?:\s+([\s\S]+))?$/.exec(text);
	if (!match) return undefined;
	const handle = match[1];
	const body = (match[2] ?? "").trim();
	if (!handle || !body) return undefined;
	return { handle, text: body };
}

export interface SwarmBoardQuery {
	/** 发帖人：工蜂 handle 或 `coordinator`。 */
	readonly from?: string;
	/** 收件人：工蜂 handle、`coordinator` 或 `all`。 */
	readonly mentions?: string;
	/** 只看序号在这之后（不含）的帖子。 */
	readonly afterSeq?: number;
	/** 正文关键字（不区分大小写）。 */
	readonly query?: string;
	/** 最多返回多少条，默认 20、上限 100；取最新的若干条，保持时间顺序。 */
	readonly limit?: number;
}

/**
 * 只读查全板：按发帖人、收件人、序号、关键字过滤，返回完整帖子（不截断）。
 * 过滤条件未知（如不存在的成员名）时不报错，只是没有匹配结果。
 */
export function queryBoard(session: SwarmSessionDocument, filter: SwarmBoardQuery = {}): SwarmBoardPost[] {
	const from = normalizeName(filter.from);
	const mentions = normalizeName(filter.mentions);
	const needle = filter.query?.trim().toLowerCase();
	const afterSeq = filter.afterSeq;
	const limit = Math.max(1, Math.min(filter.limit ?? 20, 100));
	const matches = session.board.filter((post) => {
		if (from && authorName(session, post).toLowerCase() !== from) return false;
		if (afterSeq !== undefined && (post.seq ?? 0) <= afterSeq) return false;
		if (needle && !post.text.toLowerCase().includes(needle)) return false;
		if (mentions && !postHasMention(session, post, mentions)) return false;
		return true;
	});
	return matches.slice(-limit);
}

function normalizeName(value: string | undefined): string | undefined {
	if (value === undefined) return undefined;
	const normalized = value.trim().replace(/^@/, "").toLowerCase();
	return normalized.length > 0 ? normalized : undefined;
}

function authorName(session: SwarmSessionDocument, post: SwarmBoardPost): string {
	if (post.authorWorkerId === session.coordinator.id) return SWARM_COORDINATOR_MENTION;
	return session.workers.find((worker) => worker.id === post.authorWorkerId)?.handle ?? post.authorWorkerId;
}

function postHasMention(session: SwarmSessionDocument, post: SwarmBoardPost, mention: string): boolean {
	if (mention === SWARM_ALL_MENTION) return (post.to ?? []).includes(SWARM_ALL_MENTION);
	if ((post.to ?? []).some((candidate) => candidate.toLowerCase() === mention)) return true;
	if ((post.to ?? []).includes(SWARM_ALL_MENTION)) return mention !== authorName(session, post).toLowerCase();
	return (post.deliveries ?? []).some((delivery) => delivery.recipient.toLowerCase() === mention);
}

function assertAuthor(session: SwarmSessionDocument, authorWorkerId: string): void {
	if (authorWorkerId === session.coordinator.id) return;
	if (!session.workers.some((worker) => worker.id === authorWorkerId)) {
		throw new Error(`Unknown swarm worker: ${authorWorkerId}`);
	}
}

function normalizeMentions(to: readonly string[] | undefined): readonly string[] {
	if (!to || to.length === 0) return [SWARM_COORDINATOR_MENTION];
	const mentions: string[] = [];
	for (const raw of to) {
		const name = raw.trim().replace(/^@/, "").toLowerCase();
		if (!name) throw new Error("Swarm board mention must not be empty");
		if (!mentions.includes(name)) mentions.push(name);
	}
	return mentions;
}

interface ResolvedRecipient {
	readonly id: string;
	readonly name: string;
}

function resolveRecipients(
	session: SwarmSessionDocument,
	authorWorkerId: string,
	mentions: readonly string[],
): ResolvedRecipient[] {
	const authorIsCoordinator = authorWorkerId === session.coordinator.id;
	const coordinatorRecipient: ResolvedRecipient = {
		id: session.coordinator.id,
		name: SWARM_COORDINATOR_MENTION,
	};
	const workerRecipients: ResolvedRecipient[] = session.workers
		.filter((worker) => worker.state !== "retired")
		.map((worker) => ({
			id: worker.id,
			name: worker.handle,
		}));
	const recipients: ResolvedRecipient[] = [];
	const push = (recipient: ResolvedRecipient) => {
		if (recipient.id === authorWorkerId) return;
		if (recipients.some((candidate) => candidate.id === recipient.id)) return;
		recipients.push(recipient);
	};
	for (const mention of mentions) {
		if (mention === SWARM_ALL_MENTION) {
			if (!authorIsCoordinator) push(coordinatorRecipient);
			for (const recipient of workerRecipients) push(recipient);
			continue;
		}
		if (mention === SWARM_COORDINATOR_MENTION) {
			push(coordinatorRecipient);
			continue;
		}
		const worker = workerRecipients.find((candidate) => candidate.name.toLowerCase() === mention);
		if (!worker) {
			const retired = session.workers.some(
				(candidate) => candidate.state === "retired" && candidate.handle.toLowerCase() === mention,
			);
			if (retired) throw new Error(`Swarm worker is retired: @${mention}`);
			throw new Error(`Unknown swarm board mention: @${mention}`);
		}
		push(worker);
	}
	return recipients;
}

/**
 * 回声切断：返回应收敛为 `inform` 的收件人 id。
 * 当前模型里工蜂只响应蜂后派的工作，所以工蜂对蜂后的 `question` 视为反向回声。
 */
function findEchoCutTarget(
	session: SwarmSessionDocument,
	authorWorkerId: string,
	intent: SwarmBoardIntent,
): string | undefined {
	if (intent !== "question") return undefined;
	if (authorWorkerId === session.coordinator.id) return undefined;
	const worker = session.workers.find((candidate) => candidate.id === authorWorkerId);
	if (!worker) return undefined;
	const hasRunningTask = session.tasks.some((task) => task.assignedWorkerId === worker.id && task.state === "running");
	return hasRunningTask ? session.coordinator.id : undefined;
}
