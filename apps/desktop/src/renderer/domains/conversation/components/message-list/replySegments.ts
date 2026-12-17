import type { Usage } from "@astravia/ai/protocol";
import type { ChatConversationItem } from "@shared/store/chat-atoms";

type AgentItem = Extract<ChatConversationItem, { readonly kind: "agent" }>;

/**
 * Where an agent message sits in one reply: the agent woke up without a user message
 * (a background task ended, for example) and its later messages continue the reply.
 */
export interface ReplySegment {
	/** This message continues the reply; the agent was woken after the previous one ended. */
	readonly resumes: { readonly previousEndedAt: number | undefined } | null;
	/** A later message continues the reply, so the reply's actions are shown there. */
	readonly continued: boolean;
	/** Usage of the whole reply, on its last message. */
	readonly replyUsages: readonly Usage[] | null;
}

/**
 * Reply segments by message id, for agent messages in a reply of more than one message.
 * Entries equal to the ones in `previous` keep their identity, so memoized rows whose
 * place did not change do not re-render while another message streams.
 */
export function collectReplySegments(
	messages: readonly ChatConversationItem[],
	previous: ReadonlyMap<string, ReplySegment> = new Map(),
): Map<string, ReplySegment> {
	const segments = new Map<string, ReplySegment>();
	let index = 0;
	while (index < messages.length) {
		const reply = replyAt(messages, index);
		index += Math.max(reply.length, 1);
		if (reply.length < 2) continue;
		const replyUsages = reply.flatMap((message) => message.usages ?? []);
		reply.forEach((message, position) => {
			const before = reply[position - 1];
			const next: ReplySegment = {
				resumes: before ? { previousEndedAt: before.endedAt ?? before.timestamp } : null,
				continued: position < reply.length - 1,
				replyUsages: position === reply.length - 1 ? replyUsages : null,
			};
			const kept = previous.get(message.id);
			segments.set(message.id, kept && sameSegment(kept, next) ? kept : next);
		});
	}
	if (segments.size === previous.size) {
		let unchanged = true;
		for (const [id, segment] of segments) {
			if (previous.get(id) !== segment) {
				unchanged = false;
				break;
			}
		}
		if (unchanged) return previous as Map<string, ReplySegment>;
	}
	return segments;
}

/** Agent messages from `start` on by the same author, with nothing in between. */
function replyAt(messages: readonly ChatConversationItem[], start: number): AgentItem[] {
	const first = messages[start];
	if (first?.kind !== "agent") return [];
	const reply: AgentItem[] = [first];
	for (let index = start + 1; index < messages.length; index += 1) {
		const message = messages[index];
		if (message?.kind !== "agent" || message.authorId !== first.authorId) break;
		reply.push(message);
	}
	return reply;
}

function sameSegment(a: ReplySegment, b: ReplySegment): boolean {
	return (
		a.continued === b.continued &&
		a.resumes?.previousEndedAt === b.resumes?.previousEndedAt &&
		(a.resumes === null) === (b.resumes === null) &&
		sameUsages(a.replyUsages, b.replyUsages)
	);
}

function sameUsages(a: readonly Usage[] | null, b: readonly Usage[] | null): boolean {
	if (a === null || b === null) return a === b;
	return a.length === b.length && a.every((usage, index) => usage === b[index]);
}
