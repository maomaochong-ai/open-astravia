import { EnvironmentSettingsView as ThemeEnvironmentSettingsView } from "@astravia-org/theme-ui/settings";
import { SETTINGS_SECTION } from "../registry";
import { useEnvironmentShellModel } from "./useEnvironmentShellModel";
import { useSettingsPageHeader } from "./useSettingsPageHeader";
import type { EnvironmentSettingsModel } from "./useEnvironmentSettingsModel";

export interface EnvironmentSettingsViewProps {
	model: EnvironmentSettingsModel;
}

export function EnvironmentSettingsView({ model }: EnvironmentSettingsViewProps): JSX.Element {
	const shell = useEnvironmentShellModel();
	useSettingsPageHeader({
		title: model.labels.title,
		description: model.labels.description,
	});
	return (
		<ThemeEnvironmentSettingsView
			busy={model.busy}
			error={model.error}
			git={{
				...model.git,
				onCopyCommand: (command) => void model.actions.copyGitCommand(command),
				onInstall: () => void model.actions.installGit(),
				onOpenDownload: model.actions.openGitDownload,
				onRedetect: () => void model.actions.redetect(),
			}}
			labels={model.labels}
			mirrors={model.status?.mirrors ?? null}
			mirrorsSection={SETTINGS_SECTION["environment-mirrors"]}
			runtimeSection={SETTINGS_SECTION["environment-runtime"]}
			shell={{
				candidates: shell.candidates,
				current: shell.current,
				loading: shell.loading,
				saving: shell.saving,
				error: shell.error,
				labels: shell.labels,
				onRefresh: shell.actions.refresh,
				onSelect: (path) => void shell.actions.choose(path),
			}}
			status={model.status}
			toolsSection={SETTINGS_SECTION["environment-tools"]}
			onReinstall={(kind) => void model.actions.reinstall(kind)}
		/>
	);
}
