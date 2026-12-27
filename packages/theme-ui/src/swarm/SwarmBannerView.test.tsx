// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SWARM_COORDINATOR_COLOR, SWARM_PALETTE } from "./pixel-bee-data";
import { SwarmBannerView } from "./SwarmBannerView";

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
	return host.firstElementChild as HTMLElement;
}

const colors = (banner: HTMLElement, kind: string) =>
	[...banner.querySelectorAll<HTMLElement>(`.pixel-bee--${kind}`)].map((bee) =>
		bee.style.getPropertyValue("--pixel-bee-color"),
	);

describe("SwarmBannerView", () => {
	it("shows the queen and four workers in the colours a swarm hands out first", () => {
		const banner = render(<SwarmBannerView />);
		expect(colors(banner, "queen")).toEqual([SWARM_COORDINATOR_COLOR]);
		expect(colors(banner, "worker")).toEqual(SWARM_PALETTE.slice(0, 4));
	});

	it("is decoration: hidden from assistive tech, with no words to translate", () => {
		const banner = render(<SwarmBannerView />);
		expect(banner.getAttribute("aria-hidden")).toBe("true");
		expect(banner.textContent).toBe("");
	});

	it("freezes the bees while motion is paused", () => {
		expect(render(<SwarmBannerView motionPaused />).classList).toContain("swarm-motion-paused");
		expect(render(<SwarmBannerView />).classList).not.toContain("swarm-motion-paused");
	});
});
