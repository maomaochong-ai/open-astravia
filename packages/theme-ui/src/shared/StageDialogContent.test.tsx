// @vitest-environment jsdom

import { Dialog, DialogDescription, DialogTitle, DialogTrigger } from "@astravia-org/ui";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { StageDialogContent } from "./StageDialogContent";

/** Uses the `@astravia-org/ui` Dialog parts, the same combination plugins are told to use. */
describe("StageDialogContent", () => {
	let root: Root;
	let host: HTMLDivElement;

	function openStage(closeLabel?: string): void {
		act(() =>
			root.render(
				<Dialog>
					<DialogTrigger>Open poster</DialogTrigger>
					<StageDialogContent closeLabel={closeLabel} artwork={<p>Poster</p>}>
						<DialogTitle>Share poster</DialogTitle>
						<DialogDescription>Save it as an image.</DialogDescription>
					</StageDialogContent>
				</Dialog>,
			),
		);
		act(() => host.querySelector("button")?.click());
	}

	const stage = () => document.querySelector<HTMLElement>('[role="dialog"]');
	const closeButton = () => stage()?.querySelector<HTMLButtonElement>('button[aria-label="Close poster"]') ?? null;

	beforeEach(() => {
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);
	});

	afterEach(() => {
		act(() => root.unmount());
		host.remove();
	});

	it("opens from the ui Dialog trigger and closes with the labelled close button", () => {
		openStage("Close poster");
		expect(stage()?.textContent).toContain("Poster");
		expect(stage()?.textContent).toContain("Share poster");

		act(() => closeButton()?.click());
		expect(stage()).toBeNull();
	});

	it("shows no close button without a label, and still closes on a backdrop click", () => {
		openStage();
		expect(stage()?.textContent).toContain("Poster");
		expect(stage()?.querySelectorAll('button:not([aria-hidden="true"])')).toHaveLength(0);

		act(() => stage()?.querySelector<HTMLButtonElement>('button[aria-hidden="true"]')?.click());
		expect(stage()).toBeNull();
	});
});
