import { useImOnline } from "@shared/hooks/useImOnline";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import type { SettingsMenuModel } from "./types";

/**
 * 底栏设置按钮的状态：是否已在设置页（高亮）、Claw 在线与否，以及唯一的动作——去设置页。
 *
 * 以前这里还带展开浮层的开关、计费刷新与更新检查；浮层去掉后这些副作用也一并退场
 * （更新检查仍由侧栏更新入口与周期性重查负责）。
 */
export function useSettingsMenuModel(): SettingsMenuModel {
	const { t: tProject } = useTranslation("project");
	const navigate = useNavigate();
	const pathname = useLocation({ select: (location) => location.pathname });
	const clawOnline = useImOnline();

	return {
		active: pathname.startsWith("/settings"),
		clawOnline,
		clawTitle: tProject("sidebar.clawConnected"),
		actions: {
			openSettings: () => {
				void navigate({ to: "/settings/$tab", params: { tab: "general" } });
			},
		},
	};
}
