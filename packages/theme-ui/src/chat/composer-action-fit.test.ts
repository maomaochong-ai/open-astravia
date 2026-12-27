import { describe, expect, it } from "vitest";
import { composerActionRowWidth, fitComposerActions } from "./composer-action-fit";

describe("fitComposerActions", () => {
	it("shows everything until measured, and everything that fits", () => {
		expect(fitComposerActions(5, null)).toBe(5);
		expect(fitComposerActions(3, composerActionRowWidth(3))).toBe(3);
	});

	it("leaves one slot for the tray once anything has to be stowed", () => {
		// 三格宽、四个动作：露两个，第三格给收纳。
		expect(fitComposerActions(4, composerActionRowWidth(3))).toBe(2);
		expect(fitComposerActions(4, composerActionRowWidth(3) + 10)).toBe(2);
	});

	it("collapses to the tray alone when only one slot is left", () => {
		expect(fitComposerActions(3, composerActionRowWidth(1))).toBe(0);
		expect(fitComposerActions(0, 500)).toBe(0);
	});
});
