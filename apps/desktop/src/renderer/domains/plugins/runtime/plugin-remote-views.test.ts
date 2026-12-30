// @vitest-environment jsdom
import { beforeEach, expect, it } from "vitest";
import { createRemoteViewSlotPublisher } from "./plugin-remote-views";

let published: Array<Array<{ toolName: string; pluginId: string }>>;

beforeEach(() => {
	published = [];
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			plugins: {
				setRemoteViewSlots: async (list: Array<{ toolName: string; pluginId: string }>) => {
					published.push(list);
				},
			},
		},
	});
});

it("publishes standalone views to phones and skips foldable process rows", () => {
	const publish = createRemoteViewSlotPublisher();
	const standalone = { toolName: "render_ui", pluginId: "gen-ui" };
	const foldable = { toolName: "log_step", pluginId: "gen-ui", foldable: true };

	publish([standalone, foldable]);
	publish([standalone, { ...foldable, toolName: "log_step_again" }]);
	expect(published).toHaveLength(1);
	expect(published[0]).toEqual([{ toolName: "render_ui", pluginId: "gen-ui" }]);

	publish([]);
	expect(published).toHaveLength(2);
	expect(published[1]).toEqual([]);
});
