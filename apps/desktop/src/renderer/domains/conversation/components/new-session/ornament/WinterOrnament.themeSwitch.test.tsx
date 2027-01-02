// @vitest-environment jsdom
/**
 * 选中冬季 MaoMao 后，新会话页必须画出戴圣诞帽的毛毛虫与输入框积雪/结霜；
 * 切换颜色主题、明暗模式或换成覆盖 hero 的 UI 主题后，这套装饰仍要保持并正常渲染。
 */
import { act, render, screen } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const themeState = vi.hoisted(() => ({
	customHero: null as null | ((props: { className?: string }) => ReactNode),
}));

vi.mock("@astravia-org/theme-sdk", () => ({
	useThemeComponent: (_key: string, fallback: unknown) => themeState.customHero ?? fallback,
}));
vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("../GithubStarHeroLink", () => ({ GithubStarHeroLink: () => null }));
// jsdom 量不出宽度；给足宽度让装饰件位显示出来。
vi.mock("../useSlotWidth", () => ({
	useSlotWidth: () => ({ ref: { current: null }, width: 900 }),
}));

import { heroOrnamentAtom, themeModeAtom } from "@shared/store/atoms";
import { followThemePairingAtom } from "@shared/theme/theme-pairing";
import { NewSessionHero } from "../NewSessionHero";
import { WinterComposerDecor } from "./WinterComposerDecor";

function winterTree(store: ReturnType<typeof createStore>) {
	return (
		<Provider store={store}>
			<NewSessionHero avatarAutoplay={false} greetingTitle="你好" identity={null} mounted subtitle="副标题" />
			<div className="relative">
				<WinterComposerDecor topConnected={false} />
			</div>
		</Provider>
	);
}

function renderWinterHero() {
	const store = createStore();
	store.set(heroOrnamentAtom, "maomao-winter");
	return { store, makeTree: () => winterTree(store), ...render(winterTree(store)) };
}

function expectWinterMaoMao(): void {
	const image = screen.getByTestId("maomao-ornament");
	expect(image.getAttribute("src")).toBe("./new-session/maomao-winter.webp");
	expect(image.className).toContain("bottom-[10px]");
	expect(screen.getByTestId("winter-snow").getAttribute("src")).toBe("./new-session/winter-snow.webp");
	expect(screen.getAllByTestId("winter-frost")).toHaveLength(2);
}

/** 装饰件槽必须锚在承担 mb-3 间距的宿主包装层内容盒上，hero 自身不能再留 mb-3 把锚点压低 12px。 */
function expectOrnamentAnchoredToHeroContent(): void {
	const wrapper = screen.getByTestId("maomao-ornament").parentElement?.parentElement;
	expect(wrapper?.className).toContain("relative");
	expect(wrapper?.className).toContain("mb-3");
	expect(wrapper?.className).not.toContain("mb-0");
	expect(wrapper?.firstElementChild?.className ?? "").not.toMatch(/(^|\s)mb-3(\s|$)/);
}

beforeEach(() => {
	themeState.customHero = null;
	localStorage.clear();
});

describe("冬季 MaoMao 在新会话页的渲染与主题切换", () => {
	it("选中冬季 MaoMao 时新会话页渲染冬季素材与输入框积雪结霜", () => {
		renderWinterHero();

		expectWinterMaoMao();
		expectOrnamentAnchoredToHeroContent();
	});

	it("切换颜色主题、明暗模式与覆盖 hero 的 UI 主题后仍保持冬季 MaoMao", () => {
		const { store, makeTree, rerender } = renderWinterHero();

		// 换到没有搭配的普通颜色主题、切换明暗模式。
		act(() => {
			store.set(followThemePairingAtom, undefined);
			store.set(themeModeAtom, "light");
		});
		expect(store.get(heroOrnamentAtom)).toBe("maomao-winter");
		expectWinterMaoMao();

		// 换到自己渲染 hero 的 UI 主题（修仙主题即如此），装饰件仍由宿主挂载。
		let customHeroClassName: string | undefined;
		themeState.customHero = ({ className }) => {
			customHeroClassName = className;
			return <div className={className} data-testid="custom-hero">主题 hero</div>;
		};
		rerender(makeTree());

		expect(screen.getByTestId("custom-hero")).toBeTruthy();
		// 宿主用 mb-0 抵掉 hero 自带间距，避免包装层把 12px 计入装饰件锚点。
		expect(customHeroClassName).toBe("mb-0");
		expect(store.get(heroOrnamentAtom)).toBe("maomao-winter");
		expectWinterMaoMao();
		expectOrnamentAnchoredToHeroContent();
	});
});
