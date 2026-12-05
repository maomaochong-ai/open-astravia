import type {
	DesktopSessionAssistancePreference,
	DesktopSessionAssistancePreferences,
} from "../../shared/session-assistance-preferences.js";

function normalizePreference(value: unknown): DesktopSessionAssistancePreference | undefined {
	if (typeof value !== "object" || value === null || !("modelKey" in value) || typeof value.modelKey !== "string") {
		return undefined;
	}
	const modelKey = value.modelKey.trim();
	const slash = modelKey.indexOf("/");
	if (slash <= 0 || slash === modelKey.length - 1) return undefined;
	const reasoning = "reasoning" in value && typeof value.reasoning === "string" ? value.reasoning.trim() : "";
	return reasoning ? { modelKey, reasoning } : { modelKey };
}

export function mergeSessionAssistancePreferences(
	current: DesktopSessionAssistancePreferences | undefined,
	patch: unknown,
): DesktopSessionAssistancePreferences | undefined {
	if (typeof patch !== "object" || patch === null) return current;
	const title = "title" in patch ? patch.title : undefined;
	const promptPrediction = "promptPrediction" in patch ? patch.promptPrediction : undefined;
	const nextTitle = title === null ? undefined : (normalizePreference(title) ?? current?.title);
	const nextPrediction =
		promptPrediction === null ? undefined : (normalizePreference(promptPrediction) ?? current?.promptPrediction);
	if (!nextTitle && !nextPrediction) return undefined;
	return { ...(nextTitle && { title: nextTitle }), ...(nextPrediction && { promptPrediction: nextPrediction }) };
}
