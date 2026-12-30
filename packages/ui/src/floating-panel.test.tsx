// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { FloatingPanel, FloatingPanelButton } from "./floating-panel";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
	host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
});
afterEach(async () => {
	await act(async () => root.unmount());
	host.remove();
});

test("moves to its position at once instead of sliding there from the corner", async () => {
	await act(async () => root.render(<FloatingPanel role="dialog">note</FloatingPanel>));
	const panel = host.querySelector<HTMLElement>("[role=dialog]");
	expect(panel?.classList.contains("transition-none")).toBe(true);
	expect(panel?.dataset.variant).toBe("glass");
});

test("flat draws a solid surface; buttons do not submit a surrounding form by default", async () => {
	await act(async () =>
		root.render(
			<FloatingPanel variant="flat">
				<FloatingPanelButton>Send</FloatingPanelButton>
			</FloatingPanel>,
		),
	);
	const panel = host.querySelector<HTMLElement>("[data-slot=floating-panel]");
	expect(panel?.dataset.variant).toBe("flat");
	expect(panel?.className).not.toContain("backdrop-blur");
	expect(host.querySelector("button")?.type).toBe("button");
});
