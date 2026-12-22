import { ArchivedSessionsSettingsView } from "./ArchivedSessionsSettingsView";
import { useArchivedSessionsSettingsModel } from "./useArchivedSessionsSettingsModel";

export function ArchivedSessionsSettings(): JSX.Element {
	return <ArchivedSessionsSettingsView model={useArchivedSessionsSettingsModel()} />;
}
