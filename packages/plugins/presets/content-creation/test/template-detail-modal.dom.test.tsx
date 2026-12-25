// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { FEATURED_CANVAS_CASES, FEATURED_CATEGORIES } from "../src/studio/featured-cases";
import { TemplateDetailModal } from "../src/studio/TemplateDetailModal";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key, locale: "zh" }),
}));

beforeAll(() => {
	if (!HTMLDialogElement.prototype.showModal) {
		HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
			this.setAttribute("open", "");
		};
	}
	if (!HTMLDialogElement.prototype.close) {
		HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
			this.removeAttribute("open");
		};
	}
	HTMLMediaElement.prototype.play = vi.fn(async () => undefined);
	HTMLMediaElement.prototype.pause = vi.fn();
});

function baseProps() {
	const item = FEATURED_CANVAS_CASES.find((candidate) => candidate.id === "case-neon-rain")!;
	return {
		item,
		allItems: FEATURED_CANVAS_CASES,
		categories: FEATURED_CATEGORIES,
		locale: "zh",
		onClose: vi.fn(),
		onSelect: vi.fn(),
		onSelectCategory: vi.fn(),
		onUse: vi.fn(),
		toast: vi.fn(),
	};
}

describe("TemplateDetailModal (upstream port)", () => {
	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
	});

	it("renders the upstream dialog with media player, inspector, metrics and tabs", () => {
		const props = baseProps();
		render(<TemplateDetailModal {...props} />);
		const dialog = screen.getByTestId("template-detail-dialog");
		expect(dialog.tagName).toBe("DIALOG");
		expect(dialog.className).toContain("otv-tpl-dialog");
		expect(dialog.getAttribute("open")).not.toBeNull();
		expect(dialog.querySelector(".otv-tpl-title")?.textContent).toBe(props.item.titleZh);
		expect(dialog.querySelector(".otv-tpl-desc")?.textContent).toBe(props.item.subtitleZh);
		expect(dialog.querySelectorAll(".otv-tpl-pill").length).toBeGreaterThanOrEqual(3);
		expect(dialog.querySelectorAll(".otv-tpl-metric").length).toBe(3);

		const video = dialog.querySelector("video.otv-tpl-video") as HTMLVideoElement;
		expect(video).toBeTruthy();
		expect(video.getAttribute("src")).toBe(props.item.sample?.video);
		expect(screen.getByRole("button", { name: "action.play" })).toBeTruthy();
		expect(dialog.querySelector(".otv-tpl-player-scrubber")).toBeTruthy();
		expect(dialog.querySelector(".otv-tpl-player-time")?.textContent).toContain("0:00");

		fireEvent.click(screen.getByRole("button", { name: "studio.templates.morePlayback" }));
		const rateItem = screen.getByRole("menuitem", { name: /1\.5x/ });
		fireEvent.click(rateItem);
		expect(video.playbackRate).toBe(1.5);

		const firstTab = dialog.querySelectorAll(".otv-tpl-tab")[0] as HTMLButtonElement;
		expect(firstTab.getAttribute("aria-selected")).toBe("true");
		expect(dialog.querySelectorAll(".otv-tpl-node-card").length).toBe(6);
	});

	it("shows the prompt tab, copies prompt and share link through the clipboard", async () => {
		const props = baseProps();
		const writeText = vi.fn(async () => undefined);
		Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
		render(<TemplateDetailModal {...props} />);
		const dialog = screen.getByTestId("template-detail-dialog");

		fireEvent.click(screen.getByRole("tab", { name: "studio.templates.tab.prompt" }));
		const promptText = dialog.querySelector(".otv-tpl-prompt-text")?.textContent ?? "";
		expect(promptText.length).toBeGreaterThan(10);
		const copyButton = dialog.querySelector(".otv-tpl-prompt-actions button") as HTMLButtonElement;
		fireEvent.click(copyButton);
		await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(promptText));
		expect(props.toast).toHaveBeenCalledWith("studio.templates.copiedPrompt");

		const shareButton = dialog.querySelector(
			'button[aria-label="studio.templates.share"]',
		) as HTMLButtonElement;
		fireEvent.click(shareButton);
		await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
		expect(String((writeText.mock.calls as unknown as Array<[string]>)[1]?.[0])).toContain(
			"template=case-neon-rain",
		);
		expect(props.toast).toHaveBeenCalledWith("studio.templates.copiedLink");
	});

	it("stays silent when the clipboard API is unavailable", () => {
		const props = baseProps();
		Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
		render(<TemplateDetailModal {...props} />);
		const dialog = screen.getByTestId("template-detail-dialog");
		fireEvent.click(screen.getByRole("tab", { name: "studio.templates.tab.prompt" }));
		expect(() =>
			fireEvent.click(dialog.querySelector(".otv-tpl-prompt-actions button") as HTMLButtonElement),
		).not.toThrow();
		expect(props.toast).not.toHaveBeenCalled();
	});

	it("selects related items, resets the tab on item change, and calls use/close callbacks", () => {
		const props = baseProps();
		const { rerender } = render(<TemplateDetailModal {...props} />);
		const dialog = screen.getByTestId("template-detail-dialog");
		fireEvent.click(screen.getByRole("tab", { name: "studio.templates.tab.prompt" }));

		const related = dialog.querySelectorAll(".otv-tpl-related-card");
		expect(related.length).toBeGreaterThan(0);
		fireEvent.click(related[0]!);
		expect(props.onSelect).toHaveBeenCalledOnce();
		const nextItem = props.onSelect.mock.calls[0]?.[0] as (typeof FEATURED_CANVAS_CASES)[number];

		rerender(<TemplateDetailModal {...props} item={nextItem} />);
		const tabs = screen.getByTestId("template-detail-dialog").querySelectorAll(".otv-tpl-tab");
		expect(tabs[0]?.getAttribute("aria-selected")).toBe("true");
		expect(tabs[1]?.getAttribute("aria-selected")).toBe("false");

		fireEvent.click(screen.getByTestId("use-preview-template"));
		expect(props.onClose).toHaveBeenCalledOnce();
		expect(props.onUse).toHaveBeenCalledWith(nextItem);

		fireEvent.click(screen.getByRole("button", { name: "action.close" }));
		expect(props.onClose).toHaveBeenCalledTimes(2);

		rerender(<TemplateDetailModal {...props} item={null} />);
		expect(screen.getByTestId("template-detail-dialog").getAttribute("open")).toBeNull();
	});

	it("shows the beat skeleton for templates without workflow nodes", () => {
		const props = baseProps();
		const source = FEATURED_CANVAS_CASES.find((candidate) => candidate.id === "case-digital-lipsync")!;
		const plain = { ...source, buildGraph: undefined, nodes: undefined };
		render(<TemplateDetailModal {...props} item={plain} />);
		const dialog = screen.getByTestId("template-detail-dialog");
		expect(dialog.querySelectorAll(".otv-tpl-beat-card").length).toBe(4);
		expect(dialog.querySelector(".otv-tpl-media-cover")).toBeTruthy();
	});
});
