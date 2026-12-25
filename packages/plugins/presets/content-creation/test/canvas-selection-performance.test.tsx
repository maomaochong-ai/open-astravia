// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { memo } from "react";
import { afterEach, describe, expect, it } from "vitest";
import {
	ContentCanvasSelectionProvider,
	useContentCanvasSelectionCount,
} from "../src/canvas/ContentCanvasSelectionContext";

let probeRenders = 0;
const SelectionProbe = memo(function SelectionProbe() {
	probeRenders += 1;
	const count = useContentCanvasSelectionCount();
	return <span data-testid="selection-mode">{count}</span>;
});

describe("ContentCanvasSelectionProvider mode convergence", () => {
	afterEach(() => {
		cleanup();
		probeRenders = 0;
	});

	it("collapses multi-select counts to 2 so 3→5 changes do not re-render memo consumers", () => {
		const { rerender } = render(
			<ContentCanvasSelectionProvider count={3}>
				<SelectionProbe />
			</ContentCanvasSelectionProvider>,
		);
		expect(screen.getByTestId("selection-mode").textContent).toBe("2");
		expect(probeRenders).toBe(1);

		rerender(
			<ContentCanvasSelectionProvider count={5}>
				<SelectionProbe />
			</ContentCanvasSelectionProvider>,
		);
		expect(screen.getByTestId("selection-mode").textContent).toBe("2");
		expect(probeRenders).toBe(1);

		rerender(
			<ContentCanvasSelectionProvider count={0}>
				<SelectionProbe />
			</ContentCanvasSelectionProvider>,
		);
		expect(screen.getByTestId("selection-mode").textContent).toBe("0");
		expect(probeRenders).toBe(2);

		rerender(
			<ContentCanvasSelectionProvider count={1}>
				<SelectionProbe />
			</ContentCanvasSelectionProvider>,
		);
		expect(screen.getByTestId("selection-mode").textContent).toBe("1");
		expect(probeRenders).toBe(3);

		rerender(
			<ContentCanvasSelectionProvider count={2}>
				<SelectionProbe />
			</ContentCanvasSelectionProvider>,
		);
		expect(screen.getByTestId("selection-mode").textContent).toBe("2");
		expect(probeRenders).toBe(4);
	});
});
