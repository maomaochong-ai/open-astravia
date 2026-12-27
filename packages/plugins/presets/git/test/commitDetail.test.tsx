// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommitDetailPane } from "../src/components/graph/CommitDetailPane";
import { CommitRow } from "../src/components/graph/CommitRow";
import { PatchContent } from "../src/components/PatchContent";
import { setGitCommand } from "../src/git/runtime";
import type { CommitNode } from "../src/git/types";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key, locale: "en" }),
}));

const node: CommitNode = {
	hash: "a".repeat(40),
	parents: [],
	refs: [],
	authorName: "Author",
	authorEmail: "author@example.com",
	timestamp: 1,
	subject: "Multiple files",
	body: "",
};
const patch = (path: string) =>
	`diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-old\n+${path}\n`;

beforeEach(() => {
	localStorage.clear();
	Object.defineProperty(CSSStyleSheet.prototype, "replaceSync", { configurable: true, value() {} });
	// jsdom has no layout; give the virtual tree a measurable browser viewport.
	vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(192);
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 600, 192));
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

/** The history view keeps the index open or closed across commits; stand in for it. */
function Pane(): JSX.Element {
	const [open, setOpen] = useState(false);
	return <CommitDetailPane root="/repo" node={node} filesOpen={open} onFilesOpenChange={setOpen} onClose={() => {}} />;
}

describe("commit details", () => {
	it("stacks every changed file and jumps to one from the flat or tree index", async () => {
		const run = vi.fn(async (_file: string, args?: string[]) => ({
			exitCode: 0,
			stderr: "",
			stdout: args?.includes("--name-status") ? "M\0src/first.ts\0A\0src/second.ts\0" : patch(args?.at(-1) ?? ""),
		}));
		setGitCommand({ run });
		const { container } = render(<Pane />);
		const diffText = (path: string): string =>
			container.querySelector(`[data-diff-key="${path}"] diffs-container`)?.shadowRoot?.textContent ?? "";

		// Both files are in the stack; only the current one has been loaded.
		await waitFor(() => expect(diffText("src/first.ts")).toContain("src/first.ts"));
		expect(container.querySelectorAll("[data-diff-key]")).toHaveLength(2);
		expect(run.mock.calls.some(([, args]) => args?.at(-1) === "src/second.ts")).toBe(false);

		fireEvent.click(screen.getByRole("button", { name: "list.files" }));
		fireEvent.click(screen.getByRole("button", { name: /second.ts/ }));
		await waitFor(() => expect(diffText("src/second.ts")).toContain("src/second.ts"));

		fireEvent.click(screen.getByTitle("view.switchToTree"));
		expect(screen.getByRole("button", { name: "src" }).getAttribute("aria-expanded")).toBe("true");
		fireEvent.click(screen.getByRole("button", { name: /^first.ts/ }));
		fireEvent.click(screen.getByTitle("view.switchToFlat"));
		await waitFor(() => expect(screen.getByRole("button", { name: /first.ts/ }).getAttribute("aria-current")).toBe("true"));
	});

	it("ignores a late file inventory after switching to a different commit", async () => {
		let resolveOld: (value: string) => void = () => {};
		const oldFiles = new Promise<string>((resolve) => {
			resolveOld = resolve;
		});
		setGitCommand({
			run: async (_file, args = []) => ({
				exitCode: 0,
				stderr: "",
				stdout: args.includes("--name-status")
					? args.includes(node.hash)
						? await oldFiles
						: "A\0new.txt\0"
					: patch("new.txt"),
			}),
		});
		const { rerender } = render(<CommitDetailPane root="/repo" node={node} onClose={() => {}} />);
		rerender(<CommitDetailPane root="/repo" node={{ ...node, hash: "b".repeat(40) }} onClose={() => {}} />);
		expect(await screen.findByTitle("new.txt")).toBeTruthy();
		await act(async () => resolveOld("M\0old.txt\0"));
		expect(screen.queryByTitle("old.txt")).toBeNull();
	});

	it("shows an empty commit explicitly", async () => {
		setGitCommand({ run: async () => ({ exitCode: 0, stderr: "", stdout: "" }) });
		render(<CommitDetailPane root="/repo" node={node} onClose={() => {}} />);
		expect(await screen.findByText("commit.noFiles")).toBeTruthy();
	});

	it("keeps a visible binary-file explanation in the shared renderer", () => {
		render(
			<PatchContent
				patch={"diff --git a/image.png b/image.png\nBinary files a/image.png and b/image.png differ\n"}
			/>,
		);
		expect(screen.getByText("diff.binary")).toBeTruthy();
	});

	it("leads a commit row with what it did, and names its branch before its topic", () => {
		const row = (commit: Partial<CommitNode>) => {
			cleanup();
			render(<CommitRow node={{ ...node, ...commit }} selected={false} graphWidth={20} top={0} height={32} onSelect={() => {}} />);
			return screen.getByRole("button").textContent;
		};
		// Author and time stay in the detail pane.
		expect(row({})).toBe("Multiple files");
		expect(row({ subject: "fix(ui): keep the border" })).toBe("keep the borderui");
		expect(row({ subject: "fix(ui): keep the border", refs: ["HEAD", "dev", "tag: v1"] })).toBe("keep the borderdevv1");
		expect(row({ subject: "fix(ui): keep the border", refs: ["HEAD"] })).toBe("keep the borderHEAD");
		expect(screen.getByRole("button").title).toContain("fix(ui): keep the border");
	});
});
