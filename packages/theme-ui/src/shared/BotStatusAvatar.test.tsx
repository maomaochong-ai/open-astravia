// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type BotActivity, BotStatusAvatar } from "./BotStatusAvatar";
import { setStreamingMotionOverride } from "./streaming-motion";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
/** Gestures started so far, and how many of them were not cancelled. */
let gestures: string[];
let running: number;
const show = (activity: BotActivity) => act(() => root.render(<BotStatusAvatar activity={activity} />));

beforeEach(() => {
	vi.useFakeTimers();
	gestures = [];
	running = 0;
	Object.defineProperty(Element.prototype, "animate", {
		configurable: true,
		value(frames: Keyframe[]) {
			gestures.push(JSON.stringify(frames));
			running += 1;
			return {
				cancel: () => {
					running -= 1;
				},
			};
		},
	});
	vi.spyOn(document, "hasFocus").mockReturnValue(true);
	host = document.body.appendChild(document.createElement("div"));
	root = createRoot(host);
});

afterEach(() => {
	act(() => root.unmount());
	host.remove();
	setStreamingMotionOverride(null);
	vi.useRealTimers();
	vi.restoreAllMocks();
	Reflect.deleteProperty(Element.prototype, "animate");
});

it("keeps gesturing while the activity changes quickly, and stops when removed", () => {
	show("thinking");
	vi.advanceTimersByTime(500);
	show("tool");
	vi.advanceTimersByTime(500);
	expect(gestures).toEqual([expect.stringContaining("translateY")]);

	act(() => root.render(null));
	vi.advanceTimersByTime(10_000);
	expect(gestures).toHaveLength(1);
	expect(running).toBe(0);
});

it("holds still in a background window and in the classic motion", () => {
	vi.mocked(document.hasFocus).mockReturnValue(false);
	show("writing");
	vi.advanceTimersByTime(5000);
	expect(gestures).toEqual([]);

	vi.mocked(document.hasFocus).mockReturnValue(true);
	setStreamingMotionOverride("classic");
	vi.advanceTimersByTime(5000);
	expect(gestures).toEqual([]);
});
