import { createRootRoute, createRoute, createRouter, createHashHistory, redirect } from "@tanstack/react-router";
import type { ErrorComponentProps } from "@tanstack/react-router";
import { InitialRoutePaint } from "./root-layout/InitialRoutePaint";
import { lazyRoutePage } from "./root-layout/lazy-route-page";
import { RouteContentLoadingView } from "@astravia-org/theme-ui/app/RouteContentLoadingView";
import { RootLayout } from "./App";
import {
	loadAbilitiesPage,
	loadAgentCenterPage,
	loadAutomationPage,
	loadBatchTasksPage,
	loadChatPage,
	loadKnowledgeBasePage,
	loadNewSessionPage,
	loadPluginRecordViewRoute,
	loadPluginWorkspaceViewRoute,
	loadSessionViewerPage,
	loadSettingsPage,
} from "./route-page-loaders";
import { isWorkspaceViewParams } from "./domains/plugins/runtime/workspace-view-registry";
import { RouteErrorPage } from "./shared/components/RouteErrorPage";

import {
	PLUGIN_HOSTED_ROUTE_PATH,
	THEME_HOSTED_ROUTE_PATH,
} from "./shared/hosted-routes/hosted-route-descriptors";

function RouteErrorWithPaint(props: ErrorComponentProps): JSX.Element {
	return <><RouteErrorPage {...props} /><InitialRoutePaint /></>;
}

const ChatPage = lazyRoutePage(loadChatPage);
const NewSessionPage = lazyRoutePage(loadNewSessionPage);
const SessionViewerPage = lazyRoutePage(loadSessionViewerPage);
const AutomationPage = lazyRoutePage(loadAutomationPage);
const BatchTasksPage = lazyRoutePage(loadBatchTasksPage);
const AbilitiesPage = lazyRoutePage(loadAbilitiesPage);
const AgentCenterPage = lazyRoutePage(loadAgentCenterPage);
const TeamChatPage = lazyRoutePage(async () => ({
	default: (await import("./domains/conversation/connectors/team/TeamChatPage")).TeamChatPage,
}));
const SettingsPage = lazyRoutePage(loadSettingsPage);
const ProjectDetailPage = lazyRoutePage(async () => ({
	default: (await import("./domains/project/components/ProjectDetailPage")).ProjectDetailPage,
}));
const KnowledgeBasePage = lazyRoutePage(loadKnowledgeBasePage);
const KnowledgeBaseListPage = lazyRoutePage(async () => ({
	default: (await import("./domains/knowledge-base/components/KnowledgeBaseListPage")).KnowledgeBaseListPage,
}));
const PluginWorkspaceViewRoute = lazyRoutePage(loadPluginWorkspaceViewRoute);
const PluginRecordViewRoute = lazyRoutePage(loadPluginRecordViewRoute);
const ThemePageRoute = lazyRoutePage(async () => ({
	default: (await import("./shared/theme/pages/ThemePageRoute")).ThemePageRoute,
}));

const rootRoute = createRootRoute({
	component: RootLayout,
});

/** 自带完整布局的页面（会话、设置、自动化、批量任务等）不显示切页骨架：pending 期间留空白，内容就绪后直出。 */
const NoPendingComponent = (): null => null;

const indexRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/",
	component: ChatPage,
	pendingComponent: NoPendingComponent,
});

const automationRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/automation",
	component: AutomationPage,
	pendingComponent: NoPendingComponent,
});

const batchTasksRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/batch-tasks",
	component: BatchTasksPage,
	pendingComponent: NoPendingComponent,
});

/**
 * 能力详情是页内右侧抽屉，由来源感知的 `?detail=<catalog-id>` 驱动（返回键即关闭）。
 * `?q=` 是外部深链带进来的搜索词初值，`?scope=` 是落地时选中的分区（Command Menu
 * 用它把「已装能力」送进「我的」而不是「发现」）。两者只作为初值播种，之后由页面
 * 自身状态接管，不做双向同步。
 */
const abilitiesRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/abilities",
	component: AbilitiesPage,
	validateSearch: (search: Record<string, unknown>) => ({
		...(typeof search.detail === "string" ? { detail: search.detail } : {}),
		...(typeof search.q === "string" && search.q ? { q: search.q } : {}),
		...(search.scope === "mine" || search.scope === "discover" ? { scope: search.scope } : {}),
	}),
});

const agentCenterRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/agents",
	component: AgentCenterPage,
	pendingComponent: NoPendingComponent,
	// 专家档案与团队设置都是抽屉，用 search 驱动，Esc 与返回键即关闭。
	validateSearch: (search: Record<string, unknown>) => ({
		...(typeof search.agent === "string" ? { agent: search.agent } : {}),
		...(typeof search.team === "string" ? { team: search.team } : {}),
	}),
});

/** 旧的团队列表页已并入专家团，深链保持可用。 */
const teamListRedirectRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/agent-teams",
	beforeLoad: () => {
		throw redirect({ to: "/agents", replace: true });
	},
});

const teamChatRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/agent-teams/$teamId",
	component: TeamChatPage,
	pendingComponent: NoPendingComponent,
});

const teamSessionRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/agent-teams/$teamId/sessions/$sessionId",
	component: TeamChatPage,
	pendingComponent: NoPendingComponent,
});

const teamNewSessionRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/agent-teams/$teamId/new",
	beforeLoad: ({ params }) => {
		throw redirect({ to: "/new-session", search: { target: `team:${params.teamId}` } });
	},
});

const teamMemberSessionRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/agent-teams/$teamId/sessions/$sessionId/members/$memberId",
	component: TeamChatPage,
	pendingComponent: NoPendingComponent,
});

/** 团队设置已改为专家团的抽屉，深链保持可用。 */
const teamSettingsRedirectRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/agent-teams/$teamId/settings",
	beforeLoad: ({ params }) => {
		throw redirect({ to: "/agents", search: { team: params.teamId }, replace: true });
	},
});

/** 旧深链：曾经的独立详情页改为能力页抽屉。 */
const abilityDetailRedirectRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/abilities/$type/$slug",
	beforeLoad: ({ params }) => {
		throw redirect({
			to: "/abilities",
			search: { detail: `${params.type}:${params.slug}` },
			replace: true,
		});
	},
});

/** 旧深链：/skills 一律并入能力页。 */
const skillsRedirectRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/skills",
	beforeLoad: () => {
		throw redirect({ to: "/abilities", replace: true });
	},
});

const pluginsRedirectRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/plugins",
	beforeLoad: () => {
		throw redirect({ to: "/abilities", replace: true });
	},
});

const knowledgeRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/knowledge",
	component: KnowledgeBasePage,
});

const knowledgeListRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/knowledge/all",
	component: KnowledgeBaseListPage,
});

const settingsTabRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/settings/$tab",
	component: SettingsPage,
	pendingComponent: NoPendingComponent,
	validateSearch: (search: Record<string, unknown>) => {
		const section = typeof search.section === "string" ? search.section : undefined;
		const h2 = typeof search.h2 === "string" ? search.h2 : undefined;
		const nav = typeof search.nav === "string" ? search.nav : undefined;
		// `<pluginId>/<viewId>`：设置壳内嵌打开某个插件工作区视图。
		const view = typeof search.view === "string" ? search.view : undefined;
		const params = view && isWorkspaceViewParams(search.params) ? search.params : undefined;
		return {
			...(section ? { section } : {}),
			...(h2 ? { h2 } : {}),
			...(nav ? { nav } : {}),
			...(view ? { view } : {}),
			...(params ? { params } : {}),
		};
	},
});

const projectDetailRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/project/$cwd",
	component: ProjectDetailPage,
});

const newSessionRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/new-session",
	validateSearch: (search: Record<string, unknown>) => ({
		...(typeof search.cwd === "string" ? { cwd: search.cwd } : {}),
		...(typeof search.target === "string" ? { target: search.target } : {}),
	}),
	component: NewSessionPage,
});

/**
 * 旧深链兼容：`/new-session/<编码后的 cwd>` 重定向到规范路由。
 * 应用内跳转已统一走 `new-session-route.ts`，这里只接外部进来的链接。
 * `replace` 必须为真：否则每次重定向都会在历史里多压一条，返回键要按两次才回得去。
 */
const legacyNewSessionRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/new-session/$cwd",
	beforeLoad: ({ params }) => {
		throw redirect({ to: "/new-session", search: { cwd: params.cwd }, replace: true });
	},
});

const sessionViewerRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/viewer/$path",
	component: SessionViewerPage,
	pendingComponent: NoPendingComponent,
	validateSearch: (search: Record<string, unknown>) => ({
		...(search.origin === "subagent" ? { origin: "subagent" as const } : {}),
		...(search.origin === "subagent" && typeof search.title === "string" && search.title.trim().length > 0
			? { title: search.title.trim().slice(0, 120) }
			: {}),
	}),
});

const themePageRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: THEME_HOSTED_ROUTE_PATH,
	component: ThemePageRoute,
});

/** 插件工作区视图整页路由（`/workspace/$pluginId/$viewId`）。 */
const pluginWorkspaceViewRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: PLUGIN_HOSTED_ROUTE_PATH,
	validateSearch: (search: Record<string, unknown>) =>
		isWorkspaceViewParams(search.params) ? { params: search.params } : {},
	component: PluginWorkspaceViewRoute,
	pendingComponent: NoPendingComponent,
});

const pluginRecordViewRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/record/$pluginId/$recordType/$recordId",
	validateSearch: (search: Record<string, unknown>) => ({
		...(typeof search.title === "string" && search.title.trim()
			? { title: search.title.trim().slice(0, 200) }
			: {}),
		...(isWorkspaceViewParams(search.params) ? { params: search.params } : {}),
	}),
	component: PluginRecordViewRoute,
	pendingComponent: NoPendingComponent,
});

const routeTree = rootRoute.addChildren([
	indexRoute,
	automationRoute,
	batchTasksRoute,
	agentCenterRoute,
	teamListRedirectRoute,
	teamChatRoute,
	teamNewSessionRoute,
	teamSessionRoute,
	teamMemberSessionRoute,
	teamSettingsRedirectRoute,
	knowledgeRoute,
	knowledgeListRoute,
	abilitiesRoute,
	abilityDetailRedirectRoute,
	skillsRedirectRoute,
	pluginsRedirectRoute,
	settingsTabRoute,
	projectDetailRoute,
	newSessionRoute,
	legacyNewSessionRoute,
	sessionViewerRoute,
	pluginWorkspaceViewRoute,
	pluginRecordViewRoute,
	themePageRoute,
]);

export const router = createRouter({
	routeTree,
	history: createHashHistory(),
	defaultNotFoundComponent: ChatPage,
	defaultErrorComponent: RouteErrorWithPaint,
	defaultPendingComponent: RouteContentLoadingView,
});

declare module "@tanstack/react-router" {
	interface Register {
		router: typeof router;
	}
}
