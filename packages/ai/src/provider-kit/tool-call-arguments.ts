import { AIStreamProtocolError } from "../protocol/index.js";
import type { Api, AssistantMessage, Model } from "../types.js";

/** 每个 Provider 在最终化时登记严格解析失败的块，消息结束时统一裁决。 */
export class MalformedToolCallTracker {
	readonly #contentIndexes = new Set<number>();

	record(contentIndex: number): void {
		this.#contentIndexes.add(contentIndex);
	}

	get size(): number {
		return this.#contentIndexes.size;
	}

	/** 允许：`length` 下的最后一个块（由 Agent 引擎拒绝执行）。其他一律抛 AIStreamProtocolError。 */
	assertSettled<TApi extends Api>(output: AssistantMessage, model: Model<TApi>): void {
		for (const contentIndex of this.#contentIndexes) {
			if (output.stopReason === "length" && contentIndex === output.content.length - 1) continue;
			const block = output.content[contentIndex];
			const toolName = block?.type === "toolCall" ? block.name : "unknown";
			const toolCallId = block?.type === "toolCall" ? block.id : undefined;
			throw new AIStreamProtocolError(`Tool call arguments for ${toolName} are not valid JSON`, {
				provider: model.provider,
				modelId: model.id,
				retryable: true,
				metadata: {
					reason: "malformed_tool_call_arguments",
					toolName,
					...(toolCallId ? { toolCallId } : {}),
					contentIndex,
				},
			});
		}
	}
}
