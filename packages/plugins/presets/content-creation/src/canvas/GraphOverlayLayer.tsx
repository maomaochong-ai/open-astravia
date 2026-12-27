import { useTranslation } from "@astravia-org/plugin-sdk";
import { type DragEvent as ReactDragEvent, type KeyboardEvent as ReactKeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import type { ContentCanvasKeybindings } from "./canvas-keybindings";
import { CONTENT_NODE_DEFINITIONS, getContentNodeDefinition } from "../node/definitions";
import {
	MATERIAL_CATEGORY_TABS,
	MATERIAL_PRESET_MIME,
	OFFICIAL_MATERIAL_PRESETS,
	getMaterialPresetText,
	loadUserMaterialPresets,
	saveUserMaterialPresets,
	type MaterialCategory,
	type MaterialPreset,
} from "./material-presets";
import { NodeKindIcon } from "../node/NodeKindIcon";
import type { ContentNodeKind, ContentNodeStatus } from "../project/types";
import { EdgeCanvasContextMenu, NodeCanvasContextMenu } from "./CanvasContextMenu";
import { ConnectionCreateMenu } from "./ConnectionCreateMenu";
import { CanvasCreateMenu, EmptyCanvasStarter, NodeDefinitionGrid } from "./NodeLibrary";
import { ALL_TOOL_SECTIONS, type AllToolId } from "./all-tools";
import { HelpDialog, ShortcutsDialog } from "./CanvasInfoDialogs";
import { FloatingDrawerShell } from "./FloatingDrawerShell";
import { MaterialCategoryIcon, MaterialVisualPreview } from "./MaterialVisualPreview";
import { MediaLightbox } from "./MediaLightbox";
import { type CanvasDrawerKind, LeftToolRail } from "./LeftToolRail";
import type { CanvasTool } from "./canvas-tools";
import type { AssetKind } from "../project/types";
import { CONTENT_ASSET_DRAG_MIME } from "./asset-drag";

export interface PendingConnectionMenu {
	left: number;
	top: number;
	position: { x: number; y: number };
	nodeId: string;
	direction: "source" | "target";
	kinds: readonly ContentNodeKind[];
}

export interface CanvasCreateMenuState {
	left: number;
	top: number;
	position: { x: number; y: number };
}

export interface SidePanelLayout {
	open: boolean;
	pinned: boolean;
	expanded: boolean;
}

export type CanvasContextMenuState =
	| { type: "node"; nodeId: string; left: number; top: number }
	| { type: "edge"; edgeId: string; left: number; top: number };

export interface GraphOverlayNode {
	id: string;
	name: string;
	kind: ContentNodeKind;
	status: ContentNodeStatus;
	thumbUrl?: string;
	assetKind?: AssetKind;
	modelId?: string;
	/** Searchable prompt/output text (node list also matches prompt and model). */
	prompt?: string;
	locked?: boolean;
}

export interface GraphOverlayAsset {
	id: string;
	name: string;
	kind: string;
	source?: "generated" | "local";
	/** Workspace-relative path for generated assets; searched alongside the name. */
	path?: string;
	previewUrl?: string;
	duration?: number;
}

interface GraphOverlayLayerProps {
	activeTool: CanvasTool;
	nodeCount: number;
	nodes?: readonly GraphOverlayNode[];
	assets?: readonly GraphOverlayAsset[];
	selectedNodeIds?: readonly string[];
	canvasMenu: CanvasCreateMenuState | null;
	pendingMenu: PendingConnectionMenu | null;
	contextMenu: CanvasContextMenuState | null;
	contextNodeLocked: boolean;
	canUndo: boolean;
	canRedo: boolean;
	onUndo: () => void;
	onRedo: () => void;
	onAddNode: (kind: ContentNodeKind, center?: { x: number; y: number }) => void;
	onToolChange: (tool: CanvasTool) => void;
	onCreateConnectedNode: (kind: ContentNodeKind, nameOverride?: string) => void;
	onOpenWorkspaceTool?: (tool: "timeline" | "interactive" | "remake") => void;
	onOpenStudioPage?: (page: "remake" | "interactive" | "projects" | "assets" | "templates" | "skills") => void;
	onAutoLayout?: () => void;
	onFocusNode?: (nodeId: string) => void;
	onAddNamedNode?: (kind: ContentNodeKind, name: string, center?: { x: number; y: number }) => void;
	onAddPromptNode?: (name: string, prompt: string) => void;
	onRunAllTool?: (toolId: AllToolId) => void;
	onApplyMaterialPreset?: (preset: MaterialPreset) => void;
	onRunNode?: (nodeId: string) => void;
	onAddAssetToCanvas?: (assetId: string) => void;
	onUploadAssets?: (files: readonly File[]) => Promise<void>;
	onSidePanelOpenChange?: (open: boolean) => void;
	onSidePanelLayoutChange?: (layout: SidePanelLayout) => void;
	onOpenSettings?: () => void;
	keybindings?: Readonly<ContentCanvasKeybindings>;
	storyboardActive?: boolean;
	/** Left offset reserved by the rail/drawer so the empty state centers on the visible stage. */
	canvasOffsetLeft?: string;
	onOpenCanvasMenuAt?: (clientX: number, clientY: number) => void;
	onCloseCanvasMenu: () => void;
	onClosePendingMenu: () => void;
	onDuplicateNode: (nodeId: string) => void;
	onBranchNode?: (nodeId: string) => void;
	onToggleNodeLock: (nodeId: string) => void;
	onDeleteNode: (nodeId: string) => void;
	onDeleteEdge: (edgeId: string) => void;
	onCloseContextMenu: () => void;
}

type SidePanel = CanvasDrawerKind | null;

/** Asset drawer thumbnail with a graceful placeholder when a remote/local preview fails to load. */
function AssetThumb({ asset }: { asset: GraphOverlayAsset }) {
	const [failed, setFailed] = useState(false);
	const iconClass =
		asset.kind === "audio"
			? "icon-[lucide--music]"
			: asset.kind === "video"
				? "icon-[lucide--film]"
				: "icon-[lucide--image]";
	if (asset.previewUrl && !failed && asset.kind === "image") {
		return (
			<img
				src={asset.previewUrl}
				alt={asset.name}
				loading="lazy"
				draggable={false}
				onError={() => setFailed(true)}
			/>
		);
	}
	if (asset.previewUrl && !failed && asset.kind === "video") {
		return <video src={asset.previewUrl} muted playsInline preload="metadata" onError={() => setFailed(true)} />;
	}
	return <span className={`${iconClass} block size-6 text-[var(--cc-text-3)]`} aria-hidden="true" />;
}

export function GraphOverlayLayer({
	activeTool,
	nodeCount,
	nodes = [],
	assets = [],
	selectedNodeIds = [],
	canvasMenu,
	pendingMenu,
	contextMenu,
	contextNodeLocked,
	canUndo,
	canRedo,
	onUndo,
	onRedo,
	onAddNode,
	onToolChange,
	onCreateConnectedNode,
	onOpenWorkspaceTool,
	onOpenStudioPage,
	onAutoLayout,
	onFocusNode,
	onAddNamedNode,
	onAddPromptNode,
	onRunAllTool,
	onApplyMaterialPreset,
	onRunNode,
	onAddAssetToCanvas,
	onUploadAssets,
	onSidePanelOpenChange,
	onSidePanelLayoutChange,
	onOpenSettings,
	keybindings,
	storyboardActive = false,
	canvasOffsetLeft,
	onOpenCanvasMenuAt,
	onCloseCanvasMenu,
	onClosePendingMenu,
	onDuplicateNode,
	onBranchNode,
	onToggleNodeLock,
	onDeleteNode,
	onDeleteEdge,
	onCloseContextMenu,
}: GraphOverlayLayerProps) {
	const { t, locale } = useTranslation();
	const presetText = (preset: MaterialPreset) => getMaterialPresetText(preset, locale);
	const applyMaterialPreset = (preset: MaterialPreset) => {
		const text = presetText(preset);
		if (onApplyMaterialPreset) onApplyMaterialPreset({ ...preset, name: text.name, description: text.description, tags: text.tags });
		else onAddPromptNode?.(text.name, preset.promptSnippet);
		closePanel();
	};
	const [sidePanel, setSidePanel] = useState<SidePanel>(null);
	const [infoDialog, setInfoDialog] = useState<"shortcuts" | "help" | null>(null);
	const readDrawerPref = (key: string) => {
		try {
			return localStorage.getItem(key) === "true";
		} catch {
			return false;
		}
	};
	const [drawerPinned, setDrawerPinned] = useState(() => readDrawerPref("astravia.content.drawerPinned"));
	const [drawerExpanded, setDrawerExpanded] = useState(() => readDrawerPref("astravia.content.drawerExpanded"));
	const [nodeQuery, setNodeQuery] = useState("");
	const [nodeKindFilter, setNodeKindFilter] = useState<"all" | ContentNodeKind>("all");
	const [nodeSearchOpen, setNodeSearchOpen] = useState(true);
	const [nodeCompact, setNodeCompact] = useState(false);
	const [toolQuery, setToolQuery] = useState("");
	const [assetQuery, setAssetQuery] = useState("");
	const [assetKindFilter, setAssetKindFilter] = useState<"all" | "image" | "video" | "audio">("all");
	const [assetTab, setAssetTab] = useState<"local" | "generated" | "team" | "upload">("local");
	const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>([]);
	const [assetUploading, setAssetUploading] = useState(false);
	const [assetLightbox, setAssetLightbox] = useState<{ url: string; kind: "image" | "video"; title: string } | null>(null);
	const assetInputRef = useRef<HTMLInputElement>(null);
	const [materialCategory, setMaterialCategory] = useState<MaterialCategory>("character");
	const [presetSource, setPresetSource] = useState<"official" | "user">("official");
	const [userPresets, setUserPresets] = useState<MaterialPreset[]>(() => loadUserMaterialPresets());
	const [presetFormOpen, setPresetFormOpen] = useState(false);
	const [presetDraft, setPresetDraft] = useState({ name: "", description: "", promptSnippet: "", category: "character" as MaterialCategory });
	const saveUserPresets = (next: MaterialPreset[]) => {
		setUserPresets(next);
		saveUserMaterialPresets(next);
	};
	useEffect(() => {
		const open = sidePanel !== null && !storyboardActive;
		onSidePanelOpenChange?.(open);
		onSidePanelLayoutChange?.({ open, pinned: open && drawerPinned, expanded: open && drawerExpanded });
	}, [drawerExpanded, drawerPinned, onSidePanelLayoutChange, onSidePanelOpenChange, sidePanel, storyboardActive]);

	const visibleNodes = useMemo(() => {
		// Filtering only matters while the node drawer is open; keep the reference otherwise so
		// unrelated project updates stay cheap.
		if (sidePanel !== "nodes") return nodes;
		const query = nodeQuery.trim().toLowerCase();
		return nodes.filter((node) => {
			if (nodeKindFilter !== "all" && node.kind !== nodeKindFilter) return false;
			if (!query) return true;
			return `${node.name} ${node.kind} ${node.prompt ?? ""} ${node.modelId ?? ""}`
				.toLowerCase()
				.includes(query);
		});
	}, [nodeKindFilter, nodeQuery, nodes, sidePanel]);
	const visibleToolSections = useMemo(() => {
		const query = toolQuery.trim().toLowerCase();
		if (!query) return ALL_TOOL_SECTIONS;
		return ALL_TOOL_SECTIONS.map((section) => ({
			...section,
			items: section.items.filter((item) =>
				`${t(item.titleKey)} ${t(item.descriptionKey)} ${item.id}`.toLowerCase().includes(query),
			),
		})).filter((section) => section.items.length > 0);
	}, [t, toolQuery]);
	const visibleAssets = useMemo(() => {
		if (sidePanel !== "assets") return assets;
		const query = assetQuery.trim().toLowerCase();
		return assets.filter((asset) => {
			if (assetTab === "generated" && asset.source !== "generated") return false;
			if (assetTab === "upload" && asset.source === "generated") return false;
			if (assetTab === "team" && asset.kind !== "image" && asset.kind !== "video") return false;
			if (assetKindFilter !== "all" && asset.kind !== assetKindFilter) return false;
			if (!query) return true;
			return asset.name.toLowerCase().includes(query) || Boolean(asset.path?.toLowerCase().includes(query));
		});
	}, [assetKindFilter, assetQuery, assetTab, assets, sidePanel]);

	useEffect(() => {
		setSelectedAssetIds((current) => {
			const next = current.filter((id) => assets.some((asset) => asset.id === id));
			return next.length === current.length ? current : next;
		});
	}, [assets]);

	useEffect(() => {
		if (sidePanel !== "assets") return;
		setSelectedAssetIds((current) => {
			const visibleIds = new Set(visibleAssets.map((asset) => asset.id));
			const next = current.filter((id) => visibleIds.has(id));
			return next.length === current.length ? current : next;
		});
	}, [sidePanel, visibleAssets]);

	const handleUploadAssets = async (files: FileList | null) => {
		if (!files || files.length === 0 || !onUploadAssets) return;
		setAssetUploading(true);
		try {
			await onUploadAssets(Array.from(files));
			setAssetTab((current) => (current === "generated" || current === "team" ? "local" : current));
		} catch (error) {
			console.error("[plugin:content-creation] asset upload failed", error);
		} finally {
			setAssetUploading(false);
		}
	};

	const addAssetsToCanvas = (assetIds: readonly string[]) => {
		for (const assetId of assetIds) onAddAssetToCanvas?.(assetId);
		setSelectedAssetIds([]);
	};
	const panelTitleKey =
		sidePanel === "nodes"
			? "canvas.rail.nodes"
			: sidePanel === "materials"
				? "canvas.rail.materialSquare"
				: sidePanel === "assets"
					? "canvas.rail.assets"
					: sidePanel === "add"
						? "canvas.rail.addNode"
						: "canvas.rail.all";

	const closePanel = () => setSidePanel(null);
	const onCategoryKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
		if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
		event.preventDefault();
		const index = MATERIAL_CATEGORY_TABS.findIndex((tab) => tab.id === materialCategory);
		let next = index;
		if (event.key === "ArrowLeft") next = (index - 1 + MATERIAL_CATEGORY_TABS.length) % MATERIAL_CATEGORY_TABS.length;
		if (event.key === "ArrowRight") next = (index + 1) % MATERIAL_CATEGORY_TABS.length;
		if (event.key === "Home") next = 0;
		if (event.key === "End") next = MATERIAL_CATEGORY_TABS.length - 1;
		const nextId = MATERIAL_CATEGORY_TABS[next]?.id;
		if (!nextId) return;
		setMaterialCategory(nextId);
		event.currentTarget.querySelector<HTMLElement>(`[data-testid="material-category-${nextId}"]`)?.focus();
	};

	return (
		<>
			{!storyboardActive ? (
				<LeftToolRail
					activeDrawer={sidePanel}
					onToggle={(kind) => setSidePanel((current) => (current === kind ? null : kind))}
					onAddStage3D={() => onAddNode("stage3d")}
					onOpenSettings={onOpenSettings}
					onOpenShortcuts={() => setInfoDialog("shortcuts")}
					onOpenHelp={() => setInfoDialog("help")}
				/>
			) : null}

			{!storyboardActive && sidePanel ? (
				<FloatingDrawerShell
					ariaLabel={t({ nodes: "canvas.rail.nodes", materials: "canvas.rail.materialSquare", assets: "canvas.rail.assets", add: "canvas.rail.addNode", all: "canvas.rail.all" }[sidePanel])}
					title={t(panelTitleKey)}
					count={sidePanel === "nodes" ? visibleNodes.length : sidePanel === "assets" ? visibleAssets.length : undefined}
					headerActions={
						sidePanel === "nodes" ? (
							<>
								<button
									type="button"
									className="cc-rail-icon-btn"
									title={t("canvas.rail.searchNodes")}
									aria-label={t("canvas.rail.toggleSearch")}
									aria-pressed={nodeSearchOpen}
									data-testid="node-search-toggle"
									onClick={() => setNodeSearchOpen((value) => !value)}
								>
									<span className="icon-[lucide--search] block size-4" aria-hidden="true" />
								</button>
								<button
									type="button"
									className="cc-rail-icon-btn"
									title={t(nodeCompact ? "canvas.rail.detailedView" : "canvas.rail.compactView")}
									aria-label={t(nodeCompact ? "canvas.rail.detailedView" : "canvas.rail.compactView")}
									aria-pressed={nodeCompact}
									data-testid="node-compact-toggle"
									onClick={() => setNodeCompact((value) => !value)}
								>
									<span className={nodeCompact ? "icon-[lucide--list] block size-4" : "icon-[lucide--layout-list] block size-4"} aria-hidden="true" />
								</button>
							</>
						) : undefined
					}
					pinned={drawerPinned}
					expanded={drawerExpanded}
					onTogglePin={() =>
						setDrawerPinned((value) => {
							const next = !value;
							try {
								localStorage.setItem("astravia.content.drawerPinned", String(next));
							} catch {
								// ignore storage failures
							}
							return next;
						})
					}
					onToggleExpand={() =>
						setDrawerExpanded((value) => {
							const next = !value;
							try {
								localStorage.setItem("astravia.content.drawerExpanded", String(next));
							} catch {
								// ignore storage failures
							}
							return next;
						})
					}
					onClose={closePanel}
				>
						{sidePanel === "nodes" ? (
							<div className="cc-drawer-stack">
								{nodeSearchOpen ? (
									<div className="cc-search-wrap">
										<span className="icon-[lucide--search] block size-3.5 shrink-0 text-[var(--cc-text-3)]" aria-hidden="true" />
										<input
											placeholder={t("canvas.rail.searchNodes")}
											value={nodeQuery}
											onChange={(event) => setNodeQuery(event.target.value)}
										/>
									</div>
								) : null}
								<div className="cc-chip-rail" role="group" aria-label={t("canvas.rail.filterNodes")}>
									{(["all", ...CONTENT_NODE_DEFINITIONS.map((definition) => definition.kind)] as const).map(
										(kind) => (
											<button
												key={kind}
												type="button"
												aria-pressed={nodeKindFilter === kind}
												className={`cc-chip${nodeKindFilter === kind ? " active" : ""}`}
												onClick={() => setNodeKindFilter(kind)}
											>
												{kind === "all" ? (
													<span className="icon-[lucide--layers] block size-3" aria-hidden="true" />
												) : (
													<NodeKindIcon kind={kind} className="size-3" />
												)}
												<span>{kind === "all" ? t("canvas.rail.filterAll") : t(`node.kind.${kind}`)}</span>
											</button>
										),
									)}
								</div>
								{visibleNodes.length === 0 ? (
									<p className="cc-drawer-empty">
										{nodes.length === 0 ? t("canvas.rail.emptyNodes") : t("canvas.rail.noMatch")}
									</p>
								) : (
									<div className={nodeCompact ? "cc-drawer-stack-xs" : "cc-drawer-stack-sm"}>
										{visibleNodes.map((node) => {
											const active = selectedNodeIds.includes(node.id);
											const definition = getContentNodeDefinition(node.kind);
											const running = node.status === "running" || node.status === "queued";
											const stateKey = node.status === "succeeded" ? "completed" : node.status === "failed" ? "error" : node.status;
											const badgeClass =
												node.status === "succeeded"
													? " is-success"
													: node.status === "failed"
														? " is-danger"
														: running
															? " is-info"
															: "";
											return (
												<div
													key={node.id}
													className={`cc-list-row${nodeCompact ? " cc-list-row-compact" : ""}${active ? " active" : ""}`}
													onClick={() => onFocusNode?.(node.id)}
												>
													<div className="cc-node-row-lead">
														<span className={`cc-node-thumb${nodeCompact ? " cc-node-thumb-compact" : ""}`}>
															{node.thumbUrl && node.assetKind === "image" ? (
																<img src={node.thumbUrl} alt="" loading="lazy" draggable={false} />
															) : node.thumbUrl && node.assetKind === "video" ? (
																<video src={node.thumbUrl} muted playsInline preload="metadata" />
															) : (
																<NodeKindIcon kind={node.kind} className="size-4" />
															)}
														</span>
														<div className="cc-node-row-meta">
															<div className="cc-node-row-title-line">
																{running ? (
																	<span className="icon-[lucide--loader-circle] block size-3 shrink-0 animate-spin text-[var(--cc-cyan)]" aria-hidden="true" />
																) : (
																	<span
																		className={`cc-status-dot${node.status === "succeeded" ? " cc-status-dot--completed" : node.status === "failed" ? " cc-status-dot--error" : ""}`}
																		aria-hidden="true"
																	/>
																)}
														<span className="cc-node-row-label">{node.name || t(`node.kind.${node.kind}`)}</span>
																{!nodeCompact && node.status !== "idle" ? (
																	<span className={`cc-badge${badgeClass}`}>{t(`node.status.${stateKey}`)}</span>
																) : null}
															</div>
															{!nodeCompact ? (
																<span className="cc-node-row-sub">
																	{definition.labelKey ? t(definition.labelKey) : node.kind}
																	{node.modelId ? ` · ${node.modelId.split("/").pop()}` : ""}
																</span>
															) : null}
														</div>
													</div>
													<div className="cc-list-row-actions" onClick={(event) => event.stopPropagation()}>
														<button
															type="button"
															className="cc-rail-icon-btn"
															title={t("canvas.nodes.run")}
															aria-label={t("canvas.nodes.run")}
															onClick={() => onRunNode?.(node.id)}
														>
															<span className="icon-[lucide--play] block size-3" aria-hidden="true" />
														</button>
														<button
															type="button"
															className="cc-rail-icon-btn"
															title={t("canvas.nodes.duplicate")}
															aria-label={t("canvas.nodes.duplicate")}
															onClick={() => onDuplicateNode(node.id)}
														>
															<span className="icon-[lucide--copy] block size-3" aria-hidden="true" />
														</button>
														<button
															type="button"
															className="cc-rail-icon-btn"
															disabled={node.locked}
															title={t(node.locked ? "action.lockedNodeDeleteHint" : "canvas.nodes.delete")}
															aria-label={t(node.locked ? "action.lockedNodeDeleteHint" : "canvas.nodes.delete")}
															onClick={() => {
																if (!node.locked) onDeleteNode(node.id);
															}}
														>
															<span className="icon-[lucide--trash-2] block size-3" aria-hidden="true" />
														</button>
													</div>
												</div>
											);
										})}
									</div>
								)}
							</div>
						) : null}

						{sidePanel === "materials" ? (
							<div className="flex flex-col gap-3">
								<div className="cc-seg-tabs cc-od-tabs-scroll" role="tablist" aria-label={t("canvas.material.categories")} onKeyDown={onCategoryKeyDown}>
									{MATERIAL_CATEGORY_TABS.map((category) => (
										<button
											key={category.id}
											type="button"
											role="tab"
											aria-selected={materialCategory === category.id}
											tabIndex={materialCategory === category.id ? 0 : -1}
											className={`cc-seg-tab${materialCategory === category.id ? " active" : ""}`}
											title={t(category.labelKey)}
											data-testid={`material-category-${category.id}`}
											aria-controls="material-square-panel"
											onClick={() => setMaterialCategory(category.id)}
										>
											<MaterialCategoryIcon category={category.id} />
											<span>{t(category.labelKey)}</span>
										</button>
									))}
								</div>

								<div className="cc-material-toolbar">
									<div className="cc-material-source-tabs">
										{(["user", "official"] as const).map((source) => (
											<button
												key={source}
												type="button"
												aria-pressed={presetSource === source}
												className={`cc-material-source-tab${presetSource === source ? " active" : ""}`}
												onClick={() => setPresetSource(source)}
											>
												{t(`canvas.material.source.${source}`)}
											</button>
										))}
									</div>
									{presetSource === "user" ? (
										<button
											type="button"
											className="cc-material-new-btn"
											onClick={() => setPresetFormOpen((value) => !value)}
										>
											<span className="icon-[lucide--plus] block size-3" aria-hidden="true" />
											<span>{t("canvas.material.add")}</span>
										</button>
									) : null}
								</div>

								{presetSource === "user" && presetFormOpen ? (
									<div className="cc-material-form">
										<div className="cc-material-form-title">{t("canvas.material.formTitle")}</div>
										<input aria-label={t("canvas.material.form.name")} placeholder={t("canvas.material.form.name")} value={presetDraft.name} onChange={(event) => setPresetDraft({ ...presetDraft, name: event.target.value })} />
										<select aria-label={t("canvas.material.categories")} value={presetDraft.category} onChange={(event) => setPresetDraft({ ...presetDraft, category: event.target.value as MaterialCategory })}>
											{MATERIAL_CATEGORY_TABS.map((category) => <option key={category.id} value={category.id}>{t(category.labelKey)}</option>)}
										</select>
										<input aria-label={t("canvas.material.form.description")} placeholder={t("canvas.material.form.description")} value={presetDraft.description} onChange={(event) => setPresetDraft({ ...presetDraft, description: event.target.value })} />
										<textarea aria-label={t("canvas.material.form.prompt")} placeholder={t("canvas.material.form.prompt")} value={presetDraft.promptSnippet} onChange={(event) => setPresetDraft({ ...presetDraft, promptSnippet: event.target.value })} />
										<div className="cc-material-form-actions">
											<button type="button" className="cc-material-source-tab" onClick={() => setPresetFormOpen(false)}>{t("subbar.action.cancel")}</button>
											<button type="button" disabled={!presetDraft.name.trim() || !presetDraft.promptSnippet.trim()} className="cc-material-new-btn" onClick={() => {
												const next: MaterialPreset = { id: `user-${Date.now()}`, category: presetDraft.category, name: presetDraft.name.trim(), description: presetDraft.description.trim(), promptSnippet: presetDraft.promptSnippet.trim(), tags: [t("canvas.material.userTag")], ...(presetDraft.category === "palette" ? { swatches: ["#0f172a", "#3b82f6", "#f59e0b", "#f8fafc"] } : {}) };
												saveUserPresets([...userPresets, next]);
												setPresetDraft({ name: "", description: "", promptSnippet: "", category: presetDraft.category });
												setPresetFormOpen(false);
											}}>{t("canvas.material.form.save")}</button>
										</div>
									</div>
								) : null}

								<p className="cc-material-card-desc" style={{ margin: 0 }}>{t("canvas.material.applyHint")}</p>

								{(() => {
									const source = presetSource === "official" ? OFFICIAL_MATERIAL_PRESETS : userPresets;
									const presets = source.filter((preset) => preset.category === materialCategory);
									if (presets.length === 0) return <div className="cc-drawer-empty">{presetSource === "official" ? t("canvas.rail.noMatch") : t("canvas.material.userEmpty")}</div>;
									return (
										<div className="cc-material-grid" id="material-square-panel" data-testid="material-grid" role="tabpanel" aria-label={t(MATERIAL_CATEGORY_TABS.find((tab) => tab.id === materialCategory)?.labelKey ?? "canvas.material.categories")}>
											{presets.map((preset) => (
												<div
													key={preset.id}
													className="cc-material-card"
													role="button"
													tabIndex={0}
													data-testid={`material-card-${preset.id}`}
													draggable
													onDragStart={(event) => {
														event.dataTransfer.setData(MATERIAL_PRESET_MIME, preset.id);
														event.dataTransfer.effectAllowed = "copy";
													}}
													onClick={() => applyMaterialPreset(preset)}
													onKeyDown={(event) => {
														if (event.key === "Enter" || event.key === " ") {
															event.preventDefault();
															applyMaterialPreset(preset);
														}
													}}
												>
													<div className="cc-material-card-visual">
														<MaterialVisualPreview preset={preset} category={materialCategory} />
														{presetSource === "user" ? (
															<div className="cc-material-card-actions">
																<button
																	type="button"
																	className="cc-rail-icon-btn"
																	aria-label={t("canvas.material.remove")}
																	title={t("canvas.material.remove")}
																	onClick={(event) => { event.stopPropagation(); saveUserPresets(userPresets.filter((item) => item.id !== preset.id)); }}
																>
																	<span className="icon-[lucide--trash-2] block size-3.5" aria-hidden="true" />
																</button>
															</div>
														) : null}
													</div>
													<div className="cc-material-card-body">
														<span className="cc-material-card-title" title={presetText(preset).name}>{presetText(preset).name}</span>
														<span className="cc-material-card-desc">{presetText(preset).description}</span>
														<div className="cc-material-card-tags">
															{presetText(preset).tags.slice(0, 2).map((tag) => <span key={tag} className="cc-badge cc-drawer-badge-sm">{tag}</span>)}
														</div>
													</div>
												</div>
											))}
										</div>
									);
								})()}

								<button type="button" className="cc-material-open-templates" onClick={() => onOpenStudioPage?.("templates")}>
									<span className="icon-[lucide--layout-template] block size-3.5" aria-hidden="true" />
									<span>{t("canvas.material.openTemplates")}</span>
								</button>
							</div>
						) : null}

						{sidePanel === "assets" ? (
							<div className="cc-drawer-stack">
								<div className="cc-chip-rail cc-asset-tabs">
									{(["local", "generated", "team", "upload"] as const).map((tab) => (
										<button
											key={tab}
											type="button"
											className={`cc-chip${assetTab === tab ? " active" : ""}`}
											aria-pressed={assetTab === tab}
											data-testid={`asset-tab-${tab}`}
											onClick={() => {
												setAssetTab(tab);
												if (tab === "upload" && onUploadAssets && !assetUploading) {
													assetInputRef.current?.click();
												}
											}}
										>
											{t(`canvas.assets.tab.${tab}`)}
										</button>
									))}
								</div>
								<input
									ref={assetInputRef}
									type="file"
									multiple
									accept="image/*,video/*,audio/*"
									className="hidden"
									data-testid="canvas-asset-upload-input"
									onChange={(event) => {
										void handleUploadAssets(event.target.files);
										event.target.value = "";
									}}
								/>
								<div className="cc-search-wrap">
									<span className="icon-[lucide--search] block size-3.5 shrink-0 text-[var(--cc-text-3)]" aria-hidden="true" />
									<input
										placeholder={t("canvas.rail.searchAssets")}
										value={assetQuery}
										onChange={(event) => setAssetQuery(event.target.value)}
									/>
								</div>
								<div className="cc-chip-rail" role="group" aria-label={t("canvas.rail.filterAssets")}>
									{(["all", "image", "video", "audio"] as const).map((kind) => (
										<button
											key={kind}
											type="button"
											aria-pressed={assetKindFilter === kind}
											className={`cc-chip${assetKindFilter === kind ? " active" : ""}`}
											onClick={() => setAssetKindFilter(kind)}
										>
											<span
												className={`${kind === "all" ? "icon-[lucide--layout-grid]" : kind === "image" ? "icon-[lucide--image]" : kind === "video" ? "icon-[lucide--film]" : "icon-[lucide--music]"} block size-3`}
												aria-hidden="true"
											/>
											<span>{kind === "all" ? t("canvas.rail.filterAll") : t(`studio.assets.filter.${kind}`)}</span>
										</button>
									))}
								</div>
								{selectedAssetIds.length > 0 ? (
									<div className="cc-asset-selection-bar">
										<span>{t("canvas.assets.selected", { count: selectedAssetIds.length })}</span>
										<button type="button" onClick={() => setSelectedAssetIds([])}>
											{t("canvas.assets.clear")}
										</button>
										<button type="button" className="is-primary" disabled={!onAddAssetToCanvas} onClick={() => addAssetsToCanvas(selectedAssetIds)}>
											{t("canvas.assets.addToCanvas")}
										</button>
									</div>
								) : null}
								{visibleAssets.length === 0 && !assetUploading ? (
									<div className="cc-muted cc-drawer-empty cc-asset-empty">
										<span className="icon-[lucide--images] block size-6 text-[var(--cc-text-3)]" aria-hidden="true" />
										<div className="cc-asset-empty-title">
											{assetQuery.trim() || assetKindFilter !== "all"
												? t("canvas.assets.emptyMatch")
												: assetTab === "generated"
													? t("canvas.assets.emptyGenerated")
													: t("canvas.assets.emptyLocal")}
										</div>
										<div className="cc-asset-empty-desc">
											{assetTab === "generated" ? t("canvas.assets.emptyGeneratedDesc") : t("canvas.assets.emptyLocalDesc")}
										</div>
										{(assetTab === "local" || assetTab === "upload") && !assetQuery.trim() && onUploadAssets ? (
											<div className="cc-asset-empty-actions">
												<button
													type="button"
													className="cc-material-new-btn"
													disabled={assetUploading}
													onClick={() => assetInputRef.current?.click()}
												>
													<span className="icon-[lucide--upload] block size-3.5" aria-hidden="true" />
													<span>{t("canvas.assets.uploadLocal")}</span>
												</button>
											</div>
										) : null}
									</div>
								) : (
									<div className="cc-asset-grid-2">
										{assetUploading ? (
											<div className="cc-asset-skeleton" aria-label={t("canvas.assets.uploading")}>
												<div className="cc-asset-skeleton-thumb">
													<span className="icon-[lucide--loader-circle] block size-5 animate-spin" aria-hidden="true" />
												</div>
												<div className="cc-asset-skeleton-label">{t("canvas.assets.importingLocal")}</div>
											</div>
										) : null}
										{visibleAssets.map((asset) => {
											const selected = selectedAssetIds.includes(asset.id);
											const previewable = (asset.kind === "image" || asset.kind === "video") && Boolean(asset.previewUrl);
										const kindLabel = t(`studio.assets.filter.${asset.kind}`);
										const startDrag = (event: ReactDragEvent<HTMLElement>) => {
											event.dataTransfer.setData(CONTENT_ASSET_DRAG_MIME, asset.id);
											event.dataTransfer.effectAllowed = "copy";
										};
										return (
											<div
												key={asset.id}
												className={`cc-asset-tile${selected ? " active" : ""}`}
												draggable={!previewable}
												data-testid={`canvas-asset-${asset.id}`}
												title={asset.name}
												onDragStart={previewable ? undefined : startDrag}
											>
												{previewable ? (
													<button
														type="button"
														className="cc-asset-tile-preview"
														draggable
														onDragStart={startDrag}
														title={t("canvas.assets.preview")}
															aria-label={`${t("canvas.assets.preview")} · ${asset.name}`}
															onClick={() => {
																if (!asset.previewUrl) return;
																setAssetLightbox({
																	url: asset.previewUrl,
																	kind: asset.kind === "video" ? "video" : "image",
																	title: asset.name,
																});
															}}
														/>
													) : null}
													<div className="cc-asset-thumb">
														<AssetThumb asset={asset} />
														<span className="cc-badge cc-drawer-badge-abs">
															<span
																className={`${asset.kind === "video" ? "icon-[lucide--film]" : asset.kind === "audio" ? "icon-[lucide--music]" : "icon-[lucide--image]"} block size-2.5`}
																aria-hidden="true"
															/>
															{kindLabel}
														</span>
														<label className="cc-asset-select" title={t("canvas.assets.select")} onClick={(event) => event.stopPropagation()}>
															<input
																type="checkbox"
																checked={selected}
																aria-label={`${t("canvas.assets.select")} · ${asset.name}`}
																onChange={(event) =>
																	setSelectedAssetIds((current) =>
																		event.target.checked
																			? current.includes(asset.id)
																				? current
																				: [...current, asset.id]
																			: current.filter((id) => id !== asset.id),
																	)
																}
															/>
														</label>
													</div>
													<div className="cc-asset-footer">
														<span className="cc-asset-name" title={asset.name}>{asset.name}</span>
														<button
															type="button"
															className="cc-asset-add cc-rail-icon-btn"
															title={t("canvas.assets.addToCanvas")}
															aria-label={`${t("canvas.assets.addToCanvas")} · ${asset.name}`}
															disabled={!onAddAssetToCanvas}
															onClick={() => addAssetsToCanvas([asset.id])}
														>
															<span className="icon-[lucide--plus] block size-3.5" aria-hidden="true" />
														</button>
													</div>
												</div>
											);
										})}
									</div>
								)}
							</div>
						) : null}

						{sidePanel === "add" ? (
							<div className="cc-drawer-stack">
								<NodeDefinitionGrid
									definitions={CONTENT_NODE_DEFINITIONS}
									compact
									onSelect={(kind) => {
										onAddNode(kind);
										closePanel();
									}}
								/>
							</div>
						) : null}

						{sidePanel === "all" ? (
							<div className="cc-drawer-stack">
								<div className="cc-search-wrap">
									<span className="icon-[lucide--search] block size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
									<input
										type="text"
										value={toolQuery}
										onChange={(event) => setToolQuery(event.target.value)}
										placeholder={t("canvas.tools.searchPlaceholder")}
										aria-label={t("canvas.tools.searchPlaceholder")}
									/>
								</div>
								{visibleToolSections.length === 0 ? (
									<div className="cc-muted cc-drawer-empty">{t("canvas.tools.empty")}</div>
								) : (
									visibleToolSections.map((section) => (
										<section key={section.id} className="flex flex-col gap-1">
											<h4 className="m-0 mb-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/90">
												{t(section.titleKey)}
											</h4>
											<div className="cc-menu-node-list">
												{section.items.map((tool) => (
													<button
														key={tool.id}
														type="button"
														className="cc-menu-node-item"
														data-testid={`all-tool-${tool.id}`}
														onClick={() => {
															if (tool.id === "template-library") onOpenStudioPage?.("templates");
															else onRunAllTool?.(tool.id);
															closePanel();
														}}
													>
														<span className="cc-menu-node-icon">
															<span className={`${tool.icon} block size-4`} aria-hidden="true" />
														</span>
														<span className="flex min-w-0 flex-1 flex-col gap-0.5">
															<span className="cc-menu-node-label">{t(tool.titleKey)}</span>
															<span className="text-[10px] leading-relaxed text-muted-foreground">
																{t(tool.descriptionKey)}
															</span>
														</span>
														<span className="icon-[lucide--chevron-right] block size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
													</button>
												))}
											</div>
										</section>
									))
								)}
							</div>
						) : null}
				</FloatingDrawerShell>
			) : null}

			{nodeCount === 0 && !storyboardActive ? (
				<EmptyCanvasStarter
					offsetLeft={canvasOffsetLeft}
					onContextMenu={onOpenCanvasMenuAt}
					onAdd={onAddNode}
					onOpenAssets={() => {
						setAssetTab("local");
						setSidePanel("assets");
					}}
				/>
			) : null}
			{!storyboardActive && canvasMenu ? (
				<CanvasCreateMenu
					left={canvasMenu.left}
					top={canvasMenu.top}
					onSelect={(kind, nameOverride) => {
						if (nameOverride && onAddNamedNode) onAddNamedNode(kind, nameOverride, canvasMenu.position);
						else onAddNode(kind, canvasMenu.position);
						onCloseCanvasMenu();
					}}
				/>
			) : null}
			{!storyboardActive && pendingMenu ? (
				<ConnectionCreateMenu
					left={pendingMenu.left}
					top={pendingMenu.top}
					kinds={pendingMenu.kinds}
					onSelect={onCreateConnectedNode}
					onOpenTool={onOpenWorkspaceTool}
					onClose={onClosePendingMenu}
				/>
			) : null}
			{!storyboardActive && contextMenu?.type === "node" ? (
				<NodeCanvasContextMenu
					left={contextMenu.left}
					top={contextMenu.top}
					onClose={onCloseContextMenu}
					locked={contextNodeLocked}
					onDuplicate={() => {
						onDuplicateNode(contextMenu.nodeId);
						onCloseContextMenu();
					}}
					onBranchNode={
						onBranchNode
							? () => {
									onBranchNode(contextMenu.nodeId);
									onCloseContextMenu();
								}
							: undefined
					}
					onToggleLock={() => {
						onToggleNodeLock(contextMenu.nodeId);
						onCloseContextMenu();
					}}
					onDelete={() => {
						if (!contextNodeLocked) onDeleteNode(contextMenu.nodeId);
						onCloseContextMenu();
					}}
				/>
			) : null}
			{!storyboardActive && contextMenu?.type === "edge" ? (
				<EdgeCanvasContextMenu
					left={contextMenu.left}
					top={contextMenu.top}
					onClose={onCloseContextMenu}
					onDelete={() => {
						onDeleteEdge(contextMenu.edgeId);
						onCloseContextMenu();
					}}
				/>
			) : null}
			{infoDialog === "shortcuts" ? <ShortcutsDialog bindings={keybindings} onClose={() => setInfoDialog(null)} /> : null}
			{infoDialog === "help" ? <HelpDialog onClose={() => setInfoDialog(null)} /> : null}
			{assetLightbox ? (
				<MediaLightbox
					url={assetLightbox.url}
					kind={assetLightbox.kind}
					title={assetLightbox.title}
					onClose={() => setAssetLightbox(null)}
				/>
			) : null}
		</>
	);
}
