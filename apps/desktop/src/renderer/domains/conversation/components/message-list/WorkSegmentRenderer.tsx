import { CODEMODE_TOOL } from "@shared/conversation/codemode-details";
import type { ChatToolCallPresentationViewModel, ThinkingBlock, ToolCallBlock } from "@shared/store/atoms";
import { languageAtom, pluginAgentToolLabelsAtom, pluginI18nByIdAtom } from "@shared/store/atoms";
import { ProgressGroup } from "@astravia-org/theme-ui/chat/ProgressGroupView";
import { SegmentShell } from "@astravia-org/theme-ui/chat/MessageBlockSegmentsView";
import { useAtomValue } from "jotai";
import { Fragment, memo } from "react";
import { useTranslation } from "react-i18next";
import { CompactionBlockView } from "../blocks/CompactionBlock";
import { ErrorBlockView } from "../blocks/ErrorBlock";
import { TextBlockView } from "../blocks/TextBlock";
import { ConciseThinkingBlockView } from "../blocks/ThinkingBlock";
import { EmbeddedToolCallBlockView, ToolCallBlockView } from "../blocks/ToolCallBlock";
import { useToolCallPluginSlot } from "../../hooks/useToolCallBlockCapabilities";
import { toolLabel } from "../blocks/tool-views/shared/parse-tool";
import { useExpansion } from "./expansionStore";
import type { GroupBlock, WorkGroupSegment, WorkSegment } from "./progressGroupModel";
import { workSections, workSegmentKey, workSteps } from "./progressGroupModel";
import { compactWorkActivityText, selectWorkGroupActivity } from "./workActivityModel";
import { ToolCallPresentation } from "./ToolCallPresentation";
import { ContentRenderer } from "./ContentRendering";
import { PROCESS_ROW_ALIGN } from "./rowAlignment";
import { useToggleInPlace } from "./toggleInPlace";
import { formatTurnDuration } from "./turnDuration";
import { workDurationSeconds } from "./workDurationModel";

function useToolLabelInputs(): void {
	// toolLabel reads these stores outside React; subscribe here so live titles and rows
	// are recomputed when the language or a plugin-provided label changes.
	useAtomValue(languageAtom);
	useAtomValue(pluginAgentToolLabelsAtom);
	useAtomValue(pluginI18nByIdAtom);
}

/** Row text: prefer the agent-authored per-call reason, fall back to tool name + main arg. */
function rowText(block: ToolCallBlock): string {
	const description = block.args.description;
	if (typeof description === "string" && description.trim()) return description.trim();
	const { name, detail } = toolLabel(block, true);
	return detail ? `${name} · ${detail}` : name;
}

interface StageRowProps {
	block: ToolCallBlock;
	exportMode: boolean;
}

const StageRow = memo(function StageRow({ block, exportMode }: StageRowProps) {
	const [expanded, toggle] = useExpansion(`row:${block.toolCallId}`);
	const onToggle = useToggleInPlace(expanded, toggle);
	useToolLabelInputs();
	const text = rowText(block);
	return (
		<ProgressGroup.RowRoot exportMode={exportMode} expanded={expanded} onToggle={onToggle}>
			<ProgressGroup.RowFrame>
				<ProgressGroup.RowTrigger>
					<ProgressGroup.RowStatus status={block.status} />
					<ProgressGroup.RowText title={text}>{text}</ProgressGroup.RowText>
					<ProgressGroup.RowChevron />
				</ProgressGroup.RowTrigger>
				<ProgressGroup.RowContent>
					<ContentRenderer block={block} exportMode={exportMode}>
						<EmbeddedToolCallBlockView block={block} exportMode={exportMode} aliased />
					</ContentRenderer>
				</ProgressGroup.RowContent>
			</ProgressGroup.RowFrame>
		</ProgressGroup.RowRoot>
	);
});

interface WorkGroupProps {
	segment: WorkGroupSegment;
	exportMode: boolean;
	isLiveActivity: boolean;
	liveThinkingId?: string | null;
}

