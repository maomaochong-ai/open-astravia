// @vitest-environment jsdom
import type { AbilityLedger, OpenMarketplaceAbility } from "@preload/api";
import { i18n } from "@shared/i18n";
import { abilityUpdateCountAtom } from "@shared/store/atoms";
import { act, renderHook } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import type { PropsWithChildren } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useAbilityUpdateWatch } from "./useAbilityUpdateWatch";

const REPOSITORY = "https://github.com/example/abilities";
const ORIGIN = {
	kind: "github-marketplace",
	sourceId: "official",
	marketplace: "abilities",
	marketplaceVersion: "1",
	repository: REPOSITORY,
} as const;

let ledger: AbilityLedger;
let catalogReads: number;
let notifyMarketplace: () => void;
let failLedger: boolean;

function marketSkill(slug: string): OpenMarketplaceAbility {
	return {
		slug,
		type: "skill",
		name: slug,
		description: "",
		license: "MIT",
		version: "2.0.0",
		configVersion: 1,
		author: "",
		icon: "",
		category: "",
		tags: [],
		config: {},
		detail: {},
		origin: ORIGIN,
	} as OpenMarketplaceAbility;
}

/** 从市场装过的技能；市场上都是 2.0.0。 */
function installed(versions: Record<string, string>): AbilityLedger {
	return Object.fromEntries(
		Object.entries(versions).map(([slug, version]) => [
			`skill:${slug}`,
			{ version, catalogId: `github:official:skill:${slug}`, origin: ORIGIN },
		]),
	) as unknown as AbilityLedger;
}

beforeEach(async () => {
	vi.useFakeTimers();
	if (!i18n.isInitialized) await i18n.init({ lng: "zh", resources: {} });
	ledger = {};
	catalogReads = 0;
	failLedger = false;
	const source = { id: "official", name: "官方市场", type: "github", repository: REPOSITORY, enabled: true };
	Object.assign(window, {
		astravia: {
			abilities: {
				getLedger: async () => {
					if (failLedger) throw new Error("busy");
					return ledger;
				},
				listLocalPresentations: async () => ({}),
				getOpenMcpSetupStatus: async () => ({}),
				listOpenMarketplaces: async () => {
					catalogReads += 1;
					return {
						sources: [source],
						failedSourceIds: [],
						abilities: [],
						snapshots: [
							{ sourceId: "official", source, repository: REPOSITORY, abilities: ["a", "b", "c"].map(marketSkill) },
						],
					};
				},
				onOpenMarketplacesUpdated: (handler: () => void) => {
					notifyMarketplace = handler;
					return () => undefined;
				},
			},
			skills: {
				getMarketManifest: async () =>
					Object.fromEntries(
						Object.keys(ledger).map((key) => [key.slice("skill:".length), { source: "market", enabled: true }]),
					),
				list: async () => [],
				onChanged: () => () => undefined,
			},
			plugins: { listAll: async () => [], onPluginsChanged: () => () => undefined },
			mcp: { get: async () => ({ mcpServers: {} }) },
		},
	});
});

afterEach(() => vi.useRealTimers());

function watch() {
	const store = createStore();
	renderHook(() => useAbilityUpdateWatch(), {
		wrapper: ({ children }: PropsWithChildren) => <Provider store={store}>{children}</Provider>,
	});
	return { count: () => store.get(abilityUpdateCountAtom), settle: () => act(() => vi.advanceTimersByTimeAsync(3_000)) };
}

it("counts installed extensions that are behind the marketplace, and follows later changes", async () => {
	ledger = installed({ a: "1.0.0", b: "1.0.0", c: "2.0.0" });
	const { count, settle } = watch();
	await settle();
	expect(count()).toBe(2);

	ledger = installed({ a: "2.0.0", b: "2.0.0", c: "2.0.0" });
	notifyMarketplace();
	await settle();
	expect(count()).toBe(0);
});

it("checks once for a burst of notifications", async () => {
	ledger = installed({ a: "1.0.0" });
	const { settle } = watch();
	await settle();
	for (let index = 0; index < 5; index += 1) notifyMarketplace();
	await settle();
	expect(catalogReads).toBe(2);
});

it("does not touch the marketplace when nothing was installed from it", async () => {
	const { count, settle } = watch();
	await settle();
	expect(count()).toBe(0);
	expect(catalogReads).toBe(0);
});

it("keeps the last count when a check fails", async () => {
	ledger = installed({ a: "1.0.0" });
	const { count, settle } = watch();
	await settle();
	failLedger = true;
	notifyMarketplace();
	await settle();
	expect(count()).toBe(1);
});
