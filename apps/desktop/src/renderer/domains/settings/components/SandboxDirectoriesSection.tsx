import { SettingSection } from "@astravia-org/theme-ui/settings";
import { useTranslation } from "react-i18next";
import { SETTINGS_SECTION } from "../registry";
import { EditableEntryList } from "./EditableEntryList";
import { useSandboxDirectoriesModel } from "./useSandboxDirectoriesModel";

/** 沙箱会话不再逐次询问的工作区外目录：可读写与只读各一组。 */
export function SandboxDirectoriesSection(): JSX.Element {
	const { t } = useTranslation("settings");
	const model = useSandboxDirectoriesModel();
	const section = SETTINGS_SECTION["general-sandbox"];
	return (
		<SettingSection title={t(section.titleKey)} section={section}>
			{(["writable", "readable"] as const).map((access) => (
				<EditableEntryList
					key={access}
					title={t(`sandboxDirectories.${access}`)}
					description={t(`sandboxDirectories.${access}Desc`)}
					addLabel={t(`sandboxDirectories.${access}Add`)}
					placeholder={t("sandboxDirectories.placeholder")}
					labels={model.entryLabels}
					entries={model.directories[access]}
					browse={{ label: t("selectFolder"), pick: model.pickFolder }}
					onSave={(path, replacing) => model.save(access, path, replacing)}
					onRemove={(path) => model.remove(access, path)}
				/>
			))}
		</SettingSection>
	);
}
