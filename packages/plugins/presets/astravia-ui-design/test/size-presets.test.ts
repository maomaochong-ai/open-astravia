import { describe, expect, it } from "vitest";
import { findPreset, presetPixels, searchSizePresets, SIZE_CATEGORIES } from "../src/astravia-design/size-presets";

describe("设备尺寸预设", () => {
	it("按设备名查到真实逻辑分辨率，iPhone 17 不是物理像素", () => {
		expect(presetPixels("iphone-17")).toEqual({ width: 393, height: 852 });
		expect(presetPixels("ipad-pro-13")).toEqual({ width: 1032, height: 1376 });
		expect(presetPixels("a4")).toEqual({ width: 794, height: 1123 });
	});

	it("名称整体相等的排在前面", () => {
		const [first] = searchSizePresets("iPhone 17");
		expect(first?.id).toBe("iphone-17");
		expect(searchSizePresets("iPhone 17").length).toBeGreaterThan(1);
	});

	it("关键词按子串匹配，尺寸数字也能查", () => {
		expect(searchSizePresets("46mm").map((entry) => entry.id)).toContain("watch-46");
	});

	it("中文分类词收窄到对应分类", () => {
		const tablets = searchSizePresets("平板");
		expect(tablets.length).toBeGreaterThan(0);
		expect(tablets.every((entry) => entry.category === "ipad")).toBe(true);
	});

	it("iPad 给出横屏尺寸，圆角不变", () => {
		const [ipad] = searchSizePresets("iPad Pro 13", "ipad");
		expect(ipad?.landscape).toEqual({ width: 1376, height: 1032 });
		expect(ipad?.radius).toBe(18);
	});

	it("Apple Watch 的圆角标为估算值", () => {
		expect(searchSizePresets("watch 46")[0]?.radiusEstimated).toBe(true);
	});

	it("未知预设与未知分类都给出可判定的结果", () => {
		expect(findPreset("no-such-device")).toBeNull();
		expect(() => presetPixels("no-such-device")).toThrow();
		expect(searchSizePresets("不存在的设备")).toEqual([]);
	});

	it("每个分类的预设 id 唯一，且尺寸为正", () => {
		const ids = new Set<string>();
		for (const category of SIZE_CATEGORIES) {
			for (const preset of category.presets) {
				expect(ids.has(preset.id)).toBe(false);
				ids.add(preset.id);
				expect(preset.width).toBeGreaterThan(0);
				expect(preset.height).toBeGreaterThan(0);
			}
		}
	});
});
