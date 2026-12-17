import { StorageSettingsView } from "@astravia-org/theme-ui/settings";
import { useStorageSettingsModel } from "./useStorageSettingsModel";
import { useWorktreeCleanupSettingsModel } from "./useWorktreeCleanupSettingsModel";
import { useSettingsPageHeader } from "./useSettingsPageHeader";

export function StorageSettings(): JSX.Element {
	const model = useStorageSettingsModel();
	useSettingsPageHeader({ title: model.labels.title, description: model.labels.description });
	const autoCleanup = useWorktreeCleanupSettingsModel();
	return <StorageSettingsView {...model} autoCleanup={autoCleanup} />;
}
