import { motion } from "motion/react";
import { useTranslation } from "react-i18next";
import { SettingsMenuActionButton } from "@astravia-org/theme-ui/sidebar/SettingsMenuActionButton";
import { SettingsMenuSettingsItem } from "@astravia-org/theme-ui/sidebar/SettingsMenuSettingsItem";
import { PopoverContent } from "@astravia-org/ui/popover";
import { cn, GLASS_PANEL_CLASS } from "@astravia-org/ui/utils";
import type { SettingsMenuModel } from "./types";
import { SettingsMenuAccountSection } from "./SettingsMenuAccountSection";
import { SettingsMenuDivider } from "./SettingsMenuDivider";
import { SettingsMenuQuotaSection } from "./SettingsMenuQuotaSection";
import { SettingsMenuThemeSection } from "./SettingsMenuThemeSection";

interface SettingsMenuPopoverProps {
	model: SettingsMenuModel;
	/** 消息中心的未读总数；0 时不显示角标。 */
	messageUnread: number;
	onOpenMessages: () => void;
}

export function SettingsMenuPopover({ model, messageUnread, onOpenMessages }: SettingsMenuPopoverProps): JSX.Element {
	const { t: tMessage } = useTranslation("message");
	const { t: tSettings } = useTranslation("settings");

	return (
		<PopoverContent
			forceMount
			asChild
			side="top"
			align="start"
			sideOffset={6}
			// 与命令面板同一套玻璃语言：去掉实色底与描边，靠半透明叠层与内高光边托起面板。
			className={cn("w-[180px] gap-0 overflow-hidden rounded-xl p-1", GLASS_PANEL_CLASS)}
			style={{ animation: "none" }}
		>
			<motion.div
				initial={{ opacity: 0 }}
				animate={{ opacity: 1 }}
				exit={{ opacity: 0 }}
				transition={{ duration: 0.12, ease: "easeOut" }}
			>
				<SettingsMenuThemeSection model={model} />
				<SettingsMenuQuotaSection model={model} />
				<SettingsMenuDivider />
				{/* 登录/登出属于云服务：lite 构建整段隐藏 */}
				{model.cloudEnabled && (
					<>
						<SettingsMenuAccountSection model={model} />
						<SettingsMenuDivider />
					</>
				)}
				{/* 站内信入口从底栏收进这里：底栏只留工作空间与设置，通知不再单独占一格。 */}
				<SettingsMenuActionButton
					icon="icon-[solar--bell-linear]"
					badge={messageUnread}
					onClick={onOpenMessages}
				>
					{tMessage("triggerTitle")}
				</SettingsMenuActionButton>
				<SettingsMenuSettingsItem label={tSettings("sidebar.settings")} onOpenSettings={model.actions.openSettings} />
			</motion.div>
		</PopoverContent>
	);
}
