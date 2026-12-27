// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DiffStack } from "../src/components/DiffStack";
import { PatchContent } from "../src/components/PatchContent";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key, locale: "en" }),
}));

const LINE_COUNT = 3000;

/** A single-file patch with enough lines that rendering all of them is the bug. */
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

function renderedLineCount(container: HTMLElement): number {
	return container.querySelector("diffs-container")?.shadowRoot?.querySelectorAll("[data-line]").length ?? 0;
}

beforeEach(() => {
	localStorage.clear();
	Object.defineProperty(CSSStyleSheet.prototype, "replaceSync", { configurable: true, value() {} });
	// jsdom has no layout: give the diff pane a measurable viewport so the
	// virtualizer can pick a line window.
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
	// The virtualizer only needs "is this file section on screen"; keep it always
	// visible so the window, not the observer, decides what is rendered.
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

describe("diff stack virtualization", () => {
	it("keeps the rendered line count bounded instead of materializing the whole patch", async () => {
		const { container } = render(
			<DiffStack
				items={[{ key: "src/huge.ts" }]}
				activeKey="src/huge.ts"
				onActiveChange={() => {}}
				renderItem={() => <PatchContent patch={bigPatch()} />}
			/>,
		);

		await waitFor(() => expect(renderedLineCount(container)).toBeGreaterThan(0));

		// A wrapped line re-flows on every pane width change, so the DOM size is
		// what decides whether dragging the splitter (or collapsing the sidebar)
		// stalls the whole window. All 3000 lines in the DOM is the regression.
		const rendered = renderedLineCount(container);
		expect(rendered).toBeLessThan(LINE_COUNT / 4);
		expect(container.querySelector("diffs-container")?.shadowRoot?.textContent).toContain("value0");
	});

	it("leaves no blank block behind when a far-away file is mounted twice", async () => {
		// 离视口很远的文件先用占位块撑高度；StrictMode（以及隐藏后再显示）会让它重新挂到同一个节点上。
		vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
			return this.localName === "diffs-container" ? new DOMRect(0, 50_000, 600, 600) : new DOMRect(0, 0, 600, 600);
		});
		const { container } = render(
			<StrictMode>
				<DiffStack
					items={[{ key: "src/huge.ts" }]}
					activeKey="src/huge.ts"
					onActiveChange={() => {}}
					renderItem={() => <PatchContent patch={bigPatch()} />}
				/>
			</StrictMode>,
		);

		const placeholders = () => container.querySelector("diffs-container")?.shadowRoot?.querySelectorAll("[data-placeholder]").length;
		await waitFor(() => expect(placeholders()).toBeGreaterThan(0));
		expect(placeholders()).toBe(1);
	});

	it("shows the new diff when the file changes again", async () => {
		const stack = (patch: string) => (
			<DiffStack
				items={[{ key: "src/huge.ts" }]}
				activeKey="src/huge.ts"
				onActiveChange={() => {}}
				renderItem={() => <PatchContent patch={patch} />}
			/>
		);
		const text = () => container.querySelector("diffs-container")?.shadowRoot?.textContent ?? "";
		const { container, rerender } = render(stack(bigPatch()));
		await waitFor(() => expect(text()).toContain("value0"));

		rerender(stack(bigPatch().replaceAll("value", "renamed")));
		await waitFor(() => expect(text()).toContain("renamed0"));
		expect(text()).not.toContain("value0");
	});
});
