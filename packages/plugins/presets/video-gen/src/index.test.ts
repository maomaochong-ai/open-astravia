import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PluginContext } from "@astravia-org/plugin-sdk";
import { describe, expect, it } from "vitest";
import plugin from "./index";

describe("video-gen plugin activation", () => {
	it("registers only video tools, card renderer, input action and history tab", () => {
		const tools = new Map<string, unknown>();
		const inputActions: unknown[] = [];
		const cardRenderers: unknown[] = [];
		const activityTabs: unknown[] = [];
		const ctx = {
			storage: {},
			agent: {
				registerTool: (registration: { id: string }) => {
					tools.set(registration.id, registration);
					return { dispose() {} };
				},
			},
			ui: {
				registerInputAction: (contribution: unknown) => inputActions.push(contribution),
				registerCardRenderer: (contribution: unknown) => cardRenderers.push(contribution),
				registerActivityTab: (contribution: unknown) => activityTabs.push(contribution),
			},
		} as unknown as PluginContext;

		plugin.activate?.(ctx);

		expect([...tools.keys()]).toEqual(["generate-video"]);
		expect(inputActions).toEqual([
			expect.objectContaining({
				id: "video-mode",
				label: "%action.videoMode.label%",
				requiresActiveTool: "generate_video",
			}),
		]);
		expect(cardRenderers).toEqual([
			expect.objectContaining({
				type: "video-gen:preview",
				title: "%card.videoPreview.title%",
			}),
		]);
		expect(activityTabs).toEqual([
			expect.objectContaining({
				id: "history",
				label: "%tab.history.label%",
				initiallyVisible: false,
			}),
		]);
	});

	it("ships independent manifest identity and version", () => {
		const root = join(import.meta.dirname, "..");
		const manifest = JSON.parse(readFileSync(join(root, "plugin.json"), "utf8")) as {
			id: string;
			version: string;
		};
		const ability = JSON.parse(readFileSync(join(root, "ability.json"), "utf8")) as {
			slug: string;
			version: string;
		};
		const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
			name: string;
			version: string;
		};
		expect(manifest.id).toBe("video-gen");
		expect(manifest.version).toBe("0.1.0");
		expect(ability.slug).toBe("video-gen");
		expect(ability.version).toBe(manifest.version);
		expect(pkg.name).toBe("@astravia/plugin-video-gen");
		expect(pkg.version).toBe(manifest.version);
	});
});
