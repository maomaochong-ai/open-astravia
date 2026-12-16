// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LanguageState } from "@/shared/i18n/config";

describe("renderer i18n lazy locale loading", () => {
	beforeEach(async () => {
		vi.resetModules();
		vi.clearAllMocks();
		// i18next 是 externalized 依赖，resetModules 不会重建它的单例；每次测试给模块图注入新实例。
		vi.doMock("i18next", async (importOriginal) => {
			const actual = await importOriginal<typeof import("i18next")>();
			return { ...actual, default: actual.default.createInstance() };
		});
	});

	afterEach(() => {
		vi.doUnmock("i18next");
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("ensureI18nReady loads the active language bundle and translates immediately", async () => {
		let onChangedListener: ((state: LanguageState) => void) | undefined;
		vi.stubGlobal("astravia", {
			i18n: {
				initialState: { preference: "zh", language: "zh" },
				onLanguageChanged: (listener: (state: LanguageState) => void) => {
					onChangedListener = listener;
					return () => {};
				},
			},
		});

		const { ensureI18nReady, i18n, isLocaleBundleLoaded } = await import("./index");
		await ensureI18nReady();

		expect(isLocaleBundleLoaded("zh")).toBe(true);
		expect(i18n.language).toBe("zh");
		expect(i18n.t("abilities:status.builtin")).toBe("内建");
		expect(document.documentElement.lang).toBe("zh");

		// Switching language dynamically loads English and updates document lang.
		onChangedListener?.({ preference: "en", language: "en" });
		await vi.waitFor(() => {
			expect(i18n.language).toBe("en");
			expect(document.documentElement.lang).toBe("en");
		});
		expect(isLocaleBundleLoaded("en")).toBe(true);
		expect(i18n.t("abilities:status.builtin")).toBe("Built-in");
	});

	it("initI18n initializes synchronously and registers bundles loaded afterwards", async () => {
		vi.stubGlobal("astravia", {
			i18n: {
				initialState: { preference: "zh", language: "zh" },
				onLanguageChanged: () => () => {},
			},
		});

		const { i18n, initI18n } = await import("./index");
		initI18n();

		expect(i18n.isInitialized).toBe(true);
		expect(i18n.language).toBe("zh");

		await i18n.changeLanguage("zh");
		expect(i18n.t("abilities:status.builtin")).toBe("内建");
	});

	it("changeLanguage loads an unloaded target language before resolving", async () => {
		vi.stubGlobal("astravia", {
			i18n: {
				initialState: { preference: "zh", language: "zh" },
				onLanguageChanged: () => () => {},
			},
		});

		const { ensureI18nReady, i18n } = await import("./index");
		await ensureI18nReady();
		await i18n.changeLanguage("en");

		expect(i18n.t("abilities:status.builtin")).toBe("Built-in");
	});
});
