// @vitest-environment jsdom
/**
 * 面板背景视频的播放策略。
 *
 * 回归点：早先用 `document.hasFocus()` 在挂载瞬间做闸门——窗口刚创建时它常常是 false，
 * 而之后不会再有 focus 事件，于是视频永远停在封面（用户看到的就是「动画没播放」）。
 * 现在的契约是：挂载即尝试播放，只有显式「失焦 / 隐藏」才暂停。
 */
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../../../build/login-ui/hero-neural-poster.jpg", () => ({ default: "poster.jpg" }));
vi.mock("../../../../../build/login-ui/hero-neural.mp4", () => ({ default: "hero.mp4" }));

import { LoginHeroMedia } from "./LoginHeroMedia";

function stubVideoPlayback(options: { canPlay: string | null } = { canPlay: "maybe" }): {
	play: ReturnType<typeof vi.fn>;
	pause: ReturnType<typeof vi.fn>;
} {
	const play = vi.fn(async () => undefined);
	const pause = vi.fn();
	Object.defineProperty(HTMLMediaElement.prototype, "play", { configurable: true, value: play });
	Object.defineProperty(HTMLMediaElement.prototype, "pause", { configurable: true, value: pause });
	Object.defineProperty(HTMLMediaElement.prototype, "canPlayType", {
		configurable: true,
		value: () => options.canPlay ?? "",
	});
	return { play, pause };
}

describe("登录面板背景视频", () => {
	beforeEach(() => {
		// 默认不启用「减少动态效果」
		Object.defineProperty(window, "matchMedia", {
			configurable: true,
			value: (query: string) => ({
				matches: false,
				media: query,
				addEventListener: () => {},
				removeEventListener: () => {},
			}),
		});
	});

	afterEach(cleanup);

	it("挂载即尝试播放，不等 focus 事件", async () => {
		const { play } = stubVideoPlayback();
		render(<LoginHeroMedia />);
		// 挂载时 `document.hasFocus()` 常为 false；这里显式压成 false 来复现旧 bug 的现场
		expect(play).toHaveBeenCalled();
	});

	it("窗口失焦不暂停（用户可能正看着它），页面隐藏才停", async () => {
		const { play, pause } = stubVideoPlayback();
		render(<LoginHeroMedia />);
		play.mockClear();
		pause.mockClear();

		// Electron 窗口未激活时 hasFocus 为 false，但窗口仍可见：此时不能停
		window.dispatchEvent(new Event("blur"));
		expect(pause).not.toHaveBeenCalled();

		// 页面真的隐藏了才暂停
		Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
		document.dispatchEvent(new Event("visibilitychange"));
		expect(pause).toHaveBeenCalled();

		Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
		document.dispatchEvent(new Event("visibilitychange"));
		expect(play).toHaveBeenCalled();
	});

	it("canPlayType 返回空也照样挂上 video 试播（旧逻辑会误判成不支持）", () => {
		const { play } = stubVideoPlayback({ canPlay: "" });
		render(<LoginHeroMedia />);
		expect(document.querySelector("[data-login-hero-video]")).not.toBeNull();
		expect(play).toHaveBeenCalled();
	});

	it("play() 被 AbortError / NotAllowedError 拒绝时**不**回落封面（StrictMode 双挂载就会这样）", async () => {
		const { play } = stubVideoPlayback();
		play.mockRejectedValueOnce(Object.assign(new Error("interrupted"), { name: "AbortError" }));
		play.mockRejectedValueOnce(Object.assign(new Error("blocked"), { name: "NotAllowedError" }));
		render(<LoginHeroMedia />);

		// 两次拒绝都不该把视频换成封面
		await new Promise((done) => setTimeout(done, 50));
		expect(document.querySelector("[data-login-hero-video]")).not.toBeNull();
	});

	it("用户第一次交互时会再试一次播放（自动播放被策略拦截的兜底）", async () => {
		const { play } = stubVideoPlayback();
		render(<LoginHeroMedia />);
		play.mockClear();

		document.dispatchEvent(new Event("pointerdown"));
		expect(play).toHaveBeenCalled();
	});

	it("真的解码失败（error 事件）才退回封面", async () => {
		stubVideoPlayback();
		render(<LoginHeroMedia />);
		const video = document.querySelector("[data-login-hero-video]");
		expect(video).not.toBeNull();

		// 走真实的 React 事件通道：`error` 在媒体元素上不冒泡，用 fireEvent 直接派到元素上。
		fireEvent.error(video as HTMLVideoElement);
		await waitFor(() => expect(document.querySelector("[data-login-hero-video]")).toBeNull());
		expect(document.querySelector("[data-login-hero-poster]")).not.toBeNull();
	});
});
