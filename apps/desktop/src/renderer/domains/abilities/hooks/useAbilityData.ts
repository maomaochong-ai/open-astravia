/**
 * 能力页的原始数据源：市场行 + 安装台账 + 三条安装轨道的本地状态。
 * 只负责取数与刷新，条目组装在 lib/build-ability-items.ts。
 *
 * 首屏策略：本地安装态就绪即结束 loading（列表可出内置/已装项），
 * 服务端市场与开源市场在后台合并，避免网络把整表挡住转圈。
 */
import type {
	AbilityLedger,
	AddMarketplaceSourceInput,
	GitHubUpdates,
	InstalledPlugin,
	InstalledSkill,
	LocalAbilityPresentations,
	MarketplaceSource,
	OpenMarketplaceCatalog,
	SkillInfo,
	UpdateMarketplaceSourceInput,
} from "@preload/api";
import { cloudEnabled } from "@shared/components/cloud-slots";
import { i18n } from "@shared/i18n";
import type { MarketAbility } from "@shared/lib/api";
import { fetchMarketAbilities } from "@shared/lib/api";
import { authSignedInAtom } from "@shared/store/auth-atoms";
import { useAtomValue } from "jotai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { getOpenMarketplaceLoadState, shouldReportAbilityLoadFailure } from "../lib/ability-load-policy";
import { isReadonlyLocalSkillSource } from "../lib/local-skill-source-policy";
import { mergeAbilityCatalogs } from "../lib/merge-ability-catalogs";
import { useOpenMarketplaceData } from "./useOpenMarketplaceData";

export interface AbilityData {
	market: MarketAbility[];
	/** 已配置的 GitHub 市场来源（含内置默认源）。 */
	marketplaceSources: MarketplaceSource[];
	marketplaceCatalog: OpenMarketplaceCatalog;
	refreshMarketplaceSource: (id: string) => Promise<void>;
	ledger: AbilityLedger;
	/** 声明了安装后步骤的市场 MCP → 是否已完成，键为 `<sourceId>:<slug>`。 */
	mcpSetupStatus: Record<string, boolean>;
	/** 从 GitHub 仓库装的能力有哪些可更新。 */
	githubUpdates: GitHubUpdates;
	skillManifest: Record<string, InstalledSkill>;
	/** 通用 Agent / 内置 skill（只读展示）。 */
	localSkills: SkillInfo[];
	plugins: InstalledPlugin[];
	localPresentations: LocalAbilityPresentations;
	loading: boolean;
	refreshing: boolean;
	error: string | null;
	refresh: () => void;
	/** 安装完成后的轻量刷新：只读取本地安装态，不触发市场网络同步。 */
	refreshLocalInstallState: () => Promise<void>;
	addMarketplaceSource: (input: AddMarketplaceSourceInput) => Promise<void>;
	updateMarketplaceSource: (id: string, input: UpdateMarketplaceSourceInput) => Promise<void>;
	removeMarketplaceSource: (id: string) => Promise<void>;
	clearMarketplaceSourceCredential: (id: string) => Promise<void>;
}

