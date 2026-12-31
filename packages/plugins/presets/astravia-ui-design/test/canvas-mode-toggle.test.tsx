/**
 * 画布右上角的「设计 | 交互」开关。
 *
 * 三件事：默认在设计模式；点「交互」把画布整块藏起来、挂上交互视图；没有画框时「交互」
 * 置灰——空白设计里没有可点的东西，进去只会是一块空舞台。
 */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	frames: [] as { id: string; title: string; x: number; y: number; width: number; height: number }[],
	t: (key: string) => key,
	notesVisibility: { visible: true, show: () => undefined, toggle: () => undefined },
	interactionProps: [] as { active: boolean }[],
	layout: undefined as "docked" | "standalone" | "floating" | undefined,
	setDockVisible: undefined as ((visible: boolean) => void) | undefined,
}));

vi.mock("@astravia-org/plugin-sdk", () => ({
	useActivityTab: () => ({
		cwd: "C:/project",
		layout: mocks.layout,
		setConversationDockVisible: mocks.setDockVisible,
	}),
	useTranslation: () => ({ t: mocks.t }),
}));

vi.mock("../src/engine/engine-manager", () => ({
	startDesignServer: async (_ctx: unknown, dir: string) => ({
		port: 53114,
		whenExited: new Promise(() => undefined),
		handle: {},
		designDir: dir,
	}),
	stopDesignServer: () => Promise.resolve(),
}));

vi.mock("../src/astravia-design/design-session", () => ({
	DesignSession: class {
		dirPath: string;
		astraviaDesignPath: string;
		get manifest() {
			return { frames: mocks.frames };
		}
		constructor(_ctx: unknown, path: string) {
			this.dirPath = path;
			this.astraviaDesignPath = path;
		}
		open(): Promise<void> {
			return Promise.resolve();
		}
		on() {
			return { dispose: () => undefined };
		}
		readThemeCss(): Promise<string> {
			return Promise.resolve("");
		}
		setInteractionMode(): void {}
		dispose(): void {}
	},
}));

vi.mock("../src/notes/notes-store", () => ({
	NotesStore: class {
		load(): Promise<void> {
			return Promise.resolve();
		}
		dispose(): void {}
	},
}));

vi.mock("../src/notes/notes-visibility", () => ({ useNotesVisibility: () => mocks.notesVisibility }));

vi.mock("../src/plugin-context", () => ({
	getPluginCtx: () => ({ fs: {}, ui: { setActivityPanelWidth: vi.fn(), openExternal: vi.fn() } }),
	notify: vi.fn(),
}));

vi.mock("../src/astravia-design/discover", () => ({
	findAstraviaDesignFiles: () => Promise.resolve(["C:/project/app.astd"]),
}));
vi.mock("../src/astravia-design/scaffold", () => ({ scaffoldDesign: vi.fn() }));
vi.mock("../src/export/export-design", () => ({ exportDesign: vi.fn() }));
vi.mock("../src/canvas/cover-compose", () => ({ refreshCover: () => Promise.resolve() }));
vi.mock("../src/canvas/bridge-client", () => ({ BridgeHub: class {} }));

vi.mock("../src/canvas/DesignCanvas", () => ({
	DesignCanvas: ({ titleSlot, modeToggle, verticalToolbar }: { titleSlot: ReactNode; modeToggle: ReactNode; verticalToolbar?: boolean }) => (
		<div data-testid="design-canvas" data-vertical-toolbar={String(verticalToolbar)}>
			{titleSlot}
			{modeToggle}
		</div>
	),
}));

vi.mock("../src/interaction/InteractionView", () => ({
	InteractionView: ({ active, trailingSlot }: { active: boolean; trailingSlot: ReactNode }) => {
		mocks.interactionProps.push({ active });
		return (
			<div data-testid="interaction-view" data-active={active}>
				{trailingSlot}
			</div>
		);
	},
}));

import { CanvasTab } from "../src/canvas/CanvasTab";

let root: Root;
let host: HTMLDivElement;

async function flush(): Promise<void> {
	await act(async () => {
		for (let index = 0; index < 12; index += 1) await Promise.resolve();
	});
}

