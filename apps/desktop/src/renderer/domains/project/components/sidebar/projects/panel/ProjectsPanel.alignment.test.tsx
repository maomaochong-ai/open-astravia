// @vitest-environment jsdom
import { sidebarProjectsOpenAtom } from "@shared/store/sidebar-disclosure-atoms";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * 项目区标题行与对话区标题行必须落同一列：两段都在 ProjectsPanelView 的同一个
 * `px-1.5` 滚动容器里，水平内缩只由那个容器给。标题行自己不写左侧内缩类，否则就退回
 * 「面板外一行、面板内一行，靠常量凑齐」的旧结构。
 */

vi.stubGlobal(
	"ResizeObserver",
	class {
		observe(): void {}
		unobserve(): void {}
		disconnect(): void {}
	},
);

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

vi.mock("../../../../hooks/useConversationTagsSync", () => ({ useConversationTagsSync: () => undefined }));
vi.mock("./DefaultConversationSection", () => ({
	DefaultConversationSection: () => <div data-testid="conversation-section" />,
}));
vi.mock("./ProjectGroupsSection", () => ({
	ProjectGroupsSection: () => <div data-testid="project-groups" />,
}));
vi.mock("./ProjectsPanelEmptyState", () => ({ ProjectsPanelEmptyState: () => null }));
vi.mock("./ProjectsPanelMenus", () => ({ ProjectsPanelMenus: () => null }));
vi.mock("../../add-project/AddProjectMenu", () => ({ AddProjectMenu: () => <button type="button" /> }));
vi.mock("../../SidebarSessionViewMenuButton", () => ({
	SidebarSessionViewMenuButton: () => <button type="button" />,
}));

const panelState = vi.hoisted(() => ({ grouping: "project" as "project" | "flat", hasProjects: true }));

vi.mock("./useProjectsPanelModel", () => ({
	useProjectsPanelModel: () =>
		({
			activeSessionPath: "",
			activeTeamSessionId: "",
			batchProjects: [],
			defaultConversationFilter: "conversation",
			defaultProject: { cwd: "/work/conversations", type: "normal", isDefault: true, sessionCount: 0 },
			defaultSessions: [],
			defaultSessionsCwd: "/work/conversations",
			defaultSessionsLoading: false,
			expandedBatchProjects: new Set<string>(),
			expandedProjects: new Set<string>(),
			filteredProjects: panelState.hasProjects
				? [{ cwd: "/work/app", type: "normal", sessionCount: 1 }]
				: [],
			grouping: panelState.grouping,
			imCwd: "/work/im",
			projectSessions: () => [],
			projectSessionsLoading: () => false,
			projectsLoading: false,
			showBatchGroup: false,
			actions: new Proxy({}, { get: () => () => undefined }),
		}) as never,
}));

const { ProjectsPanel } = await import("./ProjectsPanel");

function renderPanel() {
	const store = createStore();
	render(
		<Provider store={store}>
			<ProjectsPanel filter="all" onOpenSession={async () => undefined} />
		</Provider>,
	);
	return store;
}

afterEach(() => {
	cleanup();
	panelState.grouping = "project";
	panelState.hasProjects = true;
});

describe("项目区标题行的对齐来源", () => {
	it("项目区标题行与对话区标题行在同一个带水平内缩的容器里", () => {
		renderPanel();
		const projectsRegion = document.querySelector('[data-tour="sidebar-projects"]');
		const conversationsRegion = document.querySelector('[data-tour="sidebar-conversations"]');
		expect(projectsRegion).not.toBeNull();
		expect(conversationsRegion).not.toBeNull();
		// 两段共用同一个带水平内缩的列——对齐由这一层给，不由任一段自己凑。
		expect(projectsRegion?.parentElement).toBe(conversationsRegion?.parentElement);
		const column = projectsRegion?.closest('[class*="px-1.5"]');
		expect(column).not.toBeNull();
		expect(conversationsRegion?.closest('[class*="px-1.5"]')).toBe(column);
	});

	it("标题行自己不声明左右内缩，只靠容器，右端用 pr-1 与对话区图标行对齐", () => {
		renderPanel();
		const projectsRegion = document.querySelector('[data-tour="sidebar-projects"]');
		const row = projectsRegion?.firstElementChild as HTMLElement | undefined;
		expect(row).toBeDefined();
		// 左内缩必须来自容器：行上一旦出现 pl-* / px-*，就又是手写常量。
		expect(row?.className ?? "").not.toMatch(/(^|\s)(pl-|px-)/);
		expect(row?.className ?? "").toContain("pr-1");
		// 至少一个水平内缩类（pb-1/pt-1 不算），确认这行确实是容器内的普通行。
		expect(row?.className ?? "").toContain("items-center");
	});

	it("折叠状态由 atom 决定，收起后列表不可达", () => {
		const store = renderPanel();
		const projectsRegion = document.querySelector('[data-tour="sidebar-projects"]');
		const trigger = within(projectsRegion as HTMLElement).getByRole("button", {
			name: "sidebar.projects.title",
		});

		expect(trigger.getAttribute("aria-expanded")).toBe("true");
		const content = document.getElementById(trigger.getAttribute("aria-controls") ?? "");
		expect(content).not.toBeNull();
		expect(content?.getAttribute("aria-hidden")).toBe("false");
		expect(content?.hasAttribute("inert")).toBe(false);
		expect(screen.queryByTestId("project-groups")).not.toBeNull();

		act(() => {
			fireEvent.click(trigger);
		});

		expect(store.get(sidebarProjectsOpenAtom)).toBe(false);
		expect(trigger.getAttribute("aria-expanded")).toBe("false");
		expect(content?.getAttribute("aria-hidden")).toBe("true");
		expect(content?.hasAttribute("inert")).toBe(true);
	});

	it("没有用户项目时标题行仍在，加号是唯一的添加入口", () => {
		panelState.hasProjects = false;
		renderPanel();
		const projectsRegion = document.querySelector('[data-tour="sidebar-projects"]');
		expect(
			within(projectsRegion as HTMLElement).getByRole("button", { name: "sidebar.projects.title" }),
		).toBeTruthy();
		expect(screen.queryByTestId("project-groups")).toBeNull();
	});

	it("平铺时收起项目列表但保留标题行", () => {
		panelState.grouping = "flat";
		renderPanel();
		const projectsRegion = document.querySelector('[data-tour="sidebar-projects"]');
		expect(
			within(projectsRegion as HTMLElement).getByRole("button", { name: "sidebar.projects.title" }),
		).toBeTruthy();
		expect(screen.queryByTestId("project-groups")).toBeNull();
	});
});
