import type { PluginDefinition } from "@astravia-org/plugin-sdk";
import type { InstalledPlugin } from "@preload/api";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	registerRemotes: vi.fn(),
	loadRemote: vi.fn(),
}));

vi.mock("@module-federation/enhanced/runtime", () => ({
	createInstance: () => ({
		registerRemotes: mocks.registerRemotes,
		loadRemote: mocks.loadRemote,
	}),
}));
vi.mock("./plugin-shared-modules", () => ({ createPluginRuntimeShared: () => ({}) }));

import { loadPluginDefinition } from "./plugin-module-loader";

afterEach(() => {
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

describe("loadPluginDefinition", () => {
	it("loads every plugin through its Module Federation remote", async () => {
		const activate = vi.fn<PluginDefinition["activate"]>();
		mocks.loadRemote.mockResolvedValue({ default: { activate } });
		const fetchMock = vi.fn().mockResolvedValue(
			new Response("{}", {
				status: 200,
				headers: { "content-type": "application/json" },
			}),
		);
		vi.stubGlobal("fetch", fetchMock);
		const plugin = {
			id: "single-loader",
			entryUrl: "astravia-plugin://single-loader/dist/mf-manifest.json?v=1",
			moduleFederation: { remoteName: "single_loader", expose: "./plugin" },
		} as unknown as InstalledPlugin;

		const definition = await loadPluginDefinition(plugin);

		expect(fetchMock).toHaveBeenCalledWith(plugin.entryUrl, { cache: "no-store" });
		// 不带 alias：federation 注册时拒绝「某个 remote 的 alias 是另一个 remote 名字的前缀」，
		// 而插件 id 恰好会构成这种前缀（`github-workbench` 曾因此把系统 `git` 顶掉）。
		// 查找走 `remoteName/expose`，不需要 alias。
		expect(mocks.registerRemotes).toHaveBeenCalledWith(
			[{ name: "single_loader", entry: plugin.entryUrl }],
			undefined,
		);
		expect(mocks.loadRemote).toHaveBeenCalledWith("single_loader/plugin", { from: "runtime" });
		expect(definition.activate).toBe(activate);
	});

	it("activates a theme pack that ships no code without fetching anything", async () => {
		vi.stubGlobal("fetch", () => Promise.reject(new Error("a theme pack has nothing to fetch")));
		const themePack = {
			id: "theme-pack",
			entryUrl: undefined,
			moduleFederation: undefined,
		} as unknown as InstalledPlugin;

		const definition = await loadPluginDefinition(themePack);

		expect(definition.activate).toBeTypeOf("function");
		expect(mocks.registerRemotes).not.toHaveBeenCalled();
	});
});
