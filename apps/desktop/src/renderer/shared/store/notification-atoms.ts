import type { AnnouncementVO, NotificationVO } from "@shared/lib/api";
import { atom } from "jotai";

export const notificationsAtom = atom<NotificationVO[]>([]);

/** 站内信的未读数：来自 `/notifications/unread-count`。 */
export const stationUnreadAtom = atom<number>(0);

/**
 * 系统公告（系统公告设计记录）。与站内信分两个列表存，但共用同一个铃铛：
 * 公告有级别与置顶，站内信没有；混进同一个数组就再也分不出该怎么画。
 */
export const announcementsAtom = atom<AnnouncementVO[]>([]);
export const announcementUnreadAtom = atom<number>(0);

/** 公告配图：id → object URL。由 `useNotificationInit` 在拿到列表后惰性填充。 */
export const announcementImageUrlsAtom = atom<Readonly<Record<number, string>>>({});

/**
 * 顶栏铃铛上的总数 = 站内信未读 + 公告未读。
 *
 * 只读派生原子：写入口分别是 `stationUnreadAtom` 与 `announcementUnreadAtom`，
 * 否则「点掉一条公告」会把站内信的计数也减掉。
 */
export const notificationUnreadAtom = atom((get) => get(stationUnreadAtom) + get(announcementUnreadAtom));

/** 通知中心对话框是否打开。开关放在这里而不是组件里：顶栏按钮与对话框分处两棵树。 */
export const notificationCenterOpenAtom = atom<boolean>(false);
