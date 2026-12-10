import type { NotificationVO } from "@shared/lib/api";
import { atom } from "jotai";

export const notificationsAtom = atom<NotificationVO[]>([]);
export const notificationUnreadAtom = atom<number>(0);

/** 通知中心对话框是否打开。开关放在这里而不是组件里：顶栏按钮与对话框分处两棵树。 */
export const notificationCenterOpenAtom = atom<boolean>(false);
