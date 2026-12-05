export interface DesktopSessionAssistancePreference {
	readonly modelKey: string;
	readonly reasoning?: string;
}

export interface DesktopSessionAssistancePreferences {
	readonly title?: DesktopSessionAssistancePreference;
	readonly promptPrediction?: DesktopSessionAssistancePreference;
}

/** 每组整体替换；省略不改，null 恢复跟随会话。 */
export interface DesktopSessionAssistancePatch {
	readonly title?: DesktopSessionAssistancePreference | null;
	readonly promptPrediction?: DesktopSessionAssistancePreference | null;
}
