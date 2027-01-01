import { useSSEEvent } from "@shared/hooks/useSSEEvent";
import {
	type AnnouncementVO,
	fetchAnnouncementImageUrl,
	fetchAnnouncements,
	fetchNotifications,
	fetchNotificationUnread,
	isTransientNetworkError,
	type NotificationVO,
} from "@shared/lib/api";
import {
	announcementImageUrlsAtom,
	announcementsAtom,
	announcementUnreadAtom,
	authSignedInAtom,
	notificationCenterOpenAtom,
	notificationsAtom,
	stationUnreadAtom,
} from "@shared/store/atoms";
import { useAtomValue, useSetAtom, useStore } from "jotai";
import { useCallback, useEffect } from "react";

/**
 * 站内信 + 系统公告初始化：登录后拉取两份列表与未读数，并监听两条 SSE 事件。
 *
 * - `notification:new`：发给某个人/全员的站内信；
 * - `announcement:new`：管理员刚发布的公告（系统公告设计记录），
 *   插到列表顶部并把公告未读加 1。
 *
 * **每次打开通知中心再拉一次**：SSE 断线、客户端睡眠、服务端刚重启这几段时间里的事件是收不到的，
 * 只靠推送会让用户看到「后台发布了但列表还是空的」。重拉是最便宜的对账。
 */
export function useNotificationInit(): void {
	const store = useStore();
	const signedIn = useAtomValue(authSignedInAtom);
	const open = useAtomValue(notificationCenterOpenAtom);
	const setList = useSetAtom(notificationsAtom);
	const setUnread = useSetAtom(stationUnreadAtom);
	const setAnnouncements = useSetAtom(announcementsAtom);
	const setAnnouncementUnread = useSetAtom(announcementUnreadAtom);
	const setImageUrls = useSetAtom(announcementImageUrlsAtom);

	/** 有配图的公告惰性拉一次字节→ object URL；已缓存的（含版本）直接跳过。 */
	const resolveImages = useCallback(
		(items: readonly AnnouncementVO[]) => {
			for (const item of items) {
				if (!item.has_image) continue;
				// 版本 = published_at：重发会刷新发布时间，图也跟着换，缓存键必须跟它走，
				// 否则「编辑后换了图，客户端永远是旧图」。
				void fetchAnnouncementImageUrl(item.id, item.published_at)
					.then((url) => setImageUrls((current) => ({ ...current, [item.id]: url })))
					.catch(() => undefined);
			}
		},
		[setImageUrls],
	);

	const refresh = useCallback(async () => {
		const [notifications, stationUnread, announcements] = await Promise.all([
			fetchNotifications({ page: 1, page_size: 50 }).catch((error: unknown) => {
				if (!isTransientNetworkError(error)) console.error(error);
				return null;
			}),
			fetchNotificationUnread().catch((error: unknown) => {
				if (!isTransientNetworkError(error)) console.error(error);
				return null;
			}),
			fetchAnnouncements().catch((error: unknown) => {
				if (!isTransientNetworkError(error)) console.error(error);
				return null;
			}),
		]);
		if (notifications !== null) setList(notifications.list ?? []);
		if (stationUnread !== null) setUnread(stationUnread);
		if (announcements !== null) {
			setAnnouncements(sortFeed(announcements.list ?? []));
			setAnnouncementUnread(announcements.unread ?? 0);
			resolveImages(announcements.list ?? []);
		}
	}, [setList, setUnread, setAnnouncements, setAnnouncementUnread, resolveImages]);

	useSSEEvent(
		"notification:new",
		useCallback(
			(data: unknown) => {
				const payload = data as { notification?: NotificationVO; unread?: number };
				if (payload.notification) {
					setList((prev) => [payload.notification as NotificationVO, ...prev]);
				}
				if (typeof payload.unread === "number") {
					setUnread(payload.unread);
				} else {
					setUnread((prev) => prev + 1);
				}
			},
			[setList, setUnread],
		),
	);

	useSSEEvent(
		"announcement:new",
		useCallback(
			(data: unknown) => {
				const announcement = readAnnouncement(data);
				if (announcement === null) return;

				// 先读当前值再写：判断（有无、是否已读）不能放在 updater 里，
				// updater 必须是纯函数（StrictMode 会双调），否则未读会被 +2；
				// 而且另一个 atom 的写操作在 updater 里会变成副作用。
				const current = store.get(announcementsAtom);
				const existing = current.find((item) => item.id === announcement.id);
				const shouldCount = existing === undefined || existing.read;

				// 事件既可能是新公告，也可能是「编辑并重新发布」（服务端已清空所有人的已读）：
				// 两者都当作未读、同 id 整行替换，置顶优先重排。
				setAnnouncements(
					sortFeed([{ ...announcement, read: false }, ...current.filter((item) => item.id !== announcement.id)]),
				);
				if (shouldCount) setAnnouncementUnread((count) => count + 1);
				if (announcement.has_image && signedIn) resolveImages([announcement]);
			},
			[setAnnouncements, setAnnouncementUnread, resolveImages, signedIn, store],
		),
	);

	useSSEEvent(
		"announcement:closed",
		useCallback(
			(data: unknown) => {
				const id = readClosedId(data);
				if (id === null) return;
				const current = store.get(announcementsAtom);
				const removed = current.find((item) => item.id === id);
				if (removed === undefined) return;
				setAnnouncements(current.filter((item) => item.id !== id));
				// 未读是每人一份，服务端只说“这条关了”；是否减 1 由本地已读位决定。
				if (!removed.read) setAnnouncementUnread((count) => Math.max(0, count - 1));
			},
			[setAnnouncements, setAnnouncementUnread, store],
		),
	);

	useEffect(() => {
		if (!signedIn) {
			setList([]);
			setUnread(0);
			setAnnouncements([]);
			setAnnouncementUnread(0);
			return;
		}
		void refresh();
	}, [signedIn, refresh, setList, setUnread, setAnnouncements, setAnnouncementUnread]);

	// 打开通知中心时对账一次：覆盖 SSE 断线期间发布的公告。
	useEffect(() => {
		if (!open || !signedIn) return;
		void refresh();
	}, [open, signedIn, refresh]);
}

