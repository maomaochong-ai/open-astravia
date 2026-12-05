// @vitest-environment jsdom

import { initI18n } from "@shared/i18n";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { activeSessionAtom } from "@shared/store/atoms";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearMcpToolCacheForTests } from "../../hooks/mcp-references";
import { CommandPanel } from "./CommandPanel";

vi.mock("../../hooks/useSkillList", () => ({
	useSkillList: () => ({
		items: [{ name: "review", description: "Review code", type: "skill", source: "user", filePath: "/s/review" }],
	}),
}));
vi.mock("../../hooks/useConnectorGrid", () => ({
	useConnectorGrid: () => ({ items: [{ name: "slack", label: "Slack 宫格", iconUrl: "slack.webp" }], columns: 4 }),
}));
vi.mock("../../hooks/useSkillIconMap", () => ({ useSkillIconMap: () => new Map(), skillIconOf: () => undefined }));
vi.mock("../useInputActionBarModel", () => ({
	useInputActionBarModel: () => ({ builtins: [], items: [], actions: { toggleItem: vi.fn() } }),
}));

vi.stubGlobal(
	"ResizeObserver",
	class {
		observe(): void {}
		disconnect(): void {}
	},
);

initI18n();
Element.prototype.scrollIntoView = vi.fn();

const cwd = "/workspace/demo";

const servers = [
	{ name: "github", origin: "global", disabled: false, config: { type: "http", url: "https://example.com/mcp" } },
	{ name: "docs", origin: "project", disabled: false, config: { command: "docs-mcp" } },
	{ name: "single", origin: "global", disabled: false, config: { command: "single-mcp" } },
	{ name: "off", origin: "global", disabled: true, config: { command: "off", disabled: true } },
];

const toolsByServer: Record<string, { name: string; description?: string }[]> = {
	github: [
		{ name: "list_issues", description: "List issues" },
		{ name: "create_pr", description: "Open a pull request" },
	],
	docs: [],
	single: [{ name: "only_tool" }],
};

/** 记录面板经 IPC 发出的 MCP 查询，用来断言读了什么、读了几次。 */
function installVetta(flag: boolean) {
	const requests: string[] = [];
	const listTools = async (server: string, scope?: string) => {
		requests.push(`tools ${server} @ ${scope}`);
		if (server === "docs") throw new Error("Error invoking remote method 'astravia:mcp:list-tools': Error: spawn ENOENT");
		return toolsByServer[server] ?? [];
	};
	const listReferenceable = async (scope?: string) => {
		requests.push(`servers @ ${scope}`);
		return servers;
	};
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			config: { get: async () => ({ inputMcpReferences: flag }) },
			mcp: { listReferenceable, listTools },
		},
	});
	return { requests };
}

function press(key: string): void {
	act(() => {
		document.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
	});
}

type InsertedReference = { name: string; label: string; tool?: string };

function renderPanel(filter = "/") {
	/** 面板交给输入框插入的引用，按顺序记下。 */
	const inserted: InsertedReference[] = [];
	const panel = { closeCount: 0 };
	const props = {
		open: true,
		onClose: () => {
			panel.closeCount += 1;
		},
		onSelect: vi.fn(),
		onSelectConnector: (reference: InsertedReference) => {
			inserted.push(reference);
		},
		filter,
		cwd,
		allowCompaction: false,
	};
	const view = render(<CommandPanel {...props} />);
	const rerender = (next: Partial<typeof props>) => view.rerender(<CommandPanel {...props} {...next} />);
	return { ...view, rerender, inserted, panel };
}

function row(name: string): HTMLElement {
	return screen.getByTitle(name);
}

function hasChevron(element: HTMLElement): boolean {
	return element.querySelector('[class*="alt-arrow-right"]') !== null;
}

beforeEach(() => {
	clearMcpToolCacheForTests();
	getDefaultStore().set(activeSessionAtom, null);
});

