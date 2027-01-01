import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
	BrowserWindow: { getAllWindows: () => [] },
	screen: {
		getCursorScreenPoint: () => {
			throw new Error("overlay must not read the real cursor");
		},
	},
}));

const { cursorMetaForAction } = await import("./cursor-overlay.js");

describe("desktop cursor overlay metadata", () => {
	it("labels click actions with the click feedback flag", () => {
		expect(cursorMetaForAction({ type: "click", point: { x: 100, y: 200 } })).toEqual({
			label: "点击",
			click: true,
		});
		expect(cursorMetaForAction({ type: "double", element: 2 })).toEqual({
			label: "双击",
			click: true,
		});
		expect(cursorMetaForAction({ type: "type", text: "hello" })).toEqual({ label: "输入" });
		expect(cursorMetaForAction({ type: "key", combo: "cmd+z" })).toEqual({ label: "按键 cmd+z" });
	});
});
