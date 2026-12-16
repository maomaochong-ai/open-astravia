import { describe, expect, it } from "vitest";
import { liveFrameIdOf, pressHoldOrphaned } from "../src/canvas/live-frame";

const frames = [{ id: "home" }, { id: "detail" }];

describe("哪一帧保持活体", () => {
	it("没按着的时候跟着单独选中的那一帧", () => {
		expect(liveFrameIdOf({ suspended: false, activeFrameId: "home", pressHold: null, frames })).toBe("home");
		expect(liveFrameIdOf({ suspended: false, activeFrameId: null, pressHold: null, frames })).toBeNull();
	});

	// 按下就选中了 detail，但这一按可能是拖动的起手：松手前活体不换人。
	it("按在一个没选中的 frame 上：松手前活体还是按下那一刻的那一帧", () => {
		const pressHold = { frameId: "detail", liveFrameId: "home" };
		expect(liveFrameIdOf({ suspended: false, activeFrameId: "detail", pressHold, frames })).toBe("home");
		expect(liveFrameIdOf({ suspended: false, activeFrameId: "detail", pressHold: null, frames })).toBe("detail");
	});

	it("按下时没有活体：拖动途中也不挂新的", () => {
		const pressHold = { frameId: "detail", liveFrameId: null };
		expect(liveFrameIdOf({ suspended: false, activeFrameId: "detail", pressHold, frames })).toBeNull();
	});

	it("按在已经是活体的 frame 上：照旧是它", () => {
		const pressHold = { frameId: "home", liveFrameId: "home" };
		expect(liveFrameIdOf({ suspended: false, activeFrameId: "home", pressHold, frames })).toBe("home");
	});

	// 松手的事件跟着被删的 frame 一起没了，活体不能就此停在旧的那一帧上。
	it("被按的 frame 中途被删：当作已经松手", () => {
		const pressHold = { frameId: "gone", liveFrameId: "home" };
		expect(liveFrameIdOf({ suspended: false, activeFrameId: "detail", pressHold, frames })).toBe("detail");
	});

	// 画布据此清掉按住的状态：同名 frame 再出现时不会接着冻住活体。
	it("被按的 frame 不在画布上了：这次按住作废", () => {
		const pressHold = { frameId: "detail", liveFrameId: "home" };
		expect(pressHoldOrphaned(pressHold, [{ id: "home" }])).toBe(true);
		expect(pressHoldOrphaned(pressHold, frames)).toBe(false);
		expect(pressHoldOrphaned(null, frames)).toBe(false);
	});

	it("交互模式下一帧都不留，按着也一样", () => {
		const pressHold = { frameId: "detail", liveFrameId: "home" };
		expect(liveFrameIdOf({ suspended: true, activeFrameId: "detail", pressHold, frames })).toBeNull();
	});
});
