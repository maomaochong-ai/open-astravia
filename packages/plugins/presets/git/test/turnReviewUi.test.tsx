// @vitest-environment jsdom
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginAgentApi, PluginCommandApi, PluginConversationApi } from "@astravia-org/plugin-sdk";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFileIcon } from "@astravia-org/theme-ui/shared/fileIcons";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GitPanel } from "../src/components/GitPanel";
import { GitTurnCard } from "../src/components/GitTurnCard";
import { ReviewCommentComposer } from "../src/components/ReviewAnnotations";
import { setConversationApi, setGitCommand, setPanelOpener, setPanelResizer } from "../src/git/runtime";
import { registerTurnLedger } from "../src/git/turnLedger";
import {
	addReviewComment,
	getTurnReview,
	handleConversationEvent,
	handleSessionRunning,
	requestReview,
	resetTurnReviews,
} from "../src/git/turnReview";

let root = "";
/** The conversation on screen; tests switch it to show another conversation's card. */
let activeId = "s1";
/** The review the conversation `id` sees in the fixture directory. */
const reviewOf = (id = "s1") => getTurnReview({ id, cwd: root });

vi.mock("@astravia-org/plugin-sdk", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@astravia-org/plugin-sdk")>();
	return {
		...actual,
		useTranslation: () => ({
			t: (key: string, params?: Record<string, string | number>) =>
				params ? `${key}(${Object.entries(params).map(([k, v]) => `${k}=${v}`).join(",")})` : key,
			locale: "en",
		}),
		useActiveConversation: () => ({ id: activeId, cwd: root, sessionPath: null, model: null, isStreaming: false }),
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
			if (options?.cwd !== root) throw new Error("Fixture command escaped temporary repository");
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
	write("app.ts", "one\ntwo\n");
	write("notes.md", "draft\n");
	git("add", "--", "app.ts", "notes.md");
	git("commit", "-m", "initial");
	setGitCommand(fixtureCommand());
	resetTurnReviews();
	activeId = "s1";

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
		expect(await screen.findByText("list.files(count=2)")).toBeTruthy();

		// A line comment (added through the diff gutter in the app) plus an overall note.
		act(() =>
			addReviewComment("s1", { path: "notes.md", side: "additions", start: 1, end: 1, body: "Keep it a draft", excerpt: ["final"] }),
		);
		// Counted on the file's row and again beside the send button.
		await waitFor(() => expect(screen.getAllByText("review.commentCount(count=1)")).toHaveLength(2));
		fireEvent.change(screen.getByLabelText("review.feedbackTitle"), { target: { value: "Close, but not yet." } });
		fireEvent.click(screen.getByRole("button", { name: /review\.send/ }));

		await waitFor(() => expect(sent).toHaveLength(1));
		const prompt = sent[0] ?? "";
		expect(prompt).toContain("Close, but not yet.");
		expect(prompt).toContain("`notes.md` review.prompt.line(line=1)");
		expect(prompt).toContain("Keep it a draft");
		expect(prompt).toContain("review.prompt.reverted(files=`app.ts`)");
		// Sent feedback is cleared; the review itself stays.
		await waitFor(() => expect(reviewOf()?.comments).toEqual([]));
		expect((screen.getByLabelText("review.feedbackTitle") as HTMLTextAreaElement).value).toBe("");
		expect(screen.getByText("list.files(count=2)")).toBeTruthy();
	});

	it("gives each file of the turn the same icon the file panel shows", async () => {
		render(<GitTurnCard />);

		for (const name of ["app.ts", "notes.md"]) {
			const icon = screen.getByTitle(name).querySelector("span[aria-hidden]") as HTMLElement;
			expect(icon.className).toContain(getFileIcon(name, false));
		}
	});

	it("keeps the feedback when the host could not send it", async () => {
		setConversationApi({
			sendPrompt: async () => ({ status: "failed" as const, error: { message: "no session" } }),
		} as unknown as PluginConversationApi);
		requestReview("s1");
		render(<GitPanel />);
		fireEvent.change(await screen.findByLabelText("review.feedbackTitle"), { target: { value: "Please redo" } });
		fireEvent.click(screen.getByRole("button", { name: /review\.send/ }));
		await waitFor(() => expect((screen.getByRole("button", { name: /review\.send/ }) as HTMLButtonElement).disabled).toBe(false));
		expect(reviewOf()?.note).toBe("Please redo");
	});
});

