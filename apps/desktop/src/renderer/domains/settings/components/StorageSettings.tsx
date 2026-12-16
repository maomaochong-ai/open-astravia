import { StorageSettingsView } from "@astravia-org/theme-ui/settings";
import { useStorageSettingsModel } from "./useStorageSettingsModel";
import { useSettingsPageHeader } from "./useSettingsPageHeader";

export function StorageSettings(): JSX.Element {
	const model = useStorageSettingsModel();
	useSettingsPageHeader({ title: model.labels.title, description: model.labels.description });
	return <StorageSettingsView {...model} />;
}
