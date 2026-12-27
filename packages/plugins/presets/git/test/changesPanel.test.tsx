// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GitChanges } from "../src/components/GitChanges";
import { setGitCommand } from "../src/git/runtime";
import type { StatusGroups } from "../src/git/types";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key, locale: "en" }),
}));

// 两个改动文件刻意放在不同层级的深目录里：平铺后文件名在前，目录跟在后面。
const NESTED = "packages/plugins/presets/git/src/components/GitChanges.tsx";
const SHALLOW = "apps/desktop/src/main/index.ts";

const groups: StatusGroups = {
	conflict: [],
	staged: [],
	unstaged: [
		{ path: NESTED, code: "M" },
		{ path: SHALLOW, code: "D" },
	],
};

const patch = (path: string) =>
	`diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-old\n+${path}\n`;

beforeEach(() => {
	localStorage.clear();
	Object.defineProperty(CSSStyleSheet.prototype, "replaceSync", { configurable: true, value() {} });
	// jsdom 没有布局：给面板一个够宽的视口，让它走「列表 + diff」的双栏布局。
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 900, 600));
	// 分区高度分配要可量的容器高度，所以 clientHeight 单独给一档。
	vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			unobserve() {}
			disconnect() {}
		},
	);
	vi.stubGlobal(
		"IntersectionObserver",
		class {
			observe() {}
			unobserve() {}
			disconnect() {}
		},
	);
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

/** 用原生指针事件驱动手柄：jsdom 里 fireEvent.pointer* 依赖 PointerEvent，直接派发鼠标事件更稳。 */
function drag(handle: HTMLElement, fromY: number, toY: number): void {
	handle.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientY: fromY }));
	window.dispatchEvent(new MouseEvent("pointermove", { clientY: toY }));
	window.dispatchEvent(new MouseEvent("pointerup", {}));
}

/** 同时有暂存与未暂存两段的分区，用来验证分区之间的拉伸。 */
const MIXED: StatusGroups = {
	conflict: [],
	staged: [
		{ path: "packages/plugins/presets/git/src/staged-a.ts", code: "M" },
		{ path: "packages/plugins/presets/git/src/staged-b.ts", code: "A" },
	],
	unstaged: [
		{ path: NESTED, code: "M" },
		{ path: SHALLOW, code: "D" },
	],
};

function setup(sections: StatusGroups = groups) {
	/** 面板实际交给 git 执行的命令，按先后记录。 */
	const commands: string[][] = [];
	const run = vi.fn(async (_file: string, args: string[] = []) => {
		commands.push(args);
		if (args.includes("--numstat")) return { exitCode: 0, stderr: "", stdout: args.includes("--cached") ? "" : `4\t2\t${NESTED}\0` };
		return { exitCode: 0, stderr: "", stdout: patch(args.at(-1) ?? "") };
	});
	setGitCommand({ run });
	const view = render(<GitChanges root="/repo" groups={sections} onOpenGraph={() => {}} />);
	// 行的 title 是完整路径，用它定位行；行内文本依次是文件名、目录、行数、状态字母。
	const row = (path: string): HTMLElement => {
		const el = view.container.querySelector<HTMLElement>(`button[title="${path}"]`);
		if (!el) throw new Error(`row missing: ${path}`);
		return el;
	};
	return { ...view, run, commands, row };
}

