// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { FileTabContentView } from "./FileTabContentView";

it("keeps the resize handle outside the tree column so it cannot cover the tree scrollbar", () => {
	(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
	const host = document.createElement("div");
	const root = createRoot(host);
	const render = (showTree: boolean, showPreview: boolean) =>
		act(() =>
			root.render(
				<FileTabContentView
					showTree={showTree}
					showPreview={showPreview}
					treeWidth={220}
					onTreeResize={() => {}}
					tree={<div data-testid="tree" />}
					preview={<div data-testid="preview" />}
				/>,
			),
		);
	const handle = () => host.querySelector("[data-resize-handle]");

	render(true, true);
	const column = host.querySelector<HTMLElement>('[style*="220px"]');
	expect(column?.querySelector('[data-testid="tree"]')).not.toBeNull();
	expect(handle()).not.toBeNull();
	expect(column?.contains(handle())).toBe(false);

	render(false, true);
	expect(handle()).toBeNull();
	render(true, false);
	expect(handle()).toBeNull();
	act(() => root.unmount());
});
