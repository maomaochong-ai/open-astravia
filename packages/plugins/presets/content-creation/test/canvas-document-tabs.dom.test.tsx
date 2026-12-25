// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CanvasDocumentTabs } from "../src/canvas/CanvasDocumentTabs";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({
		t: (key: string, params?: Record<string, string | number>) =>
			params?.index !== undefined ? `${key}:${params.index}` : key,
	}),
}));

describe("CanvasDocumentTabs", () => {
	afterEach(cleanup);

	it("shows a close button on every canvas tab and reports the canvas to close", () => {
		const onSelect = vi.fn();
		const onRequestClose = vi.fn();
		render(
			<CanvasDocumentTabs
				canvases={[
					{ id: "default", name: "" },
					{ id: "canvas-2", name: "霓虹雨夜", nodeCount: 12 },
				]}
				activeCanvasId="default"
				activeNodeCount={3}
				onSelect={onSelect}
				onRequestClose={onRequestClose}
			/>,
		);

		expect(screen.getByTestId("canvas-doc-tab-default").getAttribute("aria-selected")).toBe("true");
		expect(screen.getByTestId("canvas-doc-tab-canvas-2").getAttribute("aria-selected")).toBe("false");

		fireEvent.click(screen.getByTestId("canvas-doc-tab-close-default"));
		expect(onRequestClose).toHaveBeenLastCalledWith({ id: "default", name: "canvas.tabs.defaultName", nodeCount: 3 });
		fireEvent.click(screen.getByTestId("canvas-doc-tab-close-canvas-2"));
		expect(onRequestClose).toHaveBeenLastCalledWith({ id: "canvas-2", name: "霓虹雨夜", nodeCount: 12 });
		// The close click must not switch the active canvas.
		expect(onSelect).not.toHaveBeenCalled();

		fireEvent.click(screen.getByTestId("canvas-doc-tab-canvas-2"));
		expect(onSelect).toHaveBeenCalledWith("canvas-2");
	});

	it("switches canvases from the keyboard and hides the close button on the last canvas", () => {
		const onSelect = vi.fn();
		const { rerender } = render(
			<CanvasDocumentTabs
				canvases={[
					{ id: "default", name: "" },
					{ id: "canvas-2", name: "B" },
				]}
				activeCanvasId="default"
				onSelect={onSelect}
				onRequestClose={vi.fn()}
			/>,
		);
		fireEvent.keyDown(screen.getByTestId("canvas-doc-tab-canvas-2"), { key: "Enter" });
		expect(onSelect).toHaveBeenCalledWith("canvas-2");
		fireEvent.keyDown(screen.getByTestId("canvas-doc-tab-default"), { key: "Enter" });
		expect(onSelect).toHaveBeenCalledTimes(1);

		rerender(
			<CanvasDocumentTabs
				canvases={[{ id: "default", name: "" }]}
				activeCanvasId="default"
				onSelect={onSelect}
				onRequestClose={vi.fn()}
			/>,
		);
		expect(screen.queryByTestId("canvas-doc-tab-close-default")).toBeNull();
	});
});
