// @vitest-environment jsdom
/**
 * 「打开画布」turn 卡：切入会话不再自动展开画布，入口由这张卡给出。只在这个会话做过设计、
 * 画布又不在用户眼前时出现；打开改版前的老会话同样要出现（判断取自对话记录）。
 */
import type {
	ConversationMessage,
	PluginActivityTabTargetOptions,
	PluginContext,
	PluginOpenActivityTabOptions,
} from "@astravia-org/plugin-sdk";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
	conversation: { id: "session-1" as string | null, cwd: "/work" as string | null },
	messages: [] as ConversationMessage[],
}));
vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({
		t: (key: string, params?: Record<string, string>) => (params?.name ? `${key}:${params.name}` : key),
	}),
	useActiveConversation: () => state.conversation,
	useConversationMessages: () => state.messages,
}));

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { setDesignPaths, resetDesignPaths } from "../src/astravia-design/design-presence";
import { rememberSessionDesign, resetSessionDesignsForTest } from "../src/astravia-design/design-target";
import { sessionDidDesignWork } from "../src/astravia-design/design-work";
import { setCanvasVisibility, setPendingDesignPath, takePendingDesignPath } from "../src/canvas/design-runtime";
import { setPluginCtx } from "../src/plugin-context";
import { OpenCanvasTurnCard } from "../src/turn-card/OpenCanvasTurnCard";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const message = (id: string, toolNames?: string[]): ConversationMessage => ({
	id,
	role: "assistant",
	text: "",
	...(toolNames ? { toolNames } : {}),
});

/**
 * 假宿主活动面板：按项目记上栏的标签卡、打开选中的那张；画布标签卡一打开就像真画布挂载那样
 * 取走该项目待打开的设计，于是 `canvasDesign` 就是用户点完后画布上显示的那份。
 */
function fakeActivityPanel() {
	const projects = new Map<string, { visibleTabs: Set<string>; selected: string | null; canvasDesign: string | null }>();
	const project = (cwd = "<active>") => {
		let entry = projects.get(cwd);
		if (!entry) {
			entry = { visibleTabs: new Set(), selected: null, canvasDesign: null };
			projects.set(cwd, entry);
		}
		return entry;
	};
	return {
		ui: {
			setActivityTabVisible(tabId: string, visible: boolean, options?: PluginActivityTabTargetOptions) {
				const entry = project(options?.cwd);
				if (visible) entry.visibleTabs.add(tabId);
				else entry.visibleTabs.delete(tabId);
			},
			openActivityTab(tabId: string, options?: PluginOpenActivityTabOptions) {
				const entry = project(options?.cwd);
				entry.selected = tabId;
				if (tabId === "canvas") entry.canvasDesign = takePendingDesignPath(options?.cwd) ?? entry.canvasDesign;
			},
		},
		projectState: (cwd: string) => {
			const entry = projects.get(cwd);
			return entry ? { ...entry, visibleTabs: [...entry.visibleTabs] } : null;
		},
		projectKeys: () => [...projects.keys()],
	};
}

let panel: ReturnType<typeof fakeActivityPanel>;
let host: HTMLDivElement;
let root: Root;
function render(): HTMLDivElement {
	act(() => root.render(<OpenCanvasTurnCard />));
	return host;
}

beforeEach(() => {
	panel = fakeActivityPanel();
	setPluginCtx({ plugin: { iconUrl: undefined }, ui: panel.ui } as unknown as PluginContext);
	state.conversation = { id: "session-1", cwd: "/work" };
	state.messages = [];
	setPendingDesignPath(null, "/work");
	resetDesignPaths();
	resetSessionDesignsForTest();
	setCanvasVisibility("/work", false);
	host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
});

afterEach(() => {
	act(() => root.unmount());
	host.remove();
});

it("做过设计的老会话（改版前的记录，插件没有另存任何状态）也显示入口", () => {
	state.messages = [
		message("u"),
		message("a1", ["astravia_design_create", "write"]),
		message("a2", ["read"]),
	];
	setDesignPaths("/work", ["/work/landing.astd"]);

	const card = render();

	expect(card.textContent).toBe("landingheader.openCanvas");
	// 只有一份设计：没有下拉箭头。
	expect(card.querySelectorAll("button")).toHaveLength(1);
	act(() => card.querySelector("button")?.click());
	expect(panel.projectKeys()).toEqual(["/work"]);
	expect(panel.projectState("/work")).toStrictEqual({
		visibleTabs: ["canvas"],
		selected: "canvas",
		canvasDesign: "/work/landing.astd",
	});
});

