export type PluginAbilityType = "skill" | "mcp" | "plugin" | "bundle";
export type PluginAbilitySearchField = "slug" | "name" | "description" | "tags";

/** An entry of the Abilities page: from a marketplace, built into Astravia, or found on this computer. */
export interface PluginAbilityInfo {
	/** Unique across marketplaces, unlike `slug`. */
	readonly id: string;
	readonly type: PluginAbilityType;
	readonly slug: string;
	/** Localized to the interface language, like everything the search looks at. */
	readonly name: string;
	readonly description: string;
	readonly tags: readonly string[];
	readonly category: string;
	readonly author: string;
	readonly version: string;
	readonly source: {
		readonly kind: "market" | "builtin" | "local";
		/** Marketplace name and repository, for `"market"`. */
		readonly name?: string;
		readonly repository?: string;
	};
	readonly installed: boolean;
	readonly enabled: boolean;
	/** `0` when the marketplace does not report it. */
	readonly downloads: number;
	/** Fields that contain the query. Empty without a query. */
	readonly matchedFields: readonly PluginAbilitySearchField[];
}

export interface PluginAbilityQuery {
	/** Case-insensitive substring, exactly like the search box on the Abilities page. */
	readonly query?: string;
	readonly types?: readonly PluginAbilityType[];
	readonly installed?: boolean;
	/** At most 500. Defaults to 100. */
	readonly limit?: number;
}

export interface PluginAbilityResult {
	/** In the order the Abilities page shows them. */
	readonly items: readonly PluginAbilityInfo[];
	/** Matches before `limit` was applied. */
	readonly total: number;
}

/** Read-only view of the Abilities page. Requires `abilities.read` and Plugin API `^2.23.0`. */
export interface PluginAbilitiesApi {
	/** Uses the marketplace catalogs Astravia has cached and may refresh stale ones over the network. */
	list(query?: PluginAbilityQuery): Promise<PluginAbilityResult>;
}
