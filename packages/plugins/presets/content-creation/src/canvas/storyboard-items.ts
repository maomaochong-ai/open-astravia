import type { AssetKind, ContentAsset, ContentNode, ContentNodeKind, ContentNodeStatus } from "../project/types";

export type MediaItemKind = "audio" | "image" | "video";
export type ImageSourceFilter = "all" | "generated" | "uploaded";
export type ImageCategoryFilter = "all" | "character" | "scene" | "item" | "other";
export type ImageFilter = ImageCategoryFilter | Exclude<ImageSourceFilter, "all">;
export type VideoCategoryFilter = "all" | "clip" | "final";
export type MediaSortMode = "order" | "newest" | "name";
export type MediaSortDirection = "asc" | "desc";

export interface MediaBrowserItem {
	id: string;
	nodeId?: string;
	assetId?: string;
	title: string;
	kind: MediaItemKind;
	nodeKind?: ContentNodeKind;
	status: ContentNodeStatus;
	previewUrl: string;
	durationSec?: number;
	width?: number;
	height?: number;
	resolutionLabel?: string;
	source: "generated" | "uploaded";
	imageCategory?: Exclude<ImageCategoryFilter, "all">;
	videoCategory: "clip" | "final";
	prompt?: string;
	model?: string;
	createdAt?: string;
	orderIndex: number;
}

export interface BuildMediaBrowserItemsParams {
	nodes: readonly ContentNode[];
	assets?: readonly ContentAsset[];
	assetPreviewUrls: ReadonlyMap<string, string>;
	assetKinds?: ReadonlyMap<string, AssetKind>;
}

const NODE_MEDIA_KIND: Partial<Record<ContentNodeKind, MediaItemKind>> = {
	"image-generator": "image",
	"video-generator": "video",
	"audio-generator": "audio",
	editor: "video",
	stage3d: "image",
};

export function formatResolutionLabel(width?: number, height?: number): string | undefined {
	if (typeof width !== "number" || typeof height !== "number") return undefined;
	if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return undefined;
	return `${Math.round(width)} × ${Math.round(height)}`;
}

function isMediaKind(kind: string | undefined): kind is MediaItemKind {
	return kind === "image" || kind === "video" || kind === "audio";
}

function nodeAssetIds(node: ContentNode): string[] {
	const ids: string[] = [];
	if (typeof node.data.assetId === "string" && node.data.assetId) ids.push(node.data.assetId);
	for (const id of node.data.assetIds ?? []) {
		if (typeof id === "string" && id && !ids.includes(id)) ids.push(id);
	}
	return ids;
}

export function classifyImageCategory(
	input: { title?: string; assetName?: string } | string,
): Exclude<ImageCategoryFilter, "all"> {
	const text = typeof input === "string" ? input : `${input.title ?? ""} ${input.assetName ?? ""}`;
	if (/角色|cast|character|portrait|立绘/i.test(text)) return "character";
	if (/场景|scene|背景|background/i.test(text)) return "scene";
	if (/道具|物品|prop|item/i.test(text)) return "item";
	return "other";
}

function inferVideoCategory(node: ContentNode | undefined, asset: ContentAsset | undefined): "clip" | "final" {
	if (node?.kind === "editor") return "final";
	if (/final|成片|mix/i.test(asset?.name ?? "")) return "final";
	return "clip";
}

function assetPreview(
	assetId: string | undefined,
	asset: ContentAsset | undefined,
	assetPreviewUrls: ReadonlyMap<string, string>,
): string {
	if (assetId) {
		const resolved = assetPreviewUrls.get(assetId);
		if (resolved) return resolved;
	}
	return asset?.previewUrl ?? "";
}

