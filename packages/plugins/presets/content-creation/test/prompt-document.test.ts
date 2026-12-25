import { describe, expect, it } from "vitest";
import {
	appendContentPromptReferences,
	contentPromptOriginalTextFromData,
	contentPromptText,
	contentPromptTextFromData,
	contentPromptDocumentsEqual,
	createContentPromptDocument,
	listContentPromptBindingIds,
	listContentPromptSourceNodeIds,
} from "../src/node/prompt-document";

describe("structured prompt documents", () => {
	it("migrates legacy prompt text and bindings without parsing asset names from text", () => {
		const document = createContentPromptDocument({
			prompt: "Place @literal text beside the reference",
			inputs: [{ id: "binding", assetId: "asset", slotId: "promptReferences" }],
		});

		expect(document).toEqual({
			version: 1,
			segments: [
				{ type: "text", text: "Place @literal text beside the reference" },
				{ type: "asset-reference", bindingId: "binding" },
			],
		});
		expect(contentPromptText(document)).toBe("Place @literal text beside the reference");
		expect(listContentPromptBindingIds(document)).toEqual(["binding"]);
	});

	it("appends imported references as typed segments while preserving text order", () => {
		const document = appendContentPromptReferences(
			{ version: 1, segments: [{ type: "text", text: "Use " }] },
			["image-binding"],
		);

		expect(document.segments).toEqual([
			{ type: "text", text: "Use " },
			{ type: "asset-reference", bindingId: "image-binding" },
		]);
	});

	it("migrates a legacy selected prompt into a structured source token", () => {
		const document = createContentPromptDocument(
			{ prompt: "Ignored legacy local text", promptSourceNodeId: "prompt-node" },
			{ includeInputBindings: false },
		);

		expect(document.segments).toEqual([
			{ type: "prompt-reference", sourceNodeId: "prompt-node" },
		]);
		expect(listContentPromptSourceNodeIds(document)).toEqual(["prompt-node"]);
		expect(contentPromptDocumentsEqual(document, structuredClone(document))).toBe(true);
	});

	it("falls back to the flat prompt when a stale prompt document has no text", () => {
		const staleEmptyDocument = { version: 1 as const, segments: [] };
		const data = { prompt: "雨夜霓虹街头", promptDocument: staleEmptyDocument };

		expect(contentPromptOriginalTextFromData(data)).toBe("雨夜霓虹街头");
		expect(contentPromptTextFromData(data)).toBe("雨夜霓虹街头");

		const withDocument = {
			prompt: "ignored fallback",
			promptDocument: { version: 1 as const, segments: [{ type: "text" as const, text: "文档文本" }] },
		};
		expect(contentPromptOriginalTextFromData(withDocument)).toBe("文档文本");
	});
});