describe("斜杠面板引用 MCP", () => {
	it("设置关闭时面板保持原样：只有连接器宫格与 skills，不读 MCP 列表", async () => {
		const { requests } = installVetta(false);
		renderPanel();

		expect(await screen.findByText("Slack 宫格")).toBeTruthy();
		expect(screen.getByText("review")).toBeTruthy();
		await waitFor(() => expect(screen.queryByText("github")).toBeNull());
		expect(requests).toEqual([]);
	});

	it("打开后 MCP 列表取代宫格，排在 skills 前，项目里的服务带标签，禁用的不列", async () => {
		const { requests } = installVetta(true);
		renderPanel();

		expect(await screen.findByText("github")).toBeTruthy();
		expect(requests).toEqual([`servers @ ${cwd}`]);
		expect(screen.queryByText("Slack 宫格")).toBeNull();
		expect(screen.queryByTitle("off")).toBeNull();
		expect(row("docs").textContent).toContain("Project");
		expect(hasChevron(row("github"))).toBe(true);
		const order = [...document.querySelectorAll("[data-index]")].map((element) => element.textContent ?? "");
		expect(order.findIndex((text) => text.includes("github"))).toBeLessThan(
			order.findIndex((text) => text.includes("review")),
		);
	});

	it("Enter 下钻：第一行引用整个服务，工具行引用 服务/工具，工具列表只取一次", async () => {
		const { requests } = installVetta(true);
		const { inserted, panel } = renderPanel();
		await screen.findByText("github");

		press("Enter");
		expect(await screen.findByText("list_issues")).toBeTruthy();
		expect(screen.getByText("Esc to go back")).toBeTruthy();
		expect(screen.queryByText("review")).toBeNull();

		press("Enter");
		press("ArrowDown");
		press("Enter");
		expect(inserted).toEqual([
			{ name: "github", label: "github" },
			{ name: "github", label: "github", tool: "list_issues" },
		]);

		press("Escape");
		expect(panel.closeCount).toBe(0);
		expect(await screen.findByText("review")).toBeTruthy();

		press("Tab");
		expect(await screen.findByText("create_pr")).toBeTruthy();
		expect(requests).toEqual([`servers @ ${cwd}`, `tools github @ ${cwd}`]);

		press("Escape");
		press("Escape");
		expect(panel.closeCount).toBe(1);
	});

	it("下钻后继续输入的字只过滤工具；关掉面板再打开回到顶层", async () => {
		installVetta(true);
		const { rerender } = renderPanel("/");
		await screen.findByText("github");
		press("Enter");
		await screen.findByText("list_issues");

		rerender({ filter: "/pr" });
		await waitFor(() => expect(screen.queryByText("list_issues")).toBeNull());
		expect(screen.getByText("create_pr")).toBeTruthy();

		rerender({ open: false, filter: "" });
		rerender({ open: true, filter: "/" });
		expect(await screen.findByText("review")).toBeTruthy();
		expect(screen.queryByText("create_pr")).toBeNull();
	});

	it("顶层过滤词按名字匹配 MCP 行", async () => {
		installVetta(true);
		renderPanel("/git");

		expect(await screen.findByText("github")).toBeTruthy();
		expect(screen.queryByTitle("docs")).toBeNull();
	});

	it("取工具失败时显示原因，服务本身仍可引用", async () => {
		installVetta(true);
		const { inserted } = renderPanel();
		fireEvent.click(await screen.findByTitle("docs"));

		expect((await screen.findByRole("alert")).textContent).toContain("spawn ENOENT");
		expect(screen.getByRole("alert").textContent).not.toContain("invoking remote method");
		fireEvent.click(row("docs"));
		expect(inserted).toEqual([{ name: "docs", label: "docs" }]);
	});

	it("已知只有一个工具的服务不再显示箭头，选中直接引用整个服务", async () => {
		installVetta(true);
		const { inserted } = renderPanel();
		fireEvent.click(await screen.findByTitle("single"));
		expect(await screen.findByText("only_tool")).toBeTruthy();
		press("Escape");

		await waitFor(() => expect(hasChevron(row("single"))).toBe(false));
		fireEvent.click(row("single"));
		expect(inserted).toEqual([{ name: "single", label: "single" }]);
		expect(screen.queryByText("only_tool")).toBeNull();
	});
});
