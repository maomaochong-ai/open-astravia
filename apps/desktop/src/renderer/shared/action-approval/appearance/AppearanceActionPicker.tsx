import { useColorThemes } from "@shared/hooks/useColorThemes";
import { STOAT_CURSOR_PREVIEW_URL, type CursorStyle } from "@shared/theme/cursor";
import { previewPalette } from "@shared/theme/themes";
import { AppearanceActionPickerView } from "@astravia-org/theme-ui/action-approval/AppearanceActionPickerView";
import type { AppearanceCursorOption, AppearanceModeOption, AppearanceThemeMode, AppearanceThemePreview } from "@astravia-org/theme-ui/action-approval";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

export function AppearanceActionPicker({
	mode,
	themeId,
	cursorStyle,
	onModeChange,
	onThemeChange,
	onCursorStyleChange,
}: {
	mode: AppearanceThemeMode;
	themeId: string;
	cursorStyle: CursorStyle;
	onModeChange: (mode: AppearanceThemeMode) => void;
	onThemeChange: (themeId: string) => void;
	onCursorStyleChange: (style: CursorStyle) => void;
}): JSX.Element {
	const { t } = useTranslation("settings");
	const colorThemes = useColorThemes();

	const modes = useMemo<AppearanceModeOption[]>(
		() => [
			{ value: "light", label: t("themeLight"), icon: "icon-[mdi--white-balance-sunny]", hint: t("appearanceLightHint") },
			{ value: "dark", label: t("themeDark"), icon: "icon-[mdi--moon-waning-crescent]", hint: t("appearanceDarkHint") },
			{ value: "auto", label: t("themeSystem"), icon: "icon-[mdi--theme-light-dark]", hint: t("appearanceAutoHint") },
		],
		[t],
	);

	const cursors = useMemo<AppearanceCursorOption[]>(
		() => [
			{
				value: "default",
				label: t("cursorDefaultTitle"),
				hint: t("cursorDefaultHint"),
				icon: "icon-[mdi--cursor-default-outline]",
			},
			{
				value: "stoat",
				label: t("cursorStoatTitle"),
				hint: t("cursorStoatHint"),
				preview: STOAT_CURSOR_PREVIEW_URL,
			},
		],
		[t],
	);

	const themes = useMemo<AppearanceThemePreview[]>(
		() =>
			colorThemes.map((theme) => {
				const palette = previewPalette(theme);
				return {
					id: theme.id,
					label: theme.label,
					dark: {
						primary: palette.primary,
						accent: palette.accent,
						ring: palette.ring,
						chart1: palette.chart1,
						chart2: palette.chart2,
						background: palette.background,
						card: palette.card,
						border: palette.border,
						destructive: palette.destructive,
						foreground: palette.foreground,
						mutedForeground: palette.mutedForeground,
					},
				};
			}),
		[colorThemes],
	);

	const labels = useMemo(
		() => ({
			modeSection: t("section_appearance-mode"),
			themeSection: t("section_appearance-theme"),
			cursorSection: t("section_appearance-cursor"),
		}),
		[t],
	);

	return (
		<AppearanceActionPickerView
			mode={mode}
			themeId={themeId}
			cursorStyle={cursorStyle}
			themes={themes}
			modes={modes}
			cursors={cursors}
			labels={labels}
			onModeChange={onModeChange}
			onThemeChange={onThemeChange}
			onCursorStyleChange={(style) => onCursorStyleChange(style as CursorStyle)}
		/>
	);
}
