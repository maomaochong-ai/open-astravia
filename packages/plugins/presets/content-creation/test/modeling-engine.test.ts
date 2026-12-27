// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import {
	buildModelingModel,
	composeQuadView,
	exportModelingGlb,
	parseModelingDocument,
	renderModelingViews,
} from "../src/studio/modeling-engine";
import { deserializeStageModelAssets, serializeStageModelAssets } from "../src/studio/stage-model-assets";

describe("modeling engine", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("parses JS-style modeling code with comments, unquoted keys and trailing commas", () => {
		const doc = parseModelingDocument(`
			// street lamp
			export default {
				name: 'street-lamp',
				parts: [
					{ type: box, size: [0.6, 0.2, 0.6], at: [0, 0.1, 0], color: '#475569', },
					{ type: 'cyl', radius: 0.08, height: 2.4, at: [0, 1.3, 0], segs: 16, },
					{ type: 'sphere', radius: 0.24, y: 2.7, emissive: '#fbbf24' },
				],
			};
		`);
		expect(doc.name).toBe("street-lamp");
		expect(doc.parts).toHaveLength(3);
		expect(doc.parts[0]?.type).toBe("box");
		expect(doc.parts[0]?.size).toEqual([0.6, 0.2, 0.6]);
		expect(doc.parts[1]?.type).toBe("cylinder");
		expect(doc.parts[1]?.segs).toBe(16);
		expect(doc.parts[2]?.at).toEqual([0, 2.7, 0]);
		expect(doc.parts[2]?.emissive).toBe("#fbbf24");
	});

	it("rejects code that has no parts array or an unknown primitive", () => {
		expect(() => parseModelingDocument("export default { name: 'empty', parts: [] };")).toThrow(/parts/);
		expect(() => parseModelingDocument("export default { parts: [{ type: 'teapot' }] };")).toThrow(/teapot/);
		expect(() => parseModelingDocument("not modeling code")).toThrow();
	});

	it("builds real meshes with matching counts and exports a binary GLB", async () => {
		const doc = parseModelingDocument(`export default {
			name: "demo",
			parts: [
				{ type: "box", size: [1, 0.2, 1], at: [0, 0.1, 0] },
				{ type: "cylinder", radius: 0.1, height: 2, at: [0, 1.2, 0], segs: 16 },
				{ type: "sphere", radius: 0.25, at: [0, 2.4, 0] },
				{ type: "torus", radius: 0.4, tube: 0.05, at: [0, 2.4, 0], rot: [90, 0, 0] },
				{ type: "pipe", outerRadius: 0.3, innerRadius: 0.2, height: 0.2, at: [0, 0.25, 0] },
			],
		};`);
		const built = buildModelingModel(doc);
		expect(built.stats.meshes).toBe(5);
		expect(built.stats.triangles).toBeGreaterThan(100);
		expect(built.object.children).toHaveLength(5);

		const glb = await exportModelingGlb(built.object);
		expect(glb).toBeInstanceOf(ArrayBuffer);
		expect(glb.byteLength).toBeGreaterThan(100);
		const magic = new TextDecoder().decode(new Uint8Array(glb, 0, 4));
		expect(magic).toBe("glTF");
	});

	it("returns empty previews when WebGL is unavailable and handles a quad sheet safely", async () => {
		const doc = parseModelingDocument(`export default { name: "p", parts: [{ type: "box" }] };`);
		const built = buildModelingModel(doc);
		const views = renderModelingViews(built.object);
		expect(typeof views).toBe("object");
		await expect(composeQuadView(views)).resolves.toBeUndefined();
	});

	it("round-trips base64 model assets for GLB and OBJ props", () => {
		const glbBytes = new Uint8Array([103, 108, 84, 70, 1, 2, 3]);
		const stored = serializeStageModelAssets({
			"prop-1": { name: "lamp.glb", format: "glb", data: glbBytes.buffer },
			"prop-2": { name: "chair.obj", format: "obj", data: "v 0 0 0\nv 1 0 0\n" },
		});
		expect(Object.keys(stored)).toEqual(["prop-1", "prop-2"]);
		expect(typeof stored["prop-1"]?.dataBase64).toBe("string");

		const decoded = deserializeStageModelAssets(stored);
		expect(decoded["prop-1"]?.format).toBe("glb");
		expect(decoded["prop-1"]?.data).toBeInstanceOf(ArrayBuffer);
		expect([...new Uint8Array(decoded["prop-1"]?.data as ArrayBuffer)]).toEqual([...glbBytes]);
		expect(decoded["prop-2"]?.data).toBe("v 0 0 0\nv 1 0 0\n");
		expect(deserializeStageModelAssets({ bad: { name: 1, dataBase64: "x" } })).toEqual({});
	});
});
