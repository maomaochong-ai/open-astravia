import { afterEach, describe, expect, it, vi } from "vitest";

const displayed = vi.hoisted(() => ({ value: null as { id: string; cwd: string } | null }));
const sessionInView = vi.hoisted(() => ({ value: undefined as ((sessionId: string) => boolean) | undefined }));

vi.mock("../src/canvas/design-runtime", () => ({
	getCanvasController: () => null,
	getDisplayedConversation: () => displayed.value,
	getFrameError: () => null,
}));

vi.mock("../src/plugin-context", () => ({
	getPluginCtx: () => ({ ui: { isSessionInView: sessionInView.value } }),
}));

const { noteCanvasOpened, rememberSessionDesign, resetSessionDesignsForTest, sessionDesignOf, isSessionInView } =
	await import("../src/astravia-design/design-target");

afterEach(() => {
	resetSessionDesignsForTest();
	displayed.value = null;
	sessionInView.value = undefined;
});

/**
 * 会话与设计的对应关系是「工具该操作哪份设计」的唯一依据。
 * 记错会让后台会话改到用户眼前那份；漏记会让工具在没显式指定时找不到目标。
 */
describe("会话与设计的对应", () => {
	it("记住之后按会话查得到，互不串台", () => {
		rememberSessionDesign("s-1", "/w/p/a.astravia-design");
		rememberSessionDesign("s-2", "/w/p/b.astravia-design");
		expect(sessionDesignOf("s-1")).toBe("/w/p/a.astravia-design");
		expect(sessionDesignOf("s-2")).toBe("/w/p/b.astravia-design");
		expect(sessionDesignOf("s-3")).toBeNull();
	});

	it("画布打开设计时记到用户正在看的那个会话名下", () => {
		displayed.value = { id: "s-front", cwd: "/w/p" };
		noteCanvasOpened("/w/p", "/w/p/a.astravia-design");
		expect(sessionDesignOf("s-front")).toBe("/w/p/a.astravia-design");
	});

	it("cwd 对不上时不记：那是另一个项目里的同形路径", () => {
		displayed.value = { id: "s-front", cwd: "/w/other" };
		noteCanvasOpened("/w/p", "/w/p/a.astravia-design");
		expect(sessionDesignOf("s-front")).toBeNull();
	});

	it("没有前台会话时安全跳过", () => {
		displayed.value = null;
		expect(() => noteCanvasOpened("/w/p", "/w/p/a.astravia-design")).not.toThrow();
	});

	it("前台判断优先问宿主，宿主没这个查询时退回自己记的前台会话", () => {
		displayed.value = { id: "s-front", cwd: "/w/p" };
		sessionInView.value = () => true;
		expect(isSessionInView("s-background")).toBe(true);

		sessionInView.value = undefined;
		expect(isSessionInView("s-front")).toBe(true);
		expect(isSessionInView("s-background")).toBe(false);
	});

	it("空会话 id 一律不算在眼前", () => {
		expect(isSessionInView("")).toBe(false);
		expect(isSessionInView(undefined as unknown as string)).toBe(false);
	});
});
