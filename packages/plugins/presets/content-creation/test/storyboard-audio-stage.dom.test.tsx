// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { StoryboardAudioStage } from "../src/canvas/StoryboardAudioStage";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key, locale: "zh" }),
}));

let paused = true;

beforeAll(() => {
	Object.defineProperty(HTMLMediaElement.prototype, "paused", {
		configurable: true,
		get: () => paused,
	});
	HTMLMediaElement.prototype.play = vi.fn(async () => {
		paused = false;
	});
	HTMLMediaElement.prototype.pause = vi.fn(() => {
		paused = true;
	});
});

describe("StoryboardAudioStage (ADR-0133)", () => {
	afterEach(() => {
		cleanup();
		paused = true;
	});

	it("renders the upstream waveform structure, time and play/pause control", () => {
		const { container } = render(
			<StoryboardAudioStage audioUrl="blob:voice" title="Voiceover" durationHint={65} status="succeeded" />,
		);
		expect(container.querySelector(".otv-sb-audio-stage")).toBeTruthy();
		expect(container.querySelector(".otv-sb-waveform-box")).toBeTruthy();
		expect(container.querySelectorAll(".otv-sb-waveform .otv-sb-waveform-bar")).toHaveLength(48);
		expect(container.querySelector(".otv-sb-waveform-playhead")).toBeTruthy();
		expect(container.querySelector("input.otv-sb-waveform-slider")).toBeTruthy();
		expect(container.querySelector(".otv-sb-audio-controls")).toBeTruthy();
		expect(container.querySelector(".otv-sb-audio-time")?.textContent).toBe("00:00 / 01:05");

		const audio = container.querySelector("audio") as HTMLAudioElement;
		expect(audio.getAttribute("src")).toBe("blob:voice");
		expect(audio.getAttribute("preload")).toBe("metadata");

		const playButton = container.querySelector(".otv-sb-audio-play-btn") as HTMLButtonElement;
		expect(playButton.getAttribute("aria-label")).toBe("canvas.storyboard.playAudio");
		fireEvent.click(playButton);
		expect(HTMLMediaElement.prototype.play).toHaveBeenCalled();
		fireEvent.play(audio);
		expect(playButton.getAttribute("aria-label")).toBe("canvas.storyboard.pauseAudio");

		fireEvent.click(playButton);
		expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();
		fireEvent.pause(audio);
		expect(playButton.getAttribute("aria-label")).toBe("canvas.storyboard.playAudio");

		fireEvent.timeUpdate(audio);
		fireEvent.change(container.querySelector("input.otv-sb-waveform-slider")!, { target: { value: "12" } });
	});
	it("shows empty, generating and queued states when no URL is available", () => {
		const view = render(<StoryboardAudioStage title="Voice" status="succeeded" />);
		expect(view.container.querySelector(".otv-sb-audio-empty")?.textContent).toContain("canvas.storyboard.emptyAudio");
		view.rerender(<StoryboardAudioStage title="Voice" status="running" />);
		expect(view.container.querySelector(".otv-sb-audio-empty")?.textContent).toContain("canvas.storyboard.generating");
		view.rerender(<StoryboardAudioStage title="Voice" status="queued" />);
		expect(view.container.querySelector(".otv-sb-audio-empty")?.textContent).toContain("canvas.storyboard.queued");
	});

	it("shows an error retry state and reloads with a retry query on remote URLs", () => {
		const { container } = render(
			<StoryboardAudioStage audioUrl="https://example.com/voice.mp3" title="Voice" status="succeeded" />,
		);
		const audio = container.querySelector("audio")!;
		fireEvent.error(audio);
		const alert = container.querySelector(".otv-sb-audio-empty[role='alert']");
		expect(alert).toBeTruthy();
		expect(alert?.textContent).toContain("node.media.loadFailed");
		fireEvent.click(screen.getByRole("button", { name: "node.media.retry" }));
		expect(container.querySelector(".otv-sb-audio-empty[role='alert']")).toBeNull();
		expect(container.querySelector("audio")?.getAttribute("src")).toBe("https://example.com/voice.mp3?retry=1");
	});
});
