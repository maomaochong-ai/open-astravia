// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FoldAway } from "./FoldAway";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
let played: Array<{ frames: Keyframe[]; animation: { onfinish: (() => void) | null; cancel: () => void } }>;
const show = (folded: boolean) => act(() => root.render(<FoldAway folded={folded}>step</FoldAway>));

beforeEach(() => {
	played = [];
	Object.defineProperty(Element.prototype, "animate", {
		configurable: true,
		value(frames: Keyframe[]) {
			const animation = { onfinish: null, cancel: vi.fn() };
			played.push({ frames, animation });
			return animation;
		},
	});
	vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(80);
	host = document.body.appendChild(document.createElement("div"));
	root = createRoot(host);
});

afterEach(() => {
	act(() => root.unmount());
	host.remove();
	vi.restoreAllMocks();
	Reflect.deleteProperty(Element.prototype, "animate");
});

it("shrinks to nothing before the content is removed, and grows back on unfold", () => {
	show(false);
	expect(played).toHaveLength(0);

	show(true);
	expect(played[0]?.frames.map((frame) => frame.height)).toEqual(["80px", "0px"]);
	expect(host.textContent).toBe("step");
	act(() => played[0]?.animation.onfinish?.());
	expect(host.textContent).toBe("");

	show(false);
	expect(host.textContent).toBe("step");
	expect(played[1]?.frames.map((frame) => frame.height)).toEqual(["0px", "80px"]);
	act(() => played[1]?.animation.onfinish?.());
	expect((host.firstElementChild as HTMLElement).style.overflow).toBe("");
});

it("renders nothing and plays nothing when it mounts folded", () => {
	show(true);
	expect(host.textContent).toBe("");
	expect(played).toHaveLength(0);
});
