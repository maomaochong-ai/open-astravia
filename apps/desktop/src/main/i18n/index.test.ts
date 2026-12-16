import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
	app: {
		getSystemLocale: () => "zh-CN",
		getLocale: () => "zh-CN",
	},
}));

vi.mock("../config/desktop-config-store.js", () => ({
	readConfigSync: () => ({ language: "zh" }),
}));

import { applyLanguagePreference, initAppLanguage, mainT, onAppLanguageChanged } from "./index.js";

describe("main i18n minimal resource bundle", () => {
	it("resolves all namespaces used by main process synchronously in zh and en", () => {
		initAppLanguage();
		expect(mainT("tray.showWindow")).not.toBe("tray.showWindow");
		expect(mainT("automation:notify.noEndpoint")).not.toBe("notify.noEndpoint");
		expect(mainT("automation:notify.claw.send_failed", { detail: "boom" })).toContain("boom");
		expect(mainT("common:manageApproval.webhook.botSuffix")).not.toBe("manageApproval.webhook.botSuffix");
		expect(mainT("settings:whTestTitle")).not.toBe("whTestTitle");
		expect(mainT("settings:whTestText", { time: "12:00" })).toContain("12:00");

		applyLanguagePreference("en");
		expect(mainT("tray.showWindow")).toBe("Show Window");
		expect(mainT("common:manageApproval.webhook.botSuffix")).not.toBe("manageApproval.webhook.botSuffix");
		expect(mainT("settings:whTestTitle")).not.toBe("whTestTitle");
	});

	it("notifies language listeners only when the resolved language actually changes", () => {
		initAppLanguage();
		const notified: string[] = [];
		const unsubscribe = onAppLanguageChanged((language) => notified.push(language));
		try {
			applyLanguagePreference("zh");
			expect(notified).toEqual([]);
			applyLanguagePreference("en");
			expect(notified).toEqual(["en"]);
			applyLanguagePreference("en");
			expect(notified).toEqual(["en"]);
		} finally {
			unsubscribe();
		}
	});
});
