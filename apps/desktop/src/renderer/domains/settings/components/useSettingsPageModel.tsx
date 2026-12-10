import { useNavigate, useParams, useRouter, useSearch } from "@tanstack/react-router";
import { useNarrowScreen } from "@shared/hooks/useNarrowScreen";
import { isMac, isWindows } from "@shared/lib/platform";
import {
	commandMenuOpenAtom,
	isPersonalModeAtom,
	pageHeaderImmersiveAtom,
	pageHeaderLeftSlotAtom,
	pageHeaderTitleHiddenAtom,
	type SettingsTab,
} from "@shared/store/atoms";
import { ButtonGroup, ButtonGroupItem } from "@astravia-org/ui/button-group";
import { chromeButtonGroupVariant } from "@astravia-org/theme-ui/shared";
import { authUserAtom } from "@shared/store/auth-atoms";
import { useAtomValue, useSetAtom } from "jotai";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { parseWorkspaceViewRef, workspaceViewNavKey } from "../../plugins/runtime/workspace-view-registry";
import { filterVisibleSettingsTabs, findSettingsSection, groupVisibleSettingsTabs, SETTINGS_TABS } from "../registry";
import type { SettingsNavigationGroup, SettingsNavigationItem, SettingsPageModel } from "./types";
import { useExtensionsSettingsModel } from "./useExtensionsSettingsModel";
import { reconcileSettingsTab } from "./reconcile-settings-tab";

