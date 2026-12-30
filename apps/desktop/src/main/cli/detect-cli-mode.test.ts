import { describe, expect, it } from "vitest";
import { detectCliMode } from "./detect-cli-mode.js";

describe("detectCliMode", () => {
	it("detects one-shot CLI modes and the agent-rpc discriminator from argv", () => {
		expect(detectCliMode(["astravia"])).toBeNull();
		expect(detectCliMode(["astravia", "--ocr-pdf", "a.pdf"])).toBe("ocr");
		expect(detectCliMode(["astravia", "ocr", "img", "a.png"])).toBe("ocr");
		expect(detectCliMode(["astravia", "action", "search"])).toBe("action");
		expect(detectCliMode(["astravia", "pdf", "html-to-pdf"])).toBe("pdf");
		expect(detectCliMode(["astravia", "--html-to-pdf", "a.html"])).toBe("pdf");
		expect(detectCliMode(["astravia", "--help"])).toBe("help");
		expect(detectCliMode(["astravia", "--agent-rpc", "run"])).toBe("agent-rpc");
	});

	it("preserves parser precedence independent of argv order", () => {
		expect(detectCliMode(["astravia", "action", "--ocr-pdf", "x.pdf"])).toBe("ocr");
		expect(detectCliMode(["astravia", "--help", "action"])).toBe("action");
		expect(detectCliMode(["astravia", "--help", "pdf"])).toBe("pdf");
		expect(detectCliMode(["astravia", "--agent-rpc", "--help"])).toBe("help");
	});
});
