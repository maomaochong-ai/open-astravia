import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const stylesCss = readFileSync(join(import.meta.dirname, "styles.css"), "utf8");

function ruleBody(selector: string): string {
	const start = stylesCss.indexOf(`${selector} {`);
	expect(start, `missing rule for ${selector}`).toBeGreaterThanOrEqual(0);
	return stylesCss.slice(start, stylesCss.indexOf("}", start));
}

describe("stage dialog overlay", () => {
	it("is opaque on platforms without backdrop blur so the page underneath never shows through", () => {
		const body = ruleBody(':root:not([data-platform="mac"]) [data-slot="stage-dialog-overlay"]');
		expect(body).toContain("background-color: var(--background);");
		expect(body).not.toMatch(/color-mix|transparent/);
	});
});

describe("immersive page header on Windows/Linux", () => {
	it("fades scrolled messages out under the header when the message mask is disabled", () => {
		const body = ruleBody(
			':root:not([data-platform="mac"]) [data-header-overlay="true"] > .main-content-header::before',
		);
		expect(body).toContain("background: linear-gradient(");
		expect(body).toContain("var(--background) 42px");
		expect(body).toContain("transparent 100%");
		expect(body).toContain("pointer-events: none");
	});
});
