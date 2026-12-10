import type { HeaderActionBarItem } from "@astravia-org/theme-ui/chat";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useNotificationCenter } from "./useNotificationCenter";

/**
 * 对话区顶栏的通知按钮：铃铛 + 未读数，点开通知中心。
 *
 * 原先站内信藏在侧栏设置浮层里；侧栏设置改成直达设置页后，它移到对话区顶栏按钮组，
 * 与导出、终端这些同级（可收纳、可拖动）。
 *
 * 返回的项按未读数 memo：ChatView 每次流式消息都会重渲，动作身份跟着换会让页头跟着重提交。
 */
export function useNotificationHeaderAction(): HeaderActionBarItem {
	const { t } = useTranslation("message");
	const { unread, setOpen } = useNotificationCenter();

	return useMemo(
		() => ({
			key: "builtin:notifications",
			title: unread > 0 ? t("openButtonWithUnread", { count: unread }) : t("openButton"),
			badge: unread > 0 ? unread : undefined,
			tone: unread > 0 ? "info" : "neutral",
			icon: <span className="icon-[solar--bell-linear]" />,
			behavior: { type: "click" as const, onClick: () => setOpen(true) },
		}),
		[setOpen, t, unread],
	);
}
