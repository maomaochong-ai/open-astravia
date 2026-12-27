// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BranchBar } from "../src/components/BranchBar";
import { setGitCommand } from "../src/git/runtime";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key, locale: "en" }),
}));

const HASH = "a".repeat(40);

function setup() {
	const calls: string[][] = [];
	setGitCommand({
		run: async (_file: string, args: string[] = []) => {
			calls.push(args);
			if (args[0] === "branch" && args.includes("--show-current")) return { exitCode: 0, stdout: "dev\n", stderr: "" };
			if (args[0] === "branch" && args.includes("-r")) return { exitCode: 0, stdout: `origin/main ${HASH}\n`, stderr: "" };
			if (args[0] === "branch") return { exitCode: 0, stdout: `dev ${HASH}\nmain ${HASH}\n`, stderr: "" };
			return { exitCode: 0, stdout: "", stderr: "" };
		},
	});
	render(<BranchBar root="/repo" />);
	return { calls };
}

/** 用键盘打开菜单：Radix 的指针事件在 jsdom 里跑不稳。 */
async function openMenu(): Promise<void> {
	await screen.findByRole("button", { name: /dev/ });
	fireEvent.keyDown(screen.getByTitle("branch.switch"), { key: "Enter" });
	await screen.findByRole("menu");
}

beforeEach(() => {
	Element.prototype.scrollIntoView = vi.fn();
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			unobserve() {}
			disconnect() {}
		},
	);
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("branch switcher", () => {
	it("ticks the current branch in a menu of both scopes", async () => {
		const { calls } = setup();
		await openMenu();

		const current = await screen.findByRole("menuitemradio", { name: "dev" });
		expect(current.getAttribute("aria-checked")).toBe("true");
		expect(screen.getByRole("menuitemradio", { name: "main" }).getAttribute("aria-checked")).toBe("false");
		expect(screen.getByText("branch.scopeLocal")).toBeTruthy();
		expect(screen.getByText("branch.scopeRemote")).toBeTruthy();
		expect(screen.getByRole("menuitemradio", { name: "origin/main" })).toBeTruthy();

		// 点当前分支不会无意义地 checkout 到自己。
		fireEvent.click(current);
		expect(calls.some((args) => args[0] === "checkout")).toBe(false);
	});

	it("shows the branch name when the repository has no commits yet", async () => {
		setGitCommand({
			run: async (_file: string, args: string[] = []) => {
				if (args[0] === "branch" && args.includes("--show-current")) return { exitCode: 0, stdout: "main\n", stderr: "" };
				return { exitCode: 0, stdout: "", stderr: "" };
			},
		});
		render(<BranchBar root="/repo" />);
		// 空仓库：git 报得出分支名，但一条分支也列不出来。
		await waitFor(() => expect(screen.getByTitle("branch.switch").textContent).toBe("main"));
	});

	it("checks out the picked branch and refreshes", async () => {
		const { calls } = setup();

		await openMenu();
		fireEvent.click(await screen.findByRole("menuitemradio", { name: "main" }));
		await waitFor(() => expect(calls.some((args) => args[0] === "checkout" && args[1] === "main")).toBe(true));
		const branchReads = (): number => calls.filter((args) => args[0] === "branch" && args.includes("--show-current")).length;
		await waitFor(() => expect(branchReads()).toBeGreaterThan(1));
	});

	it("creates a branch from the same dropdown entry", async () => {
		const { calls } = setup();

		await openMenu();
		fireEvent.click(screen.getByRole("menuitem", { name: "branch.create" }));
		const input = await screen.findByPlaceholderText("branch.namePlaceholder");
		fireEvent.change(input, { target: { value: "feature/x" } });
		fireEvent.click(screen.getByRole("button", { name: "branch.createConfirm" }));

		await waitFor(() =>
			expect(calls.some((args) => args[0] === "checkout" && args[1] === "-b" && args[2] === "feature/x")).toBe(true),
		);
		expect(screen.queryByPlaceholderText("branch.namePlaceholder")).toBeNull();
	});

	it("searches both scopes once there are many branches", async () => {
		const calls: string[][] = [];
		const many = Array.from({ length: 12 }, (_, i) => `feat/${i} ${HASH}`).join("\n");
		setGitCommand({
			run: async (_file: string, args: string[] = []) => {
				calls.push(args);
				if (args.includes("--show-current")) return { exitCode: 0, stdout: "dev\n", stderr: "" };
				if (args.includes("-r")) return { exitCode: 0, stdout: `origin/Release ${HASH}\n`, stderr: "" };
				return { exitCode: 0, stdout: args[0] === "branch" ? `dev ${HASH}\n${many}\n` : "", stderr: "" };
			},
		});
		render(<BranchBar root="/repo" />);
		await openMenu();
		const search = await screen.findByLabelText("branch.search");
		expect(document.activeElement).toBe(search);

		fireEvent.change(search, { target: { value: "nothing" } });
		expect(screen.getByText("branch.noMatch")).toBeTruthy();
		// 新建分支始终可点。
		expect(screen.getByRole("menuitem", { name: "branch.create" })).toBeTruthy();

		fireEvent.change(search, { target: { value: "release" } });
		expect(screen.getAllByRole("menuitemradio").map((item) => item.textContent)).toEqual(["origin/Release"]);
		// 回车切到第一个匹配的分支。
		fireEvent.keyDown(search, { key: "Enter" });
		await waitFor(() => expect(calls.some((args) => args[0] === "checkout" && args[1] === "origin/Release")).toBe(true));
	});

	it("leaves the search out when the list is short", async () => {
		setup();
		await openMenu();
		expect(screen.queryByLabelText("branch.search")).toBeNull();
	});
});
