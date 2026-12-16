// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MarkdownDefinition } from "./definition";
import { MarkdownContent } from "./MarkdownContent";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// jsdom 没有 ResizeObserver，表格组件依赖它做宽度测量。
if (typeof globalThis.ResizeObserver !== "function") {
	globalThis.ResizeObserver = class {
		observe(): void {}
		unobserve(): void {}
		disconnect(): void {}
	} as unknown as typeof ResizeObserver;
}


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

	it("超长表格直接按纯文本渲染，不进 Markdown 管线", () => {
		let text = "| id | user | amount | status |\n|---|---|---|---|\n";
		for (let index = 0; index < 4000; index += 1) text += `| ${index} | usr_${index} | ${index * 3} | ok |\n`;
		const container = document.createElement("div");
		const root = createRoot(container);
		mounted.push(root);

		act(() => root.render(<MarkdownContent text={text} {...hostProps} />));

		expect(container.querySelector("table")).toBeNull();
		expect(container.querySelector("td")).toBeNull();
		expect(container.textContent).toContain("| 3999 | usr_3999 | 11997 | ok |");
	});

	it("短表格仍然按表格渲染", () => {
		const container = document.createElement("div");
		const root = createRoot(container);
		mounted.push(root);

		act(() => root.render(<MarkdownContent text={"| id | status |\n|---|---|\n| 1 | ok |\n"} {...hostProps} />));

		expect(container.querySelector("table")).not.toBeNull();
		expect(container.querySelector("td")?.textContent).toBe("1");
	});
});
