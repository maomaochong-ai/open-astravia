import { EnvironmentSettingsView as ThemeEnvironmentSettingsView } from "@astravia-org/theme-ui/settings";
import { SettingsAiAssist } from "../ai-assist";
import { SETTINGS_SECTION } from "../registry";
import { EnvironmentShellDialog } from "./EnvironmentShellDialog";
import type { EnvironmentSettingsModel } from "./useEnvironmentSettingsModel";
import { useEnvironmentShellModel } from "./useEnvironmentShellModel";

export interface EnvironmentSettingsViewProps {
	model: EnvironmentSettingsModel;
}

export function EnvironmentSettingsView({ model }: EnvironmentSettingsViewProps): JSX.Element {
	const shell = useEnvironmentShellModel();

	return (
		<>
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
				headerAction={<SettingsAiAssist tabId="environment" />}
				labels={model.labels}
				mirrors={model.status?.mirrors ?? null}
				mirrorsSection={SETTINGS_SECTION["environment-mirrors"]}
				runtimeSection={SETTINGS_SECTION["environment-runtime"]}
				shell={{
					current: shell.current,
					candidates: shell.candidates,
					loading: shell.loading,
					labels: shell.labels,
					onChange: shell.actions.openPicker,
					onClear: () => void shell.actions.choose(null),
				}}
				status={model.status}
				toolsSection={SETTINGS_SECTION["environment-tools"]}
				onReinstall={(kind) => void model.actions.reinstall(kind)}
			/>
			<EnvironmentShellDialog model={shell} />
		</>
	);
}