/** One quiet row for a stretch of work: titled by its stage (their number once several are done), or by how long it took when the agent named none. */
const WorkGroup = memo(function WorkGroup({ segment, exportMode, isLiveActivity, liveThinkingId }: WorkGroupProps) {
	const [expanded, toggle] = useExpansion(`stage:${workSegmentKey(segment)}`);
	const onToggle = useToggleInPlace(expanded, toggle);
	const { t } = useTranslation("chat");
	useToolLabelInputs();
	const steps = workSteps(segment.blocks);
	const tools = steps.filter((block): block is ToolCallBlock => block.type === "tool_call");
	const done = !isLiveActivity && tools.every((block) => block.status !== "pending");

	const activity = isLiveActivity ? selectWorkGroupActivity(steps) : null;
	let action: string | null = null;
	if (activity?.type === "thinking") {
		action = t("messageList.progressGroup.thinking");
	} else if (activity?.type === "tool") {
		const phase = compactWorkActivityText(activity.block.currentPhase ?? "");
		const description = compactWorkActivityText(
			typeof activity.block.args.description === "string" ? activity.block.args.description : "",
		);
		action = phase || description || toolLabel(activity.block, true).name;
	}

	const sections = workSections(segment.blocks);
	const seconds = workDurationSeconds(segment.blocks);
	const duration = seconds === null ? null : formatTurnDuration(Math.max(1, seconds), t);
	// 做完后留下阶段标题：比用时更说明做了什么。做过几个阶段时只说个数，免得整段用时看着像最后一个阶段的。
	const stageCount = sections.filter((section) => section.title).length;
	const stage = !done
		? segment.stage
		: stageCount > 1
			? t("messageList.progressGroup.stageCount", { count: stageCount })
			: (sections.at(-1)?.title ?? segment.stage);
	let title: string;
	if (stage) title = stage;
	else if (!done) title = action ?? t("messageList.progressGroup.genericRunning");
	else if (tools.length === 0) title = t("messageList.progressGroup.thinkingLabel");
	else if (duration === null) title = t("messageList.progressGroup.worked");
	else title = t("messageList.progressGroup.workedFor", { duration });
	// 阶段标题几步才换一次；进行中旁边带上当前动作，一步跑得久时不像卡住，做完换成用时。
	const detail = stage ? (done ? duration : action) : null;

	return (
		<ProgressGroup.Root
			blockCount={steps.length}
			done={done}
			exportMode={exportMode}
			expanded={expanded}
			onToggle={onToggle}
		>
			<ProgressGroup.Frame>
				<ProgressGroup.StickyHeader>
					<ProgressGroup.Trigger>
						<ProgressGroup.Title>{title}</ProgressGroup.Title>
						{detail ? (
							<span
								data-work-detail=""
								className="min-w-0 shrink-[99] truncate text-[12px] text-muted-foreground/50"
							>
								{`· ${detail}`}
							</span>
						) : null}
						<ProgressGroup.Chevron />
					</ProgressGroup.Trigger>
				</ProgressGroup.StickyHeader>
				<ProgressGroup.Content>
					{sections.map((section) => (
						<Fragment key={section.key}>
							{/* 只有一个阶段时，标题就是这一行本身，不再重复。 */}
							{section.title && sections.length > 1 ? (
								<ProgressGroup.RowFrame>
									<div className="px-1.5 pt-1.5 pb-0.5 text-[12px] font-medium text-muted-foreground">
										{section.title}
									</div>
								</ProgressGroup.RowFrame>
							) : null}
							{section.steps.map((block) => (
								<WorkStep
									key={block.type === "tool_call" ? block.toolCallId : block.id}
									block={block}
									exportMode={exportMode}
									thinkingLive={block.type === "thinking" && liveThinkingId === block.id}
								/>
							))}
						</Fragment>
					))}
				</ProgressGroup.Content>
			</ProgressGroup.Frame>
		</ProgressGroup.Root>
	);
});

function WorkStep({
	block,
	exportMode,
	thinkingLive,
}: {
	block: GroupBlock;
	exportMode: boolean;
	thinkingLive: boolean;
}): JSX.Element {
	const pluginRow = useToolCallPluginSlot(block.type === "tool_call" ? block.toolName : "");
	if (block.type === "thinking") {
		return (
			<ContentRenderer block={block} exportMode={exportMode}>
				<ProgressGroup.RowFrame>
					<ConciseThinkingBlockView
						id={block.id}
						text={block.text}
						pending={thinkingLive}
						exportMode={exportMode}
					/>
				</ProgressGroup.RowFrame>
			</ContentRenderer>
		);
	}
	if (block.toolName === CODEMODE_TOOL) {
		return (
			<ContentRenderer block={block} exportMode={exportMode}>
				<EmbeddedToolCallBlockView block={block} exportMode={exportMode} aliased />
			</ContentRenderer>
		);
	}
	// A plugin view kept inside the process is the row itself, so there is nothing to expand.
	if (pluginRow) {
		return (
			<ContentRenderer block={block} exportMode={exportMode}>
				<ProgressGroup.RowFrame>
					<EmbeddedToolCallBlockView block={block} exportMode={exportMode} aliased />
				</ProgressGroup.RowFrame>
			</ContentRenderer>
		);
	}
	return <StageRow block={block} exportMode={exportMode} />;
}

