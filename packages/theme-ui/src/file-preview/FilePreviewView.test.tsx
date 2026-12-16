// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { FilePreviewView } from "./FilePreviewView";

const mounted: Root[] = [];
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
	for (const root of mounted.splice(0)) {
		act(() => root.unmount());
	}
	document.body.innerHTML = "";
});

const labels = {
	showTree: "Show tree",
	hideTree: "Hide tree",
	prev: "Previous",
	next: "Next",
	download: "Download",
	refresh: "Refresh",
	close: "Close",
};

function render(node: ReturnType<typeof createElement>): HTMLDivElement {
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	mounted.push(root);
	act(() => root.render(node));
	return container;
}

describe("FilePreviewView", () => {
	it("keeps the open-in-new-tab action out of the preview header (it belongs to the file tree menu)", () => {
		const container = render(
			createElement(FilePreviewView, {
				ctx: { items: [{ name: "main.ts", path: "/repo/main.ts" }], index: 0 },
				labels,
				onClose: () => undefined,
				canPrev: false,
				canNext: false,
				renderBody: () => createElement("div", null, "body"),
			}),
		);

		expect(container.querySelector('button[title="Open in new tab"]')).toBeNull();
		expect(container.querySelector('button[title="Refresh"]')).not.toBeNull();
	});
});
