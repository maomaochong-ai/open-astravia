import type { MarkdownHost } from "@astravia-org/theme-ui/markdown";
import { vi } from "vitest";

export function createMarkdownHostFixture() {
	const close = vi.fn();
	/** 依次记下到达剪贴板、保存对话框与图片查看器的内容。 */
	const copied: string[] = [];
	const saved: string[] = [];
	const opened: Array<[src: string, title: string | undefined]> = [];
	const host = {
		openHtml: vi.fn(async () => close),
		// 与真实 Mermaid 输出同形：`width="100%"` + viewBox，没有显式高度。
		renderMermaid: vi.fn(
			async (_source: string, _theme: "light" | "dark") =>
				'<svg xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 120 80"><text>Rendered</text></svg>',
		),
		favicon: vi.fn(async () => null),
		resolveImage: vi.fn(async (src: string) => src),
		copyImage: vi.fn(async (src: string) => {
			copied.push(src);
		}),
		saveImage: vi.fn(async (src: string) => {
			saved.push(src);
		}),
		openImage: vi.fn((src: string, title?: string) => {
			opened.push([src, title]);
		}),
	} satisfies MarkdownHost;
	return { host, close, copied, saved, opened };
}
