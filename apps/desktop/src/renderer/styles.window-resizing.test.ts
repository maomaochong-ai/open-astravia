// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const stylesCss = readFileSync(join(import.meta.dirname, "styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** jsdom 不解析 mask-image / backdrop-filter，直接按规则选择器判断命中了谁。 */
function selectorsWith(attributeSelector: string, declaration: string): string[] {
	return [...stylesCss.matchAll(/([^{}]+)\{([^}]*)\}/g)]
		.filter(([, selector = "", body = ""]) => selector.includes(attributeSelector) && body.includes(declaration))
		.flatMap(([, selector = ""]) => selector.split(",").map((part) => part.trim()))
		.filter((part) => part.includes(attributeSelector));
}

function matchesAny(element: HTMLElement, selectors: string[]): boolean {
	return selectors.some((selector) => element.matches(selector));
}

function mount(
	platform: "mac" | "windows",
	resizing: "data-resizing" | "data-window-resizing" = "data-window-resizing",
): (id: string) => HTMLElement {
	const root = document.documentElement;
	root.dataset.platform = platform;
	root.setAttribute(resizing, "");
	document.body.innerHTML = `
		<div id="feed" class="message-feed-fade"></div>
		<div id="column-scrim" data-feed-fade></div>
		<button id="glass-button" data-slot="glass-button" class="backdrop-blur-md"></button>
		<div id="other-glass" class="backdrop-blur-md"></div>
		<div id="frosted" class="frosted-surface"></div>`;
	return (id) => {
		const element = document.getElementById(id);
		if (!element) throw new Error(`missing ${id}`);
		return element;
	};
}

afterEach(() => {
	document.body.innerHTML = "";
	document.documentElement.removeAttribute("data-window-resizing");
	document.documentElement.removeAttribute("data-resizing");
	delete document.documentElement.dataset.platform;
});

describe("拖拽窗口外框期间的降载", () => {
	it("拖窗口时关掉整屏过渡、消息流渐隐与模糊", () => {
		const get = mount("mac");
		const mask = selectorsWith("data-window-resizing", "mask-image: none");
		const blur = selectorsWith("data-window-resizing", "backdrop-filter: none");
		expect(matchesAny(get("feed"), mask)).toBe(true);
		expect(matchesAny(get("column-scrim"), mask)).toBe(true);
		expect(matchesAny(get("glass-button"), blur)).toBe(false);
		expect(matchesAny(get("other-glass"), blur)).toBe(true);
		expect(matchesAny(get("frosted"), blur)).toBe(true);
		expect(document.documentElement.matches(":root[data-window-resizing]")).toBe(true);
	});

	it("非 mac 的拖动面板期间消息列蒙版照常关掉，消息流渐隐在拖动期间也临时关掉", () => {
		const get = mount("windows", "data-resizing");
		const resizingMask = selectorsWith("data-resizing", "mask-image: none");
		expect(matchesAny(get("feed"), resizingMask)).toBe(true);
		expect(matchesAny(get("column-scrim"), resizingMask)).toBe(true);
	});
});

describe("拖动期间消息流的渐隐换成实心顶栏", () => {
	const titlebarSelector = (attribute: string) =>
		`:root[data-platform="mac"][${attribute}] [data-header-overlay="true"] :has(> [data-feed-fade])::before`;

	it("macOS 上拖动面板或窗口期间垫上实心顶栏，结束后恢复", () => {
		for (const attribute of ["data-resizing", "data-window-resizing"]) {
			const selectors = selectorsWith(attribute, "z-index: 20");
			expect(selectors).toContain(titlebarSelector(attribute));
		}
		expect(stylesCss).not.toMatch(
			/:root\[data-platform="mac"\]\[data-resizing\][^{]*::before\s*\{[^}]*content:\s*none/,
		);
	});
});
