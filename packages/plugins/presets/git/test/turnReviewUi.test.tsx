// @vitest-environment jsdom
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginCommandApi, PluginConversationApi } from "@astravia-org/plugin-sdk";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GitPanel } from "../src/components/GitPanel";
import { GitTurnCard } from "../src/components/GitTurnCard";
import { ReviewCommentComposer } from "../src/components/ReviewAnnotations";
import { setConversationApi, setGitCommand, setPanelOpener, setPanelResizer } from "../src/git/runtime";
import { addReviewComment, getTurnReview, handleConversationEvent, requestReview, resetTurnReviews } from "../src/git/turnReview";

let root = "";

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

const git = (...args: string[]): string =>
	execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const write = (path: string, content: string): void => writeFileSync(join(root, path), content);
const read = (path: string): string => readFileSync(join(root, path), "utf8");

function fixtureCommand(): PluginCommandApi {
	return {
		appIcon: async () => null,
		spawn: async () => {
			throw new Error("not used");
		},
		run: async (_file, args = [], options) => {
			// 同一仓库可能以两种分隔符写法到达（`C:\\repo` 与 git 回的 `C:/repo`）。
			const sameRepo = (a: string | undefined): boolean =>
				a !== undefined && a.replace(/\\/g, "/").toLowerCase() === root.replace(/\\/g, "/").toLowerCase();
			if (!sameRepo(options?.cwd)) throw new Error("Fixture command escaped temporary repository");
			try {
				const stdout = execFileSync("git", args, {
					cwd: root,
					encoding: "utf8",
					env: { ...process.env, ...options.env },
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

	root = realpathSync(mkdtempSync(join(tmpdir(), "astravia-git-review-ui-")));
	git("init", "-b", "main");
	git("config", "user.name", "Fixture");
	git("config", "user.email", "fixture@example.com");
	git("config", "core.hooksPath", join(root, "no-hooks"));
	git("config", "commit.gpgsign", "false");
	// Windows 默认 autocrlf 会把检出的换行改成 CRLF，与用例写入的 LF 字面量对不上。
	git("config", "core.autocrlf", "false");
	write("app.ts", "one\ntwo\n");
	write("notes.md", "draft\n");
	git("add", "--", "app.ts", "notes.md");
	git("commit", "-m", "initial");
	setGitCommand(fixtureCommand());
	resetTurnReviews();

	// One agent turn that edits two files.
	await handleConversationEvent({
		type: "conversation-changed",
		conversation: { id: "s1", cwd: root, sessionPath: null, model: null, isStreaming: false },
	});
	await handleConversationEvent({ type: "turn-start" });
	write("app.ts", "one\ntwo\nthree\n");
	write("notes.md", "final\n");
	await handleConversationEvent({ type: "turn-end", stopReason: "stop" });
});

afterEach(() => {
	cleanup();
	resetTurnReviews();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	if (root.startsWith(realpathSync(tmpdir()))) rmSync(root, { recursive: true, force: true });
});

describe("reviewing a turn from the card and the panel", () => {
	it("reverts one file from the card, then sends the review to the agent from the panel", async () => {
		let panelOpen = false;
		setPanelOpener(() => {
			panelOpen = true;
		});
		const sent: string[] = [];
		setConversationApi({
			sendPrompt: async (text: string) => {
				sent.push(text);
				return { status: "sent" as const };
			},
		} as unknown as PluginConversationApi);

		render(<GitTurnCard />);
		expect(screen.getByText("turnCard.summary(count=2)")).toBeTruthy();

		// Put app.ts back: the file on disk returns to its pre-turn content.
		const appRow = screen.getByTitle("app.ts").parentElement as HTMLElement;
		fireEvent.click(appRow.querySelector('[aria-label="review.revertFile"]') as HTMLElement);
		await waitFor(() => expect(read("app.ts")).toBe("one\ntwo\n"));
		expect(await screen.findByText("turnCard.revertedCount(count=1)")).toBeTruthy();
		expect(read("notes.md")).toBe("final\n");

		// "Review" opens the panel on the last-turn view.
		fireEvent.click(screen.getByRole("button", { name: /turnCard\.review/ }));
		expect(panelOpen).toBe(true);
		cleanup();
		render(<GitPanel />);
		expect(await screen.findByText("review.title(count=2)")).toBeTruthy();

		// A line comment (added through the diff gutter in the app) plus an overall note.
		act(() =>
			addReviewComment(root, { path: "notes.md", side: "additions", start: 1, end: 1, body: "Keep it a draft", excerpt: ["final"] }),
		);
		expect(await screen.findByText("review.commentCount(count=1)")).toBeTruthy();
		fireEvent.change(screen.getByLabelText("review.feedbackTitle"), { target: { value: "Close, but not yet." } });
		fireEvent.click(screen.getByRole("button", { name: /review\.send/ }));

		await waitFor(() => expect(sent).toHaveLength(1));
		const prompt = sent[0] ?? "";
		expect(prompt).toContain("Close, but not yet.");
		expect(prompt).toContain("`notes.md` review.prompt.line(line=1)");
		expect(prompt).toContain("Keep it a draft");
		expect(prompt).toContain("review.prompt.reverted(files=`app.ts`)");
		// Sent feedback is cleared; the review itself stays.
		await waitFor(() => expect(getTurnReview(root)?.comments).toEqual([]));
		expect((screen.getByLabelText("review.feedbackTitle") as HTMLTextAreaElement).value).toBe("");
		expect(screen.getByText("review.title(count=2)")).toBeTruthy();
	});

	it("keeps the feedback when the host could not send it", async () => {
		setConversationApi({
			sendPrompt: async () => ({ status: "failed" as const, error: { message: "no session" } }),
		} as unknown as PluginConversationApi);
		requestReview(root);
		render(<GitPanel />);
		fireEvent.change(await screen.findByLabelText("review.feedbackTitle"), { target: { value: "Please redo" } });
		fireEvent.click(screen.getByRole("button", { name: /review\.send/ }));
		await waitFor(() => expect((screen.getByRole("button", { name: /review\.send/ }) as HTMLButtonElement).disabled).toBe(false));
		expect(getTurnReview(root)?.note).toBe("Please redo");
	});
});

describe("ReviewCommentComposer", () => {
	it("adds on ⌘⏎, ignores blank text and cancels on Escape", () => {
		const added: string[] = [];
		let cancelled = false;
		render(
			<ReviewCommentComposer
				range={{ side: "additions", start: 3, end: 5 }}
				onSubmit={(body) => added.push(body)}
				onCancel={() => {
					cancelled = true;
				}}
			/>,
		);
		expect(screen.getByText("review.commentOn(lines=review.lines(start=3,end=5))")).toBeTruthy();
		const box = screen.getByLabelText("review.commentPlaceholder");

		fireEvent.keyDown(box, { key: "Enter", metaKey: true });
		expect(added).toEqual([]);

		fireEvent.change(box, { target: { value: "  rename this  " } });
		fireEvent.keyDown(box, { key: "Enter", metaKey: true });
		expect(added).toEqual(["rename this"]);

		fireEvent.keyDown(box, { key: "Escape" });
		expect(cancelled).toBe(true);
	});
});
