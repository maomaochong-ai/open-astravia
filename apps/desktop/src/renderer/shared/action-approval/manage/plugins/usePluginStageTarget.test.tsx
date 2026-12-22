// @vitest-environment jsdom
import { renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { InstalledPlugin } from "@preload/api.js";
import { usePluginStageTarget } from "./usePluginStageTarget";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

function plugin(overrides: Partial<InstalledPlugin>): InstalledPlugin {
	return {
		id: "acme.plugin",
		name: "Acme Tools",
		version: "1.0.0",
		activeVersion: "1.0.0",
		defaultLocale: "zh",
		locales: {},
		enabled: true,
		source: "remote",
		...overrides,
	} as unknown as InstalledPlugin;
}

it("resolves a %key% name through the plugin catalog instead of showing the placeholder", async () => {
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			plugins: {
				list: async () => [plugin({ name: "%plugin.name%", locales: { zh: { "plugin.name": "真实名" } } })],
			},
		},
	});
	const { result } = renderHook(() => usePluginStageTarget("acme.plugin"));
	await waitFor(() => expect(result.current.plugin).not.toBeNull());
	expect(result.current.name).toBe("真实名");
});

it("falls back to the plugin id when the %key% cannot be resolved", async () => {
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: { plugins: { list: async () => [plugin({ name: "%missing.name%", locales: {} })] } },
	});
	const { result } = renderHook(() => usePluginStageTarget("acme.plugin"));
	await waitFor(() => expect(result.current.plugin).not.toBeNull());
	expect(result.current.name).toBe("acme.plugin");
});

it("keeps a literal name unchanged", async () => {
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: { plugins: { list: async () => [plugin({ name: "Acme Tools" })] } },
	});
	const { result } = renderHook(() => usePluginStageTarget("acme.plugin"));
	await waitFor(() => expect(result.current.plugin).not.toBeNull());
	expect(result.current.name).toBe("Acme Tools");
});