describe("two conversations working in one directory", () => {
	it("shows each conversation the card of its own last turn", async () => {
		// s2 runs in the background while s1 stays on screen.
		await handleSessionRunning({ sessionId: "s2", sessionPath: "/sessions/s2.jsonl", running: true, cwd: root });
		write("fresh.ts", "from s2\n");
		await handleSessionRunning({ sessionId: "s2", sessionPath: "/sessions/s2.jsonl", running: false, cwd: root });

		const { rerender } = render(<GitTurnCard />);
		expect(screen.getByText("turnCard.summary(count=2)")).toBeTruthy();
		expect(screen.getByTitle("app.ts")).toBeTruthy();
		expect(screen.queryByTitle("fresh.ts")).toBeNull();

		activeId = "s2";
		rerender(<GitTurnCard />);
		expect(screen.getByText("turnCard.summary(count=1)")).toBeTruthy();
		expect(screen.getByTitle("fresh.ts")).toBeTruthy();
		expect(screen.queryByTitle("app.ts")).toBeNull();
	});
});

describe("a turn that ran while something else wrote to the same directory", () => {
	type Handler = (context: unknown) => Promise<unknown>;

	beforeEach(async () => {
		const hooks = new Map<string, Handler>();
		registerTurnLedger({
			registerHook: (registration: { eventName: string; handler: Handler }) => {
				hooks.set(registration.eventName, registration.handler);
				return { dispose() {} };
			},
		} as unknown as PluginAgentApi);
		const context = (eventName: string) => ({
			session: { id: "s1", cwd: root, scenario: "project" },
			event: { eventName, sessionId: "s1", cwd: root, toolUseId: "t1", tool: { hostName: "edit", kind: "file-edit" } },
		});

		await handleConversationEvent({ type: "turn-start" });
		// Another agent edits app.ts and notes.md; this turn's edit tool then appends to app.ts.
		write("app.ts", "one\ntwo (them)\n");
		write("notes.md", "theirs\n");
		await handleConversationEvent({ type: "tool-call-start", toolCallId: "t1", toolName: "edit" });
		await hooks.get("PreToolUse")?.(context("PreToolUse"));
		write("app.ts", "one\ntwo (them)\nthree (agent)\n");
		await hooks.get("PostToolUse")?.(context("PostToolUse"));
		await handleConversationEvent({ type: "turn-end", stopReason: "stop" });
	});

	it("counts only the turn's file, folds the other one away and asks before reverting the mixed one", async () => {
		render(<GitTurnCard />);
		expect(screen.getByText("turnCard.summary(count=1)")).toBeTruthy();
		expect(screen.getByText("turnCard.otherSources(count=1)")).toBeTruthy();
		expect(screen.queryByTitle("notes.md")).toBeNull();
		expect(screen.getByText("review.mixedTag")).toBeTruthy();
		// Nothing of this turn's is wholly its own, so there is no "revert all".
		expect(screen.queryByRole("button", { name: /turnCard\.revertAll/ })).toBeNull();

		const appRow = screen.getByTitle("app.ts").parentElement as HTMLElement;
		fireEvent.click(appRow.querySelector('[aria-label="review.revertFile"]') as HTMLElement);
		expect(await screen.findByText("review.mixedRevertTitle(count=1)")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "review.mixedRevertConfirm" }));
		// Back to how the turn found it (after the previous turn), the other agent's line included.
		await waitFor(() => expect(read("app.ts")).toBe("one\ntwo\nthree\n"));
		expect(read("notes.md")).toBe("theirs\n");
	});

	it("lists the other file in the panel without a way to put it back", async () => {
		requestReview("s1", "notes.md");
		render(<GitPanel />);
		expect(await screen.findByText("list.files(count=1)")).toBeTruthy();
		expect(screen.getByText("review.otherSection(count=1)")).toBeTruthy();
		expect(await screen.findByText("review.otherBanner")).toBeTruthy();
		// The list row comes first; the diff pane repeats the path in its header.
		const notesRow = screen.getAllByTitle("notes.md")[0]?.parentElement as HTMLElement;
		expect(notesRow.querySelector('[aria-label="review.revertFile"]')).toBeNull();
		// Nor over its diff, where the button spells the action out; the turn's own file keeps it.
		const section = (path: string) => document.querySelector(`[data-diff-key="${path}"]`) as HTMLElement;
		expect(section("notes.md").textContent).not.toContain("review.revertFile");
		expect(section("app.ts").textContent).toContain("review.revertFile");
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
