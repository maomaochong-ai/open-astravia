import { NOTIFICATION_SOUND_WAVEFORMS } from "@shared/audio/notification-sound-waveforms";
import { BUILTIN_NOTIFICATION_SOUND_IDS, isBuiltinNotificationSoundId } from "@/shared/notification-preferences";
import { GeneralSettingsView as ThemeGeneralSettingsView } from "@astravia-org/theme-ui/settings";
import { SETTINGS_SECTION } from "../registry";
import { ProxySettingsSection } from "./ProxySettingsSection";
import { SandboxDirectoriesSection } from "./SandboxDirectoriesSection";
import type { GeneralSettingsModel } from "./useGeneralSettingsModel";
import { useProxySettingsModel } from "./useProxySettingsModel";

export interface GeneralSettingsViewProps {
	model: GeneralSettingsModel;
}

/** Thin host adapter: model + proxy pieces for SettingRow (no components/ui host chrome). */
export function GeneralSettingsView({ model }: GeneralSettingsViewProps): JSX.Element {
	const proxy = useProxySettingsModel();

	return (
		<ThemeGeneralSettingsView
			labels={model.labels}
			sections={{
				basics: SETTINGS_SECTION["general-basics"],
				notifications: SETTINGS_SECTION["general-notifications"],
				app: SETTINGS_SECTION["general-app"],
				developer: SETTINGS_SECTION["general-developer"],
			}}
			workspacePath={model.workspacePath}
			onSelectWorkspace={() => void model.actions.selectWorkspace()}
			onResetWorkspace={() => void model.actions.resetWorkspace()}

			linkOpenTarget={model.linkOpenTarget}
			onLinkOpenTargetChange={model.actions.changeLinkOpenTarget}
			executionMode={model.executionMode}
			onExecutionModeChange={(mode) => void model.actions.changeExecutionMode(mode)}
			sandboxUnavailableReason={model.sandboxUnavailableReason}
			notifications={{
				sectionTitle: model.labels.sections.notifications,
				labels: {
					systemNotifications: model.labels.systemNotifications,
					systemNotificationsDescription: model.labels.systemNotificationsDescription,
					soundNotifications: model.labels.notificationSound,
					soundNotificationsDescription: model.labels.notificationSoundDescription,
					soundTiming: model.labels.notificationSoundTiming,
					soundPicker: model.labels.notificationSoundPicker,
					soundPickerDescription: model.labels.notificationSoundPickerDescription,
					close: model.labels.notificationSoundPickerClose,
					scopes: model.labels.notificationScopes,
				},
				notificationsEnabled: model.notificationsEnabled,
				soundEnabled: model.notificationPreferences.soundEnabled,
				soundScope: model.notificationPreferences.soundScope,
				onNotificationsEnabledChange: model.actions.toggleNotifications,
				onSoundEnabledChange: model.actions.toggleSound,
				onSoundScopeChange: model.actions.changeNotificationSoundScope,
				soundOptions: BUILTIN_NOTIFICATION_SOUND_IDS.map((id) => ({
					id,
					label: model.labels.notificationSounds[id],
					description: model.labels.notificationSoundDescriptions[id],
					...NOTIFICATION_SOUND_WAVEFORMS[id],
				})),
				soundId: model.notificationSoundId,
				soundPlayback: model.notificationSoundPlayback,
				onSoundSelect: (soundId) => {
					if (isBuiltinNotificationSoundId(soundId)) model.actions.changeNotificationSound(soundId);
				},
			}}
			debugMode={model.debugMode}
			onDebugChange={model.actions.toggleDebug}
			// 导出阶段由引导弹窗自己显示；入口这里不再挂 loading。
			onExportDiagnostics={() => void model.actions.exportDiagnostics()}
			onStartAppGuide={model.actions.startAppGuide}
			networkSection={
				<>
					<SandboxDirectoriesSection />
					<ProxySettingsSection model={proxy} />
				</>
			}
		/>
	);
}
