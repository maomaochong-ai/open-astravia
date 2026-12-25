import { describe, expect, it, vi } from "vitest";
import { UPSTREAM_COVERS } from "../src/assets/preview-assets";
import { TEMPLATE_MEDIA_ASSETS } from "../src/assets/template-media";
import { FEATURED_CANVAS_CASES, FEATURED_CATEGORIES, templateCoverUrl } from "../src/studio/featured-cases";
import {
	buildFeaturedTemplateCommands,
	mapFeaturedNodeKind,
	prepareFeaturedTemplateCommands,
	resolveFeaturedTemplateGraph,
	resolveStudioSampleId,
} from "../src/studio/featured-template-apply";
import { assignTemplateMedia, templateMediaSetFor } from "../src/studio/template-media";
import { filterVisibleCategories, resolveTemplateMode } from "../src/studio/template-helpers";
import type { ContentProjectDocument } from "../src/project/types";

function projectWith(nodes: Array<{ id: string; x: number; y: number }>): Pick<ContentProjectDocument, "graph"> {
	return {
		graph: {
			nodes: nodes.map((node) => ({
				id: node.id,
				kind: "prompt" as const,
				name: node.id,
				position: { x: node.x, y: node.y },
				width: 280,
				status: "idle" as const,
				data: {},
			})) as unknown as ContentProjectDocument["graph"]["nodes"],
			edges: [],
		},
	};
}

describe("featured cases catalog", () => {
	it("contains the 11 built-in cases plus the imported upstream template catalogue", () => {
		expect(FEATURED_CANVAS_CASES).toHaveLength(150);
		expect(FEATURED_CATEGORIES).toHaveLength(8);
		const builtinIds = FEATURED_CANVAS_CASES.filter((item) => item.id.startsWith("case-")).map(
			(item) => item.id,
		);
		expect(builtinIds).toEqual([
			"case-neon-rain",
			"case-cyber-changan",
			"case-xianxia-sword",
			"case-twist-revenge",
			"case-digital-lipsync",
			"case-ab-compare",
			"case-mecha-wasteland",
			"case-midnight-call",
			"case-pet-detective",
			"case-game-cyber-boss",
			"case-last-ferry",
		]);
		const upstream = FEATURED_CANVAS_CASES.filter((item) => !item.id.startsWith("case-"));
		expect(upstream).toHaveLength(139);
		expect(upstream.filter((item) => item.loadGraph)).toHaveLength(112);
		expect(upstream.filter((item) => item.workflowMode === "agent-remix")).toHaveLength(27);
		for (const item of upstream) {
			expect(item.coverImage, item.id).toBeTruthy();
			expect(item.titleZh.trim().length, item.id).toBeGreaterThan(0);
		}
		const categories = new Set(FEATURED_CANVAS_CASES.map((item) => item.category));
		for (const category of FEATURED_CATEGORIES) {
			if (category.id !== "recommended") expect(categories.has(category.id), category.id).toBe(true);
		}
		const neon = FEATURED_CANVAS_CASES.find((item) => item.id === "case-neon-rain");
		expect(neon?.sample?.video).toBeTruthy();
		expect(neon?.sample?.poster).toBe(templateCoverUrl("/covers/neon-rain.jpg"));
		expect(neon?.coverImage).toBe(templateCoverUrl("/covers/neon-rain.jpg"));
	});

	it("falls back to a bundled cover and warns for unknown cover paths", () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
		try {
			expect(templateCoverUrl("/covers/missing-cover.jpg")).toBe(UPSTREAM_COVERS["neon-rain"]);
			expect(warn).toHaveBeenCalledWith(expect.stringContaining("missing-cover.jpg"));
			expect(templateCoverUrl("/covers/neon-rain.jpg")).toBe(UPSTREAM_COVERS["neon-rain"]);
			expect(warn).toHaveBeenCalledTimes(1);
		} finally {
			warn.mockRestore();
		}
	});

	it("resolves template modes and filters visible categories", () => {
		const xianxia = FEATURED_CANVAS_CASES.find((item) => item.id === "case-xianxia-sword")!;
		expect(resolveTemplateMode(xianxia)).toBe("canvas");
		expect(resolveTemplateMode({ workflowMode: "agent-remix", nodeCount: 0 })).toBe("agent-remix");
		expect(resolveTemplateMode({ workflowMode: "canvas", nodeCount: 3 })).toBe("reference");

		const visible = filterVisibleCategories(FEATURED_CATEGORIES, FEATURED_CANVAS_CASES, "recommended");
		expect(visible.map((category) => category.id)).toEqual([
			"recommended",
			"short-drama",
			"comic-drama",
			"pet-ip",
			"game-ad",
			"commercial",
			"mv",
			"workflow",
		]);
	});
});

