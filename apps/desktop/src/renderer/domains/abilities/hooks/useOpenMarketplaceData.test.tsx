// @vitest-environment jsdom
import type { OpenMarketplaceCatalog } from "@preload/api";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	i18n: { t: (key: string) => key },
}));
vi.mock("@shared/i18n", () => ({ i18n: mocks.i18n }));
import { useOpenMarketplaceData } from "./useOpenMarketplaceData";

function catalog(failedSourceIds: string[] = []): OpenMarketplaceCatalog {
	const source = {
		id: "community",
		name: "Astravia Community",
		type: "github" as const,
		repository: "https://github.com/maomaochong-ai/astravia-community",
		archiveUrl: "https://github.com/maomaochong-ai/astravia-community/archive/refs/heads/main.zip",
		ref: "main",
		enabled: true,
		builtin: true,
		autoUpdate: true,
		priority: 100,
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
	};
	return {
		sources: [source],
		snapshots: [],
		abilities: [],
		failedSourceIds,
	};
}

const api = {
	listOpenMarketplaces: vi.fn(),
	refreshOpenMarketplaces: vi.fn(),
	refreshMarketplaceSource: vi.fn(),
	addMarketplaceSource: vi.fn(),
	updateMarketplaceSource: vi.fn(),
	removeMarketplaceSource: vi.fn(),
	clearMarketplaceSourceCredential: vi.fn(),
	onOpenMarketplacesUpdated: vi.fn(() => () => undefined),
};

beforeEach(() => {
	vi.clearAllMocks();
	api.listOpenMarketplaces.mockResolvedValue(catalog());
	api.refreshOpenMarketplaces.mockResolvedValue(catalog());
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: { abilities: api },
	});
	vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe("useOpenMarketplaceData", () => {
	it("keeps per-source failure state without exposing a persistent top error", async () => {
		api.listOpenMarketplaces.mockResolvedValue(catalog(["community"]));
		const { result } = renderHook(() => useOpenMarketplaceData());
		await act(async () => {
			await result.current.load(false);
		});
		expect(result.current.catalog.failedSourceIds).toEqual(["community"]);
		expect(result.current.error).toBeNull();
	});

	it("reports loadFailed only when the catalog request itself fails, and clears it on success", async () => {
		api.listOpenMarketplaces.mockRejectedValueOnce(new Error("ipc failed"));
		const { result } = renderHook(() => useOpenMarketplaceData());
		await act(async () => {
			await expect(result.current.load(false)).rejects.toThrow("ipc failed");
		});
		expect(result.current.error).toBe("abilities:error.loadFailed");

		await act(async () => {
			await result.current.load(false);
		});
		expect(result.current.error).toBeNull();
	});

	it("keeps failedSourceIds after refreshing a single source fails so it can be retried", async () => {
		api.listOpenMarketplaces.mockResolvedValueOnce(catalog(["community"]));
		api.refreshMarketplaceSource.mockResolvedValueOnce(undefined);
		const { result } = renderHook(() => useOpenMarketplaceData());
		await act(async () => {
			await result.current.load(false);
		});
		expect(result.current.catalog.failedSourceIds).toEqual(["community"]);

		api.listOpenMarketplaces.mockResolvedValueOnce(catalog(["community"]));
		await act(async () => {
			await result.current.refreshSource("community");
		});
		expect(api.refreshMarketplaceSource).toHaveBeenCalledWith("community");
		expect(result.current.catalog.failedSourceIds).toEqual(["community"]);
		expect(result.current.error).toBeNull();
	});
});
