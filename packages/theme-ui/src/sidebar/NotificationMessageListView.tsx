import { AnimatePresence, motion } from "motion/react";
import type { JSX } from "react";
import { cn } from "@astravia-org/ui/utils";
import { MESSAGE_CENTER_SPRING } from "./ChatMessageListView";
import { MessageCenterEmptyState } from "./MessageCenterEmptyState";
import { MessageCenterToolbarButton } from "./MessageCenterToolbarButton";

/** 公告级别；与宿主 `AnnouncementLevel` 逐项一致。 */
export type NotificationMessageLevel = "info" | "success" | "warning" | "critical";

export interface NotificationMessageListItemView {
	/**
	 * 稳定的行键。站内信与公告的 id 各自自增、会撞号，所以键带来源前缀
	 * （`n:<id>` / `a:<id>`）；回调原样带回它，模型自己拆前缀。
	 */
	readonly key: string;
	readonly title: string;
	readonly body: string | null;
	readonly read: boolean;
	readonly relativeTime: string;
	/** 系统公告的级别。不传 = 普通站内信，按原来的铃铛样式渲染。 */
	readonly level?: NotificationMessageLevel;
	/** 置顶公告：标题前加一枚标记。 */
	readonly pinned?: boolean;
	/** 用户能不能删除这一行。公告只能由管理员关闭，传 false。 */
	readonly deletable: boolean;
	/** 公告配图（已鉴权拉成的 object URL）；没有配图不传。 */
	readonly imageUrl?: string;
}

export interface NotificationMessageListViewProps {
	readonly emptyText: string;
	readonly emptyIcon: string;
	readonly hasUnread: boolean;
	readonly hasRead: boolean;
	readonly markAllReadLabel: string;
	readonly clearReadLabel: string;
	readonly deleteLabel: string;
	/** 置顶标记的无障碍文案（屏读用户看不到那个小图）。 */
	readonly pinnedLabel: string;
	readonly items: readonly NotificationMessageListItemView[];
	readonly onMarkAllRead: () => void;
	readonly onClearRead: () => void;
	readonly onMarkRead: (key: string) => void;
	readonly onDelete: (key: string) => void;
}

/** 公告级别只换三样东西：左侧 1px 强调条、图标面色、图标本身。不换整行底色——深色主题下四档底色会把列表变成交通灯。 */
const LEVEL_STYLE: Record<
	NotificationMessageLevel,
	{
		readonly accent: string;
		readonly iconBg: string;
		readonly iconColor: string;
		readonly iconClass: string;
	}
> = {
	info: { accent: "bg-primary/60", iconBg: "bg-primary/15", iconColor: "text-primary", iconClass: "icon-[solar--megaphone-linear]" },
	success: { accent: "bg-ok/60", iconBg: "bg-ok/15", iconColor: "text-ok", iconClass: "icon-[solar--check-circle-linear]" },
	warning: { accent: "bg-warn/70", iconBg: "bg-warn/15", iconColor: "text-warn", iconClass: "icon-[solar--danger-triangle-linear]" },
	critical: {
		accent: "bg-destructive/70",
		iconBg: "bg-destructive/15",
		iconColor: "text-destructive",
		iconClass: "icon-[solar--danger-circle-linear]",
	},
};

