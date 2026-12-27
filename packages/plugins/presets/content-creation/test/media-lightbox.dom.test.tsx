// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MediaLightbox } from "../src/canvas/MediaLightbox";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

describe("MediaLightbox", () => {
	afterEach(cleanup);

	it("renders an image preview with title, subtitle and download link", () => {
		render(
			<MediaLightbox
				url="astravia-media://preview.png"
				kind="image"
				title="Hero still"
				subtitle="9:16 · 10s"
				onClose={vi.fn()}
			/>,
		);
		const dialog = screen.getByRole("dialog");
		expect(dialog.className).toContain("cc-lightbox-backdrop");
		expect(dialog.getAttribute("aria-modal")).toBe("true");
		expect(document.body.querySelector(".cc-lightbox-shell")).toBeTruthy();
		expect(document.body.querySelector(".cc-lightbox-media")?.getAttribute("src")).toBe(
			"astravia-media://preview.png",
		);
		expect(screen.getByText("Hero still")).toBeTruthy();
		expect(screen.getByText("9:16 · 10s")).toBeTruthy();
		const download = document.body.querySelector(".cc-lightbox-bar a");
		expect(download?.getAttribute("href")).toBe("astravia-media://preview.png");
		expect(download?.hasAttribute("download")).toBe(true);
	});

	it("renders a video preview with native controls", () => {
		render(<MediaLightbox url="astravia-media://preview.mp4" kind="video" title="Clip" onClose={vi.fn()} />);
		const video = document.body.querySelector("video.cc-lightbox-media");
		expect(video).toBeTruthy();
		expect(video?.hasAttribute("controls")).toBe(true);
		expect(video?.getAttribute("src")).toBe("astravia-media://preview.mp4");
		expect(document.body.querySelector(".cc-lightbox-bar a")?.textContent).toContain("MP4");
	});

	it("portals into a top-layer plugin-scoped host so a transformed activity panel cannot trap the fixed backdrop", () => {
		const pluginRoot = document.createElement("div");
		pluginRoot.setAttribute("data-astravia-plugin-root", "content-creation");
		document.body.appendChild(pluginRoot);
		try {
			render(
				<div style={{ transform: "translate(120px, 80px)" }}>
					<MediaLightbox url="astravia-media://preview.png" kind="image" onClose={vi.fn()} />
				</div>,
				{ container: pluginRoot },
			);
			const dialog = screen.getByTestId("media-lightbox");
			expect(dialog.parentElement).not.toBe(pluginRoot);
			expect(dialog.parentElement?.classList.contains("cc-portal-root")).toBe(true);
			expect(dialog.parentElement?.parentElement?.getAttribute("data-astravia-plugin-root")).toBe("content-creation");
			expect(dialog.parentElement?.parentElement?.parentElement).toBe(document.body);
			expect(dialog.closest("[style*='transform']")).toBeNull();
		} finally {
			cleanup();
			pluginRoot.remove();
		}
	});

	it("renders inline without escaping to document.body when no plugin root is present", () => {
		const { container } = render(
			<MediaLightbox url="astravia-media://preview.png" kind="image" onClose={vi.fn()} />,
		);
		const dialog = screen.getByTestId("media-lightbox");
		expect(dialog.parentElement).not.toBe(document.body);
		expect(container.contains(dialog)).toBe(true);
	});

	it("closes from the backdrop, the close button and Escape without closing from the shell", () => {
		const onClose = vi.fn();
		render(<MediaLightbox url="astravia-media://preview.png" kind="image" onClose={onClose} />);
		const shell = document.body.querySelector(".cc-lightbox-shell") as HTMLElement;
		fireEvent.click(shell);
		expect(onClose).not.toHaveBeenCalled();

		fireEvent.click(screen.getByTestId("media-lightbox"));
		expect(onClose).toHaveBeenCalledTimes(1);

		fireEvent.click(screen.getByRole("button", { name: "action.close" }));
		expect(onClose).toHaveBeenCalledTimes(2);

		fireEvent.keyDown(window, { key: "Escape" });
		expect(onClose).toHaveBeenCalledTimes(3);

		fireEvent.keyDown(window, { key: "a" });
		expect(onClose).toHaveBeenCalledTimes(3);
	});
});
