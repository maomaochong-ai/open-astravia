import type { IpcRenderer } from "electron";
import {
	DEFAULT_LANGUAGE,
	DEFAULT_LANGUAGE_PREFERENCE,
	isLanguagePreference,
	isSupportedLanguage,
	type LanguageState,
} from "../../shared/i18n/config.js";
import type { DesktopApi } from "../api.js";
import { onIpcEvent } from "./helper.js";

const GET_INITIAL_CHANNEL = "astravia:i18n:get-initial-language";
const SET_LANGUAGE_CHANNEL = "astravia:i18n:set-language";
const LANGUAGE_CHANGED_CHANNEL = "astravia:i18n:language-changed";
const LANG_ARG_PREFIX = "--astravia-lang=";
const LANG_PREF_ARG_PREFIX = "--astravia-lang-pref=";

function readArgValue(argv: readonly string[], prefix: string): string | undefined {
	for (let i = argv.length - 1; i >= 0; i -= 1) {
		const arg = argv[i];
		if (arg?.startsWith(prefix)) return arg.slice(prefix.length);
	}
	return undefined;
}

function readInitialLanguageFromArgv(argv: readonly string[]): LanguageState | null {
	const rawLang = readArgValue(argv, LANG_ARG_PREFIX);
	if (!isSupportedLanguage(rawLang)) return null;
	const rawPref = readArgValue(argv, LANG_PREF_ARG_PREFIX);
	const preference = isLanguagePreference(rawPref) ? rawPref : rawLang;
	return { preference, language: rawLang };
}

function normalizeLanguageState(raw: unknown): LanguageState {
	if (raw && typeof raw === "object" && !Array.isArray(raw)) {
		const r = raw as Record<string, unknown>;
		const preference = isLanguagePreference(r.preference) ? r.preference : DEFAULT_LANGUAGE_PREFERENCE;
		const language = isSupportedLanguage(r.language)
			? r.language
			: preference === "system"
				? DEFAULT_LANGUAGE
				: preference;
		return { preference, language };
	}
	// 旧版 sendSync 曾返回纯语言字符串；防御性兼容。
	if (isSupportedLanguage(raw)) {
		return { preference: raw, language: raw };
	}
	if (isLanguagePreference(raw)) {
		return {
			preference: raw,
			language: raw === "system" ? DEFAULT_LANGUAGE : raw,
		};
	}
	return { preference: DEFAULT_LANGUAGE_PREFERENCE, language: DEFAULT_LANGUAGE };
}

export function createI18nApi(ipc: IpcRenderer, argv: readonly string[] = process.argv): Pick<DesktopApi, "i18n"> {
	// 优先从主进程注入的 additionalArguments 同步读取初始语言，避免冷启动期 sendSync 阻塞主进程；
	// 缺省或无效时（例如独立窗口或单测）再回退到 sendSync。
	const initialState = readInitialLanguageFromArgv(argv) ?? normalizeLanguageState(ipc.sendSync(GET_INITIAL_CHANNEL));
	return {
		i18n: {
			initialState,
			initialLanguage: initialState.language,
			initialLanguagePreference: initialState.preference,
			setLanguage: (preference: string) =>
				ipc.invoke(SET_LANGUAGE_CHANNEL, preference) as Promise<LanguageState | undefined>,
			onLanguageChanged: (handler) =>
				onIpcEvent(ipc, LANGUAGE_CHANGED_CHANNEL, (data: unknown) => {
					handler(normalizeLanguageState(data));
				}),
		},
	};
}
