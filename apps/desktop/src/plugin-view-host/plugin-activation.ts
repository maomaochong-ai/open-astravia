import type { PluginI18nContextValue, PluginLocales, PluginToolCallSlotContribution } from "@astravia-org/plugin-sdk";
import { createInstance, type ModuleFederation } from "@module-federation/enhanced/runtime";
import { normalizePluginModule } from "../renderer/domains/plugins/runtime/plugin-module-contract";
import { createPluginRuntimeShared } from "../renderer/domains/plugins/runtime/plugin-shared-modules";
import type { LocaleStore } from "./locale-store";
import type { NativeBridge } from "./native-bridge";
import { loadPluginStyles } from "./plugin-styles";
import { pluginFileUrl } from "./plugin-url";
import type { RemotePluginBundle } from "./protocol";
import { createRenderOnlyContext } from "./render-ctx";

export interface ActivatedPlugin {
	readonly toolCallSlots: readonly PluginToolCallSlotContribution[];
	readonly i18n: PluginI18nContextValue;
}

export interface ActivatePluginOptions {
	bundle: RemotePluginBundle;
	bridge: NativeBridge;
	locale: LocaleStore;
	/** 相对路径与 `/plugins/...` 都以它为基准，生产里是 `location.href`。 */
	baseUrl: string;
}

let federation: ModuleFederation | undefined;

function getFederation(): ModuleFederation {
	federation ??= createInstance({
		name: "astravia_plugin_view_host",
		remotes: [],
		shared: createPluginRuntimeShared(),
		shareStrategy: "loaded-first",
	});
	return federation;
}

async function assertEntryFetchable(entryUrl: string): Promise<void> {
	let status: string;
	try {
		const response = await fetch(entryUrl);
		if (response.ok) return;
		status = `HTTP ${response.status}`;
	} catch (error) {
		status = error instanceof Error ? error.message : String(error);
	}
	throw new Error(`Plugin entry is not fetchable: ${entryUrl}; ${status}`);
}

/** 一份语言文件取不回来不该拦住整个视图：缺的语言退回默认语言，再退回键名。 */
async function fetchLocales(bundle: RemotePluginBundle, baseUrl: string): Promise<PluginLocales> {
	const entries = await Promise.all(
		Object.entries(bundle.locales).map(async ([code, path]) => {
			try {
				const response = await fetch(pluginFileUrl(bundle, path, baseUrl));
				if (!response.ok) throw new Error(`HTTP ${response.status}`);
				return [code, (await response.json()) as Record<string, string>] as const;
			} catch (error) {
				console.warn(`[plugin-view-host] locale ${code} of ${bundle.id} unavailable`, error);
				return null;
			}
		}),
	);
	return Object.fromEntries(entries.filter((entry) => entry !== null));
}

/** 加载插件的 Module Federation 包、注入样式、取语言文件并调用 `activate()`。每个插件只该调用一次。 */
export async function activatePlugin({
	bundle,
	bridge,
	locale,
	baseUrl,
}: ActivatePluginOptions): Promise<ActivatedPlugin> {
	const entryUrl = pluginFileUrl(bundle, bundle.entry, baseUrl);
	await assertEntryFetchable(entryUrl);

	const catalogs = { locales: await fetchLocales(bundle, baseUrl), defaultLocale: bundle.defaultLocale };
	loadPluginStyles(
		bundle.id,
		bundle.styles.map((path) => pluginFileUrl(bundle, path, baseUrl)),
	);

	const host = getFederation();
	host.registerRemotes([{ name: bundle.remoteName, entry: entryUrl }], { force: true });
	const expose = bundle.expose.replace(/^\.\//u, "");
	const loaded = await host.loadRemote<unknown>(`${bundle.remoteName}/${expose}`, { from: "runtime" });
	if (loaded == null) throw new Error(`Module Federation remote returned null: ${bundle.remoteName}/${expose}`);

	const { ctx, toolCallSlots } = createRenderOnlyContext({ bundle, bridge, locale, catalogs });
	await normalizePluginModule(loaded).activate(ctx);
	return { toolCallSlots, i18n: catalogs };
}
