import { createContext, type JSX, type ReactNode, useContext } from "react";
import { DEFAULT_FILE_ICON_THEME } from "./fileIcons";

const FileIconThemeContext = createContext<string>(DEFAULT_FILE_ICON_THEME);

export interface FileIconThemeProviderProps {
	/** Built-in preset id or a plugin theme id; unknown ids fall back to the default icons. */
	themeId: string;
	children: ReactNode;
}

/** Makes the chosen file icon theme available to every file icon rendered in the app. */
export function FileIconThemeProvider({ themeId, children }: FileIconThemeProviderProps): JSX.Element {
	return <FileIconThemeContext.Provider value={themeId}>{children}</FileIconThemeContext.Provider>;
}

export function useFileIconThemeId(): string {
	return useContext(FileIconThemeContext);
}
