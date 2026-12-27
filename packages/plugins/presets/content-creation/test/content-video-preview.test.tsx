// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContentVideoPreview } from "../src/node/ContentVideoPreview";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("@astravia-org/ui", () => ({
	Slider: ({ "aria-label": ariaLabel, className }: { "aria-label"?: string; className?: string }) => (
		<input type="range" aria-label={ariaLabel} className={className} />
	),
}));

describe("ContentVideoPreview", () => {
	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it("keeps the video clickable like upstream while the HUD stays interactive", () => {
		const onPointerDown = vi.fn();
		const { container } = render(
			<div onPointerDown={onPointerDown}>
				<ContentVideoPreview src="data:video/mp4;base64,AAAA" />
			</div>,
		);
		const video = container.querySelector("video");
		const controls = container.querySelector("[data-content-video-controls]");

		expect(video).not.toBeNull();
		expect(video?.classList.contains("pointer-events-none")).toBe(false);
		expect(video?.classList.contains("nodrag")).toBe(false);
		expect(controls?.classList.contains("nodrag")).toBe(true);
		expect(controls?.classList.contains("nowheel")).toBe(true);
		if (video) fireEvent.pointerDown(video);
		expect(onPointerDown).toHaveBeenCalledOnce();
	});

	it("toggles playback from the play button and from a click on the video", () => {
		const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
		const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
		const { container } = render(<ContentVideoPreview src="data:video/mp4;base64,AAAA" />);
		const video = container.querySelector("video") as HTMLVideoElement;

		expect(video.controls).toBe(false);
		expect(video.loop).toBe(true);
		fireEvent.click(screen.getByRole("button", { name: "action.play" }));
		expect(play).toHaveBeenCalledOnce();
		// jsdom keeps `paused` true, so clicking the video requests playback again.
		fireEvent.click(video);
		expect(play).toHaveBeenCalledTimes(2);
		// HUD clicks never bubble to the video toggle.
		const scrubber = screen.getByLabelText("action.seekVideo");
		fireEvent.click(scrubber);
		expect(play).toHaveBeenCalledTimes(2);
		pause.mockRestore();
	});

	it("uses the upstream HUD layout: play, current time, scrubber, total time, mute", () => {
		const { container } = render(<ContentVideoPreview src="data:video/mp4;base64,AAAA" />);
		const hud = container.querySelector(".cc-video-hud") as HTMLElement;
		const times = hud.querySelectorAll(".cc-video-hud-time");
		expect(times).toHaveLength(2);
		expect(hud.querySelector(".cc-video-hud-scrubber")).toBeTruthy();
		expect(hud.querySelectorAll(".cc-video-hud-btn")).toHaveLength(2);
	});

	it("unmounts the video element while the node is far outside the viewport", () => {
		let callback: IntersectionObserverCallback | null = null;
		class FakeIntersectionObserver {
			constructor(next: IntersectionObserverCallback) {
				callback = next;
			}
			observe() {}
			disconnect() {}
			unobserve() {}
			takeRecords() {
				return [];
			}
		}
		vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
		const { container } = render(<ContentVideoPreview src="data:video/mp4;base64,AAAA" />);
		const fire = (isIntersecting: boolean) =>
			callback?.([{ isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver);
		expect(container.querySelector("video")).toBeNull();
		fire(true);
		return waitFor(() => expect(container.querySelector("video")).not.toBeNull()).then(() => {
			fire(false);
			return waitFor(() => expect(container.querySelector("video")).toBeNull());
		});
	});

	it("pauses another mounted preview when a second one starts playing", () => {
		const firstPause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
		const { container } = render(
			<>
				<ContentVideoPreview src="data:video/mp4;base64,AAAA" />
				<ContentVideoPreview src="data:video/mp4;base64,BBBB" />
			</>,
		);
		const [first] = Array.from(container.querySelectorAll("video"));
		expect(first).toBeTruthy();
		Object.defineProperty(first!, "paused", { value: false, configurable: true });
		const second = Array.from(container.querySelectorAll("video"))[1]!;
		fireEvent.play(second);
		expect(firstPause).toHaveBeenCalled();
	});
});