describe("featured template graph mapping", () => {
	it("maps upstream node types to plugin node kinds", () => {
		expect(mapFeaturedNodeKind("text")).toBe("prompt");
		expect(mapFeaturedNodeKind("director")).toBe("prompt");
		expect(mapFeaturedNodeKind("script")).toBe("script");
		expect(mapFeaturedNodeKind("image")).toBe("image-generator");
		expect(mapFeaturedNodeKind("video")).toBe("video-generator");
		expect(mapFeaturedNodeKind("audio")).toBe("audio-generator");
		expect(mapFeaturedNodeKind("editor")).toBe("editor");
		expect(mapFeaturedNodeKind("stage3d")).toBe("stage3d");
	});

	it("maps upstream script model, extended shots and shot bindings on template import", () => {
		const item = {
			id: "case-upstream-script",
			buildGraph: () => ({
				nodes: [
					{
						id: "script",
						type: "script",
						position: { x: 0, y: 0 },
						data: {
							model: "provider/model-x",
							prompt: "雨夜重逢",
							scriptShots: [
								{
									id: "shot-1",
									index: 1,
									title: "重逢",
									scene: "街口",
									visualPrompt: "两人对望",
									motionPrompt: "推近",
									lighting: "霓虹",
									sfxPrompt: "雨声",
									handoff: "reverse",
									sceneId: "street",
									characters: ["林夏"],
									lines: [{ speakerName: "林夏", text: "好久不见", startSec: 0.2, endSec: 1.5 }],
									durationSec: 5,
									imageNodeId: "img",
								},
							],
						},
					},
					{ id: "img", type: "image", position: { x: 300, y: 0 }, data: { prompt: "定妆" } },
				],
				edges: [{ id: "e1", source: "script", target: "img", sourceHandle: "out_text", targetHandle: "prompt" }],
			}),
		} as never;
		const { commands } = buildFeaturedTemplateCommands(projectWith([]), item);
		const adds = commands.filter((command) => command.type === "node.add");
		const script = adds.find((command) => command.node.kind === "script")!.node;
		const image = adds.find((command) => command.node.kind === "image-generator")!.node;
		expect(script.data).toMatchObject({
			modelKey: "provider/model-x",
			scriptShots: [
				expect.objectContaining({
					lighting: "霓虹",
					motionPrompt: "推近",
					sfxPrompt: "雨声",
					handoff: "reverse",
					sceneId: "street",
					characters: ["林夏"],
					lines: [{ speakerName: "林夏", text: "好久不见", startSec: 0.2, endSec: 1.5 }],
					imageNodeId: image.id,
				}),
			],
		});
		const edge = commands.find((command) => command.type === "edge.connect");
		expect(edge).toMatchObject({ sourceHandle: "out_text", targetHandle: "prompt" });
	});

	it("builds non-overlapping node.add and edge.connect commands for a graph template", () => {
		const xianxia = FEATURED_CANVAS_CASES.find((item) => item.id === "case-xianxia-sword")!;
		expect(resolveFeaturedTemplateGraph(xianxia)?.nodes).toHaveLength(7);
		const { commands, nodeCount, edgeCount } = buildFeaturedTemplateCommands(
			projectWith([{ id: "existing", x: 0, y: 0 }]),
			xianxia,
		);
		expect(nodeCount).toBe(7);
		expect(edgeCount).toBe(8);
		const adds = commands.filter((command) => command.type === "node.add");
		const edges = commands.filter((command) => command.type === "edge.connect");
		expect(adds).toHaveLength(7);
		expect(edges).toHaveLength(8);
		expect(adds.map((command) => command.node.kind)).toEqual([
			"prompt",
			"image-generator",
			"image-generator",
			"video-generator",
			"video-generator",
			"audio-generator",
			"editor",
		]);
		for (const command of adds) {
			expect(command.node.position.x).toBeGreaterThan(280);
			expect(command.node.id).not.toBe("existing");
		}
		const premise = adds[0]!.node;
		expect(premise.data).toMatchObject({
			prompt: expect.stringContaining("云海悬崖"),
			aspectRatio: "9:16",
		});
		const image = adds[1]!.node;
		expect(image.data).toMatchObject({
			providerId: "google",
			modelId: "nano-banana-3",
			modeId: "text-to-image",
			aspectRatio: "9:16",
			resolution: "720p",
		});
		const video = adds[3]!.node;
		expect(video.data).toMatchObject({
			providerId: "minimax",
			modelId: "h3-developer",
			modeId: "image-to-video",
			duration: 5,
		});
		const audio = adds[5]!.node;
		expect(audio.data).toMatchObject({
			providerId: "google",
			modelId: "gemini-2.5-flash-tts",
			modeId: "text-to-speech",
			voice: "Fenrir",
			prompt: expect.stringContaining("此山之后"),
		});
		const nodeIds = new Set(adds.map((command) => command.node.id));
		for (const edge of edges) {
			expect(nodeIds.has(edge.source)).toBe(true);
			expect(nodeIds.has(edge.target)).toBe(true);
		}
	});

	it("avoids colliding with existing node ids", () => {
		const xianxia = FEATURED_CANVAS_CASES.find((item) => item.id === "case-xianxia-sword")!;
		const { commands } = buildFeaturedTemplateCommands(
			projectWith([{ id: "tpl-case-xianxia-sword-xx-premise", x: 0, y: 0 }]),
			xianxia,
		);
		const adds = commands.filter((command) => command.type === "node.add");
		const ids = adds.map((command) => command.node.id);
		expect(new Set(ids).size).toBe(ids.length);
		expect(ids).toContain("tpl-case-xianxia-sword-xx-premise-2");
	});

	it("returns no commands for templates without a graph and matches studio sample ids", () => {
		const lipsync = FEATURED_CANVAS_CASES.find((item) => item.id === "case-digital-lipsync")!;
		expect(buildFeaturedTemplateCommands(projectWith([]), { ...lipsync, buildGraph: undefined, nodes: undefined })).toEqual({
			commands: [],
			nodeCount: 0,
			edgeCount: 0,
		});
		expect(resolveStudioSampleId("sample-neon-rain", [{ id: "neon-rain" }, { id: "midnight-call" }])).toBe(
			"neon-rain",
		);
		expect(resolveStudioSampleId("missing", [{ id: "neon-rain" }])).toBeUndefined();
	});
});

