// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const stylesCss = readFileSync(join(import.meta.dirname, "styles.css"), "utf8");

/** 只取不在 @layer 里、按平台改玻璃外观的那几条规则：整份样式里的 Tailwind 指令 jsdom 解析不了。 */
function glassPlatformRules(): string {
	const rules = stylesCss.match(/:root:not\(\[data-platform="mac"\]\)[^{]*\{[^}]*\}/g) ?? [];
	expect(rules.length, "missing platform glass rules").toBeGreaterThan(0);
	return rules.join("\n");
}

function mount(platform: "mac" | "windows" | "linux"): HTMLElement {
	const style = document.createElement("style");
	const baseline = `[data-slot="button-group"] { background-color: rgb(1, 2, 3); }
		[data-slot="glass-button"] { background-color: rgb(1, 2, 3); box-shadow: 0 1px 2px rgb(9, 9, 9); }
		[data-message-feed-floating] { border: 1px solid rgb(3, 2, 1); }`;
	style.textContent = `${baseline}\n${glassPlatformRules()}`;
	document.head.append(style);
	document.documentElement.dataset.platform = platform;
	document.documentElement.dataset.mode = "dark";
	document.body.innerHTML = `
		<div data-slot="button-group" data-variant="glass" data-testid="button-group"></div>
		<button data-slot="glass-button" data-variant="glass" data-testid="glass-button"></button>
		<button data-slot="glass-button" data-variant="glass" data-message-feed-floating="" data-testid="feed-floating"></button>`;
	return document.body;
}

function element(root: HTMLElement, testId: string): HTMLElement {
	const found = root.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
	if (!found) throw new Error(`missing ${testId}`);
	return found;
}

afterEach(() => {
	document.head.innerHTML = "";
	document.body.innerHTML = "";
	delete document.documentElement.dataset.platform;
	delete document.documentElement.dataset.mode;
});

describe("glass is only drawn on macOS", () => {
	for (const platform of ["windows", "linux"] as const) {
		it(`button group and glass button on ${platform} drop blur and dark shadow but keep their translucent fill`, () => {
			const root = mount(platform);
			expect(glassPlatformRules()).toContain("backdrop-filter: none;");
			expect(getComputedStyle(element(root, "button-group")).boxShadow).toBe("none");
			expect(getComputedStyle(element(root, "glass-button")).boxShadow).toBe("none");
			expect(getComputedStyle(element(root, "glass-button")).backgroundColor).toBe("rgb(1, 2, 3)");
		});

		it(`scroll-to-bottom glass button on ${platform} gets a hairline in dark mode`, () => {
			const root = mount(platform);
			expect(getComputedStyle(element(root, "feed-floating")).borderTopColor).not.toBe("rgb(3, 2, 1)");
		});
	}

	it("macOS keeps the glass shadow and floating button border", () => {
		const root = mount("mac");
		expect(getComputedStyle(element(root, "button-group")).boxShadow).not.toBe("none");
		expect(getComputedStyle(element(root, "glass-button")).boxShadow).not.toBe("none");
		expect(getComputedStyle(element(root, "feed-floating")).borderTopColor).toBe("rgb(3, 2, 1)");
	});
});
