import { ButtonGroup, ButtonGroupItem } from "@astravia-org/ui/button-group";
import { useTranslation } from "react-i18next";
import type { JSX } from "react";

export interface TeamQueueItem {
	readonly id: string;
	readonly displayText: string;
}

/**
 * 团队会话的排队消息列表。团队发送不进 kernel 队列（见 team-send-queue.ts 的
 * outbox），所以这里直接渲染本地 outbox（model.queuedSends），支持立即发送、
 * 撤回输入框、删除。与普通会话不同：没有引导（steer）与排序——团队 outbox 是
 * FIFO，忙碌时按到达顺序一条条发出。
 */
export function TeamQueueCard({
	items,
	onSendNow,
	onRecall,
	onRemove,
}: {
	readonly items: readonly TeamQueueItem[];
	readonly onSendNow: (id: string) => void;
	readonly onRecall: (id: string) => void;
	readonly onRemove: (id: string) => void;
}): JSX.Element {
	const { t } = useTranslation("chat");

	if (items.length === 0) {
		return (
			<div className="flex flex-1 items-center justify-center px-4 py-6 text-xs text-muted-foreground">
				{t("inputBar.drawer.queueEmpty")}
			</div>
		);
	}

	return (
		<div className="flex flex-1 flex-col gap-0.5 overflow-y-auto">
			{items.map((item) => (
				<div
					key={item.id}
					className="flex items-center gap-1.5 rounded-lg px-1.5 py-0.5 transition-colors hover:bg-foreground/[0.05]"
				>
					<div
						title={item.displayText}
						className="flex min-w-0 flex-1 items-center gap-2 text-left text-[12px] leading-snug text-foreground"
					>
						<span className="truncate">{item.displayText}</span>
					</div>
					<ButtonGroup blur={false} shape="square" variant="flat" className="shrink-0">
						<ButtonGroupItem
							title={t("inputBar.drawer.queueSendNow")}
							aria-label={t("inputBar.drawer.queueSendNow")}
							icon={<span className="icon-[solar--arrow-up-linear] size-3.5" aria-hidden="true" />}
							className="size-6 hover:text-primary"
							onClick={() => onSendNow(item.id)}
						/>
						<ButtonGroupItem
							title={t("inputBar.drawer.queueEdit")}
							aria-label={t("inputBar.drawer.queueEdit")}
							icon={<span className="icon-[solar--pen-2-linear] size-3.5" aria-hidden="true" />}
							className="size-6"
							onClick={() => onRecall(item.id)}
						/>
						<ButtonGroupItem
							title={t("inputBar.drawer.queueDelete")}
							aria-label={t("inputBar.drawer.queueDelete")}
							icon={<span className="icon-[solar--trash-bin-trash-linear] size-3.5" aria-hidden="true" />}
							className="size-6 hover:text-destructive"
							onClick={() => onRemove(item.id)}
						/>
					</ButtonGroup>
				</div>
			))}
		</div>
	);
}
