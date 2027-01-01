// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FarsightListeningView } from "../src/listening-view";

vi.mock("@astravia-org/plugin-sdk", async () => {
	const zh = (await import("../locales/zh.json")).default as Record<string, string>;
	return {
		useTranslation: () => ({
			locale: "zh",
			t: (key: string, params?: Record<string, string | number>) => {
				const raw = zh[key] ?? key;
				if (!params) return raw;
				return raw.replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
					name in params ? String(params[name]) : match,
				);
			},
		}),
	};
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe("FarsightListeningView", () => {
	it("shows the localized configured mode while idle instead of always auto", () => {
		render(<FarsightListeningView listening={false} partial="" lastText="" levels={[]} active={null} mode="dry-run" />);
		expect(screen.getByText("预演")).toBeTruthy();
		expect(document.querySelector("[data-farsight-listen-mode='dry-run']")).toBeTruthy();
		expect(screen.queryByText("自动执行")).toBeNull();
	});

	it("lets the live transcript be selected and copied", async () => {
		const writeText = vi.fn(async () => undefined);
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: { writeText },
		});
		render(
			<FarsightListeningView
				listening
				partial="写一段放烟花的代码"
				lastText=""
				levels={[20]}
				active={null}
				mode="drive"
			/>,
		);
		const text = screen.getByText("写一段放烟花的代码");
		expect(text.className).toContain("select-text");
		const copy = document.querySelector<HTMLButtonElement>("[data-farsight-copy-listening-transcript]");
		expect(copy).not.toBeNull();
		await act(async () => {
			fireEvent.click(copy!);
			await Promise.resolve();
		});
		expect(writeText).toHaveBeenCalledWith("写一段放烟花的代码");
	});
});
