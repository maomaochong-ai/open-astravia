// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConversationWinterComposerDecor, WinterComposerDecor } from "./WinterComposerDecor";

const useHeroOrnament = vi.hoisted(() => vi.fn());

vi.mock("@shared/hooks/useHeroOrnament", () => ({ useHeroOrnament }));

function setWinterOrnament() {
	useHeroOrnament.mockReturnValue({ ornament: { kind: "builtin", id: "maomao-winter" } });
}

/** 两角冰霜在明暗主题下各有一张图，靠 dark: 类切换，不依赖 JS 判定主题。 */
function expectFrostCornersWithThemes() {
	const corners = screen.getAllByTestId("winter-frost");
	expect(corners).toHaveLength(2);
	for (const corner of corners) {
		const light = corner.querySelector<HTMLImageElement>('[data-testid="winter-frost-light"]');
		const dark = corner.querySelector<HTMLImageElement>('[data-testid="winter-frost-dark"]');
		expect(light?.className).toContain("dark:hidden");
		expect(light?.getAttribute("src")).toBe("./new-session/winter-frost-light.webp");
		expect(dark?.className).toContain("dark:block");
		expect(dark?.getAttribute("src")).toBe("./new-session/winter-frost-dark.webp");
	}
}

beforeEach(() => {
	useHeroOrnament.mockReset();
});

afterEach(() => {
	cleanup();
});

describe("WinterComposerDecor", () => {
	it("新会话选中冬季 MaoMao 时在输入框卡片上画顶边积雪与两角冰霜", () => {
		setWinterOrnament();
		render(<WinterComposerDecor topConnected={false} />);

		expect(screen.getByTestId("winter-composer-decor")).toBeTruthy();
		expect(screen.getByTestId("winter-snow")).toBeTruthy();
		expectFrostCornersWithThemes();
		// 装饰整体是 aria-hidden 的纯装饰；积雪一张，两角各有一张浅色与深色冰霜图。
		expect(screen.getByTestId("winter-composer-decor").querySelectorAll("img").length).toBe(5);
	});

	it("已有会话只保留两角冰霜，不显示顶边积雪", () => {
		setWinterOrnament();
		render(<ConversationWinterComposerDecor topConnected={false} />);

		expect(screen.getByTestId("winter-composer-decor")).toBeTruthy();
		expect(screen.queryByTestId("winter-snow")).toBeNull();
		expectFrostCornersWithThemes();
		expect(screen.getByTestId("winter-composer-decor").querySelectorAll("img").length).toBe(4);
	});

	it("命令区接上卡片顶边时整套隐藏", () => {
		setWinterOrnament();
		const { rerender } = render(<WinterComposerDecor topConnected />);
		expect(screen.queryByTestId("winter-composer-decor")).toBeNull();

		rerender(<ConversationWinterComposerDecor topConnected />);
		expect(screen.queryByTestId("winter-composer-decor")).toBeNull();
	});

	it("其他装饰件或未选中时不渲染", () => {
		useHeroOrnament.mockReturnValue({ ornament: { kind: "builtin", id: "maomao" } });
		const { rerender } = render(<WinterComposerDecor topConnected={false} />);
		expect(screen.queryByTestId("winter-composer-decor")).toBeNull();

		rerender(<ConversationWinterComposerDecor topConnected={false} />);
		expect(screen.queryByTestId("winter-composer-decor")).toBeNull();
	});
});
