// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

import { EditDiffView } from "./EditDiffView";

afterEach(cleanup);

describe("EditDiffView", () => {
	it("goes from the requested text to the finished diff under the file's name, then copies the diff", async () => {
		const user = userEvent.setup();
		const args = { path: "/repo/src/a.ts", oldText: "let a = 1;", newText: "const a = 1;" };
		const { rerender } = render(<EditDiffView block={{ args }} />);
		expect(screen.getByText("a.ts").getAttribute("title")).toBe("/repo/src/a.ts");
		expect(screen.getByText("let a = 1;")).toBeTruthy();
		expect(screen.getByText("const a = 1;")).toBeTruthy();
		expect(screen.queryByRole("button")).toBeNull();

		const diff = "-1 let a = 1;\n+1 const a = 1;\n+2 const b = 2;";
		rerender(<EditDiffView block={{ args, uiDetails: { diff } }} />);
		expect(screen.getByText("a.ts")).toBeTruthy();
		expect(screen.getByText("+2")).toBeTruthy();
		expect(screen.getByText("-1")).toBeTruthy();
		// 行底色铺满最长的一行，横向滚动时不会在行尾断开。
		const removed = document.querySelector('[data-diff-line="removed"]');
		expect(removed?.parentElement?.className).toContain("w-max min-w-full");

		await user.click(screen.getByRole("button", { name: "editDiff.copyDiff" }));
		expect(await navigator.clipboard.readText()).toBe(diff);
	});

	it("names the file from a Windows path and still renders before the path arrives", () => {
		const { rerender } = render(<EditDiffView block={{ args: { newText: "x" } }} />);
		expect(screen.getByText("diff")).toBeTruthy();

		rerender(<EditDiffView block={{ args: { path: "C:\\repo\\b.ts", newText: "x" } }} />);
		expect(screen.getByText("b.ts")).toBeTruthy();
	});
});

describe("EditDiffView block-mode fallback", () => {
	it("shows the located text and the replacement of a rejected block edit instead of a delete", () => {
		render(
			<EditDiffView
				block={{
					args: {
						path: "a.test.tsx",
						edits: [
							{
								oldText: "\tconst trigger = container.querySelector('button[aria-label=\"Recipes\"]')",
								newText: "\tconst trigger = container.querySelector('button[aria-label=\"Quick prompts\"]')",
							},
						],
					},
				}}
			/>,
		);

		// 首行去掉缩进，超长截断：徽标只用来认出是哪一行。
		expect(screen.getByText(/^const trigger = container\.querySelector.*…$/)).toBeTruthy();
		expect(screen.getByText("editDiff.block.replace")).toBeTruthy();
		expect(screen.queryByText("editDiff.block.delete")).toBeNull();
		expect(screen.queryByText("?")).toBeNull();
		expect(screen.getByText(/Quick prompts/)).toBeTruthy();
	});

	it("labels a range edit with its first and last line", () => {
		render(
			<EditDiffView
				block={{ args: { path: "a.ts", edits: [{ oldText: "function a() {", oldEndText: "}", newText: "x" }] } }}
			/>,
		);

		expect(screen.getByText("function a() { – }")).toBeTruthy();
		expect(screen.getByText("editDiff.block.replaceRange")).toBeTruthy();
	});

	it("treats only an explicit empty newText as a delete, not a newText still streaming in", () => {
		const { rerender } = render(<EditDiffView block={{ args: { path: "a.ts", edits: [{ oldText: "foo()" }] } }} />);
		expect(screen.getByText("editDiff.block.replace")).toBeTruthy();

		rerender(<EditDiffView block={{ args: { path: "a.ts", edits: [{ oldText: "foo()", newText: "" }] } }} />);
		expect(screen.getByText("editDiff.block.delete")).toBeTruthy();
	});

	it("still reads hash-anchor edits stored in sessions from before content locating", () => {
		render(<EditDiffView block={{ args: { path: "a.ts", edits: [{ anchor: "12:ab3x", new_text: "bar()" }] } }} />);

		expect(screen.getByText("12:ab3x")).toBeTruthy();
		expect(screen.getByText("bar()")).toBeTruthy();
	});
});
