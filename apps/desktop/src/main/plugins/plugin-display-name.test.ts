import { describe, expect, it } from "vitest";
import { pluginDisplayName } from "./plugin-display-name.js";

const locales = {
	zh: { "plugin.name": "预设智能体" },
	en: { "plugin.name": "Preset Agents" },
};

describe("pluginDisplayName", () => {
	it("resolves a %key% name in the current UI language", () => {
		const plugin = { id: "preset-agent", name: "%plugin.name%", locales, defaultLocale: "zh" };
		expect(pluginDisplayName(plugin, "en")).toBe("Preset Agents");
		expect(pluginDisplayName(plugin, "zh")).toBe("预设智能体");
	});

	it("falls back to the plugin id when no catalog has the key", () => {
		expect(pluginDisplayName({ id: "kanban", name: "%plugin.name%" }, "en")).toBe("kanban");
	});

	it("returns literal names unchanged", () => {
		expect(pluginDisplayName({ id: "kanban", name: "Kanban" }, "en")).toBe("Kanban");
	});
});
