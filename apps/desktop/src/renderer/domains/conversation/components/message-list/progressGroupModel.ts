/**
 * 会话流的分段模型（见 docs/adr/0047）：正文按发生顺序留在原处，两段正文之间连续的思考与工具调用归成一组。
 *
 * - 只有正文和必须常驻显示的内容会断开一组：插件自定义 UI 工具、已批准的计划、error、上下文压缩。
 *   失败的工具调用不断开，留在组内，展开可见。
 * - `progress` 调用不断开也不单独成行：它是组内的阶段标记，进行中给这一行当标题，展开后给步骤分段。
 */

import type { ContentBlock, ThinkingBlock, ToolCallBlock } from "@shared/store/atoms";
import { PROGRESS_TOOL_NAME } from "./messageBlockModel";
import { keepsOwnRow } from "./workDurationModel";

export type GroupBlock = ToolCallBlock | ThinkingBlock;

export interface WorkGroupSegment {
	type: "tool_group";
	/** 按发生顺序，含 `progress` 阶段标记；取真正的步骤用 `workSteps`。 */
	blocks: GroupBlock[];
	/** 这一组末尾所处阶段的标题（agent 写的 label）；阶段被常驻卡片隔开时延续到后一组。 */
	stage?: string;
}

export type WorkSegment = { type: "single"; block: ContentBlock } | WorkGroupSegment;

/** 展开后的一段步骤；没有阶段标记时整组是一段、没有标题。 */
export interface WorkSection {
	readonly key: string;
	readonly title?: string;
	readonly steps: readonly GroupBlock[];
}

function blockKey(block: ContentBlock): string {
	switch (block.type) {
		case "tool_call":
			return `tc-${block.toolCallId}`;
		case "tool_result":
			return `tr-${block.toolCallId}`;
		default:
			return `${block.type}-${block.id}`;
	}
}

export function workSegmentKey(segment: WorkSegment): string {
	if (segment.type === "tool_group") return `group-${blockKey(segment.blocks[0])}`;
	const { block } = segment;
	// A lone step keeps its key when the next step joins it, so the row does not enter again.
	return block.type === "tool_call" || block.type === "thinking" ? `group-${blockKey(block)}` : blockKey(block);
}

function isStageMark(block: ContentBlock): block is ToolCallBlock {
	return block.type === "tool_call" && block.toolName === PROGRESS_TOOL_NAME;
}

/** Read once the call is complete: its text streams in, and a title must not grow letter by letter. */
function stageText(mark: ToolCallBlock, key: "label" | "summary"): string | undefined {
	if (mark.status === "pending") return undefined;
	const value = mark.args[key];
	return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** What was actually done, without the stage marks. */
export function workSteps(blocks: readonly GroupBlock[]): GroupBlock[] {
	return blocks.filter((block) => !isStageMark(block));
}

/** Splits a group at its stage marks. A finished stage is titled by the summary the next mark gives it. */
export function workSections(blocks: readonly GroupBlock[]): WorkSection[] {
	const sections: { key: string; title?: string; steps: GroupBlock[] }[] = [];
	for (const block of blocks) {
		const last = sections.at(-1);
		if (isStageMark(block)) {
			if (last?.title) last.title = stageText(block, "summary") ?? last.title;
			sections.push({ key: blockKey(block), title: stageText(block, "label"), steps: [] });
		} else if (last) last.steps.push(block);
		else sections.push({ key: blockKey(block), steps: [block] });
	}
	return sections.filter((section) => section.steps.length > 0);
}

/**
 * @param customToolNames 插件自定义 UI 工具名（永远单独渲染）。
 * @param streaming 仍在生成：末尾刚报出的阶段还没有步骤，也先把标题显示出来。
 * @param persistentToolCallIds 其他必须常驻显示的调用（已批准的计划）。
 */
export function groupBlocksForWork(
	blocks: ContentBlock[],
	customToolNames: ReadonlySet<string>,
	streaming = false,
	persistentToolCallIds: ReadonlySet<string> = new Set(),
): WorkSegment[] {
	const segments: WorkSegment[] = [];
	let group: GroupBlock[] = [];
	let stage: string | undefined;

	const flush = (atLiveTail = false): void => {
		const steps = workSteps(group);
		const [only] = steps;
		if (steps.length === 1 && (keepsOwnRow(only) || (only.type === "thinking" && group.length === 1))) {
			segments.push({ type: "single", block: only });
		} else if (steps.length > 0 || (atLiveTail && stage !== undefined && group.length > 0)) {
			segments.push({ type: "tool_group", blocks: group, ...(stage === undefined ? {} : { stage }) });
		}
		group = [];
	};

	for (const block of blocks) {
		if (block.type === "tool_result") continue;
		if (
			block.type === "error" ||
			block.type === "compaction" ||
			(block.type === "tool_call" &&
				(customToolNames.has(block.toolName) || persistentToolCallIds.has(block.toolCallId)))
		) {
			flush();
			segments.push({ type: "single", block });
		} else if (block.type === "tool_call" || block.type === "thinking") {
			if (isStageMark(block) && block.status !== "pending") stage = stageText(block, "label");
			group.push(block);
		} else {
			// 空白的正文分片不打断一组。
			if (!block.text.trim() && group.length > 0) continue;
			flush();
			stage = undefined;
			segments.push({ type: "single", block });
		}
	}
	flush(streaming);
	return segments;
}
