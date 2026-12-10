import { notificationCenterOpenAtom, notificationUnreadAtom } from "@shared/store/notification-atoms";
import { useAtom, useAtomValue } from "jotai";

export interface NotificationCenterModel {
	open: boolean;
	unread: number;
	setOpen: (open: boolean) => void;
}

/**
 * 通知中心的开关与未读数。
 *
 * 顶栏按钮与对话框分处两棵树（按钮在页头，对话框在根级浮层），所以开关放原子而不是
 * 组件内 state：任何一页的顶栏都能打开同一个对话框。
 */
export function useNotificationCenter(): NotificationCenterModel {
	const [open, setOpen] = useAtom(notificationCenterOpenAtom);
	const unread = useAtomValue(notificationUnreadAtom);
	return { open, unread, setOpen };
}
