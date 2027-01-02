// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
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

	it("keeps the four pipeline nodes and real levels without decorative svg noise", () => {
		render(
			<FarsightListeningView
				listening
				partial="打开设置"
				lastText=""
				levels={[40, 60]}
				active={null}
				mode="drive"
			/>,
		);
		expect(document.querySelector('[data-farsight-listening][data-farsight-listening-active="true"]')).not.toBeNull();
		expect(document.querySelector("[data-farsight-levels]")).not.toBeNull();
		expect(document.querySelector("svg")).toBeNull();
		const labels = Array.from(document.querySelectorAll(".farsight-ear-node")).map((node) =>
			node.parentElement?.textContent?.trim(),
		);
		expect(labels).toEqual(["拾音", "转写", "指令", "执行"]);
		expect(document.querySelector(".animate-pulse")).toBeNull();
	});

	it("renders all listening cards and nodes without borders", () => {
		const { container } = render(
			<FarsightListeningView
				listening
				partial="打开设置"
				lastText="上一次"
				levels={[40]}
				active={null}
				mode="drive"
			/>,
		);
		const withBorder = Array.from(container.querySelectorAll("*")).filter((element) =>
			String(element.className)
				.split(/\s+/)
				.some((token) => token === "border" || token.startsWith("border-")),
		);
		expect(withBorder).toEqual([]);
	});

	it("disables plugin animations under reduced motion", () => {
		const css = readFileSync(join(__dirname, "../src/style.css"), "utf8");
		expect(css).toContain("prefers-reduced-motion: reduce");
		expect(css).toContain("animation: none !important");
		expect(css).not.toContain(".farsight-ear-glow");
	});
});
