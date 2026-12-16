import type { JSX } from "react";
import { SELECT_TRIGGER_CLASS, Switch } from "@astravia-org/ui";
import { cn } from "@astravia-org/ui/utils";
import { Dialog } from "radix-ui";
import { StageDialogContent } from "../shared/StageDialogContent";
import { MotionSelect } from "./MotionSelect";
import {
	type NotificationSoundOptionView,
	type NotificationSoundPlaybackView,
	NotificationSoundStage,
} from "./NotificationSoundStage";
import { SettingRow, SettingSection, type SettingSectionMeta } from "./SettingChrome";

export type NotificationScopeView = "background-only" | "away-from-session" | "always";

export interface NotificationSettingsViewLabels {
	systemNotifications: string;
	systemNotificationsDescription: string;
	soundNotifications: string;
	soundNotificationsDescription: string;
	soundTiming: string;
	/** Row title and the picker's accessible name, e.g. "Choose sound". */
	soundPicker: string;
	/** Read by screen readers when the picker opens. */
	soundPickerDescription: string;
	close: string;
	scopes: Record<NotificationScopeView, string>;
}

export interface NotificationSettingsViewProps {
	section: SettingSectionMeta;
	sectionTitle: string;
	labels: NotificationSettingsViewLabels;
	notificationsEnabled: boolean;
	soundEnabled: boolean;
	soundScope: NotificationScopeView;
	soundOptions: readonly NotificationSoundOptionView[];
	soundId: string;
	soundPlayback: NotificationSoundPlaybackView | null;
	onNotificationsEnabledChange: (enabled: boolean) => void;
	onSoundEnabledChange: (enabled: boolean) => void;
	onSoundScopeChange: (scope: NotificationScopeView) => void;
	/** Fired for every click in the picker, including the current sound, so the host can play it. */
	onSoundSelect: (soundId: string) => void;
}

export function NotificationSettingsView({
	section,
	sectionTitle,
	labels,
	notificationsEnabled,
	soundEnabled,
	soundScope,
	soundOptions,
	soundId,
	soundPlayback,
	onNotificationsEnabledChange,
	onSoundEnabledChange,
	onSoundScopeChange,
	onSoundSelect,
}: NotificationSettingsViewProps): JSX.Element {
	const scopeOptions = (Object.keys(labels.scopes) as NotificationScopeView[]).map((scope) => ({
		value: scope,
		label: labels.scopes[scope],
	}));

	return (
		<SettingSection title={sectionTitle} section={section}>
			<SettingRow title={labels.systemNotifications} description={labels.systemNotificationsDescription}>
				<Switch checked={notificationsEnabled} onCheckedChange={onNotificationsEnabledChange} />
			</SettingRow>
			<SettingRow
				title={labels.soundNotifications}
				description={labels.soundNotificationsDescription}
				border={soundEnabled}
			>
				<Switch checked={soundEnabled} onCheckedChange={onSoundEnabledChange} />
			</SettingRow>
			{soundEnabled ? (
				<>
					<SettingRow title={labels.soundTiming}>
						<MotionSelect
							value={soundScope}
							onValueChange={(scope) => onSoundScopeChange(scope as NotificationScopeView)}
							options={scopeOptions}
						/>
					</SettingRow>
					<SettingRow title={labels.soundPicker} border={false}>
						<NotificationSoundPicker
							labels={labels}
							options={soundOptions}
							soundId={soundId}
							playback={soundPlayback}
							onSelect={onSoundSelect}
						/>
					</SettingRow>
				</>
			) : null}
		</SettingSection>
	);
}

/** The row shows the current sound; the stage is a wheel of every sound, and each pick selects and plays it. */
function NotificationSoundPicker({
	labels,
	options,
	soundId,
	playback,
	onSelect,
}: {
	labels: NotificationSettingsViewLabels;
	options: readonly NotificationSoundOptionView[];
	soundId: string;
	playback: NotificationSoundPlaybackView | null;
	onSelect: (soundId: string) => void;
}): JSX.Element {
	const current = options.find((option) => option.id === soundId) ?? options[0];
	return (
		<Dialog.Root>
			<Dialog.Trigger asChild>
				<button
					type="button"
					aria-label={`${labels.soundPicker}: ${current?.label ?? ""}`}
					// Same size as the MotionSelect in the row above, so the section reads as one set of controls.
					className={cn(
						"flex h-8 w-fit items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium whitespace-nowrap outline-none transition-colors",
						SELECT_TRIGGER_CLASS,
					)}
				>
					<span
						aria-hidden
						className="icon-[solar--music-note-2-linear] h-3.5 w-3.5 shrink-0 text-muted-foreground"
					/>
					<span className="min-w-0 truncate text-left text-foreground">{current?.label}</span>
					<span aria-hidden className="icon-[mdi--chevron-right] h-4 w-4 shrink-0 text-muted-foreground" />
				</button>
			</Dialog.Trigger>
			<StageDialogContent
				closeLabel={labels.close}
				onOpenAutoFocus={(event) => event.preventDefault()}
				artwork={
					<>
						<Dialog.Title className="sr-only">{labels.soundPicker}</Dialog.Title>
						<Dialog.Description className="sr-only">{labels.soundPickerDescription}</Dialog.Description>
						<NotificationSoundStage
							options={options}
							soundId={soundId}
							playback={playback}
							listLabel={labels.soundPicker}
							onSelect={onSelect}
						/>
					</>
				}
			/>
		</Dialog.Root>
	);
}
