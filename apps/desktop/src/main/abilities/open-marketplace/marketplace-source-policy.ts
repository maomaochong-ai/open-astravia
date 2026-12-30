import type { MarketplaceSource } from "../../../preload/api-types/abilities.js";
import { COMMUNITY_MARKETPLACE_SOURCE_ID } from "./official-marketplace-source.js";

/** Plugins nobody reviewed are offered, not imposed; the publisher's own source always stays. */
export function canDisableMarketplaceSource(source: Pick<MarketplaceSource, "id" | "builtin">): boolean {
	return !source.builtin || source.id === COMMUNITY_MARKETPLACE_SOURCE_ID;
}

/**
 * Reconcile distribution defaults without changing user-owned identities or switches.
 * Built-in sources are owned by the distribution: they are always present, and enabled unless the user may turn them off.
 */
export function reconcileMarketplaceSources(
	current: MarketplaceSource[],
	defaults: MarketplaceSource[],
	now: () => Date,
): { sources: MarketplaceSource[]; changed: boolean } {
	const sources = [...current];
	let changed = false;
	for (const configured of defaults.filter((source) => source.builtin)) {
		const repository = configured.repository.toLowerCase();
		// A manual source already owns this repository, including its branch and installation IDs.
		if (sources.some((source) => source.id !== configured.id && source.repository.toLowerCase() === repository))
			continue;
		const index = sources.findIndex((source) => source.id === configured.id);
		const existing = sources[index];
		if (!existing) {
			sources.push({ ...configured });
			changed = true;
			continue;
		}
		if (!existing.builtin) continue;
		if (
			existing.name === configured.name &&
			existing.repository === configured.repository &&
			existing.archiveUrl === configured.archiveUrl &&
			existing.ref === configured.ref &&
			existing.priority === configured.priority &&
			(existing.enabled || canDisableMarketplaceSource(existing))
		)
			continue;
		sources[index] = {
			...existing,
			name: configured.name,
			repository: configured.repository,
			archiveUrl: configured.archiveUrl,
			ref: configured.ref,
			priority: configured.priority,
			// 官方来源不可停用；历史数据里的停用状态在此复位。
			enabled: canDisableMarketplaceSource(existing) ? existing.enabled : true,
			updatedAt: now().toISOString(),
		};
		changed = true;
	}
	return { sources: sources.sort((a, b) => a.priority - b.priority), changed };
}
