import { ButtonGroup, ButtonGroupItem } from "@astravia-org/ui/button-group";
import { Reorder, useDragControls } from "motion/react";
import type { JSX } from "react";

export interface QueueCardItem {
	id: string;
	displayText: string;
	kind?: "message" | "context_compaction";
	/** 队列中的投递语义：steer 已进入当前回合等待注入，followUp 等当前回合结束。 */
	behavior?: "steer" | "followUp";
	/** 与队列条目对应的用户消息身份。 */
	messageId?: string;
	/** 压缩屏障之前的普通消息才允许跳过等待立即发送。 */
	canSendNow?: boolean;
}

export interface QueueCardViewLabels {
	empty: string;
	sendNow: string;
	/** 把这条消息撤回输入框再编辑。 */
	edit: string;
	delete: string;
	/** 把这条排队消息立即注入当前回合（steer），不打断正在跑的回答。 */
	guide: string;
	/** 条目已提升为 steering，正在等待当前回合的下一个注入点。 */
	guideActive: string;
	/** 此刻不能立即发送 / 引导时的说明（压缩进行中、位于压缩屏障之后等）。 */
	blocked: string;
}

/** abort/error 后队列暂停时的提示条：说明原因并提供「继续发送」入口。 */
export interface QueueCardPausedBanner {
	label: string;
	resumeLabel: string;
	onResume: () => void;
}

export interface QueueCardViewProps {
	items: readonly QueueCardItem[];
	labels: QueueCardViewLabels;
	onReorder: (orderedIds: readonly string[]) => void;
	onSendNow: (id: string) => void;
	onRemove: (id: string) => void;
	/** 撤回输入框：队列条目出队，完整内容回到编辑器里可继续改。 */
	onEdit: (id: string) => void;
	/** 引导：队列条目出队后立即作为 steer 注入当前回合。 */
	onGuide: (id: string) => void;
	paused?: QueueCardPausedBanner;
}

export function QueueCardView({
	items,
	labels,
	onReorder,
	onSendNow,
	onRemove,
	onEdit,
	onGuide,
	paused,
}: QueueCardViewProps): JSX.Element {
	// Reorder.Group needs a mutable array of the same value identities.
	const reorderValues = items as QueueCardItem[];

	if (items.length === 0) {
		return (
			<div className="flex flex-1 items-center justify-center px-4 py-6 text-xs text-muted-foreground">
				{labels.empty}
			</div>
		);
	}

	return (
		<div className="flex flex-1 flex-col overflow-y-auto">
			{paused ? (
				<div className="mb-0.5 flex items-center justify-between gap-2 rounded-lg bg-amber-500/10 py-1 pr-1 pl-2.5">
					<span className="min-w-0 flex-1 truncate text-[11px] leading-snug text-amber-600 dark:text-amber-400">
						{paused.label}
					</span>
					<button
						type="button"
						onClick={paused.onResume}
						className="shrink-0 rounded-md bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-700 transition-colors hover:bg-amber-500/25 dark:text-amber-300"
					>
						{paused.resumeLabel}
					</button>
				</div>
			) : null}
			<Reorder.Group
				axis="y"
				values={reorderValues}
				onReorder={(next) => onReorder(next.map((item) => item.id))}
				className="flex flex-col gap-0.5"
			>
				{reorderValues.map((item) => (
					<QueueItemRow
						key={item.id}
						item={item}
						sendNowTitle={labels.sendNow}
						editTitle={labels.edit}
						deleteTitle={labels.delete}
						guideTitle={labels.guide}
						guideActiveTitle={labels.guideActive}
						blockedTitle={labels.blocked}
						onSendNow={onSendNow}
						onRemove={onRemove}
						onEdit={onEdit}
						onGuide={onGuide}
					/>
				))}
			</Reorder.Group>
		</div>
	);
}

