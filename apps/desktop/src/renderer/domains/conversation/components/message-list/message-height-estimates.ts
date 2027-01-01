import { conversationItemRenderKey } from "@shared/conversation";
import { CODEMODE_TOOL } from "@shared/conversation/codemode-details";
import type { ContentBlock } from "@shared/store/atoms";
import type { SizeFunction } from "react-virtuoso";
import { earlierReplyHiddenBlocks, lastUserMessageIndex } from "./earlierReplyFold";
import { groupBlocks, standaloneToolCallIdsOf } from "./messageBlockModel";
import type { ChatConversationItem } from "./types";

const DEFAULT_MESSAGE_COLUMN_WIDTH = 728;
const TEXT_LINE_HEIGHT = 22.4;
const MIN_ITEM_HEIGHT = 64;
const MAX_ITEM_HEIGHT = 8_000;
const MAX_CACHED_MEASUREMENTS = 2_048;
const USER_COLLAPSED_LINE_COUNT = 10;
const COLLAPSED_TOOL_CALL_HEIGHT = 40;
const COLLAPSED_TOOL_GROUP_HEIGHT = 36;
// One flat line with a little air above and below; the details open on a stage, never inline.
const CODEMODE_ENTRY_HEIGHT = 44;
const PROGRESS_DIVIDER_HEIGHT = 32;
const PERSISTENT_TOOL_PRESENTATION_HEIGHT = 180;

interface InferredHeightCacheEntry {
	readonly revision: string;
	readonly height: number;
}

const inferredHeightCache = new WeakMap<object, InferredHeightCacheEntry>();
const itemRevisionCache = new WeakMap<object, string>();
const blockRevisionCache = new WeakMap<ContentBlock, string>();
const blockTextHeightCache = new WeakMap<ContentBlock, number>();
const measuredHeightCache = new Map<string, number>();

function clampHeight(height: number): number {
	return Math.round(Math.min(MAX_ITEM_HEIGHT, Math.max(MIN_ITEM_HEIGHT, height)));
}

function displayUnits(text: string): number {
	let units = 0;
	for (const character of text) {
		if (character === "\t") {
			units += 4;
		} else {
			units += (character.codePointAt(0) ?? 0) > 0xff ? 1.8 : 1;
		}
	}
	return units;
}

function estimateTextLineCount(text: string, width = DEFAULT_MESSAGE_COLUMN_WIDTH): number {
	if (!text) return 0;
	const charactersPerLine = Math.max(32, Math.floor(width / 7.6));
	const sourceLines = text.split("\n");
	let lines = 0;
	let fencedCode = false;
	for (const sourceLine of sourceLines) {
		const trimmed = sourceLine.trimStart();
		if (trimmed.startsWith("```")) {
			fencedCode = !fencedCode;
			lines++;
			continue;
		}
		// Fenced code scrolls horizontally. Ordinary prose and inline code can wrap.
		lines += fencedCode ? 1 : Math.max(1, Math.ceil(displayUnits(sourceLine) / charactersPerLine));
	}
	return lines;
}

function estimateTextHeight(text: string): number {
	const lineCount = estimateTextLineCount(text);
	const paragraphSpacing = Math.min(160, (text.match(/\n\s*\n/g)?.length ?? 0) * 6);
	return lineCount * TEXT_LINE_HEIGHT + paragraphSpacing;
}

function estimateToolCallHeight(
	block: Extract<ContentBlock, { type: "tool_call" }>,
	persistentToolCallIds: ReadonlySet<string>,
): number {
	if (block.toolName === CODEMODE_TOOL) return CODEMODE_ENTRY_HEIGHT;
	// Standard tool details are collapsed on first render. Counting hidden diffs, results and
	// previews here made a single row thousands of pixels taller than its visible transcript.
	if (!persistentToolCallIds.has(block.toolCallId)) return COLLAPSED_TOOL_CALL_HEIGHT;
	return PERSISTENT_TOOL_PRESENTATION_HEIGHT;
}

function estimateTextHeightFast(text: string): number {
	if (!text) return 0;
	const charactersPerLine = Math.max(32, Math.floor(DEFAULT_MESSAGE_COLUMN_WIDTH / 7.6));
	return Math.max(1, Math.ceil(text.length / charactersPerLine)) * TEXT_LINE_HEIGHT;
}

