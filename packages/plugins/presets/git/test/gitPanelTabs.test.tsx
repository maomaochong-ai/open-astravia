// @vitest-environment jsdom
import { disposeHighlighter, isHighlighterLoaded } from "@pierre/diffs";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_DIFF_HIGHLIGHTER_IDLE_DISPOSE_MS } from "../src/components/diffHighlighterLifecycle";
import { GitPanel } from "../src/components/GitPanel";
import { setGitCommand, setPanelResizer } from "../src/git/runtime";

vi.mock("@astravia-org/plugin-sdk", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@astravia-org/plugin-sdk")>();
	return {
		...actual,
		useTranslation: () => ({ t: (key: string) => key, locale: "en" }),
		useActivityTab: () => ({ cwd: "/repo" }),
		useActiveConversation: () => ({ id: "s1", cwd: "/repo", sessionPath: null, model: null, isStreaming: false }),
	};
});

const HASH = "a".repeat(40);
const PORCELAIN = "1 .M N... 100644 100644 100644 0000000 0000000 src/main.ts\n";
const PATCH = "diff --git a/src/main.ts b/src/main.ts\n--- a/src/main.ts\n+++ b/src/main.ts\n@@ -1 +1 @@\n-old\n+new\n";

beforeEach(() => {
	Object.defineProperty(CSSStyleSheet.prototype, "replaceSync", { configurable: true, value() {} });
	Element.prototype.scrollIntoView = vi.fn();
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 900, 600));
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
	setPanelResizer(() => {});
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

function setup({ diff = "" }: { diff?: string } = {}) {
	const calls: string[][] = [];
	setGitCommand({
		run: async (_file: string, args: string[] = []) => {
			calls.push(args);
			if (args[0] === "rev-parse" && args.includes("--show-toplevel")) return { exitCode: 0, stdout: "/repo\n", stderr: "" };
			if (args[0] === "status") return { exitCode: 0, stdout: PORCELAIN, stderr: "" };
			if (args[0] === "branch" && args.includes("--show-current")) return { exitCode: 0, stdout: "dev\n", stderr: "" };
			if (args[0] === "branch") return { exitCode: 0, stdout: `dev ${HASH}\n`, stderr: "" };
			if (args[0] === "rev-list") return { exitCode: 0, stdout: "2\t3\n", stderr: "" };
			if (args.includes("diff")) return { exitCode: 0, stdout: diff, stderr: "" };
			if (args[0] === "log") return { exitCode: 0, stdout: "", stderr: "" };
			return { exitCode: 0, stdout: "", stderr: "" };
		},
	});
	render(<GitPanel />);
	return { calls };
}

describe("git panel diff highlighter", () => {
	it("keeps the highlighter loaded while the panel is open, however long no diff is shown", async () => {
		await disposeHighlighter();
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		try {
			setup({ diff: PATCH });
			await vi.waitFor(() => expect(document.querySelector("diffs-container")).not.toBeNull());
			await vi.waitFor(() => expect(isHighlighterLoaded()).toBe(true));

			// Leaving the diff for the history leaves the panel open with no diff in it.
			fireEvent.click(screen.getByRole("button", { name: /view\.tabGraph/ }));
			await vi.waitFor(() => expect(document.querySelector("diffs-container")).toBeNull());
			await vi.advanceTimersByTimeAsync(DEFAULT_DIFF_HIGHLIGHTER_IDLE_DISPOSE_MS * 3);
			expect(isHighlighterLoaded()).toBe(true);

			cleanup();
			await vi.advanceTimersByTimeAsync(DEFAULT_DIFF_HIGHLIGHTER_IDLE_DISPOSE_MS);
			expect(isHighlighterLoaded()).toBe(false);
		} finally {
			vi.useRealTimers();
		}
	});
});

describe("git panel view switcher", () => {
	it("switches between changes and graph from the host segmented control", async () => {
		const { calls } = setup();

		// 宿主的 SegmentedControl：每个视图一个按钮，标签即视图名。
		const changesTab = await screen.findByRole("button", { name: /view\.tabChanges/ });
		const graphTab = screen.getByRole("button", { name: /view\.tabGraph/ });

		// 按钮里带着「有多少个改动」的计数（porcelain 里只有一个文件）。
		expect(changesTab.textContent).toContain("1");

		fireEvent.click(graphTab);
		await waitFor(() => expect(calls.some((args) => args[0] === "log")).toBe(true));
		expect(await screen.findByTitle("branch.placeholder")).toBeTruthy();

		fireEvent.click(changesTab);
		await waitFor(() => expect(screen.queryByTitle("branch.placeholder")).toBeNull());
		expect(screen.getAllByText(/main\.ts/).length).toBeGreaterThan(0);
	});

	it("keeps the branch and the distance to the remote in view, with single steps in a menu", async () => {
		const { calls } = setup();

		const sync = await screen.findByRole("button", { name: "action.sync" });
		await waitFor(() => expect(sync.textContent).toMatch(/↓\d.*↑\d/));
		// 切到历史，分支与同步仍在顶栏。
		fireEvent.click(screen.getByRole("button", { name: /view\.tabGraph/ }));
		expect(screen.getByTitle("branch.switch")).toBeTruthy();

		const trigger = screen.getByRole("button", { name: "action.syncMore" });
		trigger.focus();
		fireEvent.keyDown(trigger, { key: "Enter" });
		fireEvent.click(await screen.findByRole("menuitem", { name: "action.fetch" }));
		await waitFor(() => expect(calls.some((args) => args[0] === "fetch")).toBe(true));
	});
});

describe("recent commits in a clean working tree", () => {
	const OLDER = "b".repeat(40);
	const record = (hash: string, subject: string): string =>
		`${[hash, "", "", "Ada", "ada@example.com", "1700000000", subject, `${subject} body`].join("\x1f")}\x1e`;

	function setupClean() {
		const shown: string[] = [];
		vi.stubGlobal(
			"ResizeObserver",
			class {
				constructor(private readonly notify: (items: unknown[]) => void) {}
				observe(target: Element) {
					const size = [{ inlineSize: 900, blockSize: 600 }];
					this.notify([{ target, contentRect: new DOMRect(0, 0, 900, 600), borderBoxSize: size, contentBoxSize: size }]);
				}
				unobserve() {}
				disconnect() {}
			},
		);
		setGitCommand({
			run: async (_file: string, args: string[] = []) => {
				let stdout = "";
				if (args[0] === "rev-parse" && args.includes("--show-toplevel")) stdout = "/repo\n";
				else if (args[0] === "log") stdout = record(HASH, "newest change") + record(OLDER, "older change");
				else if (args.includes("show") && args.includes("--name-status")) shown.push(args.find((arg) => arg === HASH || arg === OLDER) ?? "");
				return { exitCode: 0, stdout, stderr: "" };
			},
		});
		render(<GitPanel />);
		return { shown };
	}

	it("opens the picked commit's details in the history", async () => {
		const { shown } = setupClean();

		fireEvent.click(await screen.findByRole("button", { name: /older change/ }));
		expect(await screen.findByText(/older change body/)).toBeTruthy();
		expect(new Set(shown)).toEqual(new Set([OLDER]));

		// Coming back through the tab shows the plain history, not the last picked commit.
		fireEvent.click(screen.getByRole("button", { name: /view\.tabChanges/ }));
		await screen.findByText("clean.recent");
		fireEvent.click(screen.getByRole("button", { name: /view\.tabGraph/ }));
		expect(await screen.findByText("newest change")).toBeTruthy();
		expect(screen.queryByText(/older change body/)).toBeNull();
	});
});
