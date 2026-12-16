import {
	type AnnouncementLevel,
	clearReadNotifications,
	deleteNotification,
	markAllAnnouncementsRead,
	markAllNotificationsRead,
	markAnnouncementRead,
	markNotificationRead,
} from "@shared/lib/api";
import {
	announcementImageUrlsAtom,
	announcementsAtom,
	announcementUnreadAtom,
	authSignedInAtom,
	notificationsAtom,
	stationUnreadAtom,
} from "@shared/store/atoms";
import { useAtomValue, useSetAtom } from "jotai";
import { useTranslation } from "react-i18next";
import { formatRelativeTime } from "./formatRelativeTime";

export interface NotificationMessageListItemView {
	/**
	 * 行键。站内信与公告的 id 各自自增、会撞号，所以键必须带来源前缀：
	 * `n:<id>` 是站内信，`a:<id>` 是公告。
	 */
	readonly key: string;
	readonly title: string;
	readonly body: string | null;
	readonly read: boolean;
	readonly relativeTime: string;
	/** 公告级别；站内信不传。主题层据此画左侧色条与图标语气。 */
	readonly level?: AnnouncementLevel;
	/** 置顶公告：主题层在标题前加一枚标记。 */
	readonly pinned?: boolean;
	/** 用户能不能删除这条：站内信可以，公告只能由管理员关闭。 */
	readonly deletable: boolean;
	/** 公告配图（object URL）；没有配图时不传。 */
	readonly imageUrl?: string;
}

export interface NotificationMessageListModel {
	readonly emptyText: string;
	readonly emptyIcon: string;
	readonly hasUnread: boolean;
	readonly hasRead: boolean;
	readonly markAllReadLabel: string;
	readonly clearReadLabel: string;
	readonly deleteLabel: string;
	readonly pinnedLabel: string;
	readonly items: readonly NotificationMessageListItemView[];
	readonly onMarkAllRead: () => void;
	readonly onClearRead: () => void;
	readonly onMarkRead: (key: string) => void;
	readonly onDelete: (key: string) => void;
}

/**
 * 通知中心列表 = 系统公告（置顶优先、按发布时间倒序）在前，站内信按时间在后。
 *
 * 为什么两个数据源画在一个列表里：顶栏只有一个铃铛。把公告另开一个入口会让用户
 * 在两处找「刚才那条通知去哪了」，而两者的交互（点开即已读、相对时间）完全一样。
 */
export function useNotificationMessageListModel(): NotificationMessageListModel {
	const { t } = useTranslation("message");
	const signedIn = useAtomValue(authSignedInAtom);
	const notifications = useAtomValue(notificationsAtom);
	const announcements = useAtomValue(announcementsAtom);
	const imageUrls = useAtomValue(announcementImageUrlsAtom);
	const setNotifications = useSetAtom(notificationsAtom);
	const setStationUnread = useSetAtom(stationUnreadAtom);
	const setAnnouncements = useSetAtom(announcementsAtom);
	const setAnnouncementUnread = useSetAtom(announcementUnreadAtom);

	const hasUnread = announcements.some((item) => !item.read) || notifications.some((item) => !item.read);
	const hasRead = notifications.some((item) => item.read);

	const markRead = (key: string): void => {
		if (!signedIn) return;
		if (key.startsWith("a:")) {
			const id = Number(key.slice(2));
			const target = announcements.find((item) => item.id === id);
			if (!target || target.read) return;
			setAnnouncements((prev) => prev.map((item) => (item.id === id ? { ...item, read: true } : item)));
			setAnnouncementUnread((prev) => Math.max(0, prev - 1));
			void markAnnouncementRead(id).catch(console.error);
			return;
		}
		const id = Number(key.slice(2));
		const target = notifications.find((item) => item.id === id);
		if (!target || target.read) return;
		setNotifications((prev) => prev.map((item) => (item.id === id ? { ...item, read: true } : item)));
		setStationUnread((prev) => Math.max(0, prev - 1));
		void markNotificationRead(id).catch(console.error);
	};

	const handleReadAll = (): void => {
		if (!signedIn) return;
		setNotifications((prev) => prev.map((item) => ({ ...item, read: true })));
		setAnnouncements((prev) => prev.map((item) => ({ ...item, read: true })));
		setStationUnread(0);
		setAnnouncementUnread(0);
		void markAllNotificationsRead().catch(console.error);
		void markAllAnnouncementsRead().catch(console.error);
	};

	const handleDelete = (key: string): void => {
		if (!signedIn) return;
		// 公告不进这里的删除路径：只有管理员能关闭，删除按钮也不会出现在公告行上。
		const id = Number(key.slice(2));
		const notification = notifications.find((item) => item.id === id);
		if (!notification) return;
		setNotifications((prev) => prev.filter((item) => item.id !== id));
		if (!notification.read) setStationUnread((prev) => Math.max(0, prev - 1));
		void deleteNotification(id).catch(console.error);
	};

	const handleClearRead = (): void => {
		if (!signedIn) return;
		// 只清站内信：公告的“清理”语义是管理员关闭，不是用户删记录。
		setNotifications((prev) => prev.filter((item) => !item.read));
		void clearReadNotifications().catch(console.error);
	};

	return {
		emptyText: signedIn ? t("empty.notifications") : t("empty.signedOut"),
		emptyIcon: "icon-[solar--bell-linear]",
		hasUnread,
		hasRead,
		markAllReadLabel: t("notification.markAllRead"),
		clearReadLabel: t("notification.clearRead"),
		deleteLabel: t("notification.delete"),
		pinnedLabel: t("notification.pinned"),
		items: [
			...announcements.map((item) => ({
				key: `a:${item.id}`,
				title: item.title,
				body: item.content,
				read: item.read,
				relativeTime: formatRelativeTime(item.published_at, t),
				level: item.level,
				pinned: item.pinned,
				imageUrl: imageUrls[item.id],
				deletable: false,
			})),
			...notifications.map((item) => ({
				key: `n:${item.id}`,
				title: item.title,
				body: item.body,
				read: item.read,
				relativeTime: formatRelativeTime(item.created_at, t),
				deletable: true,
			})),
		],
		onMarkAllRead: handleReadAll,
		onClearRead: handleClearRead,
		onMarkRead: markRead,
		onDelete: handleDelete,
	};
}
