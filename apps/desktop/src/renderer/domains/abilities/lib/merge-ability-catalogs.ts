import type {
	GitHubMarketplaceOrigin,
	MarketplaceTrust,
	OpenMarketplaceAbility,
	OpenMarketplaceSourceSnapshot,
} from "@preload/api";
import type { MarketAbility } from "@shared/lib/api";
import type { AbilityCatalogSource, CommunityTrust } from "../types";

export type OpenCatalogMarketAbility = MarketAbility & {
	listed?: boolean;
	origin: GitHubMarketplaceOrigin;
	configVersion: number;
	trust?: MarketplaceTrust;
	catalogSource: Extract<AbilityCatalogSource, { kind: "github" }>;
};

export type CatalogMarketAbility = MarketAbility & {
	catalogSource: AbilityCatalogSource;
};

function toMarketAbility(
	ability: OpenMarketplaceAbility,
	snapshot: OpenMarketplaceSourceSnapshot,
): OpenCatalogMarketAbility {
	return {
		listed: ability.listed,
		slug: ability.slug,
		type: ability.type,
		name: ability.name,
		description: ability.description,
		license: ability.license,
		version: ability.version,
		author: ability.author,
		icon: ability.icon,
		category: ability.category,
		category_i18n: ability.categoryI18n,
		tags: ability.tags,
		sha256: "",
		download_count: ability.downloadCount ?? 0,
		config: ability.config,
		detail: ability.detail,
		updated_at: snapshot.syncedAt ?? "",
		origin: ability.origin,
		configVersion: ability.configVersion,
		...(ability.trust ? { trust: ability.trust } : {}),
		catalogSource: {
			kind: "github",
			id: snapshot.sourceId,
			name: snapshot.source.name,
			repository: snapshot.repository,
			...(snapshot.source.community ? { community: true } : {}),
		},
	};
}

function toServerMarketAbility(ability: MarketAbility): CatalogMarketAbility {
	return {
		...ability,
		catalogSource: { kind: "server", id: "server" },
	};
}

export function getMarketCatalogSource(ability: MarketAbility): AbilityCatalogSource {
	const candidate = ability as Partial<CatalogMarketAbility>;
	return candidate.catalogSource ?? { kind: "server", id: "server" };
}

export function buildMarketAbilityId(ability: Pick<MarketAbility, "slug" | "type">): string {
	const source = getMarketCatalogSource(ability as MarketAbility);
	return `${source.kind}:${source.id}:${ability.type}:${ability.slug}`;
}

/**
 * 服务端与每个 GitHub 来源都保留独立目录行。
 * 来源优先级只决定展示顺序，不再用于覆盖同 type + slug 的其它来源。
 */
export function mergeAbilityCatalogs(
	serverAbilities: MarketAbility[],
	snapshots: OpenMarketplaceSourceSnapshot[],
): MarketAbility[] {
	const merged: MarketAbility[] = serverAbilities.map(toServerMarketAbility);
	for (const snapshot of snapshots) {
		for (const ability of snapshot.abilities) {
			merged.push(toMarketAbility(ability, snapshot));
		}
	}
	return merged;
}

export function getOpenCatalogOrigin(ability: MarketAbility): GitHubMarketplaceOrigin | undefined {
	const candidate = ability as MarketAbility & { origin?: GitHubMarketplaceOrigin };
	return candidate.origin?.kind === "github-marketplace" ? candidate.origin : undefined;
}

/** 社区条目没有标记就是未审核；其它来源没有这个概念。 */
export function getCommunityTrust(ability: MarketAbility): CommunityTrust | undefined {
	const { catalogSource, trust } = ability as Partial<OpenCatalogMarketAbility>;
	return catalogSource?.community ? (trust ?? "unreviewed") : undefined;
}

/** Catalog membership enables installation; independent listing only controls discovery. */
export function isMarketAbilityListed(ability: MarketAbility): boolean {
	return (ability as Partial<OpenCatalogMarketAbility>).listed !== false;
}
