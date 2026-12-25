import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CONTENT_NODE_DEFINITIONS } from "../src/node/definitions";
import { CanvasDock } from "../src/canvas/CanvasDock";
import { EmptyCanvasStarter, NodeDefinitionGrid } from "../src/canvas/NodeLibrary";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ locale: "en", t: (key: string) => key }),
}));

describe("node creation surfaces", () => {
	it("renders every registered node in the creation grid", () => {
		const markup = renderToStaticMarkup(
			<NodeDefinitionGrid definitions={CONTENT_NODE_DEFINITIONS} onSelect={() => undefined} />,
		);

		for (const definition of CONTENT_NODE_DEFINITIONS) {
			expect(markup).toContain(`node.kind.${definition.kind}`);
			expect(markup).toContain(definition.descriptionKey);
		}
		// Icon chips stay monochrome; no per-kind rainbow backgrounds.
		expect(markup).not.toMatch(/bg-sky-|bg-amber-|bg-emerald-|text-sky-|text-amber-|text-emerald-/);
		expect(markup).toContain("bg-muted/80");
	});

	it("offers four upstream empty-canvas cards including the local asset library", () => {
		const markup = renderToStaticMarkup(<EmptyCanvasStarter onAdd={() => undefined} onOpenAssets={() => undefined} />);

		expect(markup).toContain("canvas.empty.doubleClick");
		expect(markup).toContain("canvas.empty.createNode");
		expect(markup).toContain("canvas.empty.assets");
		expect(markup).toContain("canvas.empty.image");
		expect(markup).toContain("canvas.empty.video");
		expect(markup).toContain("canvas.empty.audio");
		expect(markup).toContain("canvas.empty.assetsHint");
		expect(markup).toContain("canvas.empty.imageHint");
		expect(markup).toContain("canvas.empty.videoHint");
		expect(markup).toContain("canvas.empty.audioHint");
		expect(markup).toContain("otv-empty-cards-4");
		expect(markup).not.toContain("otv-empty-card-desc");
		expect(markup).not.toContain("node.description.prompt");
		expect(markup).not.toContain("bg-muted/80");
		expect(markup).not.toMatch(/bg-sky-|bg-amber-|bg-emerald-|text-sky-|text-amber-|text-emerald-/);
		// Upstream order: local assets → image → video → audio.
		const assetAt = markup.indexOf("canvas.empty.assets");
		const imageAt = markup.indexOf("canvas.empty.image");
		const videoAt = markup.indexOf("canvas.empty.video");
		const audioAt = markup.indexOf("canvas.empty.audio");
		expect(assetAt).toBeGreaterThan(-1);
		expect(imageAt).toBeGreaterThan(assetAt);
		expect(videoAt).toBeGreaterThan(imageAt);
		expect(audioAt).toBeGreaterThan(videoAt);
		expect(markup.match(/<button/g)).toHaveLength(4);
	});

	it("renders mutually exclusive select and pan tools in the canvas dock", () => {
		const markup = renderToStaticMarkup(
			<CanvasDock activeTool="pan" onToolChange={() => undefined} />,
		);

		expect(markup).toContain("canvas.tool.select");
		expect(markup).toContain("canvas.tool.pan");
		expect(markup).not.toContain("action.undo");
		expect(markup).not.toContain("action.redo");
		expect(markup).toContain("icon-[lucide--mouse-pointer-2]");
		expect(markup).toContain("icon-[lucide--hand]");
		expect(markup.match(/aria-pressed="true"/g)).toHaveLength(1);
		expect(markup.match(/aria-pressed="false"/g)).toHaveLength(1);
	});
});
