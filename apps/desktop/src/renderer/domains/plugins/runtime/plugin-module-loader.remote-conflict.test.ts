import { createInstance } from "@module-federation/enhanced/runtime";
import type { InstalledPlugin } from "@preload/api";
import { describe, expect, it } from "vitest";
import { createPluginFederationRemote } from "./plugin-module-loader";

function installedPlugin(id: string, remoteName: string): InstalledPlugin {
	return {
		id,
		entryUrl: `astravia-plugin://${id}/dist/mf-manifest.json`,
		moduleFederation: { remoteName, expose: "./plugin" },
	} as unknown as InstalledPlugin;
}

function createHost() {
	return createInstance({ name: "astravia-plugin-host-test", remotes: [], shared: {} });
}

describe("plugin remotes registered with the real federation runtime", () => {
	// Federation rejects a remote whose alias is a prefix of another remote's name
	// or alias. Registering the remote with the plugin id as alias made the system
	// `git` plugin fail whenever a `github-workbench` style plugin was registered
	// first, which silently removed every Git surface from the app.
	it("keeps plugins whose id prefixes a system plugin name loadable", () => {
		const host = createHost();
		const workbench = createPluginFederationRemote(installedPlugin("github-workbench", "github_workbench"));
		const git = createPluginFederationRemote(installedPlugin("git", "git"));

		expect(() => host.registerRemotes([workbench])).not.toThrow();
		expect(() => host.registerRemotes([git])).not.toThrow();
		expect(host.options.remotes.map((remote) => remote.name)).toEqual(["github_workbench", "git"]);
	});

	it("keeps the system plugin loadable when the other plugin registers later", () => {
		const host = createHost();
		const git = createPluginFederationRemote(installedPlugin("git", "git"));
		const browserTools = createPluginFederationRemote(installedPlugin("browser-tools", "browser_tools"));

		expect(() => host.registerRemotes([git])).not.toThrow();
		expect(() => host.registerRemotes([browserTools])).not.toThrow();
		expect(host.options.remotes.map((remote) => remote.name)).toEqual(["git", "browser_tools"]);
	});
});
