import type {
	AbilityBlock,
	AbilityLedger,
	AbilityLedgerEntry,
	MarketplaceBlockEntry,
	MarketplaceBlockedRepository,
} from "../../../preload/api-types/abilities.js";
import { COMMUNITY_MARKETPLACE_SOURCE_ID } from "./official-marketplace-source.js";

export interface MarketplaceBlockListDependencies {
	readLedger(): AbilityLedger;
	/** `undefined` lifts the block. */
	setBlock(pluginId: string, block: AbilityBlock | undefined): void;
	isEnabled(pluginId: string): boolean;
	disable(pluginId: string): void;
}

/** Nobody else watches plugins installed straight from a repository, so the community index covers them too. */
function isCoveredBy(sourceId: string, origin: AbilityLedgerEntry["origin"]): boolean {
	if (origin?.kind === "github-repository") return sourceId === COMMUNITY_MARKETPLACE_SOURCE_ID;
	return origin?.kind === "github-marketplace" && origin.sourceId === sourceId;
}

function findBlock(pluginId: string, entry: AbilityLedgerEntry, blocked: MarketplaceBlocks): AbilityBlock | undefined {
	const { origin } = entry;
	const repository =
		origin?.kind === "github-repository"
			? blocked.repositories.find(
					(item) =>
						item.id === origin.repositoryId || item.repository.toLowerCase() === origin.repository.toLowerCase(),
				)
			: undefined;
	return (
		repository ??
		blocked.plugins.find(
			(item) => item.slug === pluginId && (!item.versions || item.versions.includes(entry.version)),
		)
	);
}

export interface MarketplaceBlocks {
	plugins: readonly MarketplaceBlockEntry[];
	repositories: readonly MarketplaceBlockedRepository[];
}

function installedFrom(ledger: AbilityLedger, sourceId: string) {
	return Object.entries(ledger).flatMap(([key, entry]) =>
		key.startsWith("plugin:") && isCoveredBy(sourceId, entry.origin)
			? [{ pluginId: key.slice("plugin:".length), entry }]
			: [],
	);
}

export function hasPluginsFromSource(ledger: AbilityLedger, sourceId: string): boolean {
	return installedFrom(ledger, sourceId).length > 0;
}

/**
 * Turns off installed plugins their index has blocked. Only plugins installed from that same source
 * are touched: another author may use the id elsewhere. A lifted block leaves the plugin off, because
 * turning code back on is the user's decision.
 */
export function applyMarketplaceBlockList(
	sourceId: string,
	blocked: MarketplaceBlocks,
	dependencies: MarketplaceBlockListDependencies,
): void {
	for (const { pluginId, entry } of installedFrom(dependencies.readLedger(), sourceId)) {
		const match = findBlock(pluginId, entry, blocked);
		if (!match) {
			if (entry.blocked) dependencies.setBlock(pluginId, undefined);
			continue;
		}
		const block: AbilityBlock = match.reason ? { reason: match.reason } : {};
		if (JSON.stringify(entry.blocked) !== JSON.stringify(block)) dependencies.setBlock(pluginId, block);
		if (dependencies.isEnabled(pluginId)) dependencies.disable(pluginId);
	}
}
