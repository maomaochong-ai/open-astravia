import { MessageCenterDialogView } from "@astravia-org/theme-ui/sidebar/MessageCenterDialogView";
import { useTranslation } from "react-i18next";
import { useNotificationCenter } from "../../hooks/useNotificationCenter";
import { NotificationMessageList } from "./NotificationMessageList";

/**
 * 通知中心（原「消息中心」）。
 *
 * 只有一个列表：站内信就是通知，聊天分栏与待办计数从来没有数据源，留着只是空壳。
 * 入口在对话区顶栏按钮组里（`builtin:notifications`），对话框挂在根级浮层，
 * 所以任何一页打开它都落在同一个位置。
 */
export function NotificationCenterDialog(): JSX.Element {
	const { t } = useTranslation("message");
	const { open, setOpen } = useNotificationCenter();

	return (
		<MessageCenterDialogView
			open={open}
			title={t("title")}
			onClose={() => setOpen(false)}
			onOpenChange={setOpen}
			// 没有分栏：主题层把它画在标题与内容之间，传空即不占位。
			tabs={null}
			content={<NotificationMessageList />}
		/>
	);
}
