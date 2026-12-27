import { useEffect, useMemo, useState } from "react";
import { PluginPortal } from "../canvas/PluginPortal";
import { TEMPLATE_STILLS } from "../assets/preview-assets";
import { Button, IconButton } from "../interactive/ig-ui";
import {
	RiArrowRightUpLine,
	RiCloseLine,
	RiFileTextLine,
	RiFilmLine,
	RiImageLine,
	RiMusic2Line,
	RiSearchLine,
} from "../interactive/ig-icons";
import type { ContentCreationPluginRuntime } from "../plugin/runtime";
import type { ContentAsset, ContentProjectDocument } from "../project/types";

const PAGE_SIZE = 24;
const SKELETON_DELAY_MS = 180;
const assetsCacheByRuntime = new WeakMap<object, Map<string, StudioAssetItem[]>>();

function readAssetsCache(runtime: ContentCreationPluginRuntime, cwd: string | null): StudioAssetItem[] | null {
	const cache = assetsCacheByRuntime.get(runtime);
	if (!cache) return null;
	return cache.get(cwd ?? "") ?? null;
}

function writeAssetsCache(runtime: ContentCreationPluginRuntime, cwd: string | null, items: StudioAssetItem[]): void {
	let cache = assetsCacheByRuntime.get(runtime);
	if (!cache) {
		cache = new Map();
		assetsCacheByRuntime.set(runtime, cache);
	}
	cache.set(cwd ?? "", items);
}
const WAVE_HEIGHTS = [12, 22, 16, 30, 20, 34, 18, 28, 14, 26, 20, 32, 16, 24, 12];
const STILL_BY_KIND = {
	image: TEMPLATE_STILLS["project-storyboard"],
	video: TEMPLATE_STILLS["project-film"],
	audio: TEMPLATE_STILLS["project-studio"],
} as const;

export type StudioAssetKind = "image" | "video" | "audio" | "script";
type AssetFilter = "all" | StudioAssetKind;

export interface StudioAssetItem {
	readonly id: string;
	readonly projectId: string;
	readonly projectName: string;
	readonly projectCwd: string;
	readonly current: boolean;
	readonly kind: StudioAssetKind;
	readonly name: string;
	readonly previewUrl?: string;
	readonly content?: string;
	readonly createdAt: string;
}

export interface StudioAssetsViewProps {
	runtime: ContentCreationPluginRuntime;
	cwd: string | null;
	locale: string;
	onClose: () => void;
	translate: (key: string, params?: Record<string, string | number>) => string;
}

function folderTitle(cwd: string): string {
	return cwd.replace(/\\/g, "/").split("/").filter(Boolean).pop() || "Project";
}

function scriptName(node: { name?: string; id: string }): string {
	return node.name?.trim() || node.id;
}

// Visible assets filter out intermediate remake artifacts and readme scripts.
const INTERMEDIATE_ASSET_PREFIX = /^(orig-shot-|orig-clip-|orig-audio-|remake-image-|remake-video-|remake-audio-|role-)/;

function isIntermediateAsset(name: string): boolean {
	return INTERMEDIATE_ASSET_PREFIX.test(name.toLowerCase());
}

function isReadmeScriptName(name: string): boolean {
	return /^readme(\.(md|markdown|txt))?$/i.test(name);
}

function isSubtitleName(name: string): boolean {
	return /subtitle|\.srt|\.vtt/i.test(name);
}