function QueueItemRow({
	item,
	sendNowTitle,
	editTitle,
	deleteTitle,
	guideTitle,
	guideActiveTitle,
	blockedTitle,
	onSendNow,
	onRemove,
	onEdit,
	onGuide,
}: {
	item: QueueCardItem;
	sendNowTitle: string;
	editTitle: string;
	deleteTitle: string;
	guideTitle: string;
	guideActiveTitle: string;
	blockedTitle: string;
	onSendNow: (id: string) => void;
	onRemove: (id: string) => void;
	onEdit: (id: string) => void;
	onGuide: (id: string) => void;
}): JSX.Element {
	const dragControls = useDragControls();
	const isCompaction = item.kind === "context_compaction";
	const isSteering = item.behavior === "steer";
	const canSendNow = !isCompaction && item.canSendNow !== false;
	const canGuide = canSendNow && !isSteering;
	const guideLabel = !canSendNow ? blockedTitle : isSteering ? guideActiveTitle : guideTitle;

	return (
		<Reorder.Item
			value={item}
			dragListener={false}
			dragControls={dragControls}
			initial={{ opacity: 0, height: 0 }}
			animate={{ opacity: 1, height: "auto" }}
			exit={{ opacity: 0, height: 0 }}
			transition={{ duration: 0.15 }}
			className="flex items-center gap-1.5 rounded-lg px-1.5 py-0.5 transition-colors hover:bg-foreground/[0.05]"
		>
			<button
				type="button"
				onPointerDown={(e) => dragControls.start(e)}
				className="flex h-6 w-5 shrink-0 cursor-grab touch-none items-center justify-center text-muted-foreground/50 transition-colors hover:text-muted-foreground active:cursor-grabbing"
			>
				<span className="icon-[solar--hamburger-menu-linear] h-3.5 w-3.5" aria-hidden="true" />
			</button>
			<div
				title={item.displayText}
				className="flex min-w-0 flex-1 items-center gap-2 text-left text-[12px] leading-snug text-foreground"
			>
				{isCompaction ? (
					<span className="h-3.5 w-3.5 shrink-0 rounded-full border border-primary" aria-hidden="true" />
				) : null}
				<span className="truncate">{item.displayText}</span>
			</div>
			{/* 四个槽位始终在位：压缩屏障之后、或压缩正在执行时按钮改为禁用并说明原因，
			    而不是消失——否则同一行会突然少两颗图标，看起来像功能丢了。
			    引导与「立即发送」同一道闸：把消息插进当前回合会绕过屏障建立的顺序，内核也会以 missing 回绝。 */}
			<ButtonGroup blur={false} shape="square" variant="flat" className="shrink-0">
				<ButtonGroupItem
					title={canSendNow ? sendNowTitle : blockedTitle}
					aria-label={canSendNow ? sendNowTitle : blockedTitle}
					disabled={!canSendNow}
					icon={<span className="icon-[solar--arrow-up-linear] size-3.5" aria-hidden="true" />}
					className="size-6 hover:text-primary"
					onClick={() => onSendNow(item.id)}
				/>
				<ButtonGroupItem
					title={guideLabel}
					aria-label={guideLabel}
					disabled={!canGuide}
					icon={<span className="icon-[solar--routing-2-linear] size-3.5" aria-hidden="true" />}
					className={isSteering && canSendNow ? "size-6 text-primary" : "size-6 hover:text-primary"}
					onClick={() => onGuide(item.id)}
				/>
				<ButtonGroupItem
					title={isCompaction ? blockedTitle : editTitle}
					aria-label={isCompaction ? blockedTitle : editTitle}
					disabled={isCompaction}
					icon={<span className="icon-[solar--pen-2-linear] size-3.5" aria-hidden="true" />}
					className="size-6"
					onClick={() => onEdit(item.id)}
				/>
				<ButtonGroupItem
					title={deleteTitle}
					aria-label={deleteTitle}
					icon={<span className="icon-[solar--trash-bin-trash-linear] size-3.5" aria-hidden="true" />}
					className="size-6 hover:text-destructive"
					onClick={() => onRemove(item.id)}
				/>
			</ButtonGroup>
		</Reorder.Item>
	);
}
