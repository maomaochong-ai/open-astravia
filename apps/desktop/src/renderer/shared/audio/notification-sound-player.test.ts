import { beforeEach, describe, expect, it, vi } from "vitest";

const audio = {
	pause: vi.fn(),
	play: vi.fn(() => Promise.resolve()),
	currentTime: 10,
	src: "",
	volume: 1,
	onended: null as (() => void) | null,
};

beforeEach(() => {
	vi.resetModules();
	vi.clearAllMocks();
	audio.currentTime = 10;
	audio.src = "";
	audio.volume = 1;
	audio.onended = null;
	vi.stubGlobal(
		"Audio",
		vi.fn(() => audio),
	);
	vi.stubGlobal("btoa", (value: string) => Buffer.from(value, "binary").toString("base64"));
});

describe("notification sound player", () => {
	it("reuses one player and lets a new cue replace the previous one", async () => {
		const { playNotificationSound } = await import("./notification-sound-player.js");
		const first = playNotificationSound("soft-chime", 60);
		expect(audio.src).toMatch(/^data:audio\/wav;base64,/);

		const second = playNotificationSound("crystal-bell", 25);
		await first;
		expect(Audio).toHaveBeenCalledTimes(1);
		expect(audio.pause).toHaveBeenCalledTimes(2);
		expect(audio.play).toHaveBeenCalledTimes(2);
		expect(audio.volume).toBe(0.25);
		expect(audio.src).toMatch(/crystal-bell\.ogg$/);

		audio.onended?.();
		await second;
	});

	it("resolves instead of rejecting when the browser blocks playback", async () => {
		audio.play.mockRejectedValueOnce(new Error("blocked"));
		const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
		const { playNotificationSound } = await import("./notification-sound-player.js");
		await expect(playNotificationSound("bounce", 200)).resolves.toBeUndefined();
		expect(audio.volume).toBe(1);
		expect(warn).toHaveBeenCalled();
	});
});
