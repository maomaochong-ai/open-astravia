import { useActiveWorkspaceViewHeader } from "@domains/plugins/components/WorkspaceViewHeaderSlot";
import {
	pageHeaderInfoAtom,
	pageHeaderLeftActionsAtom,
	pageHeaderLeftSlotAtom,
	pageHeaderRightSlotAtom,
	pageHeaderTitleAtom,
	pageHeaderTitleBadgeAtom,
	pageHeaderTitleHiddenAtom,
} from "@shared/store/atoms";
import { resolveThemePageTitle, useActiveThemePageRoute } from "@shared/theme/pages";
import { useMatches } from "@tanstack/react-router";
import { useAtomValue } from "jotai";
import { useTranslation } from "react-i18next";
import type { PageHeaderModel, PageHeaderProps, PageHeaderTitleKey } from "./types";

const ROUTE_TITLE_KEYS: Array<{ match: RegExp; titleKey: PageHeaderTitleKey }> = [
	{ match: /^\/automation$/, titleKey: "appShell.routeTitles.automation" },
	{ match: /^\/batch-tasks$/, titleKey: "appShell.routeTitles.batchTasks" },
	{ match: /^\/knowledge\/all$/, titleKey: "appShell.routeTitles.knowledgeAll" },
	{ match: /^\/knowledge$/, titleKey: "appShell.routeTitles.knowledge" },
	{ match: /^\/abilities\b/, titleKey: "appShell.routeTitles.skills" },
	{ match: /^\/settings\b/, titleKey: "appShell.routeTitles.settings" },
	{ match: /^\/project\b/, titleKey: "appShell.routeTitles.project" },
	{ match: /^\/$/, titleKey: "appShell.routeTitles.chat" },
];

export function usePageHeaderModel({
	narrow,
	sidebarCollapsed,
}: Pick<PageHeaderProps, "narrow" | "sidebarCollapsed">): PageHeaderModel {
	const { i18n, t } = useTranslation("common");
	const matches = useMatches();
	const themePageRoute = useActiveThemePageRoute();
	// 插件工作区视图可以接管这条页头：它同时是窗口拖拽区和 macOS 红绿灯安全区，
	// 不能整条撤掉，所以插件是「把自己的工具栏搬进来」而不是「换掉它」。
	const workspaceViewHeader = useActiveWorkspaceViewHeader();
	const path = matches[matches.length - 1]?.pathname ?? "/";
	const titleOverride = useAtomValue(pageHeaderTitleAtom);
	const titleHidden = useAtomValue(pageHeaderTitleHiddenAtom);
	const titleBadge = useAtomValue(pageHeaderTitleBadgeAtom);
	const titleInfo = useAtomValue(pageHeaderInfoAtom);
	const rightSlot = useAtomValue(pageHeaderRightSlotAtom);
	const leftSlot = useAtomValue(pageHeaderLeftSlotAtom);
	const leftActions = useAtomValue(pageHeaderLeftActionsAtom);
	const fallbackTitleKey = ROUTE_TITLE_KEYS.find((route) => route.match.test(path))?.titleKey;
	const themePageTitle = themePageRoute?.page
		? resolveThemePageTitle(themePageRoute.page.title, i18n.language)
		: undefined;
	const fallbackTitle =
		workspaceViewHeader?.title || themePageTitle || (fallbackTitleKey ? t(fallbackTitleKey) : t("appName"));
	const title = titleOverride && titleOverride.length > 0 ? titleOverride : fallbackTitle;
	const triggerVisible = narrow || sidebarCollapsed;
	const sidebarTriggerTitle = t(narrow ? "appShell.sidebarTrigger.open" : "appShell.sidebarTrigger.expand");

	return {
		fallbackTitleKey,
		leftSlot: workspaceViewHeader?.left ?? leftSlot,
		leftActions,
		path,
		rightSlot: workspaceViewHeader?.right ?? rightSlot,
		sidebarTriggerTitle,
		title,
		titleBadge,
		...(titleInfo ? { titleInfo } : {}),
		titleHidden: titleHidden || workspaceViewHeader?.hideTitle === true,
		triggerVisible,
	};
}
