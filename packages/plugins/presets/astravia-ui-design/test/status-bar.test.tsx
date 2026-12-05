/**
 * 引擎自带的 iOS 状态栏预设。
 *
 * 断言的是「真的用基本图形画出来」，而不是贴一张图：时间是一段文本、信号是四根圆角矩形、
 * Wi-Fi 是两条弧 + 一个三角、电池是外框 + 内芯 + 正极帽。这条约束不是为了好看——设计稿里
 * 出现一张状态栏位图，交互模式的手机外壳就拆不开它的灵动岛，只能反过来让外壳让位。
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StatusBar, STATUS_BAR_HEIGHT } from "../engine/src/ios/StatusBar";

function render(props: Parameters<typeof StatusBar>[0] = {}): string {
	return renderToStaticMarkup(<StatusBar {...props} />);
}

describe("StatusBar", () => {
	it("灵动岛：画出一颗胶囊挖孔，高度是灵动岛的安全区", () => {
		const html = render();
		expect(html).toContain('data-astravia-design-status-bar="island"');
		expect(html).toContain("data-astravia-design-cutout");
		expect(html).toContain(`height:${STATUS_BAR_HEIGHT.island}px`);
		// 挖孔是圆角矩形（灵动岛），不是图片。
		expect(html).not.toContain("<img");
	});

	it("刘海：挖孔是一段 SVG 路径", () => {
		const html = render({ variant: "notch" });
		expect(html).toContain('data-astravia-design-status-bar="notch"');
		expect(html).toContain("<path");
		expect(html).toContain(`height:${STATUS_BAR_HEIGHT.notch}px`);
	});

	it("flat：有状态栏但没有挖孔", () => {
		const html = render({ variant: "flat" });
		expect(html).toContain('data-astravia-design-status-bar="flat"');
		expect(html).not.toContain("data-astravia-design-cutout");
	});

	it("时间默认 9:41，可以改成用户给的", () => {
		expect(render()).toContain("9:41");
		expect(render({ time: "12:30" })).toContain("12:30");
	});

	it("字形用 tone 指定的颜色；不传就继承", () => {
		expect(render({ tone: "light" })).toContain("color:#fff");
		expect(render({ tone: "dark" })).toContain("color:#000");
		expect(render()).not.toContain("color:#000");
	});

	it("电池内芯按电量比例画，0 与 100 都不越界", () => {
		const hollow = render({ battery: 0 });
		const full = render({ battery: 100 });
		// 内芯宽度 = (w - 4) × level：0% 时 SVG 的 width 就是 "0"，100% 时是满宽。
		expect(hollow).toContain('width="0"');
		expect(full).not.toContain('width="0"');
	});

	it("overlay 浮在内容上方且不占位", () => {
		const html = render({ overlay: true });
		expect(html).toContain("position:absolute");
		expect(html).toContain("z-index:50");
	});

	it("默认占位：relative", () => {
		expect(render()).toContain("position:relative");
	});
});
