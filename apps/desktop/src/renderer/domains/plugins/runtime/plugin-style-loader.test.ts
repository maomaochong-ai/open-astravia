// @vitest-environment jsdom

import type { InstalledPlugin } from "@preload/api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadPluginStyles } from "./plugin-style-loader";

function demoPlugin(id: string, version: number): InstalledPlugin {
	return { id, styleUrls: [`astravia-plugin://${id}/style.css?v=${version}`] } as InstalledPlugin;
}

function insertFederationLink(id: string): HTMLLinkElement {
	const link = document.createElement("link");
	link.rel = "stylesheet";
	link.href = `astravia-plugin://${id}/style.css`;
	document.head.append(link);
	return link;
}

describe("loadPluginStyles", () => {
	beforeEach(() => {
		vi.stubGlobal("CSS", { escape: (value: string) => value });
	});

	afterEach(() => {
		document.head.replaceChildren();
		vi.unstubAllGlobals();
	});

	it("owns and removes only the current plugin activation styles", () => {
		const federationLink = document.createElement("link");
		federationLink.rel = "stylesheet";
		federationLink.href = "astravia-plugin://demo/one.css";
		const nextVersionLink = document.createElement("link");
		nextVersionLink.rel = "stylesheet";
		nextVersionLink.href = "astravia-plugin://demo/versions/2.0.0/one.css";
		document.head.append(federationLink, nextVersionLink);
		const handle = loadPluginStyles({
			id: "demo",
			styleUrls: ["astravia-plugin://demo/one.css?v=1", "astravia-plugin://demo/two.css?v=1"],
		} as InstalledPlugin);

		expect(document.head.querySelectorAll('style[data-astravia-plugin-id="demo"]')).toHaveLength(2);
		handle.dispose();
		expect(document.head.querySelectorAll('style[data-astravia-plugin-id="demo"]')).toHaveLength(0);
		expect(federationLink.isConnected).toBe(false);
		expect(nextVersionLink.isConnected).toBe(true);
	});

	it("keeps the federation stylesheet when the previous activation is disposed after its successor loaded", () => {
		const previous = loadPluginStyles(demoPlugin("reloaded", 1));
		const link = insertFederationLink("reloaded");
		const successor = loadPluginStyles(demoPlugin("reloaded", 1));

		previous.dispose();
		expect(link.isConnected).toBe(true);

		successor.dispose();
		expect(link.isConnected).toBe(false);
	});

	it("refetches the shared stylesheet when the successor ships new content at the same path", () => {
		const previous = loadPluginStyles(demoPlugin("rebuilt", 1));
		const link = insertFederationLink("rebuilt");
		loadPluginStyles(demoPlugin("rebuilt", 2));

		previous.dispose();
		expect(link.isConnected).toBe(true);
		expect(link.href).toBe("astravia-plugin://rebuilt/style.css?v=2");
	});

	it("restores the federation stylesheet when a disabled plugin is enabled again", () => {
		const first = loadPluginStyles(demoPlugin("toggled", 1));
		const link = insertFederationLink("toggled");
		first.dispose();
		expect(link.isConnected).toBe(false);

		loadPluginStyles(demoPlugin("toggled", 1));
		expect(link.isConnected).toBe(true);
	});
});
