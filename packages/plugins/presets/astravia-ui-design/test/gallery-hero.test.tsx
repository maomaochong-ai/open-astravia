import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 画廊 Hero：门面同时是两条主入口。这里钉住的是它的行为契约——
 * 数字只反映真实存在的东西（空库不吹「0 个项目」）、两个按钮各自回调、busy 时不可点。
 */

vi.mock("@astravia-org/plugin-sdk", () => {
	const t = (key: string, vars?: Record<string, unknown>) => (vars ? `${key}|${JSON.stringify(vars)}` : key);
	return { useTranslation: () => ({ t, locale: "zh" }) };
});

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { GalleryHero } from "../src/gallery/GalleryHero";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
	host = document.createElement("div");
	document.body.appendChild(host);
	root = createRoot(host);
});

afterEach(() => {
	act(() => root.unmount());
	host.remove();
	document.body.innerHTML = "";
});

function mount(props: Partial<React.ComponentProps<typeof GalleryHero>> = {}) {
	const onCreate = vi.fn();
	const onRefresh = vi.fn();
	const onImport = vi.fn();
	act(() => {
		root.render(
			<GalleryHero
				loading={false}
				busy={false}
				onRefresh={onRefresh}
				onImport={onImport}
				onCreate={onCreate}
				{...props}
			/>,
		);
	});
	return { onCreate, onRefresh, onImport };
}

function buttonWith(text: string): HTMLButtonElement | undefined {
	return [...host.querySelectorAll("button")].find((button) => button.textContent?.includes(text));
}

describe("画廊 Hero", () => {
	it("Hero 里不再有统计指标、顶部描述和搜索框", () => {
		mount();
		expect(host.querySelectorAll("li")).toHaveLength(0);
		expect(host.querySelector("p")).toBeNull();
		expect(host.querySelector("input")).toBeNull();
		expect(host.textContent).not.toContain("gallery.hero.stat");
	});

	it("Hero 工具栏：刷新、导入各自回调", () => {
		const { onRefresh, onImport } = mount();

		act(() => host.querySelector<HTMLButtonElement>('[aria-label="gallery.action.refresh"]')?.click());
		expect(onRefresh).toHaveBeenCalledOnce();

		act(() => buttonWith("gallery.action.import")?.click());
		expect(onImport).toHaveBeenCalledOnce();
	});

	it("刷新中不可重复点，按钮进入 loading 态", () => {
		const { onRefresh } = mount({ loading: true });
		const refresh = host.querySelector<HTMLButtonElement>('[aria-label="gallery.action.refresh"]');
		expect(refresh?.disabled).toBe(true);
		act(() => refresh?.click());
		expect(onRefresh).not.toHaveBeenCalled();
	});

	it("顶部动作收在吸顶的 Astravia glass 胶囊按钮组里", () => {
		mount();
		const group = host.querySelector('[data-slot="button-group"]');
		expect(group).not.toBeNull();
		expect(group?.getAttribute("data-variant")).toBe("glass");
		expect(group?.className).toContain("rounded-full");
		const sticky = group?.closest(".sticky");
		expect(sticky).not.toBeNull();
		expect(sticky?.textContent).toContain("gallery.hero.title");
		const buttons = [...host.querySelectorAll("button")];
		for (const name of ["gallery.hero.create", "gallery.action.import", "gallery.action.refresh"]) {
			const button = buttons.find(
				(candidate) => candidate.textContent?.includes(name) || candidate.getAttribute("aria-label") === name,
			);
			expect(button).toBeDefined();
			expect(group?.contains(button as Node)).toBe(true);
		}
		// 「逛逛风格库」入口已移除。
		expect(host.textContent).not.toContain("gallery.hero.browseStyles");
	});

	it("新建按钮回调，busy 时不可点", () => {
		const { onCreate } = mount();
		act(() => buttonWith("gallery.hero.create")?.click());
		expect(onCreate).toHaveBeenCalledOnce();

		const busy = mount({ busy: true });
		expect(buttonWith("gallery.hero.create")?.disabled).toBe(true);
		act(() => buttonWith("gallery.hero.create")?.click());
		expect(busy.onCreate).not.toHaveBeenCalled();
	});
});
