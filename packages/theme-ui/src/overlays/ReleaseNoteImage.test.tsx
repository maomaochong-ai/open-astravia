// @vitest-environment jsdom

import { act, type JSX, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { ReleaseNoteMarkdown } from "./ReleaseNoteMarkdown";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const URL_ZH = "https://github.com/openastravia/open-astravia/releases/download/v0.6.34/whats-new-zh.webp";
const mounted: Array<{ root: Root; container: HTMLDivElement }> = [];

afterEach(() => {
	for (const { root, container } of mounted.splice(0)) {
		act(() => root.unmount());
		container.remove();
	}
});

function mount(note: string, onOpenImage?: (image: { src: string; alt: string }) => void): HTMLDivElement {
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	mounted.push({ root, container });
	act(() => root.render(<ReleaseNoteMarkdown onOpenImage={onOpenImage}>{note}</ReleaseNoteMarkdown>));
	return container;
}

/** 最小宿主：点图后显示一个灯箱，测的是用户看到的结果而不是回调本身。 */
function HostWithLightbox({ note }: { readonly note: string }): JSX.Element {
	const [opened, setOpened] = useState<{ src: string; alt: string } | null>(null);
	return (
		<>
			<ReleaseNoteMarkdown onOpenImage={setOpened}>{note}</ReleaseNoteMarkdown>
			{opened && (
				<div role="dialog" data-src={opened.src}>
					{opened.alt}
				</div>
			)}
		</>
	);
}

describe("release note images", () => {
	it("shows the image once it has loaded", () => {
		const container = mount(`![本版介绍](${URL_ZH})\n\n- 一条`);
		const image = container.querySelector("img") as HTMLImageElement;
		expect(image.classList.contains("hidden")).toBe(true);

		act(() => {
			image.dispatchEvent(new Event("load"));
		});

		expect(image.classList.contains("hidden")).toBe(false);
		expect(image.dataset.releaseImage).toBe("loaded");
	});

	it("renders as if there were no image when loading fails, keeping the text", () => {
		const container = mount(`[![本版介绍](${URL_ZH})](${URL_ZH})\n\n- 一条`);
		const image = container.querySelector("img") as HTMLImageElement;

		act(() => {
			image.dispatchEvent(new Event("error"));
		});

		expect(container.querySelector("img")).toBeNull();
		expect(container.textContent?.trim()).toBe("一条");
		// 只装着配图的段落要收起边距，否则失败后会多出一段空白。
		const paragraph = container.querySelector("p") as HTMLParagraphElement;
		expect(paragraph.querySelector('[data-release-image="failed"]')).not.toBeNull();
		expect(paragraph.className).toContain("[&:has([data-release-image])]:my-0");
	});

	it("ignores a non-web image address instead of rendering a broken image", () => {
		const container = mount("![本地](/tmp/note.png)\n\n- 一条");
		expect(container.querySelector("img")).toBeNull();
		expect(container.textContent?.trim()).toBe("一条");
	});

	it("accepts an inline data image while sanitizing other attributes", () => {
		const src = "data:image/png;base64,iVBORw0KGgo=";
		const container = mount(`![内嵌](${src})\n\n- 一条`);
		const image = container.querySelector("img") as HTMLImageElement;
		expect(image.getAttribute("src")).toBe(src);
		act(() => {
			image.dispatchEvent(new Event("load"));
		});
		expect(image.dataset.releaseImage).toBe("loaded");
	});

	it("opens the loaded image in the host lightbox instead of following the GitHub link", () => {
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		mounted.push({ root, container });
		act(() => root.render(<HostWithLightbox note={`[![本版介绍](${URL_ZH})](${URL_ZH})`} />));
		const image = container.querySelector("img") as HTMLImageElement;
		const button = container.querySelector("button") as HTMLButtonElement;
		expect(button.className).toBe("hidden");

		act(() => {
			image.dispatchEvent(new Event("load"));
		});
		expect(button.className).toContain("cursor-zoom-in");
		expect(button.getAttribute("aria-label")).toBe("本版介绍");
		expect(container.querySelector('[role="dialog"]')).toBeNull();

		const click = new MouseEvent("click", { bubbles: true, cancelable: true });
		act(() => {
			button.dispatchEvent(click);
		});
		const lightbox = container.querySelector('[role="dialog"]') as HTMLElement;
		expect(lightbox.getAttribute("data-src")).toBe(URL_ZH);
		expect(lightbox.textContent).toBe("本版介绍");
		expect(click.defaultPrevented).toBe(true);
	});

	it("is not clickable when the host offers no lightbox", () => {
		const container = mount(`![本版介绍](${URL_ZH})`);
		expect(container.querySelector("button")).toBeNull();
	});
});
