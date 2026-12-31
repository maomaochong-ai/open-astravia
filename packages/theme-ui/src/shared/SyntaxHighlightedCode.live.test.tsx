// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { codeToHtml, highlighter } = vi.hoisted(() => {
	const codeToHtml = vi.fn(async () => "<pre>highlighted</pre>");
	return {
		codeToHtml,
		highlighter: {
			loadLanguage: vi.fn(async () => undefined),
			codeToHtml,
			dispose: vi.fn(),
		},
	};
});
vi.mock("shiki", () => ({
	createHighlighter: vi.fn(async () => highlighter),
}));

const { SyntaxHighlightedCode } = await import("./SyntaxHighlightedCode");

async function flush(): Promise<void> {
	await act(async () => {
		await Promise.resolve();
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
}

describe("SyntaxHighlightedCode live block", () => {
	let root: Root;
	let host: HTMLDivElement;

	beforeEach(() => {
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		codeToHtml.mockClear();
		codeToHtml.mockImplementation(async () => "<pre>highlighted</pre>");
		host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);
	});

	afterEach(() => {
		act(() => root.unmount());
		host.remove();
	});

	it("stays plain while live, then highlights and caches once streaming finishes", async () => {
		const props = { code: "stream-live-transition", lang: "ts", theme: "dark" as const };
		act(() => root.render(<SyntaxHighlightedCode {...props} live />));
		expect(host.textContent).toBe(props.code);
		await flush();
		expect(codeToHtml).not.toHaveBeenCalled();

		act(() => root.render(<SyntaxHighlightedCode {...props} />));
		await flush();
		expect(host.innerHTML).toContain("highlighted");
		expect(codeToHtml).toHaveBeenCalledTimes(1);

		// 重新挂载（虚拟列表滚回）直接命中缓存，不再调用 Shiki。
		act(() => root.unmount());
		root = createRoot(host);
		act(() => root.render(<SyntaxHighlightedCode {...props} />));
		expect(host.innerHTML).toContain("highlighted");
		expect(codeToHtml).toHaveBeenCalledTimes(1);
	});
});
