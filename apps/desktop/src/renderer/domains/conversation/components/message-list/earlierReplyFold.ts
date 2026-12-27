/**
 * 用户发出下一条消息后，之前的回复只留最后的结论（见 docs/adr/0047）：
 * 其余文字与步骤收进一行，点开看全过程。最新一条回复始终完整显示。
 */
import type { ContentBlock } from "@shared/store/atoms";
import type { ChatConversationItem } from "@shared/store/chat-atoms";
import { getAssistantFoldData } from "./messageBlockModel";
import { type WorkSegment, workSegmentKey } from "./progressGroupModel";

/** 最后一条用户消息的位置；排在它前面的回复都算「之前的」。没有时为 -1。 */
export function lastUserMessageIndex(messages: readonly ChatConversationItem[]): number {
	for (let index = messages.length - 1; index >= 0; index--) if (messages[index]?.kind === "user") return index;
	return -1;
}

/** 收起哪些内容块；没有前面的结论可收时为 null——单独一行步骤本来就只占一行，不再套一层。 */
export function earlierReplyHiddenBlocks(
	blocks: ContentBlock[],
	customToolNames: ReadonlySet<string>,
	persistentToolCallIds: ReadonlySet<string>,
): ReadonlySet<ContentBlock> | null {
	const process = getAssistantFoldData(blocks, customToolNames)?.processBlocks;
	if (!process?.some((block) => block.type === "text" && block.text.trim().length > 0)) return null;
	return new Set(
		process.filter(
			(block) =>
				block.type !== "error" && !(block.type === "tool_call" && persistentToolCallIds.has(block.toolCallId)),
		),
	);
}

export function hiddenSegmentKeys(
	segments: readonly WorkSegment[],
	hidden: ReadonlySet<ContentBlock>,
): ReadonlySet<string> {
	return new Set(
		segments
			.filter((segment) =>
				segment.type === "single" ? hidden.has(segment.block) : segment.blocks.every((block) => hidden.has(block)),
			)
			.map(workSegmentKey),
	);
}
