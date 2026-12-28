/**
 * 画布已经开着时的「打开这份设计」请求。
 *
 * 复现的 bug：同一 cwd 里有两份 .astd，画布开着时 astravia_design_create / 画廊 / 文件树右键
 * 请求打开第二份，画布仍停在第一份，左上角下拉也只有一份——pending 路径只在画布
 * 挂载时才被取走、设计列表也只在挂载时扫一次，得关掉整个活动面板重开才生效。
 */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	designs: [] as string[],
	active: true,
	startDesignServer: vi.fn(),
	// 必须是稳定引用：t 在开设计那个 effect 的依赖里，每次渲染换新函数会无限重开。
	t: (key: string) => key,
	notesVisibility: { visible: true, show: () => undefined, toggle: () => undefined },
}));

vi.mock("@astravia-org/plugin-sdk", () => ({
	useActivityTab: () => ({ cwd: "C:/project", active: mocks.active }),
	useTranslation: () => ({ t: mocks.t }),
}));

vi.mock("../src/engine/engine-manager", () => ({
	startDesignServer: mocks.startDesignServer,
	stopDesignServer: () => Promise.resolve(),
}));

vi.mock("../src/astravia-design/design-session", () => ({
	DesignSession: class {
		dirPath: string;
		astraviaDesignPath: string;
		manifest = { frames: [] };
		constructor(_ctx: unknown, path: string) {
			this.dirPath = path;
			this.astraviaDesignPath = path;
		}
		open(): Promise<void> {
			return Promise.resolve();
		}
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

vi.mock("../src/notes/notes-visibility", () => ({
	useNotesVisibility: () => mocks.notesVisibility,
}));

vi.mock("../src/plugin-context", () => ({
	getPluginCtx: () => ({ fs: {}, ui: { setActivityPanelWidth: vi.fn() } }),
	notify: vi.fn(),
}));

vi.mock("../src/astravia-design/discover", () => ({ findAstraviaDesignFiles: () => Promise.resolve([...mocks.designs]) }));
vi.mock("../src/astravia-design/scaffold", () => ({ scaffoldDesign: vi.fn() }));
vi.mock("../src/export/export-design", () => ({ exportDesign: vi.fn() }));
vi.mock("../src/canvas/cover-compose", () => ({ refreshCover: () => Promise.resolve() }));
vi.mock("../src/canvas/bridge-client", () => ({ BridgeHub: class {} }));
vi.mock("../src/canvas/DesignCanvas", () => ({
	DesignCanvas: ({ titleSlot }: { titleSlot: ReactNode }) => <div data-testid="design-canvas">{titleSlot}</div>,
}));
vi.mock("../src/interaction/InteractionView", () => ({ InteractionView: () => null }));

import { CanvasTab } from "../src/canvas/CanvasTab";
import { getVisibleCanvasCwd, setPendingDesignPath } from "../src/canvas/design-runtime";

const FIRST = "C:/project/first.astd";
const SECOND = "C:/project/second.astd";

let root: Root;
let host: HTMLDivElement;

async function flush(): Promise<void> {
	await act(async () => {
		for (let index = 0; index < 12; index += 1) await Promise.resolve();
	});
}

function picker(): HTMLElement {
	const select = host.querySelector<HTMLElement>('[aria-label="canvas.picker.label"]');
	if (!select) throw new Error("design picker not rendered");
	return select;
}

beforeEach(() => {
	(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
	// Node 26 自带的全局 localStorage 会盖住 happy-dom 的实现，这里给一份内存版。
	const store = new Map<string, string>();
	vi.stubGlobal("localStorage", {
		getItem: (key: string) => store.get(key) ?? null,
		setItem: (key: string, value: string) => void store.set(key, value),
		removeItem: (key: string) => void store.delete(key),
		clear: () => store.clear(),
	});
	mocks.designs = [FIRST];
	mocks.startDesignServer.mockReset();
	mocks.startDesignServer.mockImplementation(async (_ctx: unknown, dir: string) => ({
		port: 53114,
		whenExited: new Promise(() => undefined),
		handle: {},
		designDir: dir,
	}));
	host = document.createElement("div");
	document.body.appendChild(host);
	root = createRoot(host);
});

afterEach(async () => {
	await act(async () => root.unmount());
	host.remove();
	vi.unstubAllGlobals();
});

it.each([
	["scoped to the canvas cwd (astravia_design_create / gallery)", "C:/project"],
	["unscoped (file explorer context menu)", undefined],
])("switches an already-open canvas to a newly requested design — %s", async (_label, cwd) => {
	await act(async () => root.render(<CanvasTab />));
	await flush();
	expect(mocks.startDesignServer).toHaveBeenLastCalledWith(expect.anything(), FIRST, expect.any(Function));

	mocks.designs = [FIRST, SECOND];
	await act(async () => setPendingDesignPath(SECOND, cwd));
	await flush();

	expect(picker().textContent).toContain("second.astd");
	expect(mocks.startDesignServer).toHaveBeenLastCalledWith(expect.anything(), SECOND, expect.any(Function));
});

it("leaves a request for another project's cwd for that project's canvas", async () => {
	await act(async () => root.render(<CanvasTab />));
	await flush();

	mocks.designs = [FIRST, SECOND];
	await act(async () => setPendingDesignPath("D:/other/x.astd", "D:/other"));
	await flush();

	expect(picker().textContent).toContain("first.astd");
	expect(mocks.startDesignServer).toHaveBeenCalledTimes(1);
});

it("switches the open design from the Astravia design picker", async () => {
	mocks.designs = [FIRST, SECOND];
	await act(async () => root.render(<CanvasTab />));
	await flush();

	const trigger = host.querySelector<HTMLElement>('[aria-label="canvas.picker.label"]');
	expect(trigger?.getAttribute("role")).toBe("combobox");
	act(() => {
		trigger?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
	});
	const options = [...document.body.querySelectorAll<HTMLElement>('[role="option"]')];
	expect(options.map((option) => option.textContent)).toEqual(["first.astd", "second.astd"]);
	act(() => options[1]?.click());
	await flush();

	expect(mocks.startDesignServer).toHaveBeenLastCalledWith(expect.anything(), SECOND, expect.any(Function));
});

// 「打开画布」turn 卡靠这个隐藏：画布切到别的标签卡后仍保活挂着，不能拿挂载当可见。
it("reports whether the canvas is in front of the user, not merely mounted", async () => {
	mocks.active = true;
	await act(async () => root.render(<CanvasTab />));
	await flush();
	expect(getVisibleCanvasCwd()).toBe("C:/project");

	mocks.active = false;
	await act(async () => root.render(<CanvasTab key="same" />));
	await flush();
	expect(getVisibleCanvasCwd()).toBeNull();

	mocks.active = true;
	await act(async () => root.render(<CanvasTab key="same" />));
	await flush();
	await act(async () => root.unmount());
	root = createRoot(host);
	expect(getVisibleCanvasCwd()).toBeNull();
});
