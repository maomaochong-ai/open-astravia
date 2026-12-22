import { type JSX, useState } from "react";
import { cn } from "@astravia-org/ui/utils";
import { Popover, PopoverBubbleContent, PopoverTrigger } from "@astravia-org/ui/popover";
import { ThemeSurface } from "../appearance/ThemeSurface";
import {
	selectTodoStatusSummary,
	TodoProgressBar,
	TodoProgressStyles,
	TodoStatusDot,
	type TodoStatusItem,
	TodoTimeline,
	type TodoTimelineLabels,
	todoLabelSheenClassName,
	todoLabelSheenStyle,
} from "./TodoProgress";

export interface TodoStatusBarLabels extends TodoTimelineLabels {
	/** 触发器的无障碍名称。 */
	readonly trigger: string;
	/** 全部完成时替代当前条目的文案。 */
	readonly allDone: string;
	/** popover 头部标题。 */
	readonly panelTitle: string;
	/** 跳转到活动面板待办页。 */
	readonly openPanel: string;
}

export interface TodoStatusBarViewProps {
	readonly items: readonly TodoStatusItem[];
	readonly labels: TodoStatusBarLabels;
	/** 提供时在 popover 底部给出「在面板中打开」入口。 */
	readonly onOpenPanel?: () => void;
	readonly className?: string;
	readonly classNames?: {
		readonly trigger?: string;
		readonly content?: string;
	};
}

/**
 * 输入框外部下方的待办条：状态点 + 进度 + 当前条目（光斑标签）。
 * 点击弹出通用气泡（`PopoverBubbleContent`，与 Tooltip 同一套外观、尖角指向触发器），里面是完整清单。
 */
export function TodoStatusBarView({
	items,
	labels,
	onOpenPanel,
	className,
	classNames,
}: TodoStatusBarViewProps): JSX.Element | null {
	const [open, setOpen] = useState(false);
	if (items.length === 0) return null;

	const summary = selectTodoStatusSummary(items);
	const label = summary.allDone ? labels.allDone : (summary.activeContent ?? labels.allDone);

	return (
		<div className={cn("flex justify-start px-1 pt-1.5", className)}>
			<TodoProgressStyles />
			<Popover open={open} onOpenChange={setOpen}>
				<PopoverTrigger asChild>
					<button
						type="button"
						aria-label={labels.trigger}
						title={label}
						className={cn(
							"group flex min-w-0 max-w-full items-center gap-2 rounded-full px-2 py-1 text-[11px] transition-colors",
							open ? "bg-accent/60" : "hover:bg-accent/50",
							classNames?.trigger,
						)}
					>
						<TodoStatusDot allDone={summary.allDone} />
						<span className="shrink-0 tabular-nums text-muted-foreground">{summary.progressLabel}</span>
						<span
							className={cn(
								"min-w-0 flex-1 truncate text-left font-medium",
								todoLabelSheenClassName(!summary.allDone),
							)}
							style={todoLabelSheenStyle(!summary.allDone)}
						>
							{label}
						</span>
					</button>
				</PopoverTrigger>
				<PopoverBubbleContent
					// 清单文字多、压在会话消息上方：保留玻璃的投影和内阴影（flat 在深色下分不清边界），
					// 但底色调到接近不透明，免得底下的消息透出来。
					surfaceOpacity={0.95}
					side="top"
					align="start"
					sideOffset={8}
					className={cn("w-[min(22rem,calc(100vw-2rem))]", classNames?.content)}
				>
					<ThemeSurface slot="chat.todoPanel" className="rounded-[14px]" />
					<div className="relative z-10 flex max-h-[min(22rem,55vh)] flex-col overflow-hidden rounded-[14px]">
						<div className="shrink-0 px-3 pb-2 pt-2.5">
							<div className="mb-1.5 flex items-center gap-2">
								<TodoStatusDot allDone={summary.allDone} />
								<span className="min-w-0 flex-1 truncate text-[12px] font-medium text-foreground">
									{labels.panelTitle}
								</span>
								<span className="shrink-0 tabular-nums text-[11px] text-muted-foreground">
									{summary.progressLabel}
								</span>
							</div>
							<TodoProgressBar percent={summary.percent} />
						</div>
						<div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-1.5">
							<TodoTimeline items={items} labels={labels} size="sm" />
						</div>
						{onOpenPanel && (
							<button
								type="button"
								onClick={() => {
									setOpen(false);
									onOpenPanel();
								}}
								className="flex shrink-0 items-center justify-center gap-1 px-3 pb-2 pt-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
							>
								<span aria-hidden className="icon-[solar--arrow-right-up-linear] h-3 w-3" />
								{labels.openPanel}
							</button>
						)}
					</div>
				</PopoverBubbleContent>
			</Popover>
		</div>
	);
}
