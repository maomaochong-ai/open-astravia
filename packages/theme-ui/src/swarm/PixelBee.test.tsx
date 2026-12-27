// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PixelBee } from "./PixelBee";
import type { BeeState } from "./swarm-view-model";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
	(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
	host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
});

afterEach(() => {
	act(() => root.unmount());
	host.remove();
});

function render(element: React.ReactElement): HTMLElement {
	act(() => root.render(element));
	return host.querySelector<HTMLElement>(".pixel-bee")!;
}

describe("PixelBee", () => {
	it.each<[BeeState, string | null]>([
		["working", null],
		["waiting", "waiting"],
		["idle", "idle"],
		["queued", null],
		["blocked", "blocked"],
		["retired", null],
		["paused", "paused"],
	])("shows the right badge for %s", (state, badge) => {
		const bee = render(<PixelBee kind="worker" color="#22C7E8" state={state} size={28} />);
		expect(bee.querySelector("[data-badge]")?.getAttribute("data-badge") ?? null).toBe(badge);
		expect(bee.classList).toContain(`pixel-bee--${state}`);
	});

	it("flips the hourglass between two frames", () => {
		const bee = render(<PixelBee kind="worker" color="#22C7E8" state="waiting" size={28} />);
		expect(bee.querySelectorAll("[data-badge=waiting] svg")).toHaveLength(2);
	});

	it("drops the badge below 24px, where it would be unreadable", () => {
		const bee = render(<PixelBee kind="worker" color="#22C7E8" state="blocked" size={20} />);
		expect(bee.querySelector("[data-badge]")).toBeNull();
	});

	it("paints retired bees grey whatever their colour", () => {
		const bee = render(<PixelBee kind="worker" color="#22C7E8" state="retired" />);
		expect(bee.style.getPropertyValue("--pixel-bee-color")).toBe("#8A8F98");
		const live = render(<PixelBee kind="worker" color="#22C7E8" state="idle" />);
		expect(live.style.getPropertyValue("--pixel-bee-color")).toBe("#22C7E8");
	});

	it("is an image with a name when labelled and hidden decoration otherwise", () => {
		const named = render(<PixelBee kind="queen" color="#F5B82E" state="working" label="Coordinator, Thinking" />);
		expect(named.getAttribute("role")).toBe("img");
		expect(named.getAttribute("aria-label")).toBe("Coordinator, Thinking");
		const plain = render(<PixelBee kind="queen" color="#F5B82E" />);
		expect(plain.getAttribute("aria-hidden")).toBe("true");
		expect(plain.querySelector("[data-badge]")).toBeNull();
	});

	it("draws both wing frames and the body, with rims for the dark theme", () => {
		const bee = render(<PixelBee kind="worker" color="#22C7E8" state="working" />);
		expect(bee.querySelector(".pixel-bee__wing-up")).not.toBeNull();
		expect(bee.querySelector(".pixel-bee__wing-down")).not.toBeNull();
		expect(bee.querySelectorAll(".pixel-bee__rim")).toHaveLength(2);
	});
});
