// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { setStreamingMotionOverride } from "@astravia-org/theme-ui/shared/streaming-motion";
import { StrictMode } from "react";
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
		setStreamingMotionOverride(null);
		document.body.replaceChildren();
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

	it("classic: glides to the growing tail while streaming instead of jumping a whole line at once", () => {
		setStreamingMotionOverride("classic");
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

	it("classic: caps the glide at about 60 updates per second on high refresh displays", () => {
		setStreamingMotionOverride("classic");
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

	/** 可手动推进帧的消息流；scrollTop 像浏览器一样夹在有效范围内。 */
	function mountFeed(
		initial: { active: boolean; items: Array<{ id: string; user?: boolean }> },
		wrapper?: typeof StrictMode,
	) {
		const frames: FrameRequestCallback[] = [];
		vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
		vi.stubGlobal("cancelAnimationFrame", () => {
			frames.length = 0;
		});
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe() {}
				disconnect() {}
			},
		);
		let height = 1000;
		let top = 600;
		const element = document.createElement("div");
		Object.defineProperties(element, {
			scrollHeight: { get: () => height },
			clientHeight: { value: 400 },
			scrollTop: {
				get: () => Math.min(top, height - 400),
				set: (value: number) => {
					top = Math.max(0, Math.min(value, height - 400));
				},
			},
		});
		const hook = renderHook(
			(props: typeof initial) =>
				useMessageFeedScrollModel({
					...props,
					resetKey: "feed-climb",
					getItemKey: (item) => item.id,
					shouldFollowOnAppend: (item) => item.user === true,
				}),
			{ initialProps: initial, ...(wrapper ? { wrapper } : {}) },
		);
		act(() => hook.result.current.scrollerRef(element));
		let now = 0;
		const run = (count: number): number[] => {
			const positions: number[] = [];
			for (let index = 0; index < count; index++) {
				now += 16;
				act(() => {
					for (const callback of frames.splice(0)) callback(now);
				});
				positions.push(element.scrollTop);
			}
			return positions;
		};
		run(5);
		return {
			element,
			hook,
			run,
			grow: (px: number) => {
				height += px;
				act(() => hook.result.current.onTotalListHeightChange(height));
			},
		};
	}

	const ascending = (positions: readonly number[]) =>
		positions.every((position, index) => index === 0 || position >= (positions[index - 1] ?? 0));

	it("keeps rising steadily while lines keep arriving, and lands on the tail", () => {
		const feed = mountFeed({ active: true, items: [{ id: "a" }] });
		const positions: number[] = [];
		for (let line = 0; line < 12; line++) {
			feed.grow(28);
			positions.push(...feed.run(25));
		}
		const steady = positions.slice(100);
		expect(ascending(positions)).toBe(true);
		// 旧效果每行约 200ms 滑完就停，一半时间不动；现在任意 100ms 内都在上升。
		for (let index = 6; index < steady.length; index++) {
			expect(steady[index]).toBeGreaterThan(steady[index - 6] as number);
		}
		feed.run(150);
		expect(feed.element.scrollTop).toBe(600 + 12 * 28);
	});

	it("glides a just-sent message into view, then keeps gliding when the reply ends", () => {
		const feed = mountFeed({ active: false, items: [{ id: "a" }] });
		feed.hook.rerender({ active: false, items: [{ id: "a" }, { id: "b", user: true }] });
		// Virtuoso 自己的贴底会瞬间跳过去，滑动期间必须关掉。
		expect(feed.hook.result.current.followOutput).toBe(false);
		feed.grow(120);
		const sent = feed.run(120);
		expect(sent[0]).toBeLessThan(620);
		expect(ascending(sent)).toBe(true);
		expect(sent.at(-1)).toBe(720);

		const items = [{ id: "a" }, { id: "b", user: true }, { id: "c" }];
		feed.hook.rerender({ active: true, items });
		feed.hook.rerender({ active: false, items });
		feed.grow(40);
		const ended = feed.run(120);
		expect(ended[0]).toBeLessThan(740);
		expect(ended.at(-1)).toBe(760);
	});

	it("cuts most of a long trip after sending from far up, and glides the rest", () => {
		const feed = mountFeed({ active: false, items: [{ id: "a" }] });
		feed.hook.rerender({ active: false, items: [{ id: "a" }, { id: "b", user: true }] });
		feed.grow(5000);
		const positions = feed.run(150);
		expect(positions[0]).toBeGreaterThan(5000);
		expect(positions[0]).toBeLessThan(5500);
		expect(positions.at(-1)).toBe(5600);
	});

	it("keeps the label under a growing reply still on screen, and frees it when the reader scrolls up", () => {
		const feed = mountFeed({ active: true, items: [{ id: "a" }] });
		feed.element.innerHTML = `<div><div data-message-feed-layout-part="list"><div><div data-tail-content></div><p></p></div></div><div></div></div>`;
		const content = feed.element.querySelector("[data-tail-content]") as HTMLElement;
		const label = feed.element.querySelector("p") as HTMLElement;
		const last = feed.element.firstElementChild?.lastElementChild as HTMLElement;
		Object.defineProperty(content, "offsetHeight", { value: 300 });
		last.getBoundingClientRect = () => ({ bottom: feed.element.scrollHeight - feed.element.scrollTop }) as DOMRect;
		const lift = () => Number(/-([\d.]+)px/.exec(label.style.transform)?.[1] ?? 0);
		/** 标签底边在视口里的位置：自然位置减去上移量。 */
		const labelBottom = () => feed.element.scrollHeight - feed.element.scrollTop - lift();

		for (let line = 0; line < 8; line++) {
			feed.grow(22);
			// 新行排好版、滚动还没动的那一刻就要补上，否则会先跳下去一帧。
			expect(labelBottom()).toBe(400);
			for (let frame = 0; frame < 20; frame++) {
				feed.run(1);
				expect(labelBottom()).toBe(400);
			}
		}

		feed.grow(22);
		expect(lift()).toBeGreaterThan(0);
		act(() => {
			feed.element.dispatchEvent(new WheelEvent("wheel", { deltaY: -40 }));
		});
		expect(lift()).toBe(0);
	});

	it("holds the label in the same frame when the reply is re-laid out shorter", () => {
		const feed = mountFeed({ active: true, items: [{ id: "a" }] });
		const resized: Array<() => void> = [];
		vi.stubGlobal(
			"ResizeObserver",
			class {
				constructor(private readonly notify: () => void) {}
				observe(target: Element) {
					if (target.matches('[data-message-feed-layout-part="list"]')) resized.push(this.notify);
				}
				disconnect() {}
			},
		);
		feed.element.innerHTML = `<div><div data-message-feed-layout-part="list"><div><div data-tail-content></div><p></p></div></div><div></div></div>`;
		const label = feed.element.querySelector("p") as HTMLElement;
		const last = feed.element.firstElementChild?.lastElementChild as HTMLElement;
		Object.defineProperty(feed.element.querySelector("[data-tail-content]"), "offsetHeight", { value: 300 });
		let extent = 1000;
		last.getBoundingClientRect = () => ({ bottom: extent - feed.element.scrollTop }) as DOMRect;
		const labelBottom = () =>
			extent - feed.element.scrollTop + Number(/translateY\((.*)px\)/.exec(label.style.transform)?.[1] ?? 0);
		feed.hook.rerender({ active: true, items: [{ id: "a" }] });
		expect(resized).toHaveLength(1);

		extent = 1044;
		feed.grow(44);
		feed.run(2);
		expect(labelBottom()).toBe(400);
		// 表格或代码块重排后矮了 10px：Virtuoso 要晚一帧才通报，这里不等它、也不等下一帧。
		extent = 1034;
		act(() => resized[0]?.());
		expect(labelBottom()).toBe(400);
	});

	it("keeps the previous reply where it is when it folds as the next message is sent", () => {
		const feed = mountFeed({ active: false, items: [{ id: "a" }] });
		feed.element.innerHTML = `<div><div data-message-feed-layout-part="list"><div id="reply"></div></div><div></div></div>`;
		document.body.append(feed.element);
		const last = feed.element.firstElementChild?.lastElementChild as HTMLElement;
		let replyBottom = 1000;
		last.getBoundingClientRect = () =>
			({ bottom: feed.element.scrollHeight - feed.element.scrollTop }) as DOMRect;
		const reply = feed.element.querySelector("#reply") as HTMLElement;
		reply.getBoundingClientRect = () => ({ bottom: replyBottom - feed.element.scrollTop }) as DOMRect;
		const onScreen = () => replyBottom - feed.element.scrollTop;
		expect(onScreen()).toBe(400);

		// 用户消息与等待中的回复同时到达，共 80px；上一条回复收起 200px。
		feed.hook.rerender({ active: true, items: [{ id: "a" }, { id: "u", user: true }, { id: "b" }] });
		replyBottom = 800;
		feed.grow(-120);
		expect(onScreen()).toBe(400);
		const path: number[] = [];
		for (let frame = 0; frame < 60; frame++) {
			feed.run(1);
			path.push(onScreen());
		}
		expect(path.every((y, index) => index === 0 || y <= (path[index - 1] ?? 0))).toBe(true);
		expect(path.at(-1)).toBe(320);
	});

	it("still follows the tail after its effects are replayed on mount", () => {
		const feed = mountFeed({ active: true, items: [{ id: "a" }] }, StrictMode);
		feed.grow(28);
		feed.run(150);
		expect(feed.element.scrollTop).toBe(628);
	});

	it("lets go as soon as the reader scrolls up mid-climb", () => {
		const feed = mountFeed({ active: true, items: [{ id: "a" }] });
		feed.grow(56);
		feed.run(5);
		act(() => {
			feed.element.dispatchEvent(new WheelEvent("wheel", { deltaY: -40 }));
		});
		feed.element.scrollTop = 500;
		feed.grow(56);
		feed.run(30);
		expect(feed.element.scrollTop).toBe(500);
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

	it("captures state once after scrolling settles instead of on every scroll frame", () => {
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
			element.dispatchEvent(new Event("scroll"));
			element.dispatchEvent(new Event("scroll"));
		});
		expect(getState).not.toHaveBeenCalled();

		act(() => vi.advanceTimersByTime(250));

		expect(getState).toHaveBeenCalledOnce();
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

	it("keeps following new content while a panel is dragged with the feed's width pinned", () => {
		const frames: FrameRequestCallback[] = [];
		vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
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
				resetKey: "feed-drag",
				layoutResizing: true,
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

		// 宽度在逐帧变化（没有锁住）：高度变化来自换行，不跟。
		document.documentElement.setAttribute("data-resizing", "");
		act(() => result.current.onTotalListHeightChange(1200));
		expect(frames).toHaveLength(0);

		document.documentElement.setAttribute("data-resizing", "pinned");
		act(() => result.current.onTotalListHeightChange(1200));
		drainFrames(frames);
		document.documentElement.removeAttribute("data-resizing");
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

	it("lands on the tail once history fills an initially empty session", () => {
		const frames: FrameRequestCallback[] = [];
		vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
			frames.push(callback);
			return frames.length;
		});
		vi.stubGlobal("cancelAnimationFrame", vi.fn());
		const { result, rerender } = renderHook(
			({ items }: { items: Array<{ id: string }> }) =>
				useMessageFeedScrollModel({
					active: false,
					items,
					resetKey: "feed-hydrate-tail",
				}),
			{ initialProps: { items: [] as Array<{ id: string }> } },
		);
		const scrollToIndex = vi.fn();
		(result.current.virtuosoRef as { current: VirtuosoHandle | null }).current = {
			scrollToIndex,
		} as unknown as VirtuosoHandle;
		expect(scrollToIndex).not.toHaveBeenCalled();

		rerender({ items: [{ id: "message-1" }, { id: "message-2" }] });
		act(() => {
			for (const callback of frames.splice(0)) callback(0);
		});

		expect(scrollToIndex).toHaveBeenCalledWith({ index: "LAST", align: "end", behavior: "auto" });
	});

	it("lands on the tail when switching sessions while the previous session items are still present", () => {
		const frames: FrameRequestCallback[] = [];
		vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
			frames.push(callback);
			return frames.length;
		});
		vi.stubGlobal("cancelAnimationFrame", vi.fn());
		const previousItems = [{ id: "old-1" }, { id: "old-2" }];
		const { result, rerender } = renderHook(
			({ resetKey, items }) =>
				useMessageFeedScrollModel({
					active: false,
					items,
					resetKey,
				}),
			{ initialProps: { resetKey: "feed-a", items: previousItems } },
		);
		const scrollToIndex = vi.fn();
		(result.current.virtuosoRef as { current: VirtuosoHandle | null }).current = {
			scrollToIndex,
		} as unknown as VirtuosoHandle;
		frames.splice(0);

		// 切换会话的那一刻，父组件仍保留上一会话的 items。
		rerender({ resetKey: "feed-b", items: previousItems });
		expect(scrollToIndex).not.toHaveBeenCalled();

		// 新会话历史到达，替换掉上一会话的 items，必须补一次尾部落地。
		rerender({ resetKey: "feed-b", items: [{ id: "new-1" }] });
		act(() => {
			for (const callback of frames.splice(0)) callback(0);
		});

		expect(scrollToIndex).toHaveBeenCalledWith({ index: "LAST", align: "end", behavior: "auto" });
	});

	it("lets wheel scrolling settle before writing scrollTop at the bottom", () => {
		vi.useFakeTimers();
		const feed = mountFeed({ active: true, items: [{ id: "a" }] });
		act(() => {
			feed.element.dispatchEvent(new WheelEvent("wheel", { deltaY: -40 }));
		});
		feed.element.scrollTop = 300;
		act(() => {
			feed.element.dispatchEvent(new WheelEvent("wheel", { deltaY: 40 }));
		});
		feed.element.scrollTop = 600;
		act(() => feed.hook.result.current.onAtBottomChange(true));
		feed.grow(28);

		// 滚轮手势窗口内只恢复跟随意图，不抢在原生滚动前面写 scrollTop，避免「推一下又被拉回去」。
		const duringWheel = feed.run(4);
		expect(duringWheel.every((position) => position === 600)).toBe(true);

		act(() => vi.advanceTimersByTime(160));
		const afterWheel = feed.run(120);
		expect(ascending(afterWheel)).toBe(true);
		expect(feed.element.scrollTop).toBe(628);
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

	it("caches measured item state and exposes it for a later remount", () => {
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe() {}
				disconnect() {}
			},
		);
		const resetKey = `feed-state-${Math.random()}`;
		const snapshot = {
			scrollTop: 240,
			ranges: [{ startIndex: 0, endIndex: 1, size: 180 }],
		};
		const first = renderHook(() =>
			useMessageFeedScrollModel({
				active: false,
				items: [{ id: "message-1" }, { id: "message-2" }],
				resetKey,
			}),
		);
		(first.result.current.virtuosoRef as { current: VirtuosoHandle | null }).current = {
			getState: (callback: (state: typeof snapshot) => void) => callback(snapshot),
		} as unknown as VirtuosoHandle;
		const element = document.createElement("div");
		act(() => first.result.current.scrollerRef(element));
		// The reader scrolls up into the history: that position is worth coming back to.
		act(() => {
			element.dispatchEvent(new WheelEvent("wheel", { deltaY: -120 }));
		});
		first.unmount();

		const second = renderHook(() =>
			useMessageFeedScrollModel({
				active: false,
				items: [{ id: "message-1" }, { id: "message-2" }],
				resetKey,
			}),
		);

		expect(second.result.current).toMatchObject({
			followOutput: false,
			restoreStateFrom: snapshot,
			initialTopMostItemIndex: undefined,
		});
		second.unmount();

		const progressive = renderHook(
			({ items }: { items: Array<{ id: string }> }) =>
				useMessageFeedScrollModel({
					active: false,
					items,
					resetKey,
				}),
			{ initialProps: { items: [] as Array<{ id: string }> } },
		);

		expect(progressive.result.current.restoreStateFrom).toBeUndefined();

		progressive.rerender({ items: [{ id: "message-1" }, { id: "message-2" }] });

		expect(progressive.result.current.restoreStateFrom).toBeUndefined();
		progressive.unmount();
	});

	it("does not remember a position while the feed follows its tail", () => {
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe() {}
				disconnect() {}
			},
		);
		const resetKey = `feed-tail-${Math.random()}`;
		const items = [{ id: "message-1" }, { id: "message-2" }];
		const first = renderHook(() => useMessageFeedScrollModel({ active: false, items, resetKey }));
		// Mid-way to the bottom while heights are still being measured.
		(first.result.current.virtuosoRef as { current: VirtuosoHandle | null }).current = {
			getState: (callback: (state: { scrollTop: number; ranges: [] }) => void) =>
				callback({ scrollTop: 120, ranges: [] }),
		} as unknown as VirtuosoHandle;
		act(() => first.result.current.scrollerRef(document.createElement("div")));
		first.unmount();

		const second = renderHook(() => useMessageFeedScrollModel({ active: false, items, resetKey }));

		expect(second.result.current).toMatchObject({
			followOutput: "auto",
			restoreStateFrom: undefined,
			initialTopMostItemIndex: { index: "LAST", align: "end" },
		});
		second.unmount();
	});

	describe("toggleInPlace", () => {
		/** 一屏 400 高、折叠块位于内容 `rowAt` 处的消息流；块自身的顶边随滚动移动。 */
		function setup({ scrollTop, rowAt, scrollHeight }: { scrollTop: number; rowAt: number; scrollHeight: number }) {
			vi.useFakeTimers();
			vi.stubGlobal("requestAnimationFrame", () => 1);
			vi.stubGlobal("cancelAnimationFrame", vi.fn());
			vi.stubGlobal(
				"ResizeObserver",
				class {
					observe() {}
					disconnect() {}
				},
			);
			const size = { scrollHeight };
			const scroller = document.createElement("div");
			Object.defineProperties(scroller, {
				scrollHeight: { get: () => size.scrollHeight },
				clientHeight: { value: 400 },
				scrollTop: { writable: true, value: scrollTop },
			});
			scroller.innerHTML = '<div><div data-progress-group-sticky="on"><button></button></div></div>';
			document.body.append(scroller);
			const row = scroller.firstElementChild as HTMLElement;
			const trigger = scroller.querySelector("button") as HTMLElement;
			row.getBoundingClientRect = () => new DOMRect(0, rowAt - scroller.scrollTop, 100, 24);
			// 吸顶：块的顶边滚出去之后，标题停在 90。
			trigger.getBoundingClientRect = () => new DOMRect(0, Math.max(90, rowAt - scroller.scrollTop), 100, 24);
			const { result } = renderHook(() =>
				useMessageFeedScrollModel({ active: true, items: [{ id: "message-1" }], resetKey: "feed-toggle" }),
			);
			act(() => result.current.scrollerRef(scroller));
			return { result, scroller, trigger, size };
		}

		it("展开时停下跟随，内容变长也不把读者带到底部", () => {
			const { result, scroller, trigger, size } = setup({ scrollTop: 600, rowAt: 900, scrollHeight: 1000 });
			act(() =>
				result.current.toggleInPlace(trigger, true, () => {
					size.scrollHeight = 3000;
				}),
			);
			act(() => result.current.onTotalListHeightChange(3000));
			act(() => vi.advanceTimersByTime(400));
			expect(scroller.scrollTop).toBe(600);
		});

		it("从吸顶处收起，标题留在原处", () => {
			const { result, scroller, trigger, size } = setup({ scrollTop: 2000, rowAt: 900, scrollHeight: 6000 });
			act(() => void scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: -10 })));
			act(() =>
				result.current.toggleInPlace(trigger, false, () => {
					size.scrollHeight = 4000;
				}),
			);
			// 块的顶边落到标题刚才显示的 90 处。
			expect(scroller.scrollTop).toBe(810);
		});
	});
});
