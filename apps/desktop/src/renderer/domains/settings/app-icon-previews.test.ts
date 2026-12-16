/**
 * 出厂图标只有一处事实源：设置页预览、Magpie 接入说明、用量小票、导出的 HTML 与引导窗
 * 都取这里。旧的 `./icon.png` 与旧品牌 `app-icons/default.png` 都已经不存在。
 */

import { describe, expect, it } from "vitest";
import { APP_ICON_DEFAULT } from "@/shared/app-icon";
import { APP_ICON_DEFAULT_DATA_URL, APP_ICON_DEFAULT_PREVIEW, APP_ICON_PREVIEWS } from "./app-icon-previews";

describe("default app icon assets", () => {
	it("resolves to the factory monogram-m preview, not the retired default.png", () => {
		expect(APP_ICON_DEFAULT).toBe("monogram-m");
		expect(APP_ICON_DEFAULT_PREVIEW).toBe(APP_ICON_PREVIEWS["monogram-m"]);
		expect(APP_ICON_DEFAULT_PREVIEW).toContain("monogram-m");
		expect(APP_ICON_DEFAULT_PREVIEW).not.toContain("default.png");
	});

	it("exposes an inline data URL so saved posters and exported HTML keep the icon", () => {
		expect(APP_ICON_DEFAULT_DATA_URL.startsWith("data:image/png;base64,")).toBe(true);
	});
});
