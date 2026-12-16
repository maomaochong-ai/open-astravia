import { definePlugin, type PluginDefinition } from "@astravia-org/plugin-sdk";
import {
	createInstance,
	type ModuleFederation,
	type ModuleFederationRuntimePlugin,
} from "@module-federation/enhanced/runtime";
import type { InstalledPlugin } from "@preload/api";
import { extractPluginReloadToken, normalizePluginModule } from "./plugin-module-contract";
import { createPluginRuntimeShared } from "./plugin-shared-modules";

let moduleFederationHost: ModuleFederation | undefined;
const registeredRemotes = new Map<string, { entry: string }>();
const remoteReloadTokens = new Map<string, string>();
const pluginDevRuntimePromises = new Map<string, Promise<void>>();

/** 带代码的插件：`entryUrl` 与 `moduleFederation` 由清单校验保证同时存在。 */
export type PluginWithCode = InstalledPlugin & Required<Pick<InstalledPlugin, "entryUrl" | "moduleFederation">>;

function hasCode(plugin: InstalledPlugin): plugin is PluginWithCode {
	return plugin.entryUrl !== undefined && plugin.moduleFederation !== undefined;
}

/** 只带主题的插件没有代码可跑；主题由宿主直接从插件清单读取。 */
const CODELESS_PLUGIN = definePlugin({ activate: () => undefined });

interface PluginDevModuleGlobal {
	__ASTRAVIA_PLUGIN_DEV_MODULES__?: Map<string, unknown>;
}

async function ensurePluginDevRuntime(plugin: InstalledPlugin): Promise<void> {
	const origin = plugin.devWatch?.origin;
	if (!origin) return;
	let pending = pluginDevRuntimePromises.get(origin);
	if (!pending) {
		pending = import(/* @vite-ignore */ `${origin}/@astravia-plugin-dev-preamble`)
			.then(() => undefined)
			.catch((error: unknown) => {
				pluginDevRuntimePromises.delete(origin);
				throw error;
			});
		pluginDevRuntimePromises.set(origin, pending);
	}
	await pending;
}

function getLatestPluginDevModule(pluginId: string): unknown {
	return (globalThis as typeof globalThis & PluginDevModuleGlobal).__ASTRAVIA_PLUGIN_DEV_MODULES__?.get(pluginId);
}

/** Propagates the manifest reload token to the federation remote entry URL. */
function createReloadBustPlugin(): ModuleFederationRuntimePlugin {
	return {
		name: "astravia-reload-bust",
		afterResolve(args) {
			const token = remoteReloadTokens.get(args.remoteInfo.name);
			if (token && args.remoteInfo.entry && !args.remoteInfo.entry.includes("reloadBust=")) {
				const separator = args.remoteInfo.entry.includes("?") ? "&" : "?";
				args.remoteInfo.entry = `${args.remoteInfo.entry}${separator}reloadBust=${encodeURIComponent(token)}`;
			}
			return args;
		},
	};
}

function getModuleFederationHost(): ModuleFederation {
	moduleFederationHost ??= createInstance({
		name: "astravia_plugin_host",
		remotes: [],
		shared: createPluginRuntimeShared(),
		shareStrategy: "loaded-first",
		plugins: [createReloadBustPlugin()],
	});
	return moduleFederationHost;
}

async function assertPluginEntryFetchable(plugin: PluginWithCode): Promise<void> {
	try {
		const response = await fetch(plugin.entryUrl, { cache: "no-store" });
		if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
		const contentType = response.headers.get("content-type") ?? "";
		if (!contentType.includes("json")) {
			throw new Error(`Unexpected content type: ${contentType || "unknown"}`);
		}
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		throw new Error(`Plugin entry is not fetchable: ${plugin.entryUrl}; ${message}`);
	}
}

/**
 * Describes the Module Federation remote of an installed plugin.
 *
 * The plugin id must never become the remote alias: federation rejects a remote
 * whose alias is the prefix of another remote's name or alias at registration
 * time, so `alias: plugin.id` let a plugin such as `github-workbench` disable the
 * system `git` plugin. The alias is not needed for lookup either, since modules
 * are requested as `remoteName/expose`.
 */
export function createPluginFederationRemote(plugin: PluginWithCode): { name: string; entry: string } {
	return { name: plugin.moduleFederation.remoteName, entry: plugin.entryUrl };
}

async function loadPluginModule(plugin: PluginWithCode): Promise<unknown> {
	const moduleFederation = plugin.moduleFederation;
	await ensurePluginDevRuntime(plugin);
	const host = getModuleFederationHost();
	const remote = createPluginFederationRemote(plugin);
	const reloadToken = extractPluginReloadToken(plugin.entryUrl);
	if (reloadToken) remoteReloadTokens.set(remote.name, reloadToken);
	else remoteReloadTokens.delete(remote.name);
	const registeredRemote = registeredRemotes.get(remote.name);
	if (!registeredRemote || registeredRemote.entry !== remote.entry) {
		host.registerRemotes([remote], registeredRemote ? { force: true } : undefined);
		registeredRemotes.set(remote.name, { entry: remote.entry });
	}
	const expose = moduleFederation.expose.replace(/^\.\//, "");
	const loaded = await host.loadRemote<unknown>(`${moduleFederation.remoteName}/${expose}`, { from: "runtime" });
	if (loaded == null) {
		throw new Error(`Module Federation remote returned null: ${moduleFederation.remoteName}/${expose}`);
	}
	return getLatestPluginDevModule(plugin.id) ?? loaded;
}

export async function loadPluginDefinition(plugin: InstalledPlugin): Promise<PluginDefinition> {
	if (!hasCode(plugin)) return CODELESS_PLUGIN;
	await assertPluginEntryFetchable(plugin);
	return normalizePluginModule(await loadPluginModule(plugin));
}