interface WorkSegmentRendererProps {
	segment: WorkSegment;
	presentation?: ChatToolCallPresentationViewModel;
	onTeamMemberOpen?: (memberId: string) => void;
	isStreamingTail?: boolean;
	/** This is the last process segment in the currently streaming assistant turn. */
	isLiveActivity?: boolean;
	/** 仍在追加的 thinking block id：该行显示为进行中。 */
	liveThinkingId?: string | null;
	animateIn?: boolean;
	exportMode?: boolean;
}

function areBlocksEqual(previous: GroupBlock[], next: GroupBlock[]): boolean {
	return previous.length === next.length && previous.every((block, index) => block === next[index]);
}

function arePropsEqual(previous: WorkSegmentRendererProps, next: WorkSegmentRendererProps): boolean {
	if (
		previous.isStreamingTail !== next.isStreamingTail ||
		previous.isLiveActivity !== next.isLiveActivity ||
		previous.liveThinkingId !== next.liveThinkingId ||
		previous.animateIn !== next.animateIn ||
		previous.exportMode !== next.exportMode ||
		previous.presentation !== next.presentation ||
		previous.onTeamMemberOpen !== next.onTeamMemberOpen
	) {
		return false;
	}
	const a = previous.segment;
	const b = next.segment;
	if (a.type === "single" || b.type === "single") return a.type === "single" && b.type === "single" && a.block === b.block;
	return a.stage === b.stage && areBlocksEqual(a.blocks, b.blocks);
}

/**
 * Renders one segment from `groupBlocksForWork`: a group as one folded row, everything else
 * (texts, errors, plugin cards) as itself.
 */
export const WorkSegmentRenderer = memo(function WorkSegmentRenderer({
	segment,
	presentation,
	onTeamMemberOpen,
	isStreamingTail = false,
	isLiveActivity = false,
	liveThinkingId,
	animateIn = false,
	exportMode = false,
}: WorkSegmentRendererProps) {
	let content: JSX.Element | null;
	if (segment.type === "tool_group") {
		content = (
			<WorkGroup
				segment={segment}
				exportMode={exportMode}
				isLiveActivity={isLiveActivity}
				liveThinkingId={liveThinkingId}
			/>
		);
	} else {
		switch (segment.block.type) {
			case "text":
				content = <TextBlockView text={segment.block.text} isStreamingTail={isStreamingTail} />;
				break;
			case "thinking":
				content = (
					<ConciseThinkingBlockView
						id={segment.block.id}
						text={segment.block.text}
						pending={liveThinkingId === segment.block.id}
						exportMode={exportMode}
						plain
					/>
				);
				break;
			case "tool_call":
				content = presentation ? (
					<ToolCallPresentation
						block={segment.block}
						presentation={presentation}
						exportMode={exportMode}
						aliased
						onTeamMemberOpen={onTeamMemberOpen}
					/>
				) : (
					<ToolCallBlockView block={segment.block} exportMode={exportMode} aliased />
				);
				break;
			case "error":
				content = <ErrorBlockView block={segment.block} exportMode={exportMode} />;
				break;
			case "compaction":
				content = (
					<div className={PROCESS_ROW_ALIGN}>
						<CompactionBlockView block={segment.block} exportMode={exportMode} />
					</div>
				);
				break;
			default:
				content = null;
		}
	}

	return (
		<SegmentShell animateIn={animateIn}>
			{segment.type === "single" ? (
				<ContentRenderer block={segment.block} isStreamingTail={isStreamingTail} exportMode={exportMode}>
					{content}
				</ContentRenderer>
			) : (
				content
			)}
		</SegmentShell>
	);
}, arePropsEqual);
