// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CODE_PREVIEW_HIGHLIGHT_LIMIT, CodePreview } from "./CodePreview";

const shiki = vi.hoisted(() => {
	const codeToHtml = vi.fn(async (content: string) => `<pre data-highlighted>${content.length}</pre>`);
	return {
		codeToHtml,
		createHighlighter: vi.fn(async () => ({
			loadLanguage: vi.fn(async () => undefined),
			codeToHtml,
			dispose: vi.fn(),
		})),
	};
});
vi.mock("shiki", () => shiki);

vi.mock("../file-preview/ReadonlyCodeView", () => ({
	ReadonlyCodeView: ({ content }: { content: string }) => (
		<div data-testid="readonly-code-view">{content.length}</div>
	),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root;
let container: HTMLDivElement;

afterEach(() => {
	if (root) act(() => root.unmount());
	container?.remove();
});

function render(content: string) {
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	act(() => {
		root.render(<CodePreview content={content} extension="ts" theme="light" />);
	});
	return container;
}

describe("CodePreview large-file threshold", () => {
	it("renders the read-only viewer above the highlight limit instead of tokenizing", async () => {
		const content = "x".repeat(CODE_PREVIEW_HIGHLIGHT_LIMIT + 1);
		const rendered = render(content);
		expect(rendered.querySelector("[data-testid='readonly-code-view']")?.textContent).toBe(String(content.length));
		expect(shiki.codeToHtml).not.toHaveBeenCalled();
	});

	it("still highlights sources at or below the limit", async () => {
		const content = "const x = 1;\n".repeat(100);
		const rendered = render(content);
		await act(async () => {
			await Promise.resolve();
		});
		expect(rendered.querySelector("[data-testid='readonly-code-view']")).toBeNull();
		expect(rendered.querySelector("[data-highlighted]")?.textContent).toBe(String(content.length));
	});
});