/** Collect every asset from the registry projects plus the open workspace, including prompt scripts. */
export async function loadStudioAssets(
	runtime: ContentCreationPluginRuntime,
	cwd: string | null,
): Promise<StudioAssetItem[]> {
	const [registry, current] = await Promise.all([
		runtime.listProjects ? runtime.listProjects().catch(() => []) : Promise.resolve([]),
		cwd ? runtime.workspace.load(cwd).catch(() => null) : Promise.resolve(null),
	]);
	const entries: Array<{ cwd: string; projectId: string; title: string }> = registry.map((entry) => ({
		cwd: entry.cwd,
		projectId: entry.projectId,
		title: entry.title,
	}));
	if (current && cwd) {
		const index = entries.findIndex((entry) => entry.cwd === cwd);
		const currentEntry = { cwd, projectId: current.projectId, title: current.workflow?.title?.trim() || folderTitle(cwd) };
		if (index >= 0) entries[index] = currentEntry;
		else entries.unshift(currentEntry);
	}
	const items: StudioAssetItem[] = [];
	for (const entry of entries) {
		const project: ContentProjectDocument | null =
			cwd !== null && entry.cwd === cwd && current
				? current
				: await runtime.workspace.load(entry.cwd).catch(() => null);
		if (!project) continue;
		const projectName = entry.title?.trim() || project.workflow?.title?.trim() || folderTitle(entry.cwd);
		const assets = project.assets ?? [];
		let previews: ReadonlyMap<string, string> = new Map();
		if (runtime.assetPreviewResolver && assets.length > 0) {
			previews = await runtime.assetPreviewResolver.resolveAll(entry.cwd, assets).catch(() => new Map());
		}
		for (const asset of assets) {
			if (isIntermediateAsset(asset.name)) continue;
			items.push(assetToItem(asset, entry, projectName, cwd, previews));
		}
		for (const node of project.graph?.nodes ?? []) {
			const prompt = typeof node.data?.prompt === "string" ? node.data.prompt.trim() : "";
			if (node.kind !== "prompt" || !prompt) continue;
			const name = scriptName(node);
			if (isReadmeScriptName(name)) continue;
			items.push({
				id: `script:${entry.projectId}:${node.id}`,
				projectId: entry.projectId,
				projectName,
				projectCwd: entry.cwd,
				current: cwd !== null && entry.cwd === cwd,
				kind: "script",
				name,
				content: prompt,
				createdAt: project.updatedAt ?? "",
			});
		}
	}
	return items.sort((left, right) => (right.createdAt ?? "").localeCompare(left.createdAt ?? ""));
}

function assetToItem(
	asset: ContentAsset,
	entry: { cwd: string; projectId: string },
	projectName: string,
	cwd: string | null,
	previews: ReadonlyMap<string, string>,
): StudioAssetItem {
	return {
		id: `asset:${entry.projectId}:${asset.id}`,
		projectId: entry.projectId,
		projectName,
		projectCwd: entry.cwd,
		current: cwd !== null && entry.cwd === cwd,
		kind: asset.kind,
		name: asset.name,
		...(asset.previewUrl || previews.get(asset.id)
			? { previewUrl: asset.previewUrl ?? previews.get(asset.id) }
			: {}),
		createdAt: asset.createdAt,
	};
}

