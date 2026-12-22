// @vitest-environment jsdom

import { i18n, initI18n } from "@shared/i18n";
import { act, cleanup, render } from "@testing-library/react";
import { formatRelativeTime } from "@astravia-org/theme-ui/chat/MessageActions";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RelativeTimeLabel } from "./MessageActions";

// 真实的 i18n 与真实的 RelativeTimeLabel（app 包装层 + theme-ui 组件）；
// 只用假定时器固定「现在」，这是时间这个进程外边界。
const NOW = Date.UTC(2026, 11, 17, 12, 0, 0);
const MIN = 60_000;

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(NOW);
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: { i18n: { initialState: { preference: "en", language: "en" }, onLanguageChanged: () => () => {} } },
	});
	initI18n();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

function labelText(minutesAgo: number): string {
	const { container } = render(<RelativeTimeLabel endedAt={NOW - minutesAgo * MIN} />);
	return container.textContent ?? "";
}

describe("how long ago a reply ended follows the app language", () => {
	it("writes it in English when the app is in English", async () => {
		await i18n.changeLanguage("en");

		expect(labelText(5)).toBe("5m ago");
		cleanup();
		expect(labelText(59)).toBe("59m ago");
		cleanup();
		expect(labelText(60 + 35)).toBe("1h ago");
		cleanup();
		expect(labelText(3 * 60)).toBe("3h ago");
		cleanup();
		expect(labelText(2 * 24 * 60)).toBe("2d ago");
	});

	it("keeps the Chinese wording, including hours plus minutes, when the app is in Chinese", async () => {
		await i18n.changeLanguage("zh");

		expect(labelText(5)).toBe("5分钟前");
		cleanup();
		expect(labelText(60 + 35)).toBe("1小时35分钟前");
		cleanup();
		expect(labelText(60)).toBe("1小时前");
		cleanup();
		expect(labelText(3 * 60)).toBe("3小时前");
		cleanup();
		expect(labelText(2 * 24 * 60)).toBe("2天前");
	});

	it("shows nothing for a reply that ended less than five minutes ago, in both languages", async () => {
		for (const language of ["en", "zh"] as const) {
			await i18n.changeLanguage(language);
			expect(labelText(4)).toBe("");
			cleanup();
		}
	});

	it("changes the text when the language changes while it is on screen", async () => {
		await i18n.changeLanguage("zh");
		const view = render(<RelativeTimeLabel endedAt={NOW - 10 * MIN} />);
		expect(view.container.textContent).toBe("10分钟前");

		await act(async () => {
			await i18n.changeLanguage("en");
		});

		expect(view.container.textContent).toBe("10m ago");
	});

	it("keeps the old Chinese text for callers that pass no locale (theme-ui public API)", () => {
		expect(formatRelativeTime(NOW - 95 * MIN, NOW)).toBe("1小时35分钟前");
		expect(formatRelativeTime(NOW - 5 * MIN, NOW)).toBe("5分钟前");
		expect(formatRelativeTime(NOW - 4 * MIN, NOW)).toBeNull();
	});
});