describe("official workflow template graphs", () => {
	it("uses the 4 upstream workflow JSON graphs for the matching featured cases", () => {
		const expected: Record<string, { count: number; types: string[] }> = {
			"case-neon-rain": { count: 6, types: ["text", "director", "image", "video", "audio", "editor"] },
			"case-cyber-changan": { count: 7, types: ["script", "image", "image", "video", "video", "audio", "editor"] },
			"case-ab-compare": { count: 4, types: ["text", "image", "video", "video"] },
			"case-digital-lipsync": { count: 5, types: ["image", "video", "audio", "video", "editor"] },
		};
		for (const [caseId, spec] of Object.entries(expected)) {
			const item = FEATURED_CANVAS_CASES.find((candidate) => candidate.id === caseId)!;
			const graph = resolveFeaturedTemplateGraph(item);
			expect(graph?.nodes).toHaveLength(spec.count);
			expect(graph?.nodes.map((node) => node.type)).toEqual(spec.types);
		}
		const other = FEATURED_CANVAS_CASES.find((candidate) => candidate.id === "case-xianxia-sword")!;
		expect(resolveFeaturedTemplateGraph(other)?.nodes).toHaveLength(7);
	});
});

describe("assignTemplateMedia", () => {
	it("cycles image/video/voice media in node order and assigns final to editor nodes only", () => {
		const graph = {
			nodes: [
				{ id: "i1", type: "image", position: { x: 0, y: 0 } },
				{ id: "i2", type: "image", position: { x: 0, y: 0 } },
				{ id: "i3", type: "image", position: { x: 0, y: 0 } },
				{ id: "v1", type: "video", position: { x: 0, y: 0 } },
				{ id: "v2", type: "video", position: { x: 0, y: 0 } },
				{ id: "a1", type: "audio", position: { x: 0, y: 0 } },
				{ id: "a2", type: "audio", position: { x: 0, y: 0 } },
				{ id: "t1", type: "text", position: { x: 0, y: 0 } },
				{ id: "d1", type: "director", position: { x: 0, y: 0 } },
				{ id: "e1", type: "editor", position: { x: 0, y: 0 } },
			],
			edges: [],
		};
		const assigned = assignTemplateMedia(graph, {
			images: ["img-a.webp", "img-b.webp"],
			videos: ["vid-a.mp4"],
			voices: ["voice-a.wav", "voice-b.wav"],
			final: "final.mp4",
		});
		expect(assigned.get("i1")).toMatchObject({ url: "img-a.webp", kind: "image", mimeType: "image/webp" });
		expect(assigned.get("i2")).toMatchObject({ url: "img-b.webp", kind: "image" });
		expect(assigned.get("i3")).toMatchObject({ url: "img-a.webp", kind: "image" });
		expect(assigned.get("v1")).toMatchObject({
			url: "vid-a.mp4",
			kind: "video",
			mimeType: "video/mp4",
			posterUrl: "img-a.webp",
		});
		expect(assigned.get("v2")).toMatchObject({ url: "vid-a.mp4", kind: "video", posterUrl: "img-a.webp" });
		expect(assigned.get("a1")).toMatchObject({ url: "voice-a.wav", kind: "audio", mimeType: "audio/wav" });
		expect(assigned.get("a2")).toMatchObject({ url: "voice-b.wav", kind: "audio" });
		expect(assigned.get("e1")).toMatchObject({ url: "final.mp4", kind: "video" });
		expect(assigned.has("t1")).toBe(false);
		expect(assigned.has("d1")).toBe(false);
	});

	it("provides a complete media set for the built-in featured cases", () => {
		for (const item of FEATURED_CANVAS_CASES.filter((candidate) => candidate.id.startsWith("case-"))) {
			const set = templateMediaSetFor(item);
			expect(set.images.length).toBeGreaterThan(0);
			expect(set.videos.length).toBeGreaterThan(0);
			expect(set.voices.length).toBeGreaterThan(0);
			expect(set.final).toBeTruthy();
		}
		const neon = templateMediaSetFor(FEATURED_CANVAS_CASES.find((item) => item.id === "case-neon-rain")!);
		expect(neon.images).toEqual([
			TEMPLATE_MEDIA_ASSETS.neonRainImage1.url,
			TEMPLATE_MEDIA_ASSETS.neonRainImage2.url,
		]);
		expect(neon.videos).toEqual([
			TEMPLATE_MEDIA_ASSETS.neonRainVideo1.url,
			TEMPLATE_MEDIA_ASSETS.neonRainVideo2.url,
		]);
		expect(neon.voices).toEqual([TEMPLATE_MEDIA_ASSETS.neonRainVoice.url]);
		const changan = templateMediaSetFor(
			FEATURED_CANVAS_CASES.find((item) => item.id === "case-cyber-changan")!,
		);
		expect(changan.videos).toEqual([
			TEMPLATE_MEDIA_ASSETS.cyberChanganVideo1.url,
			TEMPLATE_MEDIA_ASSETS.cyberChanganVideo2.url,
		]);
		const xianxia = templateMediaSetFor(FEATURED_CANVAS_CASES.find((item) => item.id === "case-xianxia-sword")!);
		expect(xianxia.videos).toEqual([
			TEMPLATE_MEDIA_ASSETS.cyberChanganVideo1.url,
			TEMPLATE_MEDIA_ASSETS.cyberChanganVideo2.url,
		]);
		const twist = templateMediaSetFor(FEATURED_CANVAS_CASES.find((item) => item.id === "case-twist-revenge")!);
		const mecha = templateMediaSetFor(FEATURED_CANVAS_CASES.find((item) => item.id === "case-mecha-wasteland")!);
		expect(twist.final).not.toBe(mecha.final);
	});

	it("writes imported asset ids onto media nodes only when building commands", () => {
		const neon = FEATURED_CANVAS_CASES.find((item) => item.id === "case-neon-rain")!;
		const assetIdsByNodeId = new Map([
			["n-premise", "asset-prompt-should-not-apply"],
			["n-director", "asset-director-should-not-apply"],
			["n-keyframe-1", "asset-image"],
			["n-clip-1", "asset-video"],
			["n-tts-1", "asset-audio"],
			["n-editor", "asset-editor"],
		]);
		const { commands } = buildFeaturedTemplateCommands(projectWith([]), neon, { assetIdsByNodeId });
		const adds = commands.filter((command) => command.type === "node.add");
		const byName = new Map(adds.map((command) => [command.node.name, command.node]));
		expect(byName.get("剧情梗概")?.data?.assetId).toBeUndefined();
		expect(byName.get("AI 导演台")?.data?.assetId).toBeUndefined();
		expect(byName.get("开场关键帧")?.data).toMatchObject({ assetId: "asset-image" });
		expect(byName.get("分镜 1 视频 · H3")?.data).toMatchObject({ assetId: "asset-video" });
		expect(byName.get("角色对白配音")?.data).toMatchObject({ assetId: "asset-audio" });
		expect(byName.get("竖屏成片")?.data).toMatchObject({ assetId: "asset-editor" });
	});

	it("imports template media before building commands and reports fetch/import failures", async () => {
		const neon = FEATURED_CANVAS_CASES.find((item) => item.id === "case-neon-rain")!;
		const imported = vi.fn(async (_cwd: string | null, files: ReadonlyArray<{ name: string }>) =>
			Object.fromEntries(files.map((file) => [file.name, `asset-${file.name}`])),
		);
		const okFetch = vi.fn(async () => ({
			ok: true,
			arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
		}));
		const prepared = await prepareFeaturedTemplateCommands(projectWith([]), neon, { importTemplateMediaAssets: imported }, "C:/project", okFetch);
		expect(prepared.mediaImportFailed).toBe(false);
		expect(prepared.importedAssetCount).toBeGreaterThan(0);
		expect(imported).toHaveBeenCalledOnce();
		const files = (imported.mock.calls[0] as unknown as [string | null, Array<{ name: string; kind: string; dataBase64: string }>])[1];
		expect(files.every((file) => file.dataBase64 === "AQIDBA==")).toBe(true);
		const adds = prepared.commands.filter((command) => command.type === "node.add");
		expect(adds.filter((command) => command.node.data?.assetId).length).toBe(4);
		expect(adds.find((command) => command.node.name === "剧情梗概")?.node.data?.assetId).toBeUndefined();

		const failingFetch = vi.fn(async () => {
			throw new Error("offline");
		});
		const failed = await prepareFeaturedTemplateCommands(
			projectWith([]),
			neon,
			{ importTemplateMediaAssets: imported },
			"C:/project",
			failingFetch,
		);
		expect(failed.mediaImportFailed).toBe(true);
		expect(failed.importedAssetCount).toBe(0);
		expect(
			failed.commands
				.filter((command) => command.type === "node.add")
				.every((command) => command.node.data?.assetId === undefined),
		).toBe(true);
	});
});