/** 置顶在前，其余按发布时间倒序——与服务端 `listAnnouncementFeed` 的排序保持一致。 */
function sortFeed(list: readonly AnnouncementVO[]): AnnouncementVO[] {
	return [...list].sort((left, right) => {
		if (left.pinned !== right.pinned) return left.pinned ? -1 : 1;
		return Date.parse(right.published_at) - Date.parse(left.published_at);
	});
}

function readClosedId(data: unknown): number | null {
	if (typeof data !== "object" || data === null) return null;
	const id = (data as { id?: unknown }).id;
	return typeof id === "number" ? id : null;
}

/**
 * SSE 载荷收窄。边界数据是 `unknown`：不能 `as` 一次成型，否则异常载荷
 * （`announcement: []` / 缺字段）会直接进 atom，随后 `item.id` 为 undefined 而静默丢行。
 */
function readAnnouncement(data: unknown): AnnouncementVO | null {
	if (typeof data !== "object" || data === null) return null;
	const candidate = (data as { announcement?: unknown }).announcement;
	if (typeof candidate !== "object" || candidate === null) return null;
	const record = candidate as Record<string, unknown>;
	if (typeof record.id !== "number" || typeof record.title !== "string") return null;
	return {
		id: record.id,
		title: record.title,
		content: typeof record.content === "string" ? record.content : "",
		level:
			record.level === "success" || record.level === "warning" || record.level === "critical"
				? record.level
				: "info",
		pinned: record.pinned === true,
		read: false,
		has_image: record.has_image === true,
		published_at: typeof record.published_at === "string" ? record.published_at : new Date().toISOString(),
	};
}