function estimateAgentBlockHeight(
	block: ContentBlock,
	persistentToolCallIds: ReadonlySet<string>,
	streaming: boolean,
): number {
	switch (block.type) {
		case "text": {
			const cached = blockTextHeightCache.get(block);
			if (cached !== undefined) return cached;
			const height = 8 + (streaming ? estimateTextHeightFast(block.text) : estimateTextHeight(block.text));
			if (!streaming) blockTextHeightCache.set(block, height);
			return height;
		}
		case "thinking":
			return 44;
		case "tool_call":
			return estimateToolCallHeight(block, persistentToolCallIds);
		case "tool_result":
			// Tool results are represented by their tool-call row and are not rendered separately.
			return 0;
		case "error": {
			const cached = blockTextHeightCache.get(block);
			if (cached !== undefined) return cached;
			const height = 56 + Math.min(320, estimateTextHeight(block.text));
			blockTextHeightCache.set(block, height);
			return height;
		}
		case "compaction":
			// The summary stays folded until the user opens the step.
			return COLLAPSED_TOOL_CALL_HEIGHT;
	}
}

function estimateAgentBlocksHeight(item: Extract<ChatConversationItem, { kind: "agent" }>, earlier: boolean): number {
	const streaming = item.phase === "streaming";
	const persistentToolCallIds = standaloneToolCallIdsOf(
		item.blocks,
		new Set(item.toolCallPresentations?.map((presentation) => presentation.toolCallId) ?? []),
	);
	const hidden =
		earlier && item.phase === "completed"
			? earlierReplyHiddenBlocks(item.blocks, new Set(), persistentToolCallIds)
			: null;
	const visible = hidden ? item.blocks.filter((block) => !hidden.has(block)) : item.blocks;
	const segments = groupBlocks(visible, new Set(), persistentToolCallIds);
	return segments.reduce(
		(total, segment) => {
			if (segment.type === "tool_group") return total + COLLAPSED_TOOL_GROUP_HEIGHT;
			if (segment.type === "progress_divider") return total + PROGRESS_DIVIDER_HEIGHT;
			return total + estimateAgentBlockHeight(segment.block, persistentToolCallIds, streaming);
		},
		hidden ? COLLAPSED_TOOL_GROUP_HEIGHT : 0,
	);
}

function inferMessageItemHeight(item: ChatConversationItem, earlier: boolean): number {
	const revision = itemRevision(item, earlier);
	const cached = inferredHeightCache.get(item);
	if (cached?.revision === revision) return cached.height;

	let height: number;
	if (item.kind === "user") {
		const textHeight = Math.min(USER_COLLAPSED_LINE_COUNT, estimateTextLineCount(item.text)) * TEXT_LINE_HEIGHT;
		const imagesHeight = (item.images?.length ?? 0) > 0 ? 88 : 0;
		const appshotHeight = item.appshot ? 176 : 0;
		const fileCount = (item.mentionedFiles?.length ?? 0) + (item.attachments?.length ?? 0);
		const fileBadgesHeight = fileCount > 0 ? Math.ceil(fileCount / 3) * 24 + 4 : 0;
		const settingsBadgeHeight = item.settingsAssistTabId ? 28 : 0;
		height = 44 + textHeight + imagesHeight + appshotHeight + fileBadgesHeight + settingsBadgeHeight;
	} else if (item.kind === "agent") {
		const blocksHeight =
			item.blocks.length > 0 ? estimateAgentBlocksHeight(item, earlier) : estimateTextHeight(item.text ?? "");
		height = 72 + blocksHeight;
	} else if (item.event.kind === "plugin-turn") {
		const turn = item.event.turn;
		const actionsHeight = turn.actions.length > 0 ? 30 : 0;
		height = 96 + actionsHeight + Math.min(520, estimateTextHeight(turn.reply || turn.goal));
	} else {
		const summary = "summary" in item.event && typeof item.event.summary === "string" ? item.event.summary : "";
		height = 56 + Math.min(240, estimateTextHeight(summary));
	}

	const estimate = clampHeight(height);
	inferredHeightCache.set(item, { revision, height: estimate });
	return estimate;
}

function textRevision(text: string | undefined): string {
	if (!text) return "0:0";
	let lineBreaks = 0;
	let hash = 2_166_136_261;
	for (let index = 0; index < text.length; index++) {
		const code = text.charCodeAt(index);
		if (code === 10) lineBreaks++;
		hash ^= code;
		hash = Math.imul(hash, 16_777_619);
	}
	return `${text.length}:${lineBreaks}:${hash >>> 0}`;
}

