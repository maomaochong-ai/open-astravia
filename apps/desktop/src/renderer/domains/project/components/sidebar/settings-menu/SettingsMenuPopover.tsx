import { motion } from "motion/react";
import { useTranslation } from "react-i18next";
import { SettingsMenuActionButton } from "@astravia-org/theme-ui/sidebar/SettingsMenuActionButton";
import { SettingsMenuSettingsItem } from "@astravia-org/theme-ui/sidebar/SettingsMenuSettingsItem";
import { PopoverContent } from "@astravia-org/ui/popover";
import { cn, FROSTED_SURFACE_CLASS, PANEL_SHADOW_CLASS } from "@astravia-org/ui/utils";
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
			// 小浮层用参照实现的浮层面板 + 毛玻璃底色：柔和双层影、没有内高光与描边，
			// 所以不会在面板周围留一圈亮边（那是大面板 GLASS_PANEL_CLASS 才需要的光圈）。
			// 不要拼 FLOATING_SURFACE_CLASS：它的 bg-popover 是不透明底，与 bg-background/40 冲突后
			// 会按生成顺序取胜，玻璃就变成一块实色。圆角与投影单独给，底色只由毛玻璃那层决定。
			className={cn("w-[190px] gap-0 overflow-hidden rounded-xl p-1", FROSTED_SURFACE_CLASS, PANEL_SHADOW_CLASS)}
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