export function StudioAssetsView({
	runtime,
	cwd,
	locale,
	onClose,
	translate: t,
}: StudioAssetsViewProps) {
	const [items, setItems] = useState<StudioAssetItem[] | null>(() => readAssetsCache(runtime, cwd));
	const [skeletonVisible, setSkeletonVisible] = useState(false);
	const [kindFilter, setKindFilter] = useState<AssetFilter>("all");
	const [query, setQuery] = useState("");
	const [page, setPage] = useState(0);
	const [preview, setPreview] = useState<StudioAssetItem | null>(null);
	const [failedPreviews, setFailedPreviews] = useState<ReadonlySet<string>>(new Set());
	const markPreviewFailed = (id: string) =>
		setFailedPreviews((current) => (current.has(id) ? current : new Set([...current, id])));

	useEffect(() => {
		let active = true;
		const reload = (showSkeleton: boolean) => {
			if (showSkeleton && !readAssetsCache(runtime, cwd)) setItems(null);
			void loadStudioAssets(runtime, cwd).then((next) => {
				writeAssetsCache(runtime, cwd, next);
				if (active) {
					setItems(next);
					setSkeletonVisible(false);
				}
			});
		};
		reload(!readAssetsCache(runtime, cwd));
		const handleFocus = () => reload(false);
		const handleVisibility = () => {
			if (document.visibilityState === "visible") reload(false);
		};
		window.addEventListener("focus", handleFocus);
		document.addEventListener("visibilitychange", handleVisibility);
		return () => {
			active = false;
			window.removeEventListener("focus", handleFocus);
			document.removeEventListener("visibilitychange", handleVisibility);
		};
	}, [cwd, runtime]);

	useEffect(() => {
		if (items !== null) {
			setSkeletonVisible(false);
			return;
		}
		const timer = window.setTimeout(() => setSkeletonVisible(true), SKELETON_DELAY_MS);
		return () => window.clearTimeout(timer);
	}, [items]);

	const counts = useMemo(() => {
		const list = items ?? [];
		return {
			all: list.length,
			image: list.filter((item) => item.kind === "image").length,
			video: list.filter((item) => item.kind === "video").length,
			audio: list.filter((item) => item.kind === "audio").length,
			script: list.filter((item) => item.kind === "script").length,
		};
	}, [items]);
	const filtered = useMemo(() => {
		const q = query.trim().toLowerCase();
		return (items ?? []).filter((item) => {
			if (kindFilter !== "all" && item.kind !== kindFilter) return false;
			if (!q) return true;
			return (
				item.name.toLowerCase().includes(q) ||
				item.projectName.toLowerCase().includes(q) ||
				(item.content ?? "").toLowerCase().includes(q)
			);
		});
	}, [items, kindFilter, query]);
	const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
	const current = Math.max(0, Math.min(page, pages - 1));
	const pageItems = filtered.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);

	const openProject = (item: StudioAssetItem) => {
		if (!item.current) runtime.openWorkspaceTab?.(item.projectCwd);
		onClose();
	};

	const badgeLabel = (item: StudioAssetItem) => {
		if (isSubtitleName(item.name)) return t("studio.assets.subtitles");
		if (item.kind === "script") return t("studio.assets.filter.script");
		if (item.kind === "video" && /final/i.test(item.name)) return t("studio.assets.final");
		return t(`studio.assets.filter.${item.kind}`);
	};

	return (
		<div
			style={{ display: "flex", flexDirection: "column", gap: "var(--od-space-18)" }}
			data-testid="assets-view"
		>
			<div className="cc-page-header">
				<div>
					<h1 className="cc-page-title">{t("studio.assets.title")}</h1>
					<div className="cc-page-subtitle">{t("studio.assets.subtitle")}</div>
				</div>
			</div>
			<div className="cc-filter-bar">
				<div className="cc-od-tabs-scroll" role="group" aria-label={t("studio.assets.title")}>
					{(["all", "image", "video", "audio", "script"] as const).map((kind) => (
						<Button
							key={kind}
							size="sm"
							variant={kindFilter === kind ? "secondary" : "ghost"}
							aria-pressed={kindFilter === kind}
							data-testid={`assets-filter-${kind}`}
							style={{ borderRadius: "var(--cc-radius-pill)" }}
							onClick={() => {
								setKindFilter(kind);
								setPage(0);
							}}
						>
							{t(`studio.assets.filter.${kind}`)}
							<span className="ig-filter-count">{counts[kind]}</span>
						</Button>
					))}
				</div>
				<div className="cc-search-wrap" style={{ width: "min(240px, 100%)", maxWidth: "100%" }}>
					<RiSearchLine size={14} className="cc-subtle" />
					<input
						type="text"
						aria-label={t("studio.assets.search")}
						placeholder={t("studio.assets.search")}
						value={query}
						onChange={(event) => {
							setQuery(event.target.value);
							setPage(0);
						}}
					/>
				</div>
			</div>
			<div className="cc-assets-section">
			{items === null ? (
				skeletonVisible ? (
					<div className="cc-featured-grid" aria-busy="true" data-testid="assets-skeleton">
						{[0, 1, 2, 3, 4, 5].map((index) => (
							<div key={index} className="cc-project-skeleton" aria-hidden="true">
								<div className="cc-project-skeleton-thumb" />
								<div className="cc-project-skeleton-line cc-project-skeleton-line--wide" />
							</div>
						))}
					</div>
				) : (
					<div className="cc-assets-pending" aria-busy="true" />
				)
			) : filtered.length === 0 ? (
				<div className="cc-card cc-card-pad" style={{ padding: "var(--od-space-48)", alignItems: "center", gap: "var(--od-space-10)" }}>
					<RiImageLine size={24} className="cc-subtle" />
					<p className="cc-muted" style={{ margin: 0 }}>
						{query.trim() || kindFilter !== "all" ? t("studio.assets.noMatches") : t("studio.assets.empty")}
					</p>
				</div>
			) : (
				<div className="cc-featured-grid">
					{pageItems.map((item) => {
						const fallbackStill = item.kind !== "script" ? STILL_BY_KIND[item.kind] : undefined;
						const previewFailed = failedPreviews.has(item.id);
						const previewUrl = (previewFailed ? undefined : item.previewUrl) ?? fallbackStill;
						return (
							<article key={item.id} className="cc-card cc-asset-card" data-testid={`asset-card-${item.id}`}>
								<div className="cc-media-stage">
									{item.kind === "image" ? (
										<button
											type="button"
											className="cc-asset-preview"
											aria-label={`${t("studio.assets.preview")} ${item.name}`}
											onClick={() => setPreview(item)}
										>
											<img
												src={previewUrl}
												alt={item.name}
												loading="lazy"
												onError={(event) => {
													if (previewUrl !== fallbackStill) {
														event.currentTarget.src = fallbackStill ?? "";
													}
													markPreviewFailed(item.id);
												}}
											/>
										</button>
									) : null}
									{item.kind === "video" ? (
										<button
											type="button"
											className="cc-asset-preview"
											aria-label={`${t("studio.assets.preview")} ${item.name}`}
											onClick={() => setPreview(item)}
										>
											{item.previewUrl && !previewFailed ? (
												<video
													src={item.previewUrl}
													poster={STILL_BY_KIND.video}
													muted
													playsInline
													preload="metadata"
													onError={() => markPreviewFailed(item.id)}
												/>
											) : (
												<img src={STILL_BY_KIND.video} alt={item.name} loading="lazy" />
											)}
										</button>
									) : null}
									{item.kind === "audio" ? (
										<div className="cc-audio-stage">
											<div className="cc-audio-waves" aria-hidden="true">
												{WAVE_HEIGHTS.map((height, index) => (
													<span key={index} style={{ height }} />
												))}
											</div>
											{item.previewUrl ? <audio src={item.previewUrl} controls preload="none" /> : null}
										</div>
									) : null}
									{item.kind === "script" ? (
										<div className="cc-script-stage">
											<RiFileTextLine size={20} className="cc-muted" />
											<div className="cc-script-lines" aria-hidden="true">
												<span />
												<span />
												<span />
											</div>
										</div>
									) : null}
									<span className="cc-media-badge">
										{item.kind === "image" ? <RiImageLine size={11} /> : null}
										{item.kind === "video" ? <RiFilmLine size={11} /> : null}
										{item.kind === "audio" ? <RiMusic2Line size={11} /> : null}
										{item.kind === "script" ? <RiFileTextLine size={11} /> : null}
										<span>{badgeLabel(item)}</span>
									</span>
								</div>
								<div className="cc-asset-body">
									<div className="cc-asset-name" title={item.name}>
										{item.name}
									</div>
									<div className="cc-asset-meta-row">
										<span className="cc-asset-project" title={item.projectName}>
											{item.projectName}
										</span>
										<button
											type="button"
											className="cc-link-action"
											data-testid={`asset-open-project-${item.id}`}
											onClick={() => openProject(item)}
										>
											<span>{t("studio.assets.openProject")}</span>
											<RiArrowRightUpLine size={12} />
										</button>
									</div>
								</div>
							</article>
						);
					})}
				</div>
			)}
				{items !== null && pages > 1 ? (
					<nav className="cc-assets-pager" aria-label={t("studio.assets.title")}>
						<Button
							variant="secondary"
							size="sm"
							data-testid="assets-prev"
							disabled={current === 0}
							onClick={() => setPage(Math.max(0, current - 1))}
						>
							{t("studio.assets.previous")}
						</Button>
						<span aria-live="polite">{current + 1} / {pages}</span>
						<Button
							variant="secondary"
							size="sm"
							data-testid="assets-next"
							disabled={current >= pages - 1}
							onClick={() => setPage(Math.min(pages - 1, current + 1))}
						>
							{t("studio.assets.next")}
						</Button>
					</nav>
				) : null}
			</div>
			{preview ? (
				<PluginPortal>
				<div className="cc-modal-backdrop" role="presentation" onClick={() => setPreview(null)}>
					<div
						role="dialog"
						aria-modal="true"
						aria-label={preview.name}
						className="cc-popover cc-asset-dialog"
						onClick={(event) => event.stopPropagation()}
					>
						<div className="cc-asset-dialog-header">
							<strong className="cc-asset-dialog-title" title={preview.name}>{preview.name}</strong>
							<IconButton
								variant="ghost"
								size="sm"
								icon={<RiCloseLine size={16} />}
								aria-label={t("studio.assets.close")}
								onClick={() => setPreview(null)}
							/>
						</div>
						{preview.kind === "video" && preview.previewUrl ? (
							<video src={preview.previewUrl} controls autoPlay playsInline />
						) : preview.kind === "image" && preview.previewUrl ? (
							<img src={preview.previewUrl} alt={preview.name} />
						) : (
							<pre className="cc-script-preview">{preview.content}</pre>
						)}
					</div>
				</div>
				</PluginPortal>
			) : null}
		</div>
	);
}
