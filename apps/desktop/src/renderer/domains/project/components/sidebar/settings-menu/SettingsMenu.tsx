import { AnimatePresence } from "motion/react";
import { useState } from "react";
import { CloudLoginPopover } from "@shared/components/cloud-slots";
import { Popover, PopoverTrigger } from "@shared/components/ui/popover";
import { useThemeComponent } from "@astravia-org/theme-sdk";
import { MessageCenterDialog } from "../message-center/MessageCenterDialog";
import { useMessageCenterModel } from "../message-center/useMessageCenterModel";
import { SettingsMenuPopover } from "./SettingsMenuPopover";
import { SettingsMenuTrigger } from "./SettingsMenuTrigger";
import { useRefreshBillingOnOpen, useSettingsMenuModel, useSyncUpdateOnOpen } from "./useSettingsMenuModel";

export function SettingsMenu(): JSX.Element {
	const [open, setOpen] = useState(false);
	const model = useSettingsMenuModel(open, setOpen);
	const messages = useMessageCenterModel();
	const refreshBillingOnOpen = useRefreshBillingOnOpen();
	const syncUpdateOnOpen = useSyncUpdateOnOpen();
	const ThemeSettingsMenuTrigger = useThemeComponent("sidebar.settingsTrigger", SettingsMenuTrigger);

	const handleOpenChange = (next: boolean): void => {
		model.actions.setOpen(next);
		refreshBillingOnOpen(next, model.user !== null);
		syncUpdateOnOpen(next);
	};

	// 站内信在展开列表里，对话框必须挂在列表外面：列表关闭时 AnimatePresence 会把它一起卸掉。
	const openMessages = (): void => {
		handleOpenChange(false);
		messages.setOpen(true);
	};

	return (
		<div className="min-w-0">
			<Popover open={open} onOpenChange={handleOpenChange}>
				<PopoverTrigger asChild>
					<ThemeSettingsMenuTrigger model={model} />
				</PopoverTrigger>
				<AnimatePresence>
					{open && (
						<SettingsMenuPopover
							model={model}
							messageUnread={messages.totalUnread}
							onOpenMessages={openMessages}
						/>
					)}
				</AnimatePresence>
			</Popover>
			{/* 授权登录浮层：与设置菜单同锚在侧边栏底部，点「登录」后接替它显示（lite 构建为 null） */}
			<CloudLoginPopover />
			<MessageCenterDialog
				activeTab={messages.activeTab}
				chatUnread={messages.chatUnread}
				notifUnread={messages.notifUnread}
				open={messages.open}
				pendingCount={messages.pendingCount}
				onClose={messages.close}
				onOpenChange={messages.setOpen}
				onSelectTab={messages.setActiveTab}
			/>
		</div>
	);
}
