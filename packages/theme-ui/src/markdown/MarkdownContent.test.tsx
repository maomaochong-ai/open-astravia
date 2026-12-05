// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MarkdownDefinition } from "./definition";
import { MarkdownContent } from "./MarkdownContent";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mounted: Root[] = [];

const hostProps = {
	theme: "light",
	labels: { copy: "Copy", copied: "Copied" },
	getFileIconClass: () => "",
	onOpenFile: () => {},
	onOpenUrl: () => {},
} as const;

/** 模拟解析器缺陷：只要源文本含 BOOM 就抛错。 */
const failingDefinition: MarkdownDefinition = {
	remarkPlugins: [
		() => (_tree: unknown, file: { value: unknown }) => {
			if (String(file.value).includes("BOOM")) throw new RangeError("Cannot access index `8` in a splice buffer");
		},
	],
};

describe("MarkdownContent", () => {
	afterEach(() => {
		for (const root of mounted.splice(0)) act(() => root.unmount());
		vi.restoreAllMocks();
	});

	it("falls back to plain text when parsing fails, and recovers once the text changes", () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		const container = document.createElement("div");
		const root = createRoot(container);
		mounted.push(root);

		act(() =>
			root.render(<MarkdownContent text={"**BOOM** 第一行\n第二行"} definition={failingDefinition} {...hostProps} />),
		);
		expect(container.querySelector("strong")).toBeNull();
		expect(container.textContent).toBe("**BOOM** 第一行\n第二行");

		act(() => root.render(<MarkdownContent text="**fine**" definition={failingDefinition} {...hostProps} />));
		expect(container.querySelector("strong")?.textContent).toBe("fine");
	});
});