export function NotificationMessageListView({
	emptyText,
	emptyIcon,
	hasUnread,
	hasRead,
	markAllReadLabel,
	clearReadLabel,
	deleteLabel,
	pinnedLabel,
	items,
	onMarkAllRead,
	onClearRead,
	onMarkRead,
	onDelete,
}: NotificationMessageListViewProps): JSX.Element {
	if (items.length === 0) {
		return <MessageCenterEmptyState text={emptyText} icon={emptyIcon} />;
	}

	return (
		<div className="flex flex-col gap-1.5 p-3">
			{(hasUnread || hasRead) && (
				<div className="flex justify-end gap-1.5 px-0.5">
					{hasUnread && (
						<MessageCenterToolbarButton icon="icon-[solar--check-read-linear]" onClick={onMarkAllRead}>
							{markAllReadLabel}
						</MessageCenterToolbarButton>
					)}
					{hasRead && (
						<MessageCenterToolbarButton
							icon="icon-[solar--notification-lines-remove-linear]"
							onClick={onClearRead}
						>
							{clearReadLabel}
						</MessageCenterToolbarButton>
					)}
				</div>
			)}
			<AnimatePresence initial={false} mode="popLayout">
				{items.map((notification) => {
					const level = notification.level === undefined ? null : LEVEL_STYLE[notification.level];
					return (
						<motion.div
							key={notification.key}
							layout
							initial={{ opacity: 0, y: 8, scale: 0.98 }}
							animate={{ opacity: 1, y: 0, scale: 1 }}
							exit={{ opacity: 0, scale: 0.92, transition: { duration: 0.15 } }}
							transition={MESSAGE_CENTER_SPRING}
							onClick={() => onMarkRead(notification.key)}
							className={cn(
								"group relative cursor-pointer overflow-hidden rounded-lg p-3.5 text-left transition-colors",
								notification.read
									? "bg-background hover:bg-accent/50"
									: "bg-primary/10 hover:bg-primary/15",
							)}
						>
							{/* 左侧 1px 强调条：只给未读公告，用来区分级别而不改整行底色。 */}
							{level !== null && !notification.read && (
								<span
									aria-hidden="true"
									className={cn("pointer-events-none absolute inset-y-2 left-0 w-px rounded-full", level.accent)}
								/>
							)}
							{notification.deletable && (
								<button
									type="button"
									onClick={(event) => {
										event.stopPropagation();
										onDelete(notification.key);
									}}
									className="absolute -right-1.5 -top-1.5 z-10 flex h-5 w-5 items-center justify-center rounded-md bg-background text-muted-foreground opacity-0 shadow-sm transition-colors hover:bg-destructive hover:text-destructive-foreground group-hover:opacity-100"
									title={deleteLabel}
								>
									<span className="icon-[solar--close-circle-linear] h-3 w-3" />
								</button>
							)}

							<div className="flex items-start gap-3">
								<div
									className={cn(
										"relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
										level !== null
											? cn(level.iconBg, notification.read ? "opacity-70" : null)
											: notification.read
												? "bg-muted"
												: "bg-primary/15",
									)}
								>
									<span
										className={cn(
											"h-4 w-4",
											level !== null
												? cn(level.iconClass, notification.read ? "text-muted-foreground" : level.iconColor)
												: cn(
														"icon-[solar--bell-linear]",
														notification.read ? "text-muted-foreground" : "text-primary",
													),
										)}
									/>
									{!notification.read && (
										<span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-primary ring-1 ring-popover" />
									)}
								</div>
								<div className="min-w-0 flex-1">
									<p
										className={cn(
											"flex items-center gap-1.5 truncate text-[12px] leading-snug",
											notification.read ? "text-muted-foreground" : "font-semibold text-foreground",
										)}
									>
										{notification.pinned && (
											<span
												className="icon-[solar--pin-linear] h-3 w-3 shrink-0 text-primary"
												role="img"
												aria-label={pinnedLabel}
											/>
										)}
										<span className="truncate">{notification.title}</span>
									</p>
									{notification.body && (
										<p className="mt-1 whitespace-pre-line text-[11px] leading-relaxed text-muted-foreground">
											{notification.body}
										</p>
									)}
									{notification.imageUrl ? (
										<img
											src={notification.imageUrl}
											alt=""
											loading="lazy"
											decoding="async"
											className="mt-2 max-h-44 w-full rounded-lg border border-border/50 bg-muted/20 object-contain"
										/>
									) : null}
									<p className="mt-1.5 text-[10px] text-muted-foreground/50">{notification.relativeTime}</p>
								</div>
							</div>
						</motion.div>
					);
				})}
			</AnimatePresence>
		</div>
	);
}
