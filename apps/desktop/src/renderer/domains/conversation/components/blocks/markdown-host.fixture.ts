import type { MarkdownHost } from "@astravia-org/theme-ui/markdown";
import { vi } from "vitest";

export function createMarkdownHostFixture() {
	const close = vi.fn();
	const host = {
		openHtml: vi.fn(async () => close),
		// 与真实 Mermaid 输出同形：`width="100%"` + viewBox，没有显式高度。
		renderMermaid: vi.fn(
			async () =>
				'<svg xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 120 80"><text>Rendered</text></svg>',
		),
		favicon: vi.fn(async () => null),
		resolveImage: vi.fn(async (src: string) => src),
		copyImage: vi.fn(async () => {}),
		saveImage: vi.fn(async () => {}),
		openImage: vi.fn(),
	} satisfies MarkdownHost;
	return { host, close };
}
