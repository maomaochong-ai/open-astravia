import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RouteContentLoadingView } from "./RouteContentLoadingView";

describe("RouteContentLoadingView", () => {
	it("只渲染正文占位，不再画第二份标题和副标题", () => {
		const markup = renderToStaticMarkup(<RouteContentLoadingView />);

		expect(markup).toContain('aria-busy="true"');
		expect(markup).not.toMatch(/<h[1-6][\s>]/);
		expect(markup).not.toContain("h-7 w-40");
		expect(markup).not.toContain("bg-foreground/5");
		expect(markup.match(/h-32 animate-pulse/g) ?? []).toHaveLength(6);
	});

	it("顶栏浮在内容上时预留同样的顶部空间", () => {
		const markup = renderToStaticMarkup(<RouteContentLoadingView />);

		expect(markup).toContain("[[data-header-overlay=true]_&amp;]:pt-11");
		expect(markup).toContain("pt-5");
	});
});