describe("changes panel", () => {
	it("lists files flat, each with its directory and what happened to it", async () => {
		const { row } = setup();

		await waitFor(() => expect(row(NESTED).textContent).toBe("GitChanges.tsxpackages/plugins/presets/git/src/components+4−2M"));
		expect(row(SHALLOW).textContent).toBe("index.tsapps/desktop/src/mainD");
	});

	it("stages or discards everything from the section title", async () => {
		const { run, commands } = setup();
		fireEvent.click(screen.getByRole("button", { name: "action.stageAll" }));
		await waitFor(() => expect(run.mock.calls.some(([, args]) => args?.[0] === "add")).toBe(true));

		await waitFor(() => expect((screen.getByRole("button", { name: "action.discardAll" }) as HTMLButtonElement).disabled).toBe(false));
		run.mockClear();
		commands.length = 0;
		fireEvent.click(screen.getByRole("button", { name: "action.discardAll" }));
		// 丢弃不可恢复：先确认，确认前什么都不做。
		const confirm = await screen.findByRole("button", { name: "discard.confirm" });
		expect(commands).toEqual([]);
		fireEvent.click(confirm);
		await waitFor(() => expect(run.mock.calls.some(([, args]) => args?.includes(NESTED) && args.includes(SHALLOW))).toBe(true));
	});

	it("stages a single file, or a whole directory in the tree", async () => {
		const { row, run } = setup();
		const press = (path: string, name: string) =>
			fireEvent.click(within(row(path).parentElement as HTMLElement).getByRole("button", { name }));
		const staged = () => run.mock.calls.filter(([, args]) => args?.includes("add")).map(([, args]) => args?.slice(args.indexOf("--") + 1));

		press(SHALLOW, "menu.stage");
		await waitFor(() => expect(staged()).toEqual([[SHALLOW]]));

		fireEvent.click(screen.getByRole("button", { name: "view.switchToTree" }));
		const dir = "packages/plugins/presets/git/src/components/";
		await waitFor(() =>
			expect((within(row(dir).parentElement as HTMLElement).getByRole("button", { name: "menu.stage" }) as HTMLButtonElement).disabled).toBe(false),
		);
		press(dir, "menu.stage");
		await waitFor(() => expect(staged()).toEqual([[SHALLOW], [NESTED]]));
	});

	it("takes a staged file back out, and offers no discard there", async () => {
		const { row, run } = setup(MIXED);
		const path = "packages/plugins/presets/git/src/staged-a.ts";
		const actions = within(row(path).parentElement as HTMLElement);
		expect(actions.queryByRole("button", { name: "menu.discard" })).toBeNull();
		fireEvent.click(actions.getByRole("button", { name: "menu.unstage" }));
		await waitFor(() => expect(run.mock.calls.some(([, args]) => args?.at(-1) === path && /reset|restore/.test(args.join(" ")))).toBe(true));
	});

	it("names an untracked nested repository by its directory", async () => {
		// git 把未跟踪的嵌套仓库报成带尾斜杠的目录（`? .review-base/`）。
		// 取最后一段时必须忽略这个斜杠，否则行内一个字符都不剩，只剩图标。
		const nestedRepo = ".review-base/";
		const { row } = setup({ conflict: [], staged: [], unstaged: [{ path: nestedRepo, code: "U" }] });

		expect(row(nestedRepo).textContent).toBe(".review-base/U");
	});

	it("keeps the file list visible without a collapse control", async () => {
		const { row } = setup();

		// 列表常驻：没有任何「隐藏/显示文件列表」的开关。
		expect(screen.queryByTitle("action.hideList")).toBeNull();
		expect(screen.queryByTitle("action.showList")).toBeNull();
		fireEvent.click(row(SHALLOW));
		// 点选后列表仍在原处生效（标记落在行上，而不是被收起）。
		expect(row(SHALLOW).getAttribute("aria-current")).toBe("true");
		expect(row(NESTED).getAttribute("aria-current")).toBeNull();
	});


	it("lets the lower section grow by dragging the divider", async () => {
		setup(MIXED);

		// 两个分区（展开）之间才会有一个可拖手柄。
		const handle = await screen.findByTitle("section.resize");
		const staged = handle.parentElement as HTMLElement;
		const unstaged = staged.nextElementSibling as HTMLElement;
		const weightOf = (el: HTMLElement): number => Number.parseFloat(el.style.flex.split(" ")[0] ?? "0");
		const before = { staged: weightOf(staged), unstaged: weightOf(unstaged) };

		// 向上拖：上方分区让出高度，下方分区变高（权重按 px 换算）。
		drag(handle, 300, 180);

		await waitFor(() => expect(weightOf(staged)).toBeLessThan(before.staged));
		expect(weightOf(unstaged)).toBeGreaterThan(before.unstaged);
		// 上下两边的总权重不变，容器变高变矮时比例仍然成立。
		expect(weightOf(staged) + weightOf(unstaged)).toBeCloseTo(before.staged + before.unstaged, 5);
	});

	it("stops shrinking a section at its usable minimum", async () => {
		setup(MIXED);

		const handle = await screen.findByTitle("section.resize");
		const staged = handle.parentElement as HTMLElement;
		const unstaged = staged.nextElementSibling as HTMLElement;
		const weightOf = (el: HTMLElement): number => Number.parseFloat(el.style.flex.split(" ")[0] ?? "0");

		// 向上拖一个远超可用空间的距离：上方分区不许被拖没，停在最小可用高度。
		drag(handle, 300, -100000);

		const total = weightOf(staged) + weightOf(unstaged);
		const pxPerWeight = 600 / total;
		await waitFor(() => expect(weightOf(staged) * pxPerWeight).toBeGreaterThanOrEqual(76));
	});

	it("stacks every file's diff and loads the one picked in the list", async () => {
		const { container, row, run } = setup();
		const section = (path: string) => container.querySelector(`[data-diff-key="unstaged:${path}"]`) as HTMLElement;
		const diffText = (path: string): string => section(path).querySelector("diffs-container")?.shadowRoot?.textContent ?? "";

		// 每个文件一段，标题里带着目录；默认是列表里的第一个。
		expect(section(NESTED).textContent).toContain("GitChanges.tsxpackages/plugins/presets/git/src/components");
		await waitFor(() => expect(diffText(SHALLOW)).toContain(SHALLOW));
		// 没滚到附近的文件不去跑 git diff。
		expect(run.mock.calls.some(([, args]) => args?.at(-1) === NESTED)).toBe(false);

		fireEvent.click(row(NESTED));
		await waitFor(() => expect(diffText(NESTED)).toContain(NESTED));
	});
});
