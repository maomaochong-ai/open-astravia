import { describe, expect, it } from "vitest";
import {
	APP_ICON_GROUPS,
	APP_ICON_IDS,
	appIconAssetDir,
	appIconFileSuffix,
	appIconGroupId,
	appIconIcoFile,
	isAppIconId,
	normalizeAppIconId,
} from "./app-icon";

describe("appIconFileSuffix", () => {
	it("picks the framing that matches each platform's icon grid", () => {
		// Dock、任务栏与窗口图标都不加遮罩：macOS 用贴 Apple 网格的 -mac，其余平台用自带圆角的 -round。
		expect(appIconFileSuffix("coding", "win32")).toBe("-round");
		expect(appIconFileSuffix("coding", "darwin")).toBe("-mac");
		expect(appIconFileSuffix("coding", "linux")).toBe("-round");
		expect(appIconFileSuffix("coding", "freebsd")).toBe("-round");
	});

	it("uses the same pair for classic icons", () => {
		expect(appIconFileSuffix("dark", "darwin")).toBe("-mac");
		expect(appIconFileSuffix("dark", "win32")).toBe("-round");
		expect(appIconFileSuffix("binary", "linux")).toBe("-round");
		// 出厂图标（monogram-m）不再走单独口径。
		expect(appIconFileSuffix("monogram-m", "darwin")).toBe("-mac");
		expect(appIconFileSuffix("monogram-m", "win32")).toBe("-round");
	});
});

describe("normalizeAppIconId", () => {
	it("keeps known ids and falls back to the factory icon", () => {
		expect(normalizeAppIconId("coding")).toBe("coding");
		expect(normalizeAppIconId("dark")).toBe("dark");
		expect(normalizeAppIconId("nope")).toBe("monogram-m");
		expect(normalizeAppIconId(undefined)).toBe("monogram-m");
		// 旧配置里的 default（蓝底眼镜水滴）已退场，回落到同一张出厂图标。
		expect(normalizeAppIconId("default")).toBe("monogram-m");
		expect(isAppIconId("sleep")).toBe(true);
		expect(isAppIconId("cook")).toBe(true);
	});

	it("lists the factory icon first so existing configs stay valid", () => {
		expect(APP_ICON_IDS[0]).toBe("monogram-m");
		expect(APP_ICON_IDS).toHaveLength(25);
	});

	it("splits the three groups without overlap, factory icon first in classic", () => {
		const grouped = APP_ICON_GROUPS.flatMap((group) => group.icons);
		expect(new Set(grouped).size).toBe(grouped.length);
		expect([...grouped].sort()).toEqual([...APP_ICON_IDS].sort());
		expect(APP_ICON_GROUPS.map((group) => group.id)).toEqual(["classic", "animals", "pixel"]);
		// 经典组第一枚是 M（出厂图标），第二枚是它的 A。
		expect(APP_ICON_GROUPS[0]?.icons[0]).toBe("monogram-m");
		expect(APP_ICON_GROUPS[0]?.icons[1]).toBe("monogram-a");
		expect(appIconGroupId("binary")).toBe("classic");
		expect(appIconGroupId("monogram-a")).toBe("classic");
		expect(appIconGroupId("router")).toBe("animals");
		expect(appIconGroupId("design")).toBe("pixel");
		// 一个设置页分组一个目录：png 源图与 .ico 产物同组。
		expect(appIconAssetDir("binary")).toBe("icons/classic");
		expect(appIconAssetDir("router")).toBe("icons/animals");
		expect(appIconAssetDir("design")).toBe("icons/pixel");
		expect(appIconIcoFile("router")).toBe("icons/animals/router.ico");
	});
});