export function buildMediaBrowserItems({
	nodes,
	assets = [],
	assetPreviewUrls,
	assetKinds,
}: BuildMediaBrowserItemsParams): MediaBrowserItem[] {
	const items: MediaBrowserItem[] = [];
	const referencedAssetIds = new Set<string>();
	const assetById = new Map(assets.map((asset) => [asset.id, asset]));
	let orderIndex = 0;

	for (const node of nodes) {
		const ids = nodeAssetIds(node);
		const fallbackKind = NODE_MEDIA_KIND[node.kind];
		const nodeName = node.name?.trim() ?? "";
		const candidates: Array<string | undefined> = ids.length > 0 ? ids : [undefined];

		for (const assetId of candidates) {
			const asset = assetId ? assetById.get(assetId) : undefined;
			const resolvedKind =
				(assetId ? (assetKinds?.get(assetId) ?? asset?.kind) : undefined) ?? fallbackKind ?? asset?.kind;
			if (!isMediaKind(resolvedKind)) continue;
			if (assetId) referencedAssetIds.add(assetId);

			const previewUrl = assetPreview(assetId, asset, assetPreviewUrls);
			if (!previewUrl && node.status !== "running" && node.status !== "queued" && node.status !== "failed") {
				continue;
			}

			const width = asset?.width;
			const height = asset?.height;
			items.push({
				id: ids.length > 1 && assetId ? `node:${node.id}:${assetId}` : `node:${node.id}`,
				nodeId: node.id,
				...(assetId ? { assetId } : {}),
				title: nodeName || asset?.name?.trim() || "",
				kind: resolvedKind,
				nodeKind: node.kind,
				status: node.status,
				previewUrl,
				durationSec: asset?.duration ?? node.data.duration,
				...(typeof width === "number" ? { width } : {}),
				...(typeof height === "number" ? { height } : {}),
				resolutionLabel: formatResolutionLabel(width, height),
				source: asset?.blobId ? "uploaded" : "generated",
				...(resolvedKind === "image"
					? { imageCategory: classifyImageCategory({ title: nodeName, assetName: asset?.name }) }
					: {}),
				videoCategory: inferVideoCategory(node, asset),
				prompt: node.data.prompt?.trim() || undefined,
				model: node.data.modelId?.trim() || undefined,
				createdAt: asset?.createdAt,
				orderIndex: orderIndex++,
			});
		}
	}

	for (const asset of assets) {
		if (referencedAssetIds.has(asset.id)) continue;
		if (!isMediaKind(asset.kind)) continue;
		const previewUrl = assetPreview(asset.id, asset, assetPreviewUrls);
		if (!previewUrl && asset.kind === "image") continue;
		items.push({
			id: `asset:${asset.id}`,
			assetId: asset.id,
			title: asset.name,
			kind: asset.kind,
			status: "succeeded",
			previewUrl,
			durationSec: asset.duration,
			...(typeof asset.width === "number" ? { width: asset.width } : {}),
			...(typeof asset.height === "number" ? { height: asset.height } : {}),
			resolutionLabel: formatResolutionLabel(asset.width, asset.height),
			source: asset.blobId ? "uploaded" : "generated",
			...(asset.kind === "image" ? { imageCategory: classifyImageCategory({ title: asset.name }) } : {}),
			videoCategory: inferVideoCategory(undefined, asset),
			createdAt: asset.createdAt,
			orderIndex: orderIndex++,
		});
	}

	return items;
}

export interface FilterAndSortMediaItemsOptions {
	query: string;
	sortBy: MediaSortMode;
	sortDirection?: MediaSortDirection;
	imageFilter: ImageFilter;
	videoFilter: VideoCategoryFilter;
}

export function filterAndSortMediaItems(
	items: readonly MediaBrowserItem[],
	opts: FilterAndSortMediaItemsOptions,
): {
	audio: MediaBrowserItem[];
	images: MediaBrowserItem[];
	videos: MediaBrowserItem[];
	totalAudio: number;
	totalImages: number;
	totalVideos: number;
} {
	const q = opts.query.trim().toLowerCase();
	const matchesQuery = (item: MediaBrowserItem) => {
		if (!q) return true;
		return (
			item.title.toLowerCase().includes(q) ||
			(item.prompt ?? "").toLowerCase().includes(q) ||
			(item.model ?? "").toLowerCase().includes(q)
		);
	};

	const sortItems = (list: MediaBrowserItem[]) => {
		const sorted = [...list].sort((left, right) => {
			if (opts.sortBy === "order") return left.orderIndex - right.orderIndex;
			if (opts.sortBy === "name") {
				const byName = left.title.localeCompare(right.title);
				return byName !== 0 ? byName : left.orderIndex - right.orderIndex;
			}
			const leftTime = left.createdAt ? Date.parse(left.createdAt) : 0;
			const rightTime = right.createdAt ? Date.parse(right.createdAt) : 0;
			const safeLeft = Number.isFinite(leftTime) ? leftTime : 0;
			const safeRight = Number.isFinite(rightTime) ? rightTime : 0;
			if (safeLeft !== safeRight) return safeLeft - safeRight;
			return left.orderIndex - right.orderIndex;
		});
		return opts.sortDirection === "desc" ? sorted.reverse() : sorted;
	};

	const allAudio = items.filter((item) => item.kind === "audio");
	const allImages = items.filter((item) => item.kind === "image");
	const allVideos = items.filter((item) => item.kind === "video");

	const audio = sortItems(allAudio.filter(matchesQuery));
	const images = sortItems(
		allImages.filter((item) => {
			if (!matchesQuery(item)) return false;
			const filter = opts.imageFilter;
			if (filter === "all") return true;
			if (filter === "generated" || filter === "uploaded") return item.source === filter;
			return item.imageCategory === filter;
		}),
	);
	const videos = sortItems(
		allVideos.filter((item) => {
			if (!matchesQuery(item)) return false;
			if (opts.videoFilter !== "all" && item.videoCategory !== opts.videoFilter) return false;
			return true;
		}),
	);

	return {
		audio,
		images,
		videos,
		totalAudio: allAudio.length,
		totalImages: allImages.length,
		totalVideos: allVideos.length,
	};
}

export function formatAudioClock(sec?: number): string {
	if (typeof sec !== "number" || !Number.isFinite(sec) || sec < 0) return "--:--";
	const total = Math.round(sec);
	const mins = Math.floor(total / 60);
	const secs = total % 60;
	return `${mins < 10 ? "0" : ""}${mins}:${secs < 10 ? "0" : ""}${secs}`;
}

export function formatVideoDuration(sec?: number, isZh = true): string {
	if (typeof sec !== "number" || !Number.isFinite(sec) || sec <= 0) return "";
	if (sec >= 60) {
		const mins = Math.floor(sec / 60);
		const secs = Math.round(sec % 60);
		return `${mins}:${secs < 10 ? "0" : ""}${secs}`;
	}
	const rounded = Math.round(sec * 10) / 10;
	const display = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
	return isZh ? `${display}秒` : `${display}s`;
}
