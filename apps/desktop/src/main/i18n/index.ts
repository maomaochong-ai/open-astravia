// 主进程 i18next 实例：用于原生菜单（tray / pet 右键）、系统通知、自动化通知与 webhook 文案。
// 只打包主进程实际使用的 namespace/子键，避免把全部渲染进程翻译表（~628 KB）打进主进程冷启动 bundle。
// 语言偏好真相源是 ~/.astravia/desktop-config.json 的 language 字段（见相关设计记录），
// 取值 system | zh | en；initAppLanguage() 在 app.whenReady 内、建任何菜单之前同步调用。

import { app } from "electron";
import i18next from "i18next";
import {
	type AppLanguage,
	DEFAULT_LANGUAGE,
	DEFAULT_LANGUAGE_PREFERENCE,
	FALLBACK_LANGUAGE,
	isLanguagePreference,
	type LanguagePreference,
	type LanguageState,
	resolveAppLanguage,
} from "../../shared/i18n/config.js";
import {
	notify as enAutomationNotify,
	precheck as enAutomationPrecheck,
	suspended as enAutomationSuspended,
} from "../../shared/i18n/locales/en/automation.json";
import { manageApproval as enCommonManageApproval } from "../../shared/i18n/locales/en/common.json";
import enMain from "../../shared/i18n/locales/en/main.json";
import { settings as enPetSettings } from "../../shared/i18n/locales/en/pet.json";
import { whTestText as enWhTestText, whTestTitle as enWhTestTitle } from "../../shared/i18n/locales/en/settings.json";
import enSkills from "../../shared/i18n/locales/en/skills.json";
import {
	notify as zhAutomationNotify,
	precheck as zhAutomationPrecheck,
	suspended as zhAutomationSuspended,
} from "../../shared/i18n/locales/zh/automation.json";
import { manageApproval as zhCommonManageApproval } from "../../shared/i18n/locales/zh/common.json";
import zhMain from "../../shared/i18n/locales/zh/main.json";
import { settings as zhPetSettings } from "../../shared/i18n/locales/zh/pet.json";
import { whTestText as zhWhTestText, whTestTitle as zhWhTestTitle } from "../../shared/i18n/locales/zh/settings.json";
import zhSkills from "../../shared/i18n/locales/zh/skills.json";
import { readConfigSync } from "../config/desktop-config-store.js";

const MAIN_NAMESPACES = ["main", "automation", "skills", "common", "settings", "pet"] as const;

const mainResources = {
	zh: {
		main: zhMain,
		automation: {
			notify: zhAutomationNotify,
			precheck: zhAutomationPrecheck,
			suspended: zhAutomationSuspended,
		},
		skills: zhSkills,
		common: {
			manageApproval: {
				webhook: zhCommonManageApproval.webhook,
			},
		},
		settings: {
			whTestTitle: zhWhTestTitle,
			whTestText: zhWhTestText,
		},
		pet: { settings: { actions: { items: zhPetSettings.actions.items } } },
	},
	en: {
		main: enMain,
		automation: {
			notify: enAutomationNotify,
			precheck: enAutomationPrecheck,
			suspended: enAutomationSuspended,
		},
		skills: enSkills,
		common: {
			manageApproval: {
				webhook: enCommonManageApproval.webhook,
			},
		},
		settings: {
			whTestTitle: enWhTestTitle,
			whTestText: enWhTestText,
		},
		pet: { settings: { actions: { items: enPetSettings.actions.items } } },
	},
} as const;

const mainI18n = i18next.createInstance();
let currentPreference: LanguagePreference = DEFAULT_LANGUAGE_PREFERENCE;
let currentLanguage: AppLanguage = DEFAULT_LANGUAGE;

/** 读 OS 系统 locale（优先 getSystemLocale，回退 getLocale）。 */
export function readSystemLocale(): string {
	try {
		const system = typeof app.getSystemLocale === "function" ? app.getSystemLocale() : "";
		if (system) return system;
	} catch {
		// ignore
	}
	try {
		return app.getLocale() || "";
	} catch {
		return "";
	}
}

function readStoredPreference(): LanguagePreference {
	const stored = readConfigSync().language;
	return isLanguagePreference(stored) ? stored : DEFAULT_LANGUAGE_PREFERENCE;
}

/**
 * 同步初始化主进程语言：
 * - desktop-config.language = system | 缺省 → 跟随系统 locale
 * - zh / en → 固定语言
 */
export function initAppLanguage(): void {
	currentPreference = readStoredPreference();
	currentLanguage = resolveAppLanguage(currentPreference, readSystemLocale());
	// initAsync:false 强制同步初始化（i18next 默认把资源装载推到 setTimeout，
	// 那样 init 返回后 isInitialized 仍为 false、t() 暂吐 key）。资源已静态内联，
	// 同步装载无 IO 成本，保证 init 返回即可用——后续 mainT() 立刻拿到译文。
	void mainI18n.init({
		resources: mainResources,
		lng: currentLanguage,
		fallbackLng: FALLBACK_LANGUAGE,
		ns: MAIN_NAMESPACES,
		defaultNS: "main",
		initAsync: false,
		interpolation: { escapeValue: false },
	});
}

export function getLanguagePreference(): LanguagePreference {
	return currentPreference;
}

export function getAppLanguage(): AppLanguage {
	return currentLanguage;
}

export function getLanguageState(): LanguageState {
	return { preference: currentPreference, language: currentLanguage };
}

/**
 * 应用语言偏好：更新 preference + 解析后的 AppLanguage，并切换 main i18n。
 * 持久化与广播由 ipc/i18n.ts 负责。
 */
export function applyLanguagePreference(preference: LanguagePreference): LanguageState {
	const previousLanguage = currentLanguage;
	currentPreference = preference;
	currentLanguage = resolveAppLanguage(preference, readSystemLocale());
	void mainI18n.changeLanguage(currentLanguage);
	if (currentLanguage !== previousLanguage) notifyAppLanguageChanged(currentLanguage);
	return getLanguageState();
}

const languageListeners = new Set<(language: AppLanguage) => void>();

/** 界面语言（解析后的 AppLanguage）变化时回调。主进程里按语言落盘的派生数据据此重算。 */
export function onAppLanguageChanged(listener: (language: AppLanguage) => void): () => void {
	languageListeners.add(listener);
	return () => languageListeners.delete(listener);
}

function notifyAppLanguageChanged(language: AppLanguage): void {
	for (const listener of [...languageListeners]) {
		try {
			listener(language);
		} catch {
			// 一个订阅者出错不该拦住切语言本身和其余订阅者。
		}
	}
}

/**
 * 主进程取文案。key 默认走 main ns（如 "tray.showWindow"），可 "common:..." 跨 ns。
 * 全局类型增强（CustomTypeOptions）把 t 收紧到 renderer 的字面量 key，主进程是动态取值，
 * 故在此用一处函数型断言放开——不引入 any，仅放宽签名。
 */
export function mainT(key: string, options?: Record<string, unknown>): string {
	// 必须在调用时取 mainI18n.t：init() 会重新绑定 .t，模块加载期捕获会拿到 init 前的桩。
	const t = mainI18n.t as unknown as (key: string, options?: Record<string, unknown>) => string;
	return t(key, options) || key;
}
