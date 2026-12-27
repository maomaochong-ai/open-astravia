// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import { getPluginPortalTarget } from "../src/canvas/plugin-portal";

describe("getPluginPortalTarget", () => {
	afterEach(() => {
		document.body.innerHTML = "";
	});

	it("mounts into an inner full-viewport layer under a plugin-scoped host", () => {
		const root = document.createElement("div");
		root.setAttribute("data-astravia-plugin-root", "content-creation");
		document.body.appendChild(root);

		const layer = getPluginPortalTarget();
		expect(layer).toBeTruthy();
		expect(layer).not.toBe(root);
		// The scoping root carries the plugin attribute; @scope rules never apply to the root
		// itself, so the fixed full-viewport box must be a descendant of it.
		const host = layer?.parentElement;
		expect(host?.id).toBe("content-creation-portal-root");
		expect(host?.parentElement).toBe(document.body);
		expect(host?.getAttribute("data-astravia-plugin-root")).toBe("content-creation");
		expect(layer?.classList.contains("cc-portal-root")).toBe(true);
		expect(layer?.style.position).toBe("fixed");
		expect(layer?.style.top).toBe("0px");
		expect(layer?.style.left).toBe("0px");
		expect(getPluginPortalTarget()).toBe(layer);
		expect(document.querySelectorAll("#content-creation-portal-root")).toHaveLength(1);
		expect(document.querySelectorAll(".cc-portal-root")).toHaveLength(1);
	});

	it("returns null when no plugin root is mounted so callers render inline", () => {
		expect(getPluginPortalTarget()).toBeNull();
	});
});