export function useSettingsPageModel(): SettingsPageModel {
	const { t } = useTranslation("settings");
	const { t: tCommon } = useTranslation("common");
	const { tab: rawTab } = useParams({ strict: false }) as { tab?: string };
	const search = useSearch({ strict: false }) as Record<string, unknown>;
	const navigate = useNavigate();
	const router = useRouter();
	const isPersonal = useAtomValue(isPersonalModeAtom);
	const authUser = useAtomValue(authUserAtom);
	const setHeaderTitleHidden = useSetAtom(pageHeaderTitleHiddenAtom);
	const setHeaderImmersive = useSetAtom(pageHeaderImmersiveAtom);
	const setHeaderLeftSlot = useSetAtom(pageHeaderLeftSlotAtom);
	const setCommandMenuOpen = useSetAtom(commandMenuOpenAtom);
	const narrow = useNarrowScreen(1000);
	const highlightingRef = useRef(false);

	// 沉浸式页头：设置内容从窗口顶边开始、页头浮在上面，与聊天页同一种观感；
	// 离开设置页时一并复位，避免把「浮层页头」带到别的路由。
	useEffect(() => {
		setHeaderTitleHidden(true);
		setHeaderImmersive(true);
		return () => {
			setHeaderTitleHidden(false);
			setHeaderImmersive(false);
		};
	}, [setHeaderImmersive, setHeaderTitleHidden]);

	useEffect(() => {
		const back = tCommon("actions.back");
		const search = tCommon("actions.search");
		// 页头左槽跟侧栏同高：返回与搜索合成一颗通用按钮组，别落成两个孤零零的图标。
		setHeaderLeftSlot(
			<ButtonGroup blur={false} variant={chromeButtonGroupVariant()} className="no-drag">
				<ButtonGroupItem
					aria-label={back}
					title={back}
					icon={<span aria-hidden="true" className="icon-[solar--alt-arrow-left-linear] size-4" />}
					onClick={() => router.history.back()}
				/>
				<ButtonGroupItem
					aria-label={search}
					title={search}
					icon={<span aria-hidden="true" className="icon-[solar--magnifer-linear] size-4" />}
					onClick={() => setCommandMenuOpen(true)}
				/>
			</ButtonGroup>,
		);
		return () => setHeaderLeftSlot(null);
	}, [setCommandMenuOpen, setHeaderLeftSlot, router, tCommon]);

	const visibleTabRegistrations = useMemo(
		() =>
			filterVisibleSettingsTabs(SETTINGS_TABS, {
				isPersonal,
				hasAuthUser: Boolean(authUser),
				isMac,
				isWindows,
			}),
		[authUser, isPersonal],
	);
	const validTabKeys = useMemo(
		() => new Set(visibleTabRegistrations.map((tab) => tab.key)),
		[visibleTabRegistrations],
	);
	const activeTab: SettingsTab =
		rawTab && validTabKeys.has(rawTab as SettingsTab) ? (rawTab as SettingsTab) : "general";
	const sectionId = getTargetSectionId(search);
	/** 设置壳内嵌打开的插件工作区视图；只有「更多选项」标签下才有意义。 */
	const embeddedView = useMemo(() => {
		const raw = typeof search.view === "string" ? search.view : undefined;
		return raw && activeTab === "extensions" ? (parseWorkspaceViewRef(raw) ?? undefined) : undefined;
	}, [activeTab, search.view]);
	const navigationNonce = typeof search.nav === "string" ? search.nav : undefined;
	const targetSection = sectionId ? findSettingsSection(sectionId) : undefined;

	// MCP 已并入能力页；旧 /settings/mcp 与 mcp-* section 深链重定向过去。
	useEffect(() => {
		if (rawTab === "mcp" || targetSection?.tab === "mcp") {
			void navigate({ to: "/abilities", replace: true });
		}
	}, [navigate, rawTab, targetSection]);

	useEffect(() => {
		const action = reconcileSettingsTab({ activeTab, targetSection, validTabKeys, navigationNonce });
		if (action.kind === "follow-section") {
			void navigate({
				to: "/settings/$tab",
				params: { tab: action.tab },
				search: { section: action.section },
			});
			return;
		}
		if (action.kind === "drop-section") {
			void navigate({ to: "/settings/$tab", params: { tab: action.tab }, replace: true });
		}
	}, [activeTab, navigate, navigationNonce, targetSection, validTabKeys]);

	useEffect(() => {
		if (!targetSection || targetSection.tab !== activeTab || highlightingRef.current) return;

		const element = document.getElementById(targetSection.id);
		if (!element) return;

		highlightingRef.current = true;
		element.scrollIntoView({ behavior: "smooth", block: "center" });

		const target =
			document.querySelector<HTMLElement>(
				`[data-setting-section-highlight-target="${targetSection.id}"]`,
			) ??
			(element.closest(".mb-6") as HTMLElement | null) ??
			element;

		const timer = setTimeout(() => {
			target.classList.add("setting-section-breathe");
		}, 500);
		const cleanupTimer = setTimeout(() => {
			target.classList.remove("setting-section-breathe");
			highlightingRef.current = false;
		}, 4100);

		return () => {
			clearTimeout(timer);
			clearTimeout(cleanupTimer);
			target.classList.remove("setting-section-breathe");
			highlightingRef.current = false;
		};
	}, [activeTab, navigationNonce, targetSection]);

	const toNavigationItem = useCallback(
		(tab: (typeof visibleTabRegistrations)[number]): SettingsNavigationItem => {
			const label = t(tab.labelKey);
			return {
				beta: tab.beta,
				icon: tab.icon,
				iconBackgroundClass: tab.iconBackgroundClass,
				key: tab.key,
				label,
				title: narrow ? label : undefined,
			};
		},
		[narrow, t],
	);
	// 「更多选项」标签可以就地展开成插件页面清单，省掉一次进页面再选的往返。
	const extensionEntries = useExtensionsSettingsModel().entries;
	const extensionsByKey = useMemo(
		() => new Map(extensionEntries.map((entry) => [entry.key, entry])),
		[extensionEntries],
	);
	// 侧栏按分组列出：组顺序与组内顺序都由注册表决定，这里只把列表项投影好再折进组里。
	const groups = useMemo<readonly SettingsNavigationGroup[]>(
		() =>
			groupVisibleSettingsTabs(visibleTabRegistrations).map((section) => ({
				key: section.key,
				...(section.labelKey ? { label: t(section.labelKey) } : {}),
				items: section.tabs.map((tab) => {
					const item = toNavigationItem(tab);
					if (tab.key !== "extensions" || extensionEntries.length === 0) return item;
					return {
						...item,
						children: extensionEntries.map((entry) => ({
							key: entry.key,
							label: entry.label,
							icon: entry.icon,
							...(entry.iconUrl ? { iconUrl: entry.iconUrl } : {}),
							title: entry.description || entry.pluginName,
						})),
					};
				}),
			})),
		[extensionEntries, toNavigationItem, visibleTabRegistrations, t],
	);

	return {
		activeTab,
		embeddedView,
		onSelectNavigationChild: (key) => extensionsByKey.get(key)?.open(),
		activeNavigationChildKey: embeddedView
			? workspaceViewNavKey(embeddedView.pluginId, embeddedView.viewId)
			: undefined,
		onCloseEmbeddedView: () => {
			void navigate({ to: "/settings/$tab", params: { tab: "extensions" }, search: {} });
		},
		betaBadgeLabel: t("betaBadge"),
		narrow,
		onSelectTab: (tab) => {
			// 显式落到标签本身：从内嵌的插件视图切回设置项时要把 `view` 清掉。
			void navigate({ to: "/settings/$tab", params: { tab }, search: {} });
		},
		groups,
	};
}

function getTargetSectionId(search: Record<string, unknown>): string | undefined {
	if (typeof search.section === "string") return search.section;
	if (typeof search.h2 === "string") return search.h2;
	return undefined;
}
