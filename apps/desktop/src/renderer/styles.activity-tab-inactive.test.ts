import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const stylesCss = readFileSync(join(import.meta.dirname, "styles.css"), "utf8");

describe("inactive activity tabs", () => {
	it("force every descendant hidden and non-interactive so inline plugin visibility cannot leak", () => {
		const block =
			stylesCss.match(/\[data-activity-tab-inactive\],\s*\[data-activity-tab-inactive\] \*\s*\{([^}]*)\}/)?.[1] ??
			"";
		expect(block).toContain("visibility: hidden !important;");
		expect(block).toContain("pointer-events: none !important;");
	});
});
