// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GitPanel } from "../src/components/GitPanel";
import { setGitCommand } from "../src/git/runtime";

vi.mock("@astravia-org/plugin-sdk", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@astravia-org/plugin-sdk")>();
	return {
		...actual,
		useTranslation: () => ({ t: (key: string) => key, locale: "en" }),
		useActivityTab: () => ({ cwd: "/repo" }),
		useActiveConversation: () => ({ id: "s1", cwd: "/repo", sessionPath: null, model: null, isStreaming: false }),
	};
});

afterEach(() => {
	cleanup();
});

describe("GitPanel repository init", () => {
	it("reloads the panel once after initializing the repository", async () => {
		let initialized = false;
		let statusCalls = 0;
		setGitCommand({
			run: async (_file: string, args: string[] = []) => {
				if (args[0] === "--version") return { exitCode: 0, stdout: "git version 2.43.0\n", stderr: "" };
				if (args[0] === "rev-parse" && args.includes("--show-toplevel")) {
					return initialized
						? { exitCode: 0, stdout: "/repo\n", stderr: "" }
						: { exitCode: 128, stdout: "", stderr: "fatal: not a git repository" };
				}
				if (args[0] === "init") {
					initialized = true;
					return { exitCode: 0, stdout: "", stderr: "" };
				}
				if (args[0] === "status") {
					statusCalls += 1;
					return { exitCode: 0, stdout: "", stderr: "" };
				}
				if (args[0] === "branch") return { exitCode: 0, stdout: "main\n", stderr: "" };
				return { exitCode: 0, stdout: "", stderr: "" };
			},
		});

		render(<GitPanel />);
		fireEvent.click(await screen.findByRole("button", { name: "init.cta" }));

		await waitFor(() => expect(statusCalls).toBeGreaterThanOrEqual(1));
		// 等后续微任务/状态刷新都跑完，确认不会因为重复 load 再读一次状态。
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(statusCalls).toBe(1);
	});
});
