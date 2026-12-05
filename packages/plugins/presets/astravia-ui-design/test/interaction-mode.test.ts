/**
 * 交互模式的纯逻辑：设备外壳尺寸、页面适配缩放、导航状态机之外的判定。
 *
 * 这些是「面板多宽→用什么档位」「外壳多大→画面缩多少」这类可以离线断言的部分，
 * 出错的现场都是视觉的（手机被拉成两倍、表圈厚得离谱），靠截图很难定位到具体一个数。
 */
import { describe, expect, it } from "vitest";
import {
	BARE_EDGES,
	chromeKindOf,
	contentFit,
	isTouchChrome,
	matchPhonePreset,
	resolvePhoneDevice,
	shellKindOfPreset,
	shellOuterSize,
	SHELLS,
} from "../src/interaction/device-shell";
import { fitScale, toolbarLevel, ICONS_BELOW, HIDE_ROUTE_BELOW } from "../src/interaction/stage";
import { modeOfCategory, resolveChoice } from "../src/interaction/device-choice";
import { effectiveInteractionMode, inferInteractionModeFromSize } from "../src/astravia-design/interaction-mode";

describe("设备外壳的几何", () => {
	it("机身 = 视口 + 两侧/上下机身厚度", () => {
		const outer = shellOuterSize("island", { width: 393, height: 852 });
		expect(outer).toEqual({ width: 393 + SHELLS.island.padding.x * 2, height: 852 + SHELLS.island.padding.y * 2 });
	});

	it("手表机身固定：不随视口长大，页面等比缩进屏幕", () => {
		const outer = shellOuterSize("watch", { width: 200, height: 240 });
		expect(outer).toEqual(SHELLS.watch.fixed?.outer);
		// 手表预设比表面小：页面会等比放大填满屏幕（放大是故意的，不然表圈里一片黑边）。
		const fit = contentFit("watch", { width: 200, height: 240 });
		expect(fit?.scale).toBeGreaterThan(0);
	});

	it("手机不缩放页面：视口就是屏幕", () => {
		expect(contentFit("island", { width: 393, height: 852 })).toBeNull();
	});

	it("只有触摸设备把鼠标当手指", () => {
		expect(isTouchChrome("phone")).toBe(true);
		expect(isTouchChrome("ipad")).toBe(true);
		expect(isTouchChrome("watch")).toBe(true);
		expect(isTouchChrome("desktop")).toBe(false);
		expect(isTouchChrome("paper")).toBe(false);
	});

	it("有圆角的预设配灵动岛，没圆角的配 Home 键", () => {
		expect(shellKindOfPreset({ id: "x", name: "X", width: 393, height: 852, radius: 55 })).toBe("island");
		expect(shellKindOfPreset({ id: "x", name: "X", width: 375, height: 667 })).toBe("home");
	});

	it("尺寸对上手机预设时认出它，对不上返回 null", () => {
		const preset = matchPhonePreset({ width: 393, height: 852 });
		expect(preset?.id).toBe("iphone-17");
		expect(matchPhonePreset({ width: 1000, height: 1000 })).toBeNull();
	});

	it("稿子没有设备信息时用默认机型，不套稿件尺寸", () => {
		const device = resolvePhoneDevice({ selectedId: null, home: { width: 1000, height: 700 } });
		expect(device.viewport).toEqual({ width: 402, height: 874 });
	});

	it("选了机型就用它，哪怕稿件尺寸完全不同", () => {
		const device = resolvePhoneDevice({ selectedId: "iphone-13-mini", home: { width: 393, height: 852 } });
		expect(device.viewport).toEqual({ width: 375, height: 812 });
	});

	it("外观类别：桌面模式给桌面边框，移动端给手机外壳", () => {
		expect(chromeKindOf({ choice: null, mode: "mobile", homeCategory: null })).toBe("phone");
		expect(chromeKindOf({ choice: null, mode: "desktop", homeCategory: null })).toBe("desktop");
		expect(BARE_EDGES.desktop.width).toBeGreaterThan(BARE_EDGES.paper.width);
	});
});

describe("舞台缩放与工具栏档位", () => {
	it("只缩小不放大：面板再宽也不把设计稿拉开", () => {
		expect(fitScale({ width: 1200, height: 900 }, { width: 393, height: 852 })).toBe(1);
	});

	it("装不下时等比缩到放得下，且四周留边", () => {
		const scale = fitScale({ width: 400, height: 400 }, { width: 393, height: 852 });
		expect(scale).toBeLessThan(1);
		// 缩放后高度 + 两侧留白不超过容器
		expect(852 * scale + 24 * 2).toBeLessThanOrEqual(400 + 0.5);
	});

	it("宽度没量到时按最宽处理，首帧不会闪一下收起", () => {
		expect(toolbarLevel(0)).toEqual({ iconOnly: false, hideRoute: false });
	});

	it("越窄收得越多：先收按钮文字，再收整组路由", () => {
		expect(toolbarLevel(ICONS_BELOW - 1)).toEqual({ iconOnly: true, hideRoute: false });
		expect(toolbarLevel(HIDE_ROUTE_BELOW - 1)).toEqual({ iconOnly: true, hideRoute: true });
	});
});

describe("设备类别与预设", () => {
	it("预设分类决定设备类型", () => {
		expect(modeOfCategory("phone")).toBe("mobile");
		expect(modeOfCategory("desktop")).toBe("desktop");
		expect(modeOfCategory("watch")).toBe("other");
	});

	it("选中的预设解析出尺寸与圆角；预设表里没有的 id 当没选", () => {
		const choice = resolveChoice({ id: "iphone-17-pro", orientation: "portrait" });
		expect(choice?.size).toEqual({ width: 402, height: 874 });
		expect(choice?.mode).toBe("mobile");
		expect(resolveChoice({ id: "ghost", orientation: "portrait" })).toBeNull();
	});

	it("尺寸对得上手机预设 → 移动端；宽屏 → 桌面；其余 → 其他", () => {
		expect(inferInteractionModeFromSize({ width: 393, height: 852 })).toBe("mobile");
		expect(inferInteractionModeFromSize({ width: 1440, height: 900 })).toBe("desktop");
		expect(inferInteractionModeFromSize({ width: 700, height: 700 })).toBe("other");
	});

	it("manifest 存了类别就用它，没存才按首页尺寸推", () => {
		expect(effectiveInteractionMode({ interactionMode: "desktop" }, { width: 393, height: 852 })).toBe("desktop");
		expect(effectiveInteractionMode({}, { width: 393, height: 852 })).toBe("mobile");
		expect(effectiveInteractionMode({}, null)).toBe("desktop");
	});
});
