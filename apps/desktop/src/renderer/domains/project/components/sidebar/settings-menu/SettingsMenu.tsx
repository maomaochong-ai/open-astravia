import { useThemeComponent } from "@astravia-org/theme-sdk";
import { SettingsMenuTrigger } from "./SettingsMenuTrigger";
import { useSettingsMenuModel } from "./useSettingsMenuModel";

/**
 * 侧栏底栏的设置入口。
 *
 * 与上游一致：只有一个按钮，点一下直达设置页，不再展开浮层。主题可以通过
 * `sidebar.settingsTrigger` 换掉按钮的实现，模型（是否在设置页、Claw 在线状态）由这里给。
 */
export function SettingsMenu(): JSX.Element {
	const model = useSettingsMenuModel();
	const ThemeSettingsMenuTrigger = useThemeComponent("sidebar.settingsTrigger", SettingsMenuTrigger);

	return (
		<div className="min-w-0 w-full">
			<ThemeSettingsMenuTrigger model={model} />
		</div>
	);
}
