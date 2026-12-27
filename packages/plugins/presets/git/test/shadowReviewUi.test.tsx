// @vitest-environment jsdom
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginCommandApi } from "@astravia-org/plugin-sdk";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GitPanel } from "../src/components/GitPanel";
import { GitTurnCard } from "../src/components/GitTurnCard";
import { setGitCommand, setPanelOpener, setPanelResizer } from "../src/git/runtime";
import { handleConversationEvent, resetTurnReviews } from "../src/git/turnReview";

let root = "";
/** Shadow snapshot repositories go to `<home>/.astravia/turn-snapshots`. */
let home = "";

vi.mock("@astravia-org/plugin-sdk", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@astravia-org/plugin-sdk")>();
	return {
		...actual,
		useTranslation: () => ({
			t: (key: string, params?: Record<string, string | number>) =>
				params ? `${key}(${Object.entries(params).map(([k, v]) => `${k}=${v}`).join(",")})` : key,
			locale: "en",
		}),
		useActiveConversation: () => ({ id: "s1", cwd: root, sessionPath: null, model: null, isStreaming: false }),
		useActivityTab: () => ({ cwd: root, active: true }),
	};
});

const write = (path: string, content: string): void => writeFileSync(join(root, path), content);
const read = (path: string): string => readFileSync(join(root, path), "utf8");

function fixtureCommand(): PluginCommandApi {
	return {
		appIcon: async () => null,
		spawn: async () => {
			throw new Error("not used");
		},
		run: async (_file, args = [], options) => {
			if (options?.cwd !== root) throw new Error("Fixture command escaped the project directory");
			try {
				const stdout = execFileSync("git", args, {
					cwd: root,
					encoding: "utf8",
					env: { ...process.env, HOME: home, ...options.env },
					stdio: ["ignore", "pipe", "pipe"],
				});
				return { exitCode: 0, stdout, stderr: "" };
			} catch (error) {
				const failed = error as { status?: number; stdout?: string; stderr?: string };
				return { exitCode: failed.status ?? 1, stdout: failed.stdout ?? "", stderr: failed.stderr ?? "" };
			}
		},
	};
}

beforeEach(async () => {
	Object.defineProperty(CSSStyleSheet.prototype, "replaceSync", { configurable: true, value() {} });
	Element.prototype.scrollIntoView = vi.fn();
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 900, 600));
	vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
	for (const name of ["ResizeObserver", "IntersectionObserver"]) {
		vi.stubGlobal(
			name,
			class {
				observe() {}
				unobserve() {}
				disconnect() {}
			},
		);
	}
	setPanelResizer(() => {});
	setPanelOpener(() => {});

	// A plain folder, as an SVN checkout looks to git.
	root = realpathSync(mkdtempSync(join(tmpdir(), "astravia-shadow-review-ui-")));
	home = realpathSync(mkdtempSync(join(tmpdir(), "astravia-shadow-review-home-")));
	write("app.ts", "one\ntwo\n");
	setGitCommand(fixtureCommand());
	resetTurnReviews();

	await handleConversationEvent({
		type: "conversation-changed",
		conversation: { id: "s1", cwd: root, sessionPath: null, model: null, isStreaming: false },
	});
	await handleConversationEvent({ type: "turn-start" });
	write("app.ts", "one\ntwo\nthree\n");
	await handleConversationEvent({ type: "turn-end", stopReason: "stop" });
});

afterEach(() => {
	cleanup();
	resetTurnReviews();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	rmSync(root, { recursive: true, force: true });
	rmSync(home, { recursive: true, force: true });
});

describe("reviewing a turn in a folder that is not a Git repository", () => {
	it("offers review and revert but no commit, and the panel shows the review instead of the init prompt", async () => {
		render(<GitTurnCard />);
		expect(screen.getByText("turnCard.summary(count=1)")).toBeTruthy();
		expect(screen.queryByText("turnCard.commitTurn")).toBeNull();

		const appRow = screen.getByTitle("app.ts").parentElement as HTMLElement;
		fireEvent.click(appRow.querySelector('[aria-label="review.revertFile"]') as HTMLElement);
		await waitFor(() => expect(read("app.ts")).toBe("one\ntwo\n"));

		cleanup();
		render(<GitPanel />);
		expect(await screen.findByText("list.files(count=1)")).toBeTruthy();
		expect(screen.queryByText("init.title")).toBeNull();
	});
});
