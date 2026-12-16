// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import type { VirtuosoHandle } from "react-virtuoso";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useMessageFeedScrollModel } from "./useMessageFeedScrollModel";

/** 跑完挂载时排队的帧（时间递增，跟随循环能自然停下）；有上限，防止循环不收敛时卡死测试。 */
function drainFrames(frames: FrameRequestCallback[]): void {
	let now = 0;
	for (let guard = 0; frames.length > 0; guard++) {
		if (guard > 200) throw new Error("animation frames did not settle");
		const frame = frames.shift();
		act(() => frame?.(now));
		now += 16;
	}
}

describe("useMessageFeedScrollModel", () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it("stops the follow loop once the viewport is already at the bottom", () => {
		const frames: FrameRequestCallback[] = [];
		vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
			frames.push(callback);
			return frames.length;
		});
		vi.stubGlobal("cancelAnimationFrame", vi.fn());
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe() {}
				disconnect() {}
			},
		);

		const { result } = renderHook(() =>
			useMessageFeedScrollModel({
				active: true,
				items: [{ id: "message-1" }],
				resetKey: "feed-1",
			}),
		);
		const element = document.createElement("div");
		Object.defineProperties(element, {
			scrollHeight: { configurable: true, value: 1000 },
			clientHeight: { configurable: true, value: 400 },
			scrollTop: { configurable: true, writable: true, value: 600 },
		});

		act(() => result.current.scrollerRef(element));
		act(() => result.current.onAtBottomChange(true));
		expect(frames).toHaveLength(1);

		act(() => frames.shift()?.(0));

		expect(frames).toHaveLength(0);
	});

	it("coalesces resize-follow corrections into one animation frame", () => {
		const frames: FrameRequestCallback[] = [];
		let notifyResize: (() => void) | undefined;
		vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
			frames.push(callback);
			return frames.length;
		});
		vi.stubGlobal("cancelAnimationFrame", vi.fn());
		vi.stubGlobal(
			"ResizeObserver",
			class {
				constructor(callback: () => void) {
					notifyResize = callback;
				}
				observe() {}
				disconnect() {}
			},
		);

		const { result } = renderHook(() =>
			useMessageFeedScrollModel({
				active: false,
				items: [{ id: "message-1" }],
				resetKey: "feed-1",
			}),
		);
		const element = document.createElement("div");
		Object.defineProperties(element, {
			scrollHeight: { configurable: true, value: 1200 },
			clientHeight: { configurable: true, value: 400 },
			scrollTop: { configurable: true, writable: true, value: 600 },
		});

		act(() => result.current.scrollerRef(element));
		frames.splice(0);
		act(() => {
			notifyResize?.();
			notifyResize?.();
		});

		expect(frames).toHaveLength(1);
		expect(element.scrollTop).toBe(600);

		act(() => frames.shift()?.(0));

		expect(element.scrollTop).toBe(800);
	});

	it("navigates an arbitrary feed item model without a chat message dependency", () => {
		const scrollToIndex = vi.fn();
		const { result } = renderHook(() =>
			useMessageFeedScrollModel({
				active: false,
				items: [{ logicalKey: "event-1" }],
				resetKey: "feed-1",
				getItemKey: (item) => item.logicalKey,
			}),
		);
		(result.current.virtuosoRef as { current: VirtuosoHandle | null }).current = {
			scrollToIndex,
		} as unknown as VirtuosoHandle;

		act(() => result.current.scrollToItem(3));

		expect(scrollToIndex).toHaveBeenCalledWith({ index: 3, align: "start", behavior: "smooth" });
		expect(result.current.followOutput).toBe(false);
	});

	it("resolves an initial target through a scenario-provided logical key", () => {
		const frames: FrameRequestCallback[] = [];
		vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
			frames.push(callback);
			return frames.length;
		});
		const scrollToIndex = vi.fn();
		const onInitialTargetHandled = vi.fn();
		const { result } = renderHook(() =>
			useMessageFeedScrollModel({
				active: false,
				items: [{ logicalKey: "first" }, { logicalKey: "target" }],
				resetKey: "feed-1",
				initialTargetKey: "target",
				getItemKey: (item) => item.logicalKey,
				onInitialTargetHandled,
			}),
		);
		(result.current.virtuosoRef as { current: VirtuosoHandle | null }).current = {
			scrollToIndex,
		} as unknown as VirtuosoHandle;

		act(() => {
			for (const callback of frames.splice(0)) callback(0);
		});

		expect(onInitialTargetHandled).toHaveBeenCalledOnce();
		expect(scrollToIndex).toHaveBeenCalledWith({ index: 1, align: "center", behavior: "smooth" });
	});

	it("stops following the tail when the user starts browsing history", () => {
		vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
		vi.stubGlobal("cancelAnimationFrame", vi.fn());
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe() {}
				disconnect() {}
			},
		);
		const { result } = renderHook(() =>
			useMessageFeedScrollModel({
				active: false,
				items: [{ id: "message-1" }],
				resetKey: "feed-1",
			}),
		);
		const element = document.createElement("div");

		act(() => result.current.scrollerRef(element));

		expect(result.current.followOutput).toBe("auto");

		act(() => element.dispatchEvent(new WheelEvent("wheel", { deltaY: -1 })));

		expect(result.current.followOutput).toBe(false);

		act(() => result.current.onAtBottomChange(true));

		expect(result.current.followOutput).toBe(false);

		act(() => element.dispatchEvent(new Event("scrollend")));

		expect(result.current.followOutput).toBe(false);
	});

	it("re-enables tail following only after the user scrolls downward to the bottom", () => {
		vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
		vi.stubGlobal("cancelAnimationFrame", vi.fn());
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe() {}
				disconnect() {}
			},
		);
		const { result } = renderHook(() =>
			useMessageFeedScrollModel({
				active: false,
				items: [{ id: "message-1" }],
				resetKey: "feed-return-bottom",
			}),
		);
		const element = document.createElement("div");

		act(() => result.current.scrollerRef(element));
		act(() => element.dispatchEvent(new WheelEvent("wheel", { deltaY: -1 })));
		act(() => result.current.onAtBottomChange(true));
		expect(result.current.followOutput).toBe(false);

		act(() => element.dispatchEvent(new WheelEvent("wheel", { deltaY: 1 })));
		act(() => result.current.onAtBottomChange(true));

		expect(result.current.followOutput).toBe("auto");
	});

	it("shows the bottom shortcut only when the viewport is more than 500px from the tail", () => {
		const frames: FrameRequestCallback[] = [];
		vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
			frames.push(callback);
			return frames.length;
		});
		vi.stubGlobal("cancelAnimationFrame", vi.fn());
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe() {}
				disconnect() {}
			},
		);
		const { result } = renderHook(() =>
			useMessageFeedScrollModel({
				active: false,
				items: [{ id: "message-1" }],
				resetKey: "feed-bottom-shortcut",
				initialTargetKey: "history",
			}),
		);
		const element = document.createElement("div");
		Object.defineProperties(element, {
			scrollHeight: { configurable: true, value: 1400 },
			clientHeight: { configurable: true, value: 400 },
			scrollTop: { configurable: true, writable: true, value: 500 },
		});

		act(() => result.current.scrollerRef(element));
		act(() => element.dispatchEvent(new Event("scroll")));
		act(() => frames.shift()?.(0));
		expect(result.current.showScrollToBottom).toBe(false);

		element.scrollTop = 499;
		act(() => element.dispatchEvent(new Event("scroll")));
		act(() => frames.shift()?.(0));
		expect(result.current.showScrollToBottom).toBe(true);

		element.scrollTop = 501;
		act(() => element.dispatchEvent(new Event("scroll")));
		act(() => frames.shift()?.(0));
		expect(result.current.showScrollToBottom).toBe(false);
	});

	it("returns to the tail and resumes streaming follow from the bottom shortcut", () => {
		const frames: FrameRequestCallback[] = [];
		vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
			frames.push(callback);
			return frames.length;
		});
		vi.stubGlobal("cancelAnimationFrame", vi.fn());
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe() {}
				disconnect() {}
			},
		);
		const { result } = renderHook(() =>
			useMessageFeedScrollModel({
				active: true,
				items: [{ id: "message-1" }],
				resetKey: "feed-bottom-action",
			}),
		);
		const scrollToIndex = vi.fn();
		(result.current.virtuosoRef as { current: VirtuosoHandle | null }).current = {
			scrollToIndex,
		} as unknown as VirtuosoHandle;
		const element = document.createElement("div");
		Object.defineProperties(element, {
			scrollHeight: { configurable: true, writable: true, value: 1000 },
			clientHeight: { configurable: true, value: 400 },
			scrollTop: { configurable: true, writable: true, value: 600 },
		});

		act(() => result.current.scrollerRef(element));
		drainFrames(frames);
		act(() => element.dispatchEvent(new WheelEvent("wheel", { deltaY: -1 })));
		expect(result.current.followOutput).toBe(false);

		act(() => result.current.scrollToBottom());
		Object.defineProperty(element, "scrollHeight", { configurable: true, writable: true, value: 1024 });
		act(() => result.current.onTotalListHeightChange(1024));

		expect(scrollToIndex).toHaveBeenCalledWith({ index: "LAST", align: "end", behavior: "smooth" });
		// 流式期间由滑动跟随接管，不交给 Virtuoso 瞬间贴底；跟随意图恢复后，新长出的内容滑到底。
		expect(result.current.followOutput).toBe(false);
		drainFrames(frames);
		expect(element.scrollTop).toBe(624);
	});

	it("glides to the growing tail while streaming instead of jumping a whole line at once", () => {
		const frames: FrameRequestCallback[] = [];
		vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
			frames.push(callback);
			return frames.length;
		});
		vi.stubGlobal("cancelAnimationFrame", vi.fn());
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe() {}
				disconnect() {}
			},
		);
		const { result } = renderHook(() =>
			useMessageFeedScrollModel({ active: true, items: [{ id: "message-1" }], resetKey: "feed-glide" }),
		);
		const element = document.createElement("div");
		Object.defineProperties(element, {
			scrollHeight: { configurable: true, writable: true, value: 1000 },
			clientHeight: { configurable: true, value: 400 },
			scrollTop: { configurable: true, writable: true, value: 600 },
		});
		act(() => result.current.scrollerRef(element));
		drainFrames(frames);

		// 新长出一行。
		Object.defineProperty(element, "scrollHeight", { configurable: true, writable: true, value: 1024 });
		act(() => result.current.onTotalListHeightChange(1024));
		const positions: number[] = [];
		let now = 1000;
		while (frames.length > 0 && positions.length < 100) {
			act(() => frames.shift()?.(now));
			positions.push(element.scrollTop);
			now += 16;
		}

		// 第一帧只走一小段，之后逐帧逼近，约 200ms 内到底。
		expect(positions[0]).toBeGreaterThan(600);
		expect(positions[0]).toBeLessThan(610);
		for (let index = 1; index < positions.length; index++) {
			expect(positions[index]).toBeGreaterThanOrEqual(positions[index - 1] as number);
		}
		expect(positions.at(-1)).toBe(624);
		expect(positions.length * 16).toBeLessThanOrEqual(320);
	});

	it("follows growth of the rendered message list even without a Virtuoso height callback", () => {
		const frames: FrameRequestCallback[] = [];
		vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
			frames.push(callback);
			return frames.length;
		});
		vi.stubGlobal("cancelAnimationFrame", vi.fn());
		const observers: Array<{ targets: Element[]; callback: () => void }> = [];
		vi.stubGlobal(
			"ResizeObserver",
			class {
				readonly entry: { targets: Element[]; callback: () => void };
				constructor(callback: () => void) {
					this.entry = { targets: [], callback };
					observers.push(this.entry);
				}
				observe(target: Element) {
					this.entry.targets.push(target);
				}
				disconnect() {}
			},
		);
		const { result } = renderHook(() =>
			useMessageFeedScrollModel({ active: true, items: [{ id: "message-1" }], resetKey: "feed-list-growth" }),
		);
		const element = document.createElement("div");
		const list = document.createElement("div");
		list.dataset.messageFeedLayoutPart = "list";
		element.appendChild(list);
		Object.defineProperties(element, {
			scrollHeight: { configurable: true, writable: true, value: 1000 },
			clientHeight: { configurable: true, value: 400 },
			scrollTop: { configurable: true, writable: true, value: 600 },
		});
		act(() => result.current.scrollerRef(element));
		drainFrames(frames);

		Object.defineProperty(element, "scrollHeight", { configurable: true, writable: true, value: 1040 });
		act(() => {
			for (const observer of observers) {
				if (observer.targets.includes(list)) observer.callback();
			}
		});
		drainFrames(frames);

		expect(element.scrollTop).toBe(640);
	});

	it("caps the glide at about 60 updates per second on high refresh displays", () => {
		const frames: FrameRequestCallback[] = [];
		vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
			frames.push(callback);
			return frames.length;
		});
		vi.stubGlobal("cancelAnimationFrame", vi.fn());
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe() {}
				disconnect() {}
			},
		);
		const { result } = renderHook(() =>
			useMessageFeedScrollModel({ active: true, items: [{ id: "message-1" }], resetKey: "feed-glide-cap" }),
		);
		const element = document.createElement("div");
		Object.defineProperties(element, {
			scrollHeight: { configurable: true, writable: true, value: 1000 },
			clientHeight: { configurable: true, value: 400 },
			scrollTop: { configurable: true, writable: true, value: 600 },
		});
		act(() => result.current.scrollerRef(element));
		drainFrames(frames);
		Object.defineProperty(element, "scrollHeight", { configurable: true, writable: true, value: 1200 });
		act(() => result.current.onTotalListHeightChange(1200));

		let moves = 0;
		let previous = element.scrollTop;
		for (let frame = 0; frame < 24 && frames.length > 0; frame++) {
			act(() => frames.shift()?.(1000 + frame * 8.33));
			if (element.scrollTop !== previous) moves++;
			previous = element.scrollTop;
		}
		// 120Hz 下 24 帧约 200ms，推进次数约为一半。
		expect(moves).toBeLessThanOrEqual(13);
		expect(moves).toBeGreaterThanOrEqual(10);
	});

	it("snaps straight to the tail when streaming content grows by more than a screen", () => {
		const frames: FrameRequestCallback[] = [];
		vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
			frames.push(callback);
			return frames.length;
		});
		vi.stubGlobal("cancelAnimationFrame", vi.fn());
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe() {}
				disconnect() {}
			},
		);
		const { result } = renderHook(() =>
			useMessageFeedScrollModel({ active: true, items: [{ id: "message-1" }], resetKey: "feed-glide-snap" }),
		);
		const element = document.createElement("div");
		Object.defineProperties(element, {
			scrollHeight: { configurable: true, writable: true, value: 1000 },
			clientHeight: { configurable: true, value: 400 },
			scrollTop: { configurable: true, writable: true, value: 600 },
		});
		act(() => result.current.scrollerRef(element));
		drainFrames(frames);
		Object.defineProperty(element, "scrollHeight", { configurable: true, writable: true, value: 3000 });
		act(() => result.current.onTotalListHeightChange(3000));
		act(() => frames.shift()?.(1000));

		expect(element.scrollTop).toBe(2600);
		expect(frames).toHaveLength(0);
	});

	it("keeps the finished reply at the bottom when streaming ends and the layout settles", () => {
		const frames: FrameRequestCallback[] = [];
		vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
			frames.push(callback);
			return frames.length;
		});
		vi.stubGlobal("cancelAnimationFrame", vi.fn());
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe() {}
				disconnect() {}
			},
		);
		const { result, rerender } = renderHook(
			({ active }: { active: boolean }) =>
				useMessageFeedScrollModel({ active, items: [{ id: "message-1" }], resetKey: "feed-finish" }),
			{ initialProps: { active: true } },
		);
		const element = document.createElement("div");
		Object.defineProperties(element, {
			scrollHeight: { configurable: true, writable: true, value: 1000 },
			clientHeight: { configurable: true, value: 400 },
			scrollTop: { configurable: true, writable: true, value: 600 },
		});
		act(() => result.current.scrollerRef(element));
		drainFrames(frames);

		// 流结束后的最后一帧定稿把内容拉长，同时 scrollTop 停在旧位置。
		Object.defineProperty(element, "scrollHeight", { configurable: true, writable: true, value: 1300 });
		rerender({ active: false });
		drainFrames(frames);

		expect(element.scrollTop).toBe(900);
	});

	it("clamps back to the tail when the streamed content shrinks below the current scroll position", () => {
		const frames: FrameRequestCallback[] = [];
		vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
			frames.push(callback);
			return frames.length;
		});
		vi.stubGlobal("cancelAnimationFrame", vi.fn());
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe() {}
				disconnect() {}
			},
		);
		const { result } = renderHook(() =>
			useMessageFeedScrollModel({ active: true, items: [{ id: "message-1" }], resetKey: "feed-shrink" }),
		);
		const element = document.createElement("div");
		Object.defineProperties(element, {
			scrollHeight: { configurable: true, writable: true, value: 1000 },
			clientHeight: { configurable: true, value: 400 },
			scrollTop: { configurable: true, writable: true, value: 650 },
		});
		act(() => result.current.scrollerRef(element));
		act(() => result.current.onTotalListHeightChange(1000));
		act(() => frames.shift()?.(1000));

		expect(element.scrollTop).toBe(600);
	});

	it("recognizes an upward scrollbar drag as history-browsing intent", () => {
		vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
		vi.stubGlobal("cancelAnimationFrame", vi.fn());
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe() {}
				disconnect() {}
			},
		);
		const { result } = renderHook(() =>
			useMessageFeedScrollModel({
				active: false,
				items: [{ id: "message-1" }],
				resetKey: "feed-pointer",
			}),
		);
		const element = document.createElement("div");
		Object.defineProperty(element, "scrollTop", { configurable: true, writable: true, value: 600 });

		act(() => result.current.scrollerRef(element));
		act(() => element.dispatchEvent(new MouseEvent("pointerdown", { button: 0 })));
		element.scrollTop = 400;
		act(() => element.dispatchEvent(new Event("scroll")));

		expect(result.current.followOutput).toBe(false);
	});

	it("does not read scrollTop on the wheel-scroll hot path", () => {
		vi.useFakeTimers();
		vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
		vi.stubGlobal("cancelAnimationFrame", vi.fn());
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe() {}
				disconnect() {}
			},
		);
		const { result } = renderHook(() =>
			useMessageFeedScrollModel({
				active: false,
				items: [{ id: "message-1" }],
				resetKey: "feed-wheel-layout",
			}),
		);
		const readScrollTop = vi.fn(() => 600);
		const element = document.createElement("div");
		Object.defineProperty(element, "scrollTop", { configurable: true, get: readScrollTop });

		act(() => result.current.scrollerRef(element));
		readScrollTop.mockClear();
		act(() => {
			element.dispatchEvent(new WheelEvent("wheel", { deltaY: -1 }));
			element.dispatchEvent(new Event("scroll"));
		});

		expect(readScrollTop).not.toHaveBeenCalled();
	});

	it("never queries Virtuoso state to memorize a position", () => {
		vi.useFakeTimers();
		vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
		vi.stubGlobal("cancelAnimationFrame", vi.fn());
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe() {}
				disconnect() {}
			},
		);
		const { result } = renderHook(() =>
			useMessageFeedScrollModel({
				active: false,
				items: [{ id: "message-1" }],
				resetKey: "feed-scroll-capture",
			}),
		);
		const getState = vi.fn();
		(result.current.virtuosoRef as { current: VirtuosoHandle | null }).current = {
			getState,
		} as unknown as VirtuosoHandle;
		const element = document.createElement("div");

		act(() => result.current.scrollerRef(element));
		act(() => {
			element.dispatchEvent(new WheelEvent("wheel", { deltaY: -120 }));
			element.dispatchEvent(new Event("scroll"));
		});
		act(() => vi.advanceTimersByTime(250));

		// 打开会话固定落在最新一条，因此没有必要读取并缓存阅读位置。
		expect(getState).not.toHaveBeenCalled();
	});

	it("coalesces virtual total-height changes and pins the tail only while follow intent is active", () => {
		const frames: FrameRequestCallback[] = [];
		vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
			frames.push(callback);
			return frames.length;
		});
		vi.stubGlobal("cancelAnimationFrame", vi.fn());
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe() {}
				disconnect() {}
			},
		);
		const { result } = renderHook(() =>
			useMessageFeedScrollModel({
				active: false,
				items: [{ id: "message-1" }],
				resetKey: "feed-height",
			}),
		);
		const element = document.createElement("div");
		Object.defineProperties(element, {
			scrollHeight: { configurable: true, writable: true, value: 1200 },
			clientHeight: { configurable: true, value: 400 },
			scrollTop: { configurable: true, writable: true, value: 600 },
		});

		act(() => result.current.scrollerRef(element));
		frames.splice(0);
		act(() => {
			result.current.onTotalListHeightChange(1100);
			result.current.onTotalListHeightChange(1200);
		});

		expect(frames).toHaveLength(1);
		act(() => frames.shift()?.(0));
		expect(element.scrollTop).toBe(800);

		act(() => element.dispatchEvent(new WheelEvent("wheel", { deltaY: -1 })));
		Object.defineProperty(element, "scrollHeight", { configurable: true, writable: true, value: 1600 });
		act(() => result.current.onTotalListHeightChange(1600));

		expect(frames).toHaveLength(0);
		expect(element.scrollTop).toBe(800);
	});

	it("does not leak history-browsing follow state into the next session", () => {
		vi.useFakeTimers();
		vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
		vi.stubGlobal("cancelAnimationFrame", vi.fn());
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe() {}
				disconnect() {}
			},
		);
		const { result, rerender } = renderHook(
			({ resetKey }) =>
				useMessageFeedScrollModel({
					active: false,
					items: [{ id: "message-1" }],
					resetKey,
				}),
			{ initialProps: { resetKey: "feed-a" } },
		);
		const element = document.createElement("div");

		act(() => result.current.scrollerRef(element));
		act(() => {
			element.dispatchEvent(new WheelEvent("wheel", { deltaY: -1 }));
			element.dispatchEvent(new Event("scroll"));
		});
		expect(result.current.followOutput).toBe(false);

		rerender({ resetKey: "feed-b" });
		act(() => vi.advanceTimersByTime(250));

		expect(result.current.followOutput).toBe("auto");
	});

	it("keeps one end-aligned tail location while an empty session hydrates", () => {
		const { result, rerender } = renderHook(
			({ items }: { items: Array<{ id: string }> }) =>
				useMessageFeedScrollModel({
					active: false,
					items,
					resetKey: "progressive-feed",
				}),
			{ initialProps: { items: [] as Array<{ id: string }> } },
		);

		expect(result.current.initialTopMostItemIndex).toEqual({ index: "LAST", align: "end" });

		rerender({ items: Array.from({ length: 25 }, (_, index) => ({ id: `message-${index}` })) });

		expect(result.current.initialTopMostItemIndex).toEqual({ index: "LAST", align: "end" });
	});

	it("does not issue a second tail scroll when switching sessions", () => {
		const frames: FrameRequestCallback[] = [];
		vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
			frames.push(callback);
			return frames.length;
		});
		vi.stubGlobal("cancelAnimationFrame", vi.fn());
		const items = [{ id: "message-1" }];
		const { result, rerender } = renderHook(
			({ resetKey }) =>
				useMessageFeedScrollModel({
					active: false,
					items,
					resetKey,
				}),
			{ initialProps: { resetKey: "feed-a" } },
		);
		const scrollToIndex = vi.fn();
		(result.current.virtuosoRef as { current: VirtuosoHandle | null }).current = {
			scrollToIndex,
		} as unknown as VirtuosoHandle;
		frames.splice(0);

		rerender({ resetKey: "feed-b" });
		act(() => {
			for (const callback of frames.splice(0)) callback(0);
		});

		expect(result.current.initialTopMostItemIndex).toEqual({ index: "LAST", align: "end" });
		expect(scrollToIndex).not.toHaveBeenCalled();
	});

	it("opens an existing session at the tail even if the reader left it mid-way", () => {
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe() {}
				disconnect() {}
			},
		);
		const resetKey = `feed-reopen-${Math.random()}`;
		const items = [{ id: "message-1" }, { id: "message-2" }];
		const first = renderHook(() => useMessageFeedScrollModel({ active: false, items, resetKey }));
		// The reader browses the history, then leaves the session.
		act(() => {
			first.result.current.scrollerRef(document.createElement("div"));
		});
		first.unmount();

		const second = renderHook(() => useMessageFeedScrollModel({ active: false, items, resetKey }));

		// 打开会话总是落在最新一条：不恢复上次停留的位置。
		expect(second.result.current).toMatchObject({
			followOutput: "auto",
			restoreStateFrom: undefined,
			initialTopMostItemIndex: { index: "LAST", align: "end" },
		});
		second.unmount();
	});

	it("re-anchors the tail when history arrives after an empty mount", () => {
		const frames: FrameRequestCallback[] = [];
		vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
			frames.push(callback);
			return frames.length;
		});
		vi.stubGlobal("cancelAnimationFrame", vi.fn());
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe() {}
				disconnect() {}
			},
		);
		const { result, rerender } = renderHook(
			({ items }: { items: Array<{ id: string }> }) =>
				useMessageFeedScrollModel({ active: false, items, resetKey: "feed-hydrate" }),
			{ initialProps: { items: [] as Array<{ id: string }> } },
		);
		const scrollToIndex = vi.fn();
		(result.current.virtuosoRef as { current: VirtuosoHandle | null }).current = {
			scrollToIndex,
		} as unknown as VirtuosoHandle;

		rerender({ items: [{ id: "message-1" }, { id: "message-2" }] });
		act(() => {
			for (const callback of frames.splice(0)) callback(0);
		});

		expect(scrollToIndex).toHaveBeenCalledWith({ index: "LAST", align: "end", behavior: "auto" });
	});
});
