import type { TextBlock } from "@shared/conversation";
import type { ChatAgentMessageViewModel } from "@shared/store/atoms";
import { pluginToolCallSlotsAtom } from "@shared/store/atoms";
import { useAtomValue } from "jotai";
import { useMemo } from "react";
import { earlierReplyHiddenBlocks, hiddenSegmentKeys } from "../components/message-list/earlierReplyFold";
import {
	findLastProcessBlockIndex,
	getAssistantFoldData,
	groupBlocks,
	selectLiveThinkingId,
	standaloneToolCallIdsOf,
} from "../components/message-list/messageBlockModel";
import { groupBlocksForWork } from "../components/message-list/progressGroupModel";
import type { AssistantMessageModel } from "../components/message-list/types";

interface AssistantMessageModelInput {
	exportMode: boolean;
	isStreaming: boolean;
	isTailMessage: boolean;
	/** The user has sent another message since this reply. */
	isEarlier?: boolean;
	message: ChatAgentMessageViewModel;
	/** The Runtime is predicting the next prompt; shown on the tail reply once it has finished. */
	predicting?: boolean;
}

export function useAssistantMessageModel({
	exportMode,
	isStreaming,
	isTailMessage,
	isEarlier = false,
	message,
	predicting = false,
}: AssistantMessageModelInput): AssistantMessageModel {
	const toolCallSlots = useAtomValue(pluginToolCallSlotsAtom);
	const customToolNames = useMemo(
		() => new Set(toolCallSlots.filter((slot) => !slot.foldable).map((slot) => slot.toolName)),
		[toolCallSlots],
	);
	const presentationToolCallIds = useMemo(
		() => new Set(message.toolCallPresentations?.map((presentation) => presentation.toolCallId) ?? []),
		[message.toolCallPresentations],
	);
	// 已批准的计划在列表里是独立卡片、不并入工具组；但不参与折叠分界（见 pinApprovedPlanBlocks）。
	const standaloneToolCallIds = useMemo(
		() => standaloneToolCallIdsOf(message.blocks, presentationToolCallIds),
		[message.blocks, presentationToolCallIds],
	);
	const isCurrentlyStreaming =
		message.phase === "pending" ||
		message.phase === "streaming" ||
		(isTailMessage && isStreaming && message.phase !== "failed" && message.phase !== "aborted");
	const foldData = useMemo(
		() => getAssistantFoldData(message.blocks, customToolNames),
		[message.blocks, customToolNames],
	);
	// 每段文字都留在原处，其间的步骤各自收成一行；只有导出仍把过程整体收进折叠条。
	const visibleBlocks = exportMode && foldData ? foldData.answerBlocks : message.blocks;
	const segments = useMemo(
		() => groupBlocksForWork(visibleBlocks, customToolNames, isCurrentlyStreaming, standaloneToolCallIds),
		[visibleBlocks, customToolNames, isCurrentlyStreaming, standaloneToolCallIds],
	);
	// 停止或失败的回复没有像样的结论，照原样留着。
	const foldsEarlier = isEarlier && !exportMode && !isCurrentlyStreaming && message.phase === "completed";
	const earlierSegmentKeys = useMemo(() => {
		if (!foldsEarlier) return null;
		const hidden = earlierReplyHiddenBlocks(message.blocks, customToolNames, standaloneToolCallIds);
		return hidden && hiddenSegmentKeys(segments, hidden);
	}, [customToolNames, foldsEarlier, message.blocks, segments, standaloneToolCallIds]);
	const workFoldCount = useMemo(() => {
		if (!foldData) return 0;
		const processSegments = groupBlocksForWork(
			foldData.processBlocks,
			customToolNames,
			false,
			presentationToolCallIds,
		);
		return processSegments.filter((segment) => segment.type === "tool_group").length;
	}, [foldData, customToolNames, presentationToolCallIds]);
	const exportProcessSegments = useMemo(
		() =>
			exportMode && foldData ? groupBlocks(foldData.processBlocks, customToolNames, presentationToolCallIds) : [],
		[customToolNames, exportMode, foldData, presentationToolCallIds],
	);
	const liveThinkingId = useMemo(
		() => selectLiveThinkingId(message.blocks, isCurrentlyStreaming),
		[message.blocks, isCurrentlyStreaming],
	);
	const streamingTailIndex = useMemo(() => {
		if (!isCurrentlyStreaming) return -1;
		for (let index = segments.length - 1; index >= 0; index--) {
			const segment = segments[index];
			if (segment.type === "single" && segment.block.type === "text" && segment.block.text.length > 0) {
				return index;
			}
		}
		return -1;
	}, [segments, isCurrentlyStreaming]);
	// foldData 上面已经算过一遍，这里复用；deps 也收窄到 blocks/text，
	// 否则 message 引用一变（流式每帧都变）就整段重算。
	const conclusionText = useMemo(() => {
		const blocks = message.blocks;
		if (blocks.length === 0) return (message.text ?? "").trim();
		if (foldData) {
			return foldData.outputBlocks
				.map((block) => block.text.trim())
				.filter(Boolean)
				.join("\n\n");
		}
		if (findLastProcessBlockIndex(blocks, customToolNames) !== -1) {
			// 停在某一步上、没有收尾：复制最后写出的那段。
			const texts = blocks.filter(
				(block): block is TextBlock => block.type === "text" && block.text.trim().length > 0,
			);
			return texts.at(-1)?.text.trim() ?? "";
		}
		return blocks
			.filter((block): block is TextBlock => block.type === "text")
			.map((block) => block.text.trim())
			.filter(Boolean)
			.join("\n\n");
	}, [message.blocks, message.text, foldData, customToolNames]);

	return {
		conclusionText,
		earlierSegmentKeys,
		exportProcessSegments,
		foldData,
		isCurrentlyStreaming,
		isPredicting: isTailMessage && !isCurrentlyStreaming && predicting,
		liveThinkingId,
		workFoldCount,
		segments,
		durationAvailable:
			message.durationSeconds !== undefined &&
			Number.isFinite(message.durationSeconds) &&
			message.durationSeconds >= 0 &&
			!isCurrentlyStreaming,
		streamingTailIndex,
	};
}
