import { describe, expect, it, vi } from "vitest";
import { type CanvasTabTarget, openCanvasTab } from "../src/canvas/open-canvas-tab";
import { CANVAS_TAB_ID } from "../src/tab-ids";

function fakeUi() {
	const openActivityTab = vi.fn();
	return { ui: { openActivityTab }, openActivityTab };
}

/**
 * 画布是「用户此刻要看它」的入口，所以走 `openActivityTab`。
 * 两个可选字段各管一件事：`cwd` 决定写到哪个项目的标签栏，`sessionId` 决定是否在用户眼前打开；
 * 少传前者会写到错误的项目，少传后者会让后台会话抢走用户眼前的画布。
 */
describe("openCanvasTab", () => {
	it("总是带上画布标签卡与拉满的宽度声明", () => {
		const { ui, openActivityTab } = fakeUi();
		openCanvasTab(ui);
		expect(openActivityTab).toHaveBeenCalledWith(CANVAS_TAB_ID, { width: "max" });
	});

	it("字符串参数当作 cwd", () => {
		const { ui, openActivityTab } = fakeUi();
		openCanvasTab(ui, "/w/p");
		expect(openActivityTab).toHaveBeenCalledWith(CANVAS_TAB_ID, { width: "max", cwd: "/w/p" });
	});

	it("带上会话时把 sessionId 一起交出去", () => {
		const { ui, openActivityTab } = fakeUi();
		openCanvasTab(ui, { cwd: "/w/p", sessionId: "s-1" });
		expect(openActivityTab).toHaveBeenCalledWith(CANVAS_TAB_ID, {
			width: "max",
			cwd: "/w/p",
			sessionId: "s-1",
		});
	});

	it("空 sessionId 不写成空串，保持「前台打开」语义", () => {
		const { ui, openActivityTab } = fakeUi();
		openCanvasTab(ui, { cwd: "/w/p", sessionId: "" });
		expect(openActivityTab).toHaveBeenCalledWith(CANVAS_TAB_ID, { width: "max", cwd: "/w/p" });
	});

	it("目标对象按类型只含 cwd 时也能用", () => {
		const { ui, openActivityTab } = fakeUi();
		const target: CanvasTabTarget = { cwd: "/w/only-cwd" };
		openCanvasTab(ui, target);
		expect(openActivityTab.mock.calls[0]?.[1]).toEqual({ width: "max", cwd: "/w/only-cwd" });
	});
});
