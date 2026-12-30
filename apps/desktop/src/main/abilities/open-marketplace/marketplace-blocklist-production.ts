import type { MarketplaceBlockEntry, MarketplaceBlockedRepository } from "../../../preload/api-types/abilities.js";
import { listPlugins, setPluginEnabled } from "../../plugins/plugin-catalog.js";
import { readAbilityLedger, setPluginLedgerBlock } from "../ability-ledger.js";
import { applyMarketplaceBlockList } from "./marketplace-blocklist.js";

export function applyMarketplaceBlockListInDesktop(
	sourceId: string,
	blocked: readonly MarketplaceBlockEntry[],
	blockedRepositories: readonly MarketplaceBlockedRepository[],
): void {
	applyMarketplaceBlockList(
		sourceId,
		{ plugins: blocked, repositories: blockedRepositories },
		{
			readLedger: readAbilityLedger,
			setBlock: setPluginLedgerBlock,
			isEnabled: (pluginId) => listPlugins().some((plugin) => plugin.id === pluginId && plugin.enabled),
			disable: (pluginId) => void setPluginEnabled(pluginId, false),
		},
	);
}
