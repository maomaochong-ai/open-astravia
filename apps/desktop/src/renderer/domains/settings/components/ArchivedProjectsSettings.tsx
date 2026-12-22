import { ArchivedProjectsSettingsView } from "./ArchivedProjectsSettingsView";
import { ArchivedSessionsSettings } from "./ArchivedSessionsSettings";
import { useArchivedProjectsSettingsModel } from "./useArchivedProjectsSettingsModel";

export function ArchivedProjectsSettings(): JSX.Element {
	return (
		<>
			<ArchivedProjectsSettingsView model={useArchivedProjectsSettingsModel()} />
			<ArchivedSessionsSettings />
		</>
	);
}
