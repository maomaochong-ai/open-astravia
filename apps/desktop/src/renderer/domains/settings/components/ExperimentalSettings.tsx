import { SettingsPageShellView } from "@astravia-org/theme-ui/settings";
import { useTranslation } from "react-i18next";
import { SETTINGS_SECTION } from "../registry";
import { RuntimeConfigurationSections } from "./RuntimeConfigurationSections";
import { useRuntimeConfigurationModel } from "./useRuntimeConfigurationModel";
import { useSettingsPageHeader } from "./useSettingsPageHeader";

/**
 * 仍在调整的功能：按通用方式渲染 `presentation.group === "experimental"` 的运行时配置。
 */
export function ExperimentalSettings(): JSX.Element {
	const { t } = useTranslation("settings");
	useSettingsPageHeader({ title: t("tabExperimental") });
	const model = useRuntimeConfigurationModel("experimental");
	const section = SETTINGS_SECTION["experimental-features"];

	return (
		<SettingsPageShellView>
			<RuntimeConfigurationSections model={model} settingsSection={section} />
		</SettingsPageShellView>
	);
}
