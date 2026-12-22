// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ProjectsPanelView } from "./ProjectsPanelView";
import type { ProjectsPanelViewProps } from "./ProjectsPanelView";

const baseProps: ProjectsPanelViewProps = {
	archivedSection: null,
	defaultSection: <div>conversations</div>,
	emptyState: <div>empty</div>,
	menus: null,
	onScrollRef: () => {},
	projectsSection: <div>projects</div>,
	quickScrollLabels: { bottom: "Bottom", top: "Top" },
	scrollElement: null,
	showDefaultRegion: true,
	showEmpty: false,
	showProjectsRegion: true,
};

/**
 * 侧栏内容会通过负外边距伸到滚动容器内容盒之外（让悬停背景贴到面板边缘）；
 * 若不锁定 overflow-x，滚动容器会隐式变成 overflow-x: auto，触控板横向轻扫就会把整栏内容推出几像素。
 */
describe("ProjectsPanelView 滚动容器", () => {
	it("内容列表只允许纵向滚动，禁止横向滚动", () => {
		const container = document.createElement("div");
		container.innerHTML = renderToStaticMarkup(<ProjectsPanelView {...baseProps} />);
		const scroller = container.querySelector<HTMLElement>("[data-sidebar-selection-scroll]");
		expect(scroller).not.toBeNull();
		expect(scroller?.className).toContain("overflow-x-hidden");
		expect(scroller?.className).toContain("overflow-y-auto");
	});

	it("空状态滚动容器同样禁止横向滚动", () => {
		const container = document.createElement("div");
		container.innerHTML = renderToStaticMarkup(<ProjectsPanelView {...baseProps} showEmpty />);
		const scroller = Array.from(container.querySelectorAll<HTMLElement>("div")).find((node) =>
			node.className.includes("no-scrollbar"),
		);
		expect(scroller).not.toBeNull();
		expect(scroller?.className).toContain("overflow-x-hidden");
		expect(scroller?.className).toContain("overflow-y-auto");
	});
});
