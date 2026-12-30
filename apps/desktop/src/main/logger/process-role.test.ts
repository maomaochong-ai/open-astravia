import { describe, expect, it } from "vitest";
import { resolveProcessRole } from "./process-role.js";

describe("resolveProcessRole", () => {
	it("maps shareable CLI argv to the matching log role with the same precedence as startup", () => {
		expect(resolveProcessRole(["astravia"])).toBe("gui");
		expect(resolveProcessRole(["astravia", "--ocr-pdf", "a.pdf"])).toBe("ocr-cli");
		expect(resolveProcessRole(["astravia", "action", "search"])).toBe("action-cli");
		expect(resolveProcessRole(["astravia", "pdf", "html-to-pdf"])).toBe("pdf-cli");
		expect(resolveProcessRole(["astravia", "--help"])).toBe("help-cli");
		expect(resolveProcessRole(["astravia", "--agent-rpc", "run"])).toBe("agent-rpc");
		expect(resolveProcessRole(["astravia", "action", "pdf", "ocr"])).toBe("ocr-cli");
	});
});
