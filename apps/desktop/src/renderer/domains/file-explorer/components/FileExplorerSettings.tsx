import {
	DEFAULT_FILE_EXPLORER_PREFERENCES,
	type FileExplorerPreferences,
} from "@shared/lib/file-explorer-preferences";
import { fileExplorerPreferencesAtom, pluginFileIconThemesAtom, resolvedThemeAtom, type RegisteredFileIconTheme } from "@shared/store/atoms";
import { FILE_ICON_PRESET_IDS, type FileIconPresetId, getFileIcon } from "@astravia-org/theme-ui/shared/fileIcons";
import { FileExplorerSettingsView } from "@astravia-org/theme-ui/file-explorer/FileExplorerSettingsView";
import { useAtom, useAtomValue } from "jotai";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { PluginInlineI18nBoundary, usePluginTextResolver } from "../../plugins/runtime/plugin-i18n";
import { resolveFileIconTheme } from "../services/file-icon-theme";

const PRESET_LABEL_KEYS = {
	"vscode-icons": "fileExplorer.display.iconThemes.vscodeIcons",
	"solar-duotone": "fileExplorer.display.iconThemes.solarDuotone",
	tabler: "fileExplorer.display.iconThemes.tabler",
	mdi: "fileExplorer.display.iconThemes.mdi",
	material: "fileExplorer.display.iconThemes.material",
	catppuccin: "fileExplorer.display.iconThemes.catppuccin",
	"flat-color": "fileExplorer.display.iconThemes.flatColor",
} as const satisfies Record<FileIconPresetId, string>;

const PREVIEW_ENTRIES = [
	{ name: "src", path: "src", isDirectory: true, size: 0, modifiedAt: 0 },
	{ name: "index.ts", path: "index.ts", isDirectory: false, size: 0, modifiedAt: 0 },
	{ name: "package.json", path: "package.json", isDirectory: false, size: 0, modifiedAt: 0 },
	{ name: "README.md", path: "README.md", isDirectory: false, size: 0, modifiedAt: 0 },
] as const;

export function FileExplorerSettings(): JSX.Element {
	const { t } = useTranslation("chat");
	const [preferences, setPreferences] = useAtom(fileExplorerPreferencesAtom);
	const themes = useAtomValue(pluginFileIconThemesAtom);
	const mode = useAtomValue(resolvedThemeAtom);
	const resolveText = usePluginTextResolver();
	const [exclude, setExclude] = useState(preferences.exclude.join("\n"));
	const [error, setError] = useState<string | null>(null);
	useEffect(() => setExclude(preferences.exclude.join("\n")), [preferences.exclude]);
	const save = (next: FileExplorerPreferences) => {
		try {
			setPreferences(next);
			setError(null);
		} catch {
			setError(t("fileExplorer.display.saveFailed"));
		}
	};
	const renderBuiltinPreview = (themeId: string) =>
		PREVIEW_ENTRIES.map((entry) => (
			<span
				key={entry.name}
				className={`${getFileIcon(entry.name, entry.isDirectory, false, themeId)} h-3.5 w-3.5 shrink-0`}
			/>
		));
	const renderPluginPreview = (theme: RegisteredFileIconTheme) =>
		PREVIEW_ENTRIES.map((entry) => {
			const themed = resolveFileIconTheme(theme, entry, false, mode);
			if (themed == null) return <span key={entry.name} className="h-3.5 w-3.5 shrink-0" />;
			return (
				<PluginInlineI18nBoundary key={entry.name} pluginId={theme.pluginId}>
					{themed}
				</PluginInlineI18nBoundary>
			);
		});
	const options = [
		{
			id: "builtin",
			label: t("fileExplorer.display.iconThemes.fluentEmoji"),
			preview: renderBuiltinPreview("builtin"),
		},
		...FILE_ICON_PRESET_IDS.map((id) => ({
			id,
			label: t(PRESET_LABEL_KEYS[id]),
			preview: renderBuiltinPreview(id),
		})),
		...themes.map((theme) => ({
			id: theme.id,
			label: resolveText(theme.pluginId, theme.label),
			preview: renderPluginPreview(theme),
		})),
	];
	if (!options.some((option) => option.id === preferences.iconTheme)) {
		options.push({
			id: preferences.iconTheme,
			label: t("fileExplorer.display.unavailable"),
			preview: renderBuiltinPreview("builtin"),
		});
	}
	return (
		<FileExplorerSettingsView
			showHidden={preferences.showHidden}
			exclude={exclude}
			iconTheme={preferences.iconTheme}
			themes={options}
			error={error}
			labels={{
				title: t("fileExplorer.display.title"),
				description: t("fileExplorer.display.description"),
				close: t("fileExplorer.display.close"),
				showHidden: t("fileExplorer.display.showHidden"),
				exclude: t("fileExplorer.display.exclude"),
				excludeHint: t("fileExplorer.display.excludeHint"),
				iconTheme: t("fileExplorer.display.iconTheme"),
				save: t("fileExplorer.display.apply"),
				reset: t("fileExplorer.display.reset"),
			}}
			onShowHiddenChange={(showHidden) => save({ ...preferences, showHidden })}
			onExcludeChange={setExclude}
			onSaveExclude={() => {
				const patterns = exclude
					.split("\n")
					.map((line) => line.trim())
					.filter(Boolean);
				if (patterns.length > 100 || patterns.some((pattern) => pattern.length > 1024)) {
					setError(t("fileExplorer.display.invalidPatterns"));
					return;
				}
				save({ ...preferences, exclude: patterns });
			}}
			onIconThemeChange={(iconTheme) => save({ ...preferences, iconTheme })}
			onReset={() => save({ ...DEFAULT_FILE_EXPLORER_PREFERENCES })}
		/>
	);
}
