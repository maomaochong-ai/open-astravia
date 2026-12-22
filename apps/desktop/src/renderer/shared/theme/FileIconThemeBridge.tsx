import { fileExplorerPreferencesAtom } from "@shared/store/atoms";
import { FileIconThemeProvider } from "@astravia-org/theme-ui/shared";
import { useAtomValue } from "jotai";
import type { ReactNode } from "react";

/** Feeds the file explorer icon theme preference into every theme-ui file icon. */
export function FileIconThemeBridge({ children }: { children: ReactNode }): JSX.Element {
	const iconTheme = useAtomValue(fileExplorerPreferencesAtom).iconTheme;
	return <FileIconThemeProvider themeId={iconTheme}>{children}</FileIconThemeProvider>;
}