it("在有设计稿的仓库里写代码的会话不显示（入口留给顶栏）", () => {
	state.messages = [message("a1", ["read", "edit", "bash"])];
	setDesignPaths("/work", ["/work/landing.astd"]);
	expect(render().textContent).toBe("");
});

it("画布就在眼前时隐藏，收起后重新出现", () => {
	state.messages = [message("a1", ["astravia_design_screenshot"])];
	act(() => setCanvasVisibility("/work", true));
	expect(render().textContent).toBe("");

	act(() => setCanvasVisibility("/work", false));
	expect(host.textContent).toContain("header.openCanvas");
});

it("别的项目的画布开着不影响这个会话的入口", () => {
	state.messages = [message("a1", ["astravia_design_status"])];
	act(() => setCanvasVisibility("/other", true));
	expect(render().textContent).toContain("header.openCanvas");
});

const menuItems = () => [...host.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
const chooser = () => host.querySelector<HTMLButtonElement>('button[aria-label="turnCard.openCanvas.choose"]');

it("多份设计时点主按钮打开这个会话自己的那份，箭头展开全部设计并标出当前那份", () => {
	state.messages = [message("a1", ["astravia_design_create"])];
	setDesignPaths("/work", ["/work/a.astd", "/work/b.astd"]);
	rememberSessionDesign("session-1", "/work/b.astd");
	const card = render();

	expect(card.textContent).toContain("b");
	act(() => card.querySelector("button")?.click());
	expect(panel.projectState("/work")).toStrictEqual({
		visibleTabs: ["canvas"],
		selected: "canvas",
		canvasDesign: "/work/b.astd",
	});

	act(() => chooser()?.click());
	expect(menuItems().map((item) => [item.textContent, item.getAttribute("aria-checked")])).toEqual([
		["a", "false"],
		["b", "true"],
	]);
	act(() => menuItems()[0]?.click());
	expect(panel.projectState("/work")).toStrictEqual({
		visibleTabs: ["canvas"],
		selected: "canvas",
		canvasDesign: "/work/a.astd",
	});
	expect(menuItems()).toHaveLength(0);
});

it("多份设计又没有记录时，点主按钮直接展开列表让用户挑，不盲开", () => {
	state.messages = [message("a1", ["astravia_design_create"])];
	setDesignPaths("/work", ["/work/a.astd", "/work/b.astd"]);
	const card = render();

	expect(card.textContent).toBe("header.openCanvas");
	act(() => card.querySelector("button")?.click());
	// 面板一点没动：画布没上栏、没打开，也没有待打开的设计留给之后挂载的画布。
	expect(panel.projectKeys()).toEqual([]);
	expect(takePendingDesignPath("/work")).toBeNull();
	expect(menuItems().map((item) => item.textContent)).toEqual(["a", "b"]);
});

it("按 Esc 或点别处收起下拉", () => {
	state.messages = [message("a1", ["astravia_design_create"])];
	setDesignPaths("/work", ["/work/a.astd", "/work/b.astd"]);
	render();

	act(() => chooser()?.click());
	act(() => {
		window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
	});
	expect(menuItems()).toHaveLength(0);

	act(() => chooser()?.click());
	act(() => {
		document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
	});
	expect(menuItems()).toHaveLength(0);
});

it("子目录里的同名设计在下拉里带上所在目录", () => {
	state.messages = [message("a1", ["astravia_design_create"])];
	setDesignPaths("/work", ["/work/landing.astd", "/work/docs/landing.astd"]);
	render();

	act(() => chooser()?.click());
	expect(menuItems().map((item) => item.textContent)).toEqual(["landing/work/docs", "landing"]);
});

it("设计稿都删掉了就不显示", () => {
	state.messages = [message("a1", ["astravia_design_create"])];
	setDesignPaths("/work", []);
	expect(render().textContent).toBe("");
});

it("只看过画布、没调用过设计工具不算做过设计", () => {
	expect(sessionDidDesignWork([message("a1", ["read"]), message("u")])).toBe(false);
	expect(sessionDidDesignWork([message("a1", ["astravia-design_notes"]), message("a2")])).toBe(true);
	// 旧宿主不带 toolNames：判断为没做过，不显示卡片，也不报错。
	expect(sessionDidDesignWork([message("a1"), message("a2")])).toBe(false);
});
