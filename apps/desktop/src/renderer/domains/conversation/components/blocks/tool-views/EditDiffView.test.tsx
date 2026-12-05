// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

import { EditDiffView } from "./EditDiffView";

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
