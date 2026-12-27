// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WinterComposerDecor } from "./WinterComposerDecor";

const useHeroOrnament = vi.hoisted(() => vi.fn());

vi.mock("@shared/hooks/useHeroOrnament", () => ({ useHeroOrnament }));

beforeEach(() => {
	useHeroOrnament.mockReset();
});

afterEach(() => {
	cleanup();
});

describe("WinterComposerDecor", () => {
	it("选中冬季 MaoMao 时在输入框卡片上画顶边积雪与两角冰霜", () => {
		useHeroOrnament.mockReturnValue({ ornament: { kind: "builtin", id: "maomao-winter" } });
		render(<WinterComposerDecor topConnected={false} />);

		expect(screen.getByTestId("winter-composer-decor")).toBeTruthy();
		expect(screen.getByTestId("winter-snow")).toBeTruthy();
		// 装饰整体是 aria-hidden 的纯装饰；积雪一张，两角各有一张浅色与深色冰霜图。
		expect(screen.getByTestId("winter-composer-decor").querySelectorAll("img").length).toBe(5);
	});

	it("命令区接上卡片顶边时整套隐藏", () => {
		useHeroOrnament.mockReturnValue({ ornament: { kind: "builtin", id: "maomao-winter" } });
		render(<WinterComposerDecor topConnected />);

		expect(screen.queryByTestId("winter-composer-decor")).toBeNull();
	});

	it("其他装饰件或未选中时不渲染", () => {
		useHeroOrnament.mockReturnValue({ ornament: { kind: "builtin", id: "maomao" } });
		render(<WinterComposerDecor topConnected={false} />);
		expect(screen.queryByTestId("winter-composer-decor")).toBeNull();
	});
});
