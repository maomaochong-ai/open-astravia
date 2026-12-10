import { NotificationMessageListView } from "@astravia-org/theme-ui/sidebar/NotificationMessageListView";
import { useNotificationMessageListModel } from "./useNotificationMessageListModel";

/** 通知列表：数据与动作来自模型，呈现由主题层负责。 */
export function NotificationMessageList(): JSX.Element {
	const model = useNotificationMessageListModel();
	return <NotificationMessageListView {...model} />;
}
