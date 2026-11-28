// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PatchContent } from "../src/components/PatchContent";
import { setGitCommand } from "../src/git/runtime";
import type { ChangeEntry } from "../src/git/types";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key, locale: "en" }),
}));

const LINE_COUNT = 3000;

/** 单文件 patch，行数足够多——把它们全部渲染进 DOM 才是要被防住的回归。 */
function bigPatch(): string {
	const body = Array.from({ length: LINE_COUNT }, (_, i) => `+\tconst value${i} = compute(${i});`);
	return [
		"diff --git a/src/huge.ts b/src/huge.ts",
		"new file mode 100644",
		"--- /dev/null",
		"+++ b/src/huge.ts",
		`@@ -0,0 +1,${LINE_COUNT} @@`,
		...body,
		"",
	].join("\n");
}

const entry: ChangeEntry = { path: "src/huge.ts", code: "A" };

function renderedLineCount(container: HTMLElement): number {
	return container.querySelector("diffs-container")?.shadowRoot?.querySelectorAll("[data-line]").length ?? 0;
}

beforeEach(() => {
	localStorage.clear();
	setGitCommand({
		run: async () => ({ exitCode: 0, stderr: "", stdout: bigPatch() }),
	});
	Object.defineProperty(CSSStyleSheet.prototype, "replaceSync", { configurable: true, value() {} });
	// jsdom 没有布局：给面板一个可测量的视口，虚拟化才能算出窗口。
	vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 600, 600));
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			unobserve() {}
			disconnect() {}
		},
	);
	// 虚拟化只需要知道「这个文件段在不在屏幕上」，让它恒为可见，窗口大小由虚拟化自己决定。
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

describe("diff 面板虚拟化", () => {
	it("只渲染视口附近的行，不把整份 patch 铺进 DOM", async () => {
		const { container } = render(<PatchContent patch={bigPatch()} virtualize />);

		await waitFor(() => expect(renderedLineCount(container)).toBeGreaterThan(0));

		// 折行高度取决于面板宽度，每次宽度变化都会重排；DOM 规模决定拖分隔条、折叠侧栏时
		// 整窗会不会卡住。3000 行全在 DOM 里就是要被抓住的回归。
		const rendered = renderedLineCount(container);
		expect(rendered).toBeLessThan(LINE_COUNT / 4);
		expect(container.querySelector("diffs-container")?.shadowRoot?.textContent).toContain("value0");
	});
});
