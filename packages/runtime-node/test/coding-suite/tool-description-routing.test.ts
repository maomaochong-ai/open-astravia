import { describe, expect, it } from "vitest";
import {
	EXTRACT_TEXT_FROM_IMAGE_TOOL_DESCRIPTION,
	EXTRACT_TEXT_FROM_PDF_TOOL_DESCRIPTION,
	FIND_TOOL_DESCRIPTION,
	GLOB_TOOL_DESCRIPTION,
	READ_TOOL_DESCRIPTION,
} from "../../src/coding/index.js";

describe("coding tool description routing", () => {
	it("makes glob the primary path matcher and find a non-duplicative fallback", () => {
		expect(GLOB_TOOL_DESCRIPTION).toContain("Primary tool");
		// glob never names `find`: the fallback is unregistered by default, and a description
		// that routes to an invisible tool is what `tool-description-references` guards against.
		expect(GLOB_TOOL_DESCRIPTION).not.toContain("`find`");
		expect(FIND_TOOL_DESCRIPTION).toContain("Deferred high-volume");
		expect(FIND_TOOL_DESCRIPTION).toContain("For ordinary file matching, use `glob` instead");
	});

	it("splits file and directory matching between glob and find", () => {
		expect(GLOB_TOOL_DESCRIPTION).toContain("Results are FILES only, never directories");
		expect(GLOB_TOOL_DESCRIPTION).toContain("most recently modified first");
		expect(FIND_TOOL_DESCRIPTION).toContain("directory paths, which `glob` never returns");
	});

	it("routes every PDF text request to extraction and visual judgment to rendering", () => {
		expect(EXTRACT_TEXT_FROM_PDF_TOOL_DESCRIPTION).toContain("textual content from any PDF");
		expect(EXTRACT_TEXT_FROM_PDF_TOOL_DESCRIPTION).not.toContain("`read` plus a PDF-text-extracting tool");
	});

	it("keeps the platform read description product-neutral", () => {
		// 「行号前缀」是 edit 能定位的错点，所以它必须写在描述里；但不得带出
		// 任何产品自己的工具名（那是响应式描述的事，不归 Runtime 边界）。
		expect(READ_TOOL_DESCRIPTION).toContain("line number");
		expect(READ_TOOL_DESCRIPTION).toContain("offset and limit");
		expect(READ_TOOL_DESCRIPTION).toContain("vision-capable model can inspect");
		expect(READ_TOOL_DESCRIPTION).toContain("prefer this tool when visual understanding");
		expect(READ_TOOL_DESCRIPTION).not.toContain("SKILL.md");
		expect(READ_TOOL_DESCRIPTION).not.toContain("invoke_skill");
	});

	it("routes image OCR behind direct visual reading", () => {
		expect(EXTRACT_TEXT_FROM_IMAGE_TOOL_DESCRIPTION).toContain("machine-extracted text");
		expect(EXTRACT_TEXT_FROM_IMAGE_TOOL_DESCRIPTION).toContain("use `read` first");
	});
});
