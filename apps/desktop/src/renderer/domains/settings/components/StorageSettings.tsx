import { StorageSettingsView } from "@astravia-org/theme-ui/settings";
import { useStorageSettingsModel } from "./useStorageSettingsModel";

export function StorageSettings(): JSX.Element {
	return <StorageSettingsView {...useStorageSettingsModel()} />;
}
