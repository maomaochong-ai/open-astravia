// Renderer i18next 实例。按需动态加载单语 catalog（locales-zh / locales-en），
// 避免冷启动把双语翻译表（~596 KB）全部打进初始共享 chunk。
// 初值来自主进程同步暴露的 window.astravia.i18n.initialState（preference + language）。

import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import {
	type AppLanguage,
	DEFAULT_LANGUAGE,
	FALLBACK_LANGUAGE,
	isSupportedLanguage,
	NAMESPACES,
	type Namespace,
} from "@/shared/i18n/config";

type LocaleBundle = Readonly<Record<Namespace, Record<string, unknown>>>;

const loadedBundles: Partial<Record<AppLanguage, LocaleBundle>> = {};
const pendingBundleLoads = new Map<AppLanguage, Promise<LocaleBundle>>();

export function readInitialLanguage(): AppLanguage {
	if (typeof window !== "undefined") {
		const state = window.astravia?.i18n?.initialState;
		if (state && isSupportedLanguage(state.language)) return state.language;
		const fromMain = window.astravia?.i18n?.initialLanguage;
		if (fromMain && isSupportedLanguage(fromMain)) return fromMain;
	}
	// 极端兜底：preload 尚未就绪时默认英文（正常路径不会走到）。
	return DEFAULT_LANGUAGE;
}

function registerBundleOnI18n(language: AppLanguage, bundle: LocaleBundle): void {
	if (!i18n.isInitialized) return;
	for (const ns of NAMESPACES) {
		i18n.addResourceBundle(language, ns, bundle[ns], true, true);
	}
}

export function isLocaleBundleLoaded(language: AppLanguage): boolean {
	return loadedBundles[language] !== undefined;
}

export function loadLocaleBundle(language: AppLanguage): Promise<LocaleBundle> {
	const cached = loadedBundles[language];
	if (cached) {
		registerBundleOnI18n(language, cached);
		return Promise.resolve(cached);
	}
	const pending = pendingBundleLoads.get(language);
	if (pending) return pending;

	const loadPromise = (
		language === "zh"
			? import("@/shared/i18n/locales-zh").then((module) => module.zhResources as LocaleBundle)
			: import("@/shared/i18n/locales-en").then((module) => module.enResources as LocaleBundle)
	).then(
		(bundle) => {
			loadedBundles[language] = bundle;
			pendingBundleLoads.delete(language);
			registerBundleOnI18n(language, bundle);
			return bundle;
		},
		(error: unknown) => {
			pendingBundleLoads.delete(language);
			throw error;
		},
	);

	pendingBundleLoads.set(language, loadPromise);
	return loadPromise;
}

const rawChangeLanguage = i18n.changeLanguage.bind(i18n);
let initializing = false;
i18n.changeLanguage = ((lng, callback) => {
	if (!initializing && isSupportedLanguage(lng) && !loadedBundles[lng]) {
		return loadLocaleBundle(lng).then(() => rawChangeLanguage(lng, callback));
	}
	return rawChangeLanguage(lng, callback);
}) as typeof i18n.changeLanguage;

let subscribed = false;
let fallbackScheduled = false;

function scheduleFallbackBundlePreload(activeLanguage: AppLanguage): void {
	if (fallbackScheduled || activeLanguage === FALLBACK_LANGUAGE || loadedBundles[FALLBACK_LANGUAGE]) return;
	fallbackScheduled = true;
	const loadFallback = (): void => {
		void loadLocaleBundle(FALLBACK_LANGUAGE);
	};
	if (typeof requestIdleCallback === "function") {
		requestIdleCallback(loadFallback, { timeout: 2000 });
	} else {
		setTimeout(loadFallback, 1000);
	}
}

/** 预加载当前激活语言并完成同步 init；首屏只拉取当前语言单包，避免阻塞冷启动。 */
export async function ensureI18nReady(): Promise<void> {
	const lng = readInitialLanguage();
	await loadLocaleBundle(lng);
	initI18n();
	scheduleFallbackBundlePreload(lng);
}

/** 在 React 挂载前调用（幂等）。若目标语言尚未载入，会触发异步按需加载并在就绪后补注册。 */
export function initI18n(): void {
	const lng = readInitialLanguage();
	if (!i18n.isInitialized) {
		const initialResources: Partial<Record<AppLanguage, LocaleBundle>> = {};
		for (const lang of Object.keys(loadedBundles) as AppLanguage[]) {
			const bundle = loadedBundles[lang];
			if (bundle) initialResources[lang] = bundle;
		}
		// 当前语言包尚未载入时先放空占位，避免其它已载入语言包（如测试预载的英文）
		// 让 i18next 在首次 init 时把语言回退到 fallback。
		if (!initialResources[lng]) {
			const emptyNamespaces: Record<string, Record<string, unknown>> = {};
			for (const ns of NAMESPACES) emptyNamespaces[ns] = {};
			initialResources[lng] = emptyNamespaces as LocaleBundle;
		}
		// initAsync:false 强制同步初始化；已预载的当前语言包直接注入，首帧不闪。
		// bindI18nStore:"added" 保证按需补载的语言包写入后订阅组件自动刷新。
		// i18n.init 内部会调用 this.changeLanguage；临时直通，避免被懒加载包装推迟到异步任务。
		initializing = true;
		try {
			void i18n.use(initReactI18next).init({
				resources: initialResources,
				lng,
				fallbackLng: FALLBACK_LANGUAGE,
				ns: NAMESPACES,
				defaultNS: "common",
				initAsync: false,
				interpolation: { escapeValue: false },
				returnNull: false,
				react: { useSuspense: false, bindI18nStore: "added" },
			});
		} finally {
			initializing = false;
		}
		if (typeof document !== "undefined") {
			document.documentElement.lang = lng;
		}
	}

	if (!loadedBundles[lng]) {
		void loadLocaleBundle(lng);
	}

	// 订阅主进程语言广播（含本窗口自身 setLanguage 的回环，changeLanguage 幂等）。
	if (!subscribed && typeof window !== "undefined" && window.astravia?.i18n) {
		subscribed = true;
		window.astravia.i18n.onLanguageChanged((state) => {
			void i18n.changeLanguage(state.language).then(() => {
				if (typeof document !== "undefined") {
					document.documentElement.lang = state.language;
				}
			});
		});
	}
}

// 测试环境在模块加载期预先触发双语加载，兼顾同步调用 initI18n() 的既有测试；
// 生产构建由 Vite 常量折叠为 false 并彻底裁掉。
if (import.meta.env.VITEST) {
	void loadLocaleBundle("zh");
	void loadLocaleBundle("en");
}

export { i18n };
