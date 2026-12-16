import type { PluginOfficialApi } from "@astravia-org/plugin-sdk";
import { i18n } from "@shared/i18n";
import { getDefaultStore } from "jotai";
import { cursorStyleAtom, resolvedThemeAtom, themeModeAtom, themeNameAtom } from "../../../shared/store/ui-atoms";
import {
	applyTheme,
	MODE_STORAGE_KEY,
	type ResolvedMode,
	storeThemeId,
	THEME_STORAGE_KEY,
} from "../../../shared/theme/apply";
import { type CursorStyle, getStoredCursorStyle, setStoredCursorStyle } from "../../../shared/theme/cursor";
import { DEFAULT_THEME_ID, findTheme, listThemes, resolveThemeId, themeLabel } from "../../../shared/theme/themes";
import { pluginRendererCapabilityHost } from "./plugin-renderer-capability-host";

function currentLanguage(): "zh" | "en" {
	return i18n.language?.startsWith("en") ? "en" : "zh";
}

export function listOfficialThemeIds(): string[] {
	return listThemes().map((theme) => theme.id);
}

function getThemeSnapshot() {
	const storedMode = localStorage.getItem(MODE_STORAGE_KEY);
	const storedThemeId = localStorage.getItem(THEME_STORAGE_KEY);
	const root = document.documentElement;
	const resolvedMode = root.getAttribute("data-mode");
	return {
		mode: storedMode === "light" || storedMode === "dark" || storedMode === "auto" ? storedMode : "dark",
		themeId: resolveThemeId(storedThemeId && storedThemeId.length > 0 ? storedThemeId : DEFAULT_THEME_ID),
		resolved: resolvedMode === "light" || resolvedMode === "dark" ? resolvedMode : null,
		appliedThemeId: root.getAttribute("data-theme"),
		cursorStyle: getStoredCursorStyle(),
	};
}

async function resolveMode(mode: "light" | "dark" | "auto"): Promise<ResolvedMode> {
	if (mode === "auto") {
		try {
			const native = await window.astravia.theme.getNative();
			return native.shouldUseDarkColors ? "dark" : "light";
		} catch {
			return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
		}
	}
	return mode;
}

export async function getOfficialAppearanceHelp(): Promise<unknown> {
	const state = getThemeSnapshot();
	const native = await window.astravia.theme.getNative().catch(() => null);
	return {
		type: "help",
		description:
			"appearance.query is read-only: type=help returns this description and the theme catalog, type=get returns the current appearance. To change it, use appearance.theme (type=set / set-language).",
		state,
		themes: listThemes().map((theme) => ({ id: theme.id, label: themeLabel(theme, i18n.t) })),
		language: currentLanguage(),
		native,
		guidance:
			"Read-only: appearance.query help|get. Writes: appearance.theme type=set (mode/themeId/cursorStyle) or type=set-language.",
	};
}

export async function getOfficialAppearanceState(): Promise<unknown> {
	const state = getThemeSnapshot();
	const native = await window.astravia.theme.getNative().catch(() => null);
	return {
		...state,
		language: currentLanguage(),
		native,
		rendererAvailable: true,
		rendererSynced: true,
	};
}

export async function setOfficialAppearance(input: {
	mode?: "light" | "dark" | "auto";
	themeId?: string;
	cursorStyle?: CursorStyle;
}): Promise<unknown> {
	if (input.mode === undefined && input.themeId === undefined && input.cursorStyle === undefined) {
		throw new Error("Appearance set requires mode, themeId, or cursorStyle after approval.");
	}
	const requestedTheme = input.themeId === undefined ? undefined : findTheme(input.themeId);
	if (input.themeId !== undefined && !requestedTheme) {
		throw new Error(`Unknown color theme: ${input.themeId}`);
	}

	const store = getDefaultStore();
	if (input.cursorStyle !== undefined) {
		setStoredCursorStyle(input.cursorStyle);
		store.set(cursorStyleAtom, input.cursorStyle);
	}

	const nextThemeId =
		input.themeId !== undefined
			? resolveThemeId(input.themeId)
			: resolveThemeId(localStorage.getItem(THEME_STORAGE_KEY) ?? DEFAULT_THEME_ID);
	if (input.themeId !== undefined) {
		storeThemeId(nextThemeId);
		store.set(themeNameAtom, nextThemeId);
	}

	// 与设置页一致：没指定明暗时，只有一种明暗的主题会切到它能用的那一种。
	const onlyMode = requestedTheme?.onlyMode;
	const nextMode = input.mode ?? (onlyMode && onlyMode !== store.get(resolvedThemeAtom) ? onlyMode : undefined);
	if (nextMode !== undefined) {
		localStorage.setItem(MODE_STORAGE_KEY, nextMode);
		if (nextMode === "auto") {
			await window.astravia.theme.set("system").catch(() => {});
		} else {
			await window.astravia.theme.set(nextMode).catch(() => {});
		}
		const resolved = await resolveMode(nextMode);
		store.set(themeModeAtom, nextMode);
		store.set(resolvedThemeAtom, resolved);
		applyTheme(resolved, nextThemeId);
	} else if (input.themeId !== undefined) {
		const resolved = store.get(resolvedThemeAtom);
		applyTheme(resolved, nextThemeId);
	}

	const native = await window.astravia.theme.getNative().catch(() => null);
	return {
		type: "set",
		requested: input,
		state: getThemeSnapshot(),
		native,
		rendererAvailable: true,
		rendererSynced: true,
	};
}

export async function setOfficialLanguage(language: "zh" | "en"): Promise<unknown> {
	await window.astravia.i18n.setLanguage(language);
	return { type: "set-language", language };
}

export function createOfficialAppearanceApi(capabilitySessionId: string): PluginOfficialApi["appearance"] {
	return {
		help: () => pluginRendererCapabilityHost.invokeOfficial(capabilitySessionId, () => getOfficialAppearanceHelp()),
		get: () => pluginRendererCapabilityHost.invokeOfficial(capabilitySessionId, () => getOfficialAppearanceState()),
		set: (input) =>
			pluginRendererCapabilityHost.invokeOfficial(capabilitySessionId, () => setOfficialAppearance(input)),
		setLanguage: (language) =>
			pluginRendererCapabilityHost.invokeOfficial(capabilitySessionId, () => setOfficialLanguage(language)),
		listThemeIds: () =>
			pluginRendererCapabilityHost.invokeOfficial(capabilitySessionId, () => listOfficialThemeIds()),
	};
}
