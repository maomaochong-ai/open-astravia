import type { AddMarketplaceSourceInput, OpenMarketplaceCatalog, UpdateMarketplaceSourceInput } from "@preload/api";
import { i18n } from "@shared/i18n";
import { useCallback, useEffect, useRef, useState } from "react";

const EMPTY_CATALOG: OpenMarketplaceCatalog = { sources: [], snapshots: [], abilities: [], failedSourceIds: [] };

/** Owns GitHub catalog reads and mutations; all entry points share the same request ordering. */
export function useOpenMarketplaceData() {
	const [catalog, setCatalog] = useState<OpenMarketplaceCatalog>(EMPTY_CATALOG);
	const [refreshing, setRefreshing] = useState(false);
	const [loadFailed, setLoadFailed] = useState(false);
	const generation = useRef(0);
	const active = useRef(0);
	const mounted = useRef(true);
	const pendingUpdate = useRef(false);

	const run = useCallback(async (task: () => Promise<OpenMarketplaceCatalog>): Promise<OpenMarketplaceCatalog> => {
		const ticket = ++generation.current;
		active.current++;
		setRefreshing(true);
		try {
			const value = await task();
			if (mounted.current && ticket === generation.current) {
				setCatalog(value);
				setLoadFailed(false);
			}
			return value;
		} catch (error) {
			if (mounted.current && ticket === generation.current) setLoadFailed(true);
			throw error;
		} finally {
			active.current--;
			if (mounted.current && active.current === 0) setRefreshing(false);
		}
	}, []);

	const load = useCallback(
		(force: boolean) =>
			run(() =>
				force
					? window.astravia.abilities.refreshOpenMarketplaces()
					: window.astravia.abilities.listOpenMarketplaces(),
			),
		[run],
	);

	const refreshSource = useCallback(
		async (id: string): Promise<void> => {
			await run(async () => {
				await window.astravia.abilities.refreshMarketplaceSource(id);
				return window.astravia.abilities.listOpenMarketplaces();
			});
		},
		[run],
	);

	const addSource = useCallback(
		async (input: AddMarketplaceSourceInput): Promise<void> => {
			await run(async () => {
				const source = await window.astravia.abilities.addMarketplaceSource(input);
				// A valid source remains configured when syncing fails, so the user can retry it.
				await window.astravia.abilities.refreshMarketplaceSource(source.id);
				return window.astravia.abilities.listOpenMarketplaces();
			});
		},
		[run],
	);

	const updateSource = useCallback(
		async (id: string, input: UpdateMarketplaceSourceInput): Promise<void> => {
			await run(async () => {
				await window.astravia.abilities.updateMarketplaceSource(id, input);
				if (input.ref !== undefined || input.enabled === true)
					await window.astravia.abilities.refreshMarketplaceSource(id);
				return window.astravia.abilities.listOpenMarketplaces();
			});
		},
		[run],
	);

	const removeSource = useCallback(
		async (id: string): Promise<void> => {
			await run(async () => {
				await window.astravia.abilities.removeMarketplaceSource(id);
				return window.astravia.abilities.listOpenMarketplaces();
			});
		},
		[run],
	);

	const clearCredential = useCallback(
		async (id: string): Promise<void> => {
			await run(async () => {
				await window.astravia.abilities.clearMarketplaceSourceCredential(id);
				return window.astravia.abilities.listOpenMarketplaces();
			});
		},
		[run],
	);

	useEffect(() => {
		mounted.current = true;
		const unsubscribe = window.astravia.abilities.onOpenMarketplacesUpdated(() => {
			if (active.current > 0) pendingUpdate.current = true;
			else void load(false).catch(() => undefined);
		});
		return () => {
			mounted.current = false;
			generation.current++;
			unsubscribe();
		};
	}, [load]);

	useEffect(() => {
		if (!refreshing && pendingUpdate.current) {
			pendingUpdate.current = false;
			void load(false).catch(() => undefined);
		}
	}, [load, refreshing]);

	// 单个来源同步失败（含尚未创建的社区仓库）只在「来源管理」里按来源展示和重试，
	// 不拼进页顶常驻错误；只有整个列表读取失败才影响页面可用性。
	const error = loadFailed ? i18n.t("abilities:error.loadFailed") : null;
	return { catalog, refreshing, error, load, refreshSource, addSource, updateSource, removeSource, clearCredential };
}
