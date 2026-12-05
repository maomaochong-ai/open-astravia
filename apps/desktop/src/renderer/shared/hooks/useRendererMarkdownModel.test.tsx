// @vitest-environment jsdom
/**
 * 链接打开方式：设置里选「应用内浏览器 / 系统默认浏览器」，对话里的网址跟着走。
 *
 * 断言的是「落在哪个出口」而不是「调了哪个函数」：默认方式进工作空间的内置浏览器，
 * ⌘/Ctrl+点击与右键第二项走另一种；邮件地址与没有工作空间的场合一律交回系统。
 */
import { renderHook } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { browserUrlByWorkspaceAtom, linkOpenTargetAtom, type LinkOpenTarget } from "@shared/store/atoms";
import { useRendererMarkdownModel } from "./useRendererMarkdownModel";

vi.mock("./useMarkdownHost", () => ({ useMarkdownHost: () => undefined }));

/** 交给系统打开的网址，按顺序记录：断言整段序列，多开一次也会被发现。 */
const openedExternally: string[] = [];
async function openExternal(url: string): Promise<undefined> {
	openedExternally.push(url);
	return undefined;
}

function setup(preference: LinkOpenTarget, cwd: string | null = "/repo") {
	const store = createStore();
	store.set(linkOpenTargetAtom, preference);
	const wrapper = ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>;
	const { result } = renderHook(() => useRendererMarkdownModel(cwd), { wrapper });
	return { store, onOpenUrl: result.current.onOpenUrl };
}

describe("useRendererMarkdownModel link routing", () => {
	beforeEach(() => {
		openedExternally.length = 0;
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: { shell: { openExternal } },
		});
	});

	it("默认进工作空间的内置浏览器，另一种方式走系统浏览器", () => {
		const { store, onOpenUrl } = setup("builtin");
		onOpenUrl("https://example.test/a");
		expect(store.get(browserUrlByWorkspaceAtom).get("/repo")).toBe("https://example.test/a");
		expect(openedExternally).toEqual([]);

		onOpenUrl("https://example.test/b", { alternate: true });
		expect(openedExternally).toEqual(["https://example.test/b"]);
	});

	it("设置成系统浏览器时反过来：默认走系统，另一种方式回内置浏览器", () => {
		const { store, onOpenUrl } = setup("system");
		onOpenUrl("https://example.test/a");
		expect(openedExternally).toEqual(["https://example.test/a"]);

		onOpenUrl("https://example.test/b", { alternate: true });
		expect(store.get(browserUrlByWorkspaceAtom).get("/repo")).toBe("https://example.test/b");
		expect(openedExternally).toEqual(["https://example.test/a"]);
	});

	it("邮件地址与没有工作空间时交回系统（内置浏览器只承载网页）", () => {
		setup("builtin").onOpenUrl("mailto:hi@example.test");
		expect(openedExternally).toEqual(["mailto:hi@example.test"]);

		setup("builtin", null).onOpenUrl("https://example.test/c");
		expect(openedExternally).toEqual(["mailto:hi@example.test", "https://example.test/c"]);
	});
});