export function useAbilityData(): AbilityData {
	const signedIn = useAtomValue(authSignedInAtom);
	// 云能力市场只在云构建且已登录时请求；未登录或开源构建不请求，也不提示加载失败。
	const cloudMarketplaceEnabled = cloudEnabled && signedIn;
	const [serverMarket, setServerMarket] = useState<MarketAbility[]>([]);
	const open = useOpenMarketplaceData();
	const loadOpen = open.load;
	const [serverFailed, setServerFailed] = useState(false);
	const [ledger, setLedger] = useState<AbilityLedger>({});
	const [skillManifest, setSkillManifest] = useState<Record<string, InstalledSkill>>({});
	const [localSkills, setLocalSkills] = useState<SkillInfo[]>([]);
	const [plugins, setPlugins] = useState<InstalledPlugin[]>([]);
	const [mcpSetupStatus, setMcpSetupStatus] = useState<Record<string, boolean>>({});
	const [githubUpdates, setGitHubUpdates] = useState<GitHubUpdates>({});
	const [localPresentations, setLocalPresentations] = useState<LocalAbilityPresentations>({});
	const [loading, setLoading] = useState(true);
	const [refreshing, setRefreshing] = useState(false);
	const [localFailed, setLocalFailed] = useState(false);
	const loadGenerationRef = useRef(0);

	const loadLocalState = useCallback(async () => {
		const warn = (label: string, reason: unknown): void => {
			console.warn(`Ability local state partial load failed: ${label}`, reason);
		};
		// 任何一条本地轨道失败都不能把插件/技能/主题整页清空：各自回落空值，其余来源照常展示。
		return Promise.all([
			window.astravia.abilities.getLedger().catch((reason): AbilityLedger => {
				warn("ledger", reason);
				return {};
			}),
			window.astravia.abilities.listLocalPresentations().catch((reason): LocalAbilityPresentations => {
				warn("presentations", reason);
				return {};
			}),
			window.astravia.skills.getMarketManifest().catch((reason): Record<string, InstalledSkill> => {
				warn("skills manifest", reason);
				return {};
			}),
			window.astravia.skills.list().catch((reason): SkillInfo[] => {
				warn("skills", reason);
				return [];
			}),
			// 能力市场不按工作模式过滤：另一模式下已装的插件仍要出现在「我的」。
			window.astravia.plugins
				.listAll()
				.catch((reason): InstalledPlugin[] => {
					warn("plugins", reason);
					return [];
				}),
			window.astravia.abilities.getOpenMcpSetupStatus().catch((reason): Record<string, boolean> => {
				warn("mcp setup status", reason);
				return {};
			}),
		]);
	}, []);

	const applyLocalState = useCallback((value: Awaited<ReturnType<typeof loadLocalState>>) => {
		const [nextLedger, presentations, manifest, skills, installedPlugins, setupStatus] = value;
		setLocalFailed(false);
		setLedger(nextLedger);
		setLocalPresentations(presentations);
		setSkillManifest(manifest);
		setLocalSkills(skills.filter((skill) => isReadonlyLocalSkillSource(skill.source)));
		setPlugins(installedPlugins);
		setMcpSetupStatus(setupStatus);
	}, []);

	/** 要访问网络，单独在后台进行；查不到时保留已知的结果。 */
	const checkGitHubUpdates = useCallback((force: boolean) => {
		const check = window.astravia.abilities.checkGitHubUpdates;
		if (typeof check !== "function") return;
		check(force)
			.then(setGitHubUpdates)
			.catch((reason: unknown) => console.warn("GitHub ability update check failed", reason));
	}, []);

	const load = useCallback(
		(forceOpenMarketplaceRefresh: boolean) => {
			const generation = ++loadGenerationRef.current;
			setRefreshing(true);

			checkGitHubUpdates(forceOpenMarketplaceRefresh);
			const local = loadLocalState();

			// 云能力市场需要已登录且云服务编入构建；lite 构建或未登录时只保留 github 开放市场
			// （openMarketplaces）与本地来源。
			const remote = cloudMarketplaceEnabled ? fetchMarketAbilities() : Promise.resolve([]);
			const openResultPromise = loadOpen(forceOpenMarketplaceRefresh);

			// 本地态先落地并结束列表转圈；市场两条在后台合并。
			void local
				.then((value) => {
					if (generation !== loadGenerationRef.current) return;
					applyLocalState(value);
				})
				.catch((reason) => {
					if (generation !== loadGenerationRef.current) return;
					setLocalFailed(true);
					console.warn("Ability local state load failed", reason);
				})
				.finally(() => {
					if (generation !== loadGenerationRef.current) return;
					setLoading(false);
				});

			void remote
				.then((value) => {
					if (generation !== loadGenerationRef.current) return;
					setServerMarket(value);
					setServerFailed(false);
				})
				.catch((reason) => {
					if (generation !== loadGenerationRef.current) return;
					setServerFailed(true);
					console.warn("Ability server marketplace load failed", reason);
				});

			void Promise.allSettled([local, remote, openResultPromise]).finally(() => {
				if (generation !== loadGenerationRef.current) return;
				setRefreshing(false);
			});
		},
		[applyLocalState, checkGitHubUpdates, cloudMarketplaceEnabled, loadLocalState, loadOpen],
	);

	const refresh = useCallback(() => load(true), [load]);
	const refreshLocalInstallState = useCallback(async () => {
		const generation = ++loadGenerationRef.current;
		setRefreshing(true);
		try {
			const local = await loadLocalState();
			if (generation !== loadGenerationRef.current) return;
			applyLocalState(local);
			setLoading(false);
			// 刚更新或卸载的不再提示；间隔内只读已有结果。
			checkGitHubUpdates(false);
		} catch (reason) {
			if (generation !== loadGenerationRef.current) return;
			setLocalFailed(true);
			console.warn("Ability local state refresh failed", reason);
			throw reason;
		} finally {
			if (generation === loadGenerationRef.current) setRefreshing(false);
		}
	}, [applyLocalState, checkGitHubUpdates, loadLocalState]);
	// 内置 skill 的展示文案由主进程按当前语言给出（`skills:builtin.*`），切语言要重新取数。
	const { i18n: i18nInstance } = useTranslation();
	const language = i18nInstance.language;
	useEffect(() => {
		void language;
		load(false);
	}, [load, language]);

	// 插件加载/启用/停用后刷新本地安装态，避免启动早期列表暂时为空后一直不更新。
	useEffect(() => {
		const subscribe = window.astravia.plugins.onPluginsChanged;
		if (typeof subscribe !== "function") return;
		return subscribe((event) => {
			if (event?.reason === "dev-status") return;
			void refreshLocalInstallState().catch(() => undefined);
		});
	}, [refreshLocalInstallState]);

	const market = useMemo(
		() => mergeAbilityCatalogs(serverMarket, open.catalog.snapshots),
		[open.catalog.snapshots, serverMarket],
	);

	const openLoadState = getOpenMarketplaceLoadState(open.catalog);
	// 列表读取本身失败且没有可用缓存时算作「已尝试但不可用」，避免被误认为没配置来源而静默。
	const openState = open.error && !openLoadState.usable ? { attempted: true, usable: false } : openLoadState;
	const error = shouldReportAbilityLoadFailure({
		localFailed,
		server: { attempted: cloudMarketplaceEnabled, usable: cloudMarketplaceEnabled && !serverFailed },
		open: openState,
	})
		? i18n.t("abilities:error.loadFailed")
		: null;

	return {
		market,
		marketplaceSources: open.catalog.sources,
		marketplaceCatalog: open.catalog,
		ledger,
		mcpSetupStatus,
		githubUpdates,
		skillManifest,
		localSkills,
		plugins,
		localPresentations,
		loading,
		refreshing: refreshing || open.refreshing,
		// 单个来源或云市场失败只在各自入口展示，不常驻页顶。
		error,
		refresh,
		refreshLocalInstallState,
		addMarketplaceSource: open.addSource,
		updateMarketplaceSource: open.updateSource,
		removeMarketplaceSource: open.removeSource,
		clearMarketplaceSourceCredential: open.clearCredential,
		refreshMarketplaceSource: open.refreshSource,
	};
}