function blockRevision(block: ContentBlock, streaming = false): string {
	const cached = blockRevisionCache.get(block);
	if (cached !== undefined) return cached;
	let revision: string;
	switch (block.type) {
		case "text":
		case "thinking":
			if (streaming) {
				const tail = block.text.length > 64 ? block.text.slice(-64) : block.text;
				return `${block.type}:${block.id}:s:${block.text.length}:${textRevision(tail)}`;
			}
			revision = `${block.type}:${block.id}:${textRevision(block.text)}`;
			break;
		case "tool_call":
			revision = [
				block.type,
				block.toolCallId,
				block.status,
				textRevision(block.result),
				textRevision(block.uiDetails?.diff),
				block.cards?.length ?? 0,
				block.imagePreviews?.length ?? (block.imagePreview ? 1 : 0),
				block.mcpApp ? 1 : 0,
				block.uiDetails?.planReview?.decision ?? "",
			].join(":");
			break;
		case "tool_result":
			revision = `${block.type}:${block.toolCallId}:${textRevision(block.content)}`;
			break;
		case "error":
			revision = `${block.type}:${block.id}:${textRevision(block.text)}`;
			break;
		case "compaction":
			revision = `${block.type}:${block.id}:${block.status}`;
			break;
	}
	blockRevisionCache.set(block, revision);
	return revision;
}

/** An earlier reply folds down to its conclusion, so its height is kept apart from the whole reply's. */
function itemRevision(item: ChatConversationItem, earlier: boolean): string {
	const revision = contentRevision(item);
	return earlier && item.kind === "agent" ? `earlier:${revision}` : revision;
}

function contentRevision(item: ChatConversationItem): string {
	const cached = itemRevisionCache.get(item);
	if (cached !== undefined) return cached;

	let revision: string;
	if (item.kind === "user") {
		revision = [
			item.deliveryPhase,
			textRevision(item.text),
			item.images?.length ?? 0,
			item.appshot ? 1 : 0,
			item.mentionedFiles?.length ?? 0,
			item.attachments?.length ?? 0,
			item.settingsAssistTabId ?? "",
		].join(":");
	} else if (item.kind === "agent") {
		const streaming = item.phase === "streaming";
		revision = [
			item.phase,
			item.blocks.map((block) => blockRevision(block, streaming)).join("|"),
			streaming && item.text ? `s:${item.text.length}` : textRevision(item.text),
			item.toolCallPresentations?.map((presentation) => presentation.toolCallId).join(",") ?? "",
		].join(":");
	} else if (item.event.kind === "plugin-turn") {
		const turn = item.event.turn;
		revision = [
			"plugin-turn",
			turn.status,
			turn.phase ?? "",
			turn.actions.map((action) => `${action.text}:${action.status}`).join(","),
			textRevision(turn.reply),
			textRevision(turn.error ?? ""),
		].join(":");
	} else {
		const summary =
			"summary" in item.event && typeof item.event.summary === "string" ? item.event.summary : undefined;
		revision = `${item.event.kind}:${textRevision(summary)}`;
	}
	itemRevisionCache.set(item, revision);
	return revision;
}

function measurementKey(scope: string | null | undefined, item: ChatConversationItem, earlier: boolean): string {
	return `${scope ?? "pending"}\u001f${conversationItemRenderKey(item)}\u001f${itemRevision(item, earlier)}`;
}

function cacheMeasuredHeight(key: string, height: number): void {
	measuredHeightCache.delete(key);
	measuredHeightCache.set(key, height);
	while (measuredHeightCache.size > MAX_CACHED_MEASUREMENTS) {
		const oldestKey = measuredHeightCache.keys().next().value;
		if (oldestKey === undefined) break;
		measuredHeightCache.delete(oldestKey);
	}
}

export function buildMessageHeightEstimates(
	items: readonly ChatConversationItem[],
	scope: string | null | undefined,
): number[] {
	const lastUserIndex = lastUserMessageIndex(items);
	return items.map((item, index) => {
		const earlier = index < lastUserIndex;
		return measuredHeightCache.get(measurementKey(scope, item, earlier)) ?? inferMessageItemHeight(item, earlier);
	});
}

export function createMessageItemSizeRecorder(
	items: readonly ChatConversationItem[],
	scope: string | null | undefined,
): SizeFunction {
	const lastUserIndex = lastUserMessageIndex(items);
	return (element, field) => {
		const size = element[field];
		if (field !== "offsetHeight" || size <= 0) return size;
		// `data-index` is the position in `items`; `data-item-index` is the list's anchored index.
		const index = Number.parseInt(element.dataset.index ?? "", 10);
		const item = Number.isInteger(index) ? items[index] : undefined;
		if (item) cacheMeasuredHeight(measurementKey(scope, item, index < lastUserIndex), size);
		return size;
	};
}
