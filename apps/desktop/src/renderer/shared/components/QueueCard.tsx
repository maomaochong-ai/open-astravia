import { QueueCardView } from "@astravia-org/theme-ui/chat/QueueCardView";
import { type QueueRecallTarget, useQueueCardModel } from "@domains/conversation/hooks/useQueueCardModel";

interface QueueCardProps {
	runtimeId: string;
	onSendNow: (id: string) => void;
	/**
	 * 撤回内容的落地处。团队会话的草稿不在全局输入框 atom 里，需要调用方接管；
	 * 普通会话不传，维持写回当前输入框并聚焦的默认行为。
	 */
	recallTarget?: QueueRecallTarget;
}

export function QueueCard({ runtimeId, onSendNow, recallTarget }: QueueCardProps): JSX.Element {
	const model = useQueueCardModel(runtimeId, recallTarget);

	return (
		<QueueCardView
			items={model.items}
			labels={model.labels}
			onReorder={model.onReorder}
			onSendNow={onSendNow}
			onRemove={model.onRemove}
			onEdit={model.onEdit}
			onGuide={model.onGuide}
			paused={model.paused}
		/>
	);
}
