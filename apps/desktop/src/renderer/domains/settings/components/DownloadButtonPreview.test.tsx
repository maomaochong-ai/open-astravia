// @vitest-environment jsdom
import type { UpdaterState } from "@preload/api";
import { updaterStateAtom } from "@shared/store/atoms";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DownloadButtonPreview } from "./DownloadButtonPreview";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

let notifyIntersection: ((entries: Array<{ isIntersecting: boolean }>) => void) | undefined;

class FakeIntersectionObserver {
	constructor(callback: (entries: Array<{ isIntersecting: boolean }>) => void) {
		notifyIntersection = callback;
	}
	observe() {}
	disconnect() {}
}

function renderPreview(state: UpdaterState) {
	const store = createStore();
	store.set(updaterStateAtom, state);
	return render(
		<Provider store={store}>
			<DownloadButtonPreview />
		</Provider>,
	);
}

beforeEach(() => {
	notifyIntersection = undefined;
	vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("DownloadButtonPreview", () => {
	it("does not mount the animated preview until it scrolls into view, then follows the dropdown state", () => {
		const { container } = renderPreview({
			phase: "available",
			currentVersion: "1.0.0",
			latestVersion: "1.1.0",
		});
		expect(container.querySelector("button[title]")).toBeNull();

		act(() => notifyIntersection?.([{ isIntersecting: true }]));
		const previewButton = () => container.querySelector("button[title]");
		const previewGroup = () => screen.getByRole("group", { name: "appearance.downloadButtonPreview.previewLabel" });
		expect(previewButton()?.className).toContain("update-entry-ripple");
		expect(previewButton()?.className).toContain("size-10");
		expect(previewButton()?.querySelector(".size-5")).not.toBeNull();
		expect(within(previewGroup()).getByText("appearance.downloadButtonPreview.available")).toBeTruthy();

		const selectPhase = (phase: "downloading" | "ready" | "error") => {
			fireEvent.click(screen.getByRole("button", { name: "appearance.downloadButtonPreview.state" }));
			fireEvent.click(screen.getByRole("button", { name: `appearance.downloadButtonPreview.${phase}` }));
		};
		selectPhase("downloading");
		expect(previewButton()?.querySelector(".update-entry-water-auto")).not.toBeNull();
		expect(within(previewGroup()).getByText("appearance.downloadButtonPreview.downloading")).toBeTruthy();

		selectPhase("ready");
		expect(previewButton()?.className).toContain("update-entry-halo");
		expect(previewButton()?.className).not.toContain("update-entry-ripple");
		expect(within(previewGroup()).getByText("appearance.downloadButtonPreview.ready")).toBeTruthy();

		selectPhase("error");
		expect(previewButton()?.className).not.toContain("update-entry-ripple");
		expect(previewButton()?.className).not.toContain("update-entry-halo");
		expect(previewButton()?.className).toContain("text-destructive");
		expect(within(previewGroup()).getByText("appearance.downloadButtonPreview.error")).toBeTruthy();

		act(() => notifyIntersection?.([{ isIntersecting: false }]));
		expect(previewButton()).toBeNull();
	});
});
