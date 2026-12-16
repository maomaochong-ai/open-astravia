// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MarkdownPreviewView } from "./MarkdownPreviewView";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mounted: Root[] = [];

function render(node: ReactNode): { container: HTMLDivElement } {
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	mounted.push(root);
	act(() => root.render(node));
	return { container };
}

async function flush(): Promise<void> {
	await act(async () => {
		await Promise.resolve();
	});
}

const section = (index: number) => `## Section ${index}\n\n${"word ".repeat(600)}\n`;

describe("MarkdownPreviewView", () => {
	afterEach(() => {
		for (const root of mounted.splice(0)) act(() => root.unmount());
		vi.useRealTimers();
	});

	it("renders a large document section by section without losing content", async () => {
		vi.useFakeTimers();
		const content = Array.from({ length: 40 }, (_, index) => section(index)).join("\n");
		const { container } = render(<MarkdownPreviewView content={content} theme="light" onOpenExternal={() => {}} />);

		const firstPass = container.querySelectorAll("h2").length;
		expect(firstPass).toBeGreaterThan(0);
		expect(firstPass).toBeLessThan(40);

		// Each section schedules the next one after it commits.
		for (let step = 0; step < 40; step++) {
			await act(async () => {
				await vi.runOnlyPendingTimersAsync();
			});
		}
		expect(container.querySelectorAll("h2")).toHaveLength(40);
	});

	it("renders a small document in one pass", () => {
		const { container } = render(
			<MarkdownPreviewView content={"# Title\n\nbody"} theme="light" onOpenExternal={() => {}} />,
		);
		expect(container.querySelector("h1")?.textContent).toBe("Title");
	});

	it("shows inline HTML as literal text unless the surface opts in", () => {
		const content = '<p align="center"><img src="docs/assets/banner.webp" alt="banner"></p>';
		const { container } = render(<MarkdownPreviewView content={content} theme="light" onOpenExternal={() => {}} />);
		expect(container.querySelector("img")).toBeNull();
		expect(container.querySelector("p")).toBeNull();
		expect(container.textContent).toContain("<p align=\"center\">");
	});

	it("renders a centered banner written as inline HTML", async () => {
		const content = [
			'<p align="center">',
			'  <img src="docs/assets/banner-zh.webp" alt="Astravia 星轨">',
			"</p>",
			'<h1 align="center">Astravia · 星轨</h1>',
		].join("\n");
		const { container } = render(
			<MarkdownPreviewView content={content} theme="light" onOpenExternal={() => {}} allowInlineHtml />,
		);
		await flush();

		const image = container.querySelector("img");
		expect(image).not.toBeNull();
		expect(image?.getAttribute("src")).toBe("docs/assets/banner-zh.webp");
		expect(image?.getAttribute("alt")).toBe("Astravia 星轨");
		expect(container.querySelector("p")?.className).toContain("text-center");
		expect(container.querySelector("h1")?.textContent).toBe("Astravia · 星轨");
		expect(container.querySelector("h1")?.className).toContain("text-center");
	});

	it("keeps scripts, styles, event handlers and raw classes out of inline HTML", async () => {
		const content = [
			'<p class="evil" onclick="alert(1)" style="color:red">plain <b>bold</b></p>',
			"<script>alert(1)</script>",
			"<style>body{display:none}</style>",
			'<img src="x.png" onerror="alert(1)">',
		].join("\n\n");
		const { container } = render(
			<MarkdownPreviewView content={content} theme="light" onOpenExternal={() => {}} allowInlineHtml />,
		);
		await flush();

		expect(container.querySelector("script")).toBeNull();
		expect(container.querySelector("style")).toBeNull();
		expect(container.textContent).not.toContain("alert(1)");
		const paragraph = container.querySelector("p");
		expect(paragraph?.getAttribute("class")).not.toContain("evil");
		expect(paragraph?.getAttribute("style")).toBeNull();
		expect(paragraph?.getAttribute("onclick")).toBeNull();
		expect(paragraph?.querySelector("b")?.textContent).toBe("bold");
		for (const element of container.querySelectorAll("*")) {
			expect(element.getAttribute("onerror")).toBeNull();
		}
	});

	it("unwraps an unknown container instead of dropping its text", () => {
		const { container } = render(
			<MarkdownPreviewView
				content={'<section><p align="center">kept</p></section>'}
				theme="light"
				onOpenExternal={() => {}}
				allowInlineHtml
			/>,
		);
		expect(container.textContent).toContain("kept");
		expect(container.querySelector("section")).toBeNull();
	});

	it("renders a README header written entirely in HTML", async () => {
		const content = [
			'<p align="center">',
			'  <img src="docs/assets/banner-zh.webp" alt="banner">',
			'</p>',
			"",
			'<h1 align="center">Astravia · title</h1>',
			"",
			'<p align="center">',
			'  <a href="https://www.astravia.dev"><img src="https://img.shields.io/badge/site-0b7285" alt="site"></a>',
			'  <a href="LICENSE"><img src="https://img.shields.io/badge/license-blue" alt="license"></a>',
			'</p>',
			"",
			'<p align="center">',
			"  <b>Chinese</b> ·",
			'  <a href="README.md">English</a> ·',
			'  <a href="https://docs.astravia.dev">Docs</a>',
			'</p>',
		].join("\n");
		const { container } = render(
			<MarkdownPreviewView content={content} theme="light" onOpenExternal={() => {}} allowInlineHtml />,
		);
		await flush();

		expect(container.textContent).not.toContain("<p align=");
		expect(container.querySelector("img[alt='banner']")?.getAttribute("src")).toBe("docs/assets/banner-zh.webp");
		expect(container.querySelectorAll("img[src^='https://img.shields.io']")).toHaveLength(2);
		expect(container.querySelector("strong, b")?.textContent).toBe("Chinese");
		expect(container.textContent).toContain("English");
		expect(container.querySelectorAll("a[href^='https://']")).toHaveLength(2);
	});

	it("keeps chat images capped and document figures file-width", async () => {
		const content = "![shot](docs/assets/shot.webp)";
		const chat = render(<MarkdownPreviewView content={content} theme="light" onOpenExternal={() => {}} />);
		await flush();
		expect(chat.container.querySelector("img")?.className).toContain("max-h-96");

		const document = render(
			<MarkdownPreviewView content={content} theme="light" onOpenExternal={() => {}} imageLayout="document" />,
		);
		await flush();
		const image = document.container.querySelector("img");
		expect(image?.className).toContain("w-full");
		expect(image?.className).not.toContain("max-h-96");
		expect(document.container.querySelector("p")?.hasAttribute("data-md-media-row")).toBe(true);
	});

	it("shares one row between two figures in the same paragraph", async () => {
		const content = [
			'<p align="center">',
			'  <img src="docs/assets/watch-1.webp" alt="watch 1">',
			'  <img src="docs/assets/watch-2.webp" alt="watch 2">',
			"</p>",
		].join("\n");
		const { container } = render(
			<MarkdownPreviewView content={content} theme="light" onOpenExternal={() => {}} allowInlineHtml imageLayout="document" />,
		);
		await flush();

		const row = container.querySelector("[data-md-media-row]");
		expect(row?.className).toContain("justify-center");
		const images = [...container.querySelectorAll("img")];
		expect(images).toHaveLength(2);
		for (const image of images) {
			loadImage(image, 900);
			expect(image.parentElement?.className).toContain("flex-[1_1_0]");
		}
	});

	it("leaves badges at their natural size inside a badge row", async () => {
		const content = [
			'<p align="center">',
			'  <a href="https://a.dev"><img src="https://img.shields.io/badge/a-1" alt="a"></a>',
			'  <a href="https://b.dev"><img src="https://img.shields.io/badge/b-2" alt="b"></a>',
			"</p>",
		].join("\n");
		const { container } = render(
			<MarkdownPreviewView content={content} theme="light" onOpenExternal={() => {}} allowInlineHtml imageLayout="document" />,
		);
		await flush();

		for (const image of container.querySelectorAll("img")) {
			loadImage(image, 160);
			expect(image.parentElement?.className).not.toContain("flex-[1_1_0]");
		}
	});

	it("keeps a badge row on one line without per-image action buttons", async () => {
		const content = [
			'<p align="center">',
			'  <a href="https://www.astravia.dev"><img src="https://img.shields.io/badge/site-0b7285" alt="site"></a>',
			'  <a href="https://docs.astravia.dev"><img src="https://img.shields.io/badge/docs-f06449" alt="docs"></a>',
			"</p>",
		].join("\n");
		const { container } = render(
			<MarkdownPreviewView
				content={content}
				theme="light"
				onOpenExternal={() => {}}
				allowInlineHtml
				imageLayout="document"
				host={HOST}
			/>,
		);
		await flush();

		const row = container.querySelector("[data-md-media-row]");
		expect(row?.className).toContain("items-center");
		// Badges are furniture: no copy / save / enlarge row, which is what pushed them apart.
		expect(container.textContent).not.toContain("Enlarge");
		expect(container.textContent).not.toContain("Save");
		// A linked badge is not a sentence: no leading globe icon and no underline style.
		const badgeLinks = [...container.querySelectorAll("a")];
		expect(badgeLinks).toHaveLength(2);
		for (const link of badgeLinks) {
			expect(link.getAttribute("class")).toBe("inline-flex align-middle");
			expect(link.querySelector("[aria-hidden='true']")).toBeNull();
			loadImage(link.querySelector("img") as Element, 160);
			expect(link.querySelector("img")?.parentElement?.className).not.toContain("flex-[1_1_0]");
		}
	});

	it("still offers the image actions on a figure", async () => {
		const content = "![shot](docs/assets/shot.webp)";
		const { container } = render(
			<MarkdownPreviewView content={content} theme="light" onOpenExternal={() => {}} imageLayout="document" host={HOST} />,
		);
		await flush();
		loadImage(container.querySelector("img") as Element, 1200, 800);
		expect(container.textContent).toContain("Enlarge");
		expect(container.textContent).toContain("Save");
	});

	it("caps a portrait screenshot instead of stretching it to the column", async () => {
		const content = "![phone](docs/assets/phone.webp)";
		const { container } = render(
			<MarkdownPreviewView content={content} theme="light" onOpenExternal={() => {}} imageLayout="document" host={HOST} />,
		);
		await flush();
		const image = container.querySelector("img") as Element;
		loadImage(image, 640, 1400);

		expect(image.className).toContain("max-h-[70vh]");
		expect(image.className).toContain("w-auto");
		expect(image.className).not.toMatch(/(^|\s)w-full(\s|$)/);
		// A portrait keeps its own width, so it never claims half the row from a neighbour.
		expect(image.parentElement?.className).not.toContain("flex-[1_1_0]");
	});

	it("gives a landscape and a portrait figure in one row the same height", async () => {
		const content = [
			'<p align="center">',
			'  <img src="docs/assets/ipad.webp" alt="ipad">',
			'  <img src="docs/assets/iphone.webp" alt="iphone">',
			"</p>",
		].join("\n");
		const { container } = render(
			<MarkdownPreviewView content={content} theme="light" onOpenExternal={() => {}} allowInlineHtml imageLayout="document" />,
		);
		await flush();
		const row = container.querySelector("[data-md-media-row]") as HTMLElement;
		Object.defineProperty(row, "clientWidth", { configurable: true, value: 800 });
		const images = [...container.querySelectorAll("img")];
		loadImage(images[0] as Element, 1920, 1080);
		loadImage(images[1] as Element, 930, 1507);

		for (const image of images) {
			expect(image.className).toContain("h-[var(--md-media-row-height)]");
			expect(image.parentElement?.className).not.toContain("flex-[1_1_0]");
		}
		expect(row.style.getPropertyValue("--md-media-row-height")).toBe("329px");
	});

	it("recomputes the shared figure height when the row is resized", async () => {
		const observers: Array<{ callback: () => void; targets: Element[] }> = [];
		class FakeResizeObserver {
			readonly entry: { callback: () => void; targets: Element[] };
			constructor(callback: () => void) {
				this.entry = { callback, targets: [] };
				observers.push(this.entry);
			}
			observe(target: Element) {
				this.entry.targets.push(target);
			}
			disconnect() {}
		}
		vi.stubGlobal("ResizeObserver", FakeResizeObserver);
		try {
			const content = [
				'<p align="center">',
				'  <img src="docs/assets/ipad.webp" alt="ipad">',
				'  <img src="docs/assets/iphone.webp" alt="iphone">',
				"</p>",
			].join("\n");
			const { container } = render(
				<MarkdownPreviewView content={content} theme="light" onOpenExternal={() => {}} allowInlineHtml imageLayout="document" />,
			);
			await flush();
			const row = container.querySelector("[data-md-media-row]") as HTMLElement;
			Object.defineProperty(row, "clientWidth", { configurable: true, value: 800 });
			const images = [...container.querySelectorAll("img")];
			loadImage(images[0] as Element, 1920, 1080);
			loadImage(images[1] as Element, 930, 1507);
			expect(row.style.getPropertyValue("--md-media-row-height")).toBe("329px");

			Object.defineProperty(row, "clientWidth", { configurable: true, value: 400 });
			act(() => {
				for (const observer of observers) {
					if (observer.targets.includes(row)) observer.callback();
				}
			});
			expect(row.style.getPropertyValue("--md-media-row-height")).toBe("162px");
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it("keeps an unlinked badge in line with linked badges", async () => {
		const content = [
			'<p align="center">',
			'  <a href="https://www.astravia.dev"><img src="https://img.shields.io/badge/site-0b7285" alt="site"></a>',
			'  <img src="https://img.shields.io/badge/platform-lightgrey" alt="platform">',
			"</p>",
		].join("\n");
		const { container } = render(
			<MarkdownPreviewView
				content={content}
				theme="light"
				onOpenExternal={() => {}}
				allowInlineHtml
				imageLayout="document"
				host={HOST}
			/>,
		);
		await flush();

		for (const image of container.querySelectorAll("img")) {
			loadImage(image, 160, 40);
			// Same box for both: no stretched basis, no extra margin from an action row.
			const box = image.parentElement?.className ?? "";
			expect(box).toContain("w-fit");
			expect(box).toContain("my-0.5");
			expect(box).not.toContain("flex-[1_1_0]");
			expect(box).not.toContain("my-3");
		}
		expect(container.textContent).not.toContain("Enlarge");
	});
});

/** jsdom never fetches the image, so the load event (and its natural size) is simulated. */
function loadImage(image: Element, naturalWidth: number, naturalHeight = naturalWidth): void {
	Object.defineProperty(image, "naturalWidth", { configurable: true, value: naturalWidth });
	Object.defineProperty(image, "naturalHeight", { configurable: true, value: naturalHeight });
	act(() => {
		image.dispatchEvent(new Event("load"));
	});
}

const HOST = {
	openHtml: async () => () => {},
	renderMermaid: async () => "",
	favicon: async () => null,
	resolveImage: async (source: string) => source,
	copyImage: async () => {},
	saveImage: async () => {},
	openImage: () => {},
};