function toggle(): { design: HTMLButtonElement; interaction: HTMLButtonElement } {
	const group = host.querySelector('[role="group"][aria-label="interaction.toggle.label"]');
	if (!group) throw new Error("mode toggle not rendered");
	const [design, interaction] = [...group.querySelectorAll("button")];
	if (!design || !interaction) throw new Error("mode toggle buttons missing");
	return { design, interaction };
}

beforeEach(() => {
	(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
	const store = new Map<string, string>();
	vi.stubGlobal("localStorage", {
		getItem: (key: string) => store.get(key) ?? null,
		setItem: (key: string, value: string) => void store.set(key, value),
		removeItem: (key: string) => void store.delete(key),
		clear: () => store.clear(),
	});
	mocks.frames = [{ id: "index", title: "首页", x: 0, y: 0, width: 393, height: 852 }];
	mocks.interactionProps = [];
	mocks.layout = undefined;
	mocks.setDockVisible = undefined;
	host = document.createElement("div");
	document.body.appendChild(host);
	root = createRoot(host);
});

afterEach(async () => {
	await act(async () => root.unmount());
	host.remove();
	vi.unstubAllGlobals();
});

it("默认在设计模式，两个选项都在同一组里", async () => {
	await act(async () => root.render(<CanvasTab />));
	await flush();

	const { design, interaction } = toggle();
	expect(design.textContent).toBe("interaction.toggle.design");
	expect(interaction.textContent).toBe("interaction.toggle.interaction");
	expect(design.getAttribute("aria-pressed")).toBe("true");
	expect(interaction.getAttribute("aria-pressed")).toBe("false");
	expect(interaction.disabled).toBe(false);
});

it("点「交互」挂上交互视图、画布整块藏起来；点「设计」退回", async () => {
	await act(async () => root.render(<CanvasTab />));
	await flush();

	// 首帧还没进过交互模式：视图不挂载（要起 iframe，不该白起）。
	expect(host.querySelector('[data-testid="interaction-view"]')).toBeNull();

	await act(async () => toggle().interaction.click());
	await flush();
	const view = host.querySelector<HTMLElement>('[data-testid="interaction-view"]');
	expect(view?.dataset.active).toBe("true");
	// 画布保持挂载但不可见：缩放、平移、选中、撤销栈切回来原样。
	const canvas = host.querySelector<HTMLElement>('[data-testid="design-canvas"]')?.parentElement;
	expect(canvas?.style.visibility).toBe("hidden");

	await act(async () => toggle().design.click());
	await flush();
	expect(host.querySelector<HTMLElement>('[data-testid="interaction-view"]')?.dataset.active).toBe("false");
	expect(
		host.querySelector<HTMLElement>('[data-testid="design-canvas"]')?.parentElement?.style.visibility,
	).toBe("visible");
});

it("没有画框时「交互」置灰：空白设计里没有可点的东西", async () => {
	mocks.frames = [];
	await act(async () => root.render(<CanvasTab />));
	await flush();

	const { interaction } = toggle();
	expect(interaction.disabled).toBe(true);
	// 置灰的按钮点不动，不会挂出一个空舞台。
	await act(async () => interaction.click());
	await flush();
	expect(host.querySelector('[data-testid="interaction-view"]')).toBeNull();
});

it("独立模式下画布启用竖排工具栏", async () => {
	mocks.layout = "standalone";
	await act(async () => root.render(<CanvasTab />));
	await flush();
	expect(host.querySelector<HTMLElement>('[data-testid="design-canvas"]')?.dataset.verticalToolbar).toBe("true");
});

it("交互模式隐藏悬浮输入框，切回画布恢复", async () => {
	let dockVisible = true;
	mocks.setDockVisible = (visible) => {
		dockVisible = visible;
	};
	await act(async () => root.render(<CanvasTab />));
	await flush();
	expect(dockVisible).toBe(true);

	await act(async () => toggle().interaction.click());
	await flush();
	expect(dockVisible).toBe(false);

	await act(async () => toggle().design.click());
	await flush();
	expect(dockVisible).toBe(true);
});
