import { describe, expect, it } from "vitest";
import {
	buildMediaBrowserItems,
	classifyImageCategory,
	filterAndSortMediaItems,
	formatAudioClock,
	formatResolutionLabel,
	formatVideoDuration,
} from "../src/canvas/storyboard-items";
import type { ContentAsset, ContentNode } from "../src/project/types";

function node(overrides: Partial<ContentNode> & Pick<ContentNode, "id" | "kind">): ContentNode {
	return {
		position: { x: 0, y: 0 },
		status: "succeeded",
		data: {},
		...overrides,
	};
}

function asset(overrides: Partial<ContentAsset> & Pick<ContentAsset, "id" | "kind" | "name">): ContentAsset {
	return {
		mimeType: `${overrides.kind}/*`,
		createdAt: "2026-01-01T00:00:00.000Z",
		...overrides,
	};
}

describe("storyboard-items", () => {
	it("builds one item per output asset, dedupes referenced assets and keeps unreferenced assets", () => {
		const nodes: ContentNode[] = [
			node({
				id: "img-node",
				kind: "image-generator",
				name: "Hero set",
				data: { assetId: "asset-a", assetIds: ["asset-a", "asset-b"], modelId: "img-model" },
			}),
			node({
				id: "editor-node",
				kind: "editor",
				name: "Final cut",
				data: { assetId: "asset-final" },
			}),
		];
		const assets: ContentAsset[] = [
			asset({ id: "asset-a", kind: "image", name: "a.png", width: 1920, height: 1080 }),
			asset({ id: "asset-b", kind: "image", name: "b.png", width: 1080, height: 1920 }),
			asset({ id: "asset-final", kind: "video", name: "final.mp4", duration: 12, width: 1280, height: 720 }),
			asset({ id: "asset-upload", kind: "audio", name: "voice.mp3", blobId: "blob-1", duration: 65 }),
		];
		const previews = new Map([
			["asset-a", "blob:a"],
			["asset-b", "blob:b"],
			["asset-final", "blob:final"],
			["asset-upload", "blob:audio"],
		]);
		const kinds = new Map<string, "image" | "video" | "audio">([
			["asset-a", "image"],
			["asset-b", "image"],
			["asset-final", "video"],
		]);

		const items = buildMediaBrowserItems({ nodes, assets, assetPreviewUrls: previews, assetKinds: kinds });
		const imageItems = items.filter((item) => item.kind === "image");
		expect(imageItems).toHaveLength(2);
		expect(imageItems.map((item) => item.assetId)).toEqual(["asset-a", "asset-b"]);
		expect(imageItems.every((item) => item.nodeId === "img-node")).toBe(true);
		expect(imageItems[0]?.resolutionLabel).toBe("1920 × 1080");
		expect(imageItems[0]?.model).toBe("img-model");
		expect(imageItems[0]?.source).toBe("generated");

		expect(items.some((item) => item.id === "asset:asset-a")).toBe(false);
		const finalItem = items.find((item) => item.nodeId === "editor-node");
		expect(finalItem).toMatchObject({ kind: "video", videoCategory: "final", durationSec: 12 });
		const audioItem = items.find((item) => item.assetId === "asset-upload");
		expect(audioItem).toMatchObject({ id: "asset:asset-upload", kind: "audio", source: "uploaded", durationSec: 65 });
		expect(items.filter((item) => item.assetId === "asset-upload")).toHaveLength(1);
	});

	it("filters by query, image source, video category and sorts by order/newest/name with direction", () => {
		const nodes: ContentNode[] = [
			node({
				id: "n1",
				kind: "image-generator",
				name: "Alpha",
				status: "failed",
				data: { prompt: "rainy alley" },
			}),
			node({ id: "n2", kind: "image-generator", name: "Bravo", data: {} }),
		];
		const assets: ContentAsset[] = [
			asset({ id: "a1", kind: "image", name: "a.png", createdAt: "2026-01-01T00:00:00.000Z" }),
			asset({ id: "a2", kind: "image", name: "b.png", blobId: "blob", createdAt: "2026-02-01T00:00:00.000Z" }),
			asset({ id: "v1", kind: "video", name: "clip.mp4", createdAt: "2026-01-03T00:00:00.000Z" }),
			asset({ id: "v2", kind: "video", name: "final.mp4", createdAt: "2026-01-04T00:00:00.000Z" }),
		];
		const previews = new Map([
			["a1", "blob:a1"],
			["a2", "blob:a2"],
			["v1", "blob:v1"],
			["v2", "blob:v2"],
		]);
		const items = buildMediaBrowserItems({
			nodes: [
				{ ...nodes[0]!, data: { ...nodes[0]!.data, assetId: "a1" } },
				{ ...nodes[1]!, data: { ...nodes[1]!.data, assetId: "a2" } },
			],
			assets,
			assetPreviewUrls: previews,
		});

		const byNewest = filterAndSortMediaItems(items, {
			query: "",
			sortBy: "newest",
			sortDirection: "desc",
			imageFilter: "all",
			videoFilter: "all",
		});
		expect(byNewest.images.map((item) => item.title)).toEqual(["Bravo", "Alpha"]);
		expect(byNewest.videos.map((item) => item.videoCategory)).toEqual(["final", "clip"]);

		const byNameAsc = filterAndSortMediaItems(items, {
			query: "",
			sortBy: "name",
			sortDirection: "asc",
			imageFilter: "all",
			videoFilter: "all",
		});
		expect(byNameAsc.images.map((item) => item.title)).toEqual(["Alpha", "Bravo"]);
		const byNameDesc = filterAndSortMediaItems(items, {
			query: "",
			sortBy: "name",
			sortDirection: "desc",
			imageFilter: "all",
			videoFilter: "all",
		});
		expect(byNameDesc.images.map((item) => item.title)).toEqual(["Bravo", "Alpha"]);

		const uploaded = filterAndSortMediaItems(items, {
			query: "",
			sortBy: "order",
			imageFilter: "uploaded",
			videoFilter: "final",
		});
		expect(uploaded.images.map((item) => item.title)).toEqual(["Bravo"]);
		expect(uploaded.videos.map((item) => item.title)).toEqual(["final.mp4"]);
		expect(uploaded.totalImages).toBe(2);
		expect(uploaded.totalVideos).toBe(2);

		const searched = filterAndSortMediaItems(items, {
			query: "RAINY",
			sortBy: "order",
			imageFilter: "all",
			videoFilter: "all",
		});
		expect(searched.images.map((item) => item.title)).toEqual(["Alpha"]);
	});

	it("formats audio clocks, video durations and resolution labels", () => {
		expect(formatAudioClock(65)).toBe("01:05");
		expect(formatAudioClock(9)).toBe("00:09");
		expect(formatAudioClock(undefined)).toBe("--:--");
		expect(formatAudioClock(-1)).toBe("--:--");
		expect(formatVideoDuration(4.25, true)).toBe("4.3秒");
		expect(formatVideoDuration(4, false)).toBe("4s");
		expect(formatVideoDuration(75, false)).toBe("1:15");
		expect(formatVideoDuration(0, true)).toBe("");
		expect(formatResolutionLabel(1920, 1080)).toBe("1920 × 1080");
		expect(formatResolutionLabel(0, 1080)).toBeUndefined();
	});

	it("classifies image categories by title keywords and filters images by category", () => {
		expect(classifyImageCategory("角色立绘")).toBe("character");
		expect(classifyImageCategory({ title: "Hero", assetName: "cast-portrait.png" })).toBe("character");
		expect(classifyImageCategory("雨夜背景")).toBe("scene");
		expect(classifyImageCategory({ title: "City", assetName: "scene-wide.png" })).toBe("scene");
		expect(classifyImageCategory("关键道具")).toBe("item");
		expect(classifyImageCategory("random-still")).toBe("other");

		const nodes: ContentNode[] = [
			node({ id: "c1", kind: "image-generator", name: "角色立绘", data: { assetId: "c1a" } }),
			node({ id: "s1", kind: "image-generator", name: "雨夜场景背景", data: { assetId: "s1a" } }),
			node({ id: "i1", kind: "image-generator", name: "关键道具", data: { assetId: "i1a" } }),
			node({ id: "o1", kind: "image-generator", name: "任意画面", data: { assetId: "o1a" } }),
		];
		const assets: ContentAsset[] = [
			asset({ id: "c1a", kind: "image", name: "c1.png" }),
			asset({ id: "s1a", kind: "image", name: "s1.png" }),
			asset({ id: "i1a", kind: "image", name: "i1.png" }),
			asset({ id: "o1a", kind: "image", name: "o1.png" }),
		];
		const previews = new Map([
			["c1a", "blob:c"],
			["s1a", "blob:s"],
			["i1a", "blob:i"],
			["o1a", "blob:o"],
		]);
		const items = buildMediaBrowserItems({ nodes, assets, assetPreviewUrls: previews });
		expect(items.every((item) => item.kind !== "image" || Boolean(item.imageCategory))).toBe(true);
		const byCategory = (imageFilter: "character" | "scene" | "item" | "other") =>
			filterAndSortMediaItems(items, {
				query: "",
				sortBy: "order",
				imageFilter,
				videoFilter: "all",
			}).images.map((item) => item.nodeId);
		expect(byCategory("character")).toEqual(["c1"]);
		expect(byCategory("scene")).toEqual(["s1"]);
		expect(byCategory("item")).toEqual(["i1"]);
		expect(byCategory("other")).toEqual(["o1"]);
	});
});
