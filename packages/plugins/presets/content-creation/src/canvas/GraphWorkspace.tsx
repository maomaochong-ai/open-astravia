import {
	Background,
	BackgroundVariant,
	MiniMap,
	type Connection,
	type Edge,
	type FinalConnectionState,
	type NodeTypes,
	type ReactFlowProps,
	ReactFlow,
	type ReactFlowInstance,
	SelectionMode,
} from "@xyflow/react";
import {
	type PluginShortcutBinding,
	type PluginRegisterShortcutScope,
	usePluginShortcutScope,
	useTranslation,
} from "@astravia-org/plugin-sdk";
import { type DragEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { findContentFlowAlignmentGuides } from "./alignment-guides";
import { listCompatibleNodeKinds, resolveContentConnection } from "../node/connections";
import type { ContentProjectCommand } from "../project/commands";
import type { ContentHistoryMetadata, ContentProjectHistoryView } from "../project/history";
import type { ContentCanvasState } from "../project/repository";
import { createDefaultContentNodeData } from "../node/definitions";
import { getContentNodeEmptySize, getContentNodeSize, isContentNodeEmpty } from "../node/geometry";
import {
	alignContentNodes,
	type ContentNodeAlignment,
	type ContentNodeLayout,
	layoutContentNodes,
} from "../node/layout";
import type { ContentNode, ContentNodeKind, ContentProjectDocument } from "../project/types";
import type { ContentStoryEntity } from "../agent/entity-extraction";
import type {
	ContentModelDescriptor,
	ImportedContentAsset,
	ImportedContentReference,
} from "../generation/types";
import type { ContentImageEditRequest } from "../image-edit/image-edit-document";
import { AlignmentGuidesLayer, type AlignmentGuidesLayerHandle } from "./AlignmentGuidesLayer";
import { clampCanvasOverlayPosition } from "./overlay-position";
import { shouldOpenConnectionCreateMenu } from "./connection-drop-menu";
import { ContentCanvasSelectionProvider } from "./ContentCanvasSelectionContext";
import { ContentCanvasConnectingProvider, type ContentCanvasConnectOrigin } from "./ContentCanvasConnectingContext";
import { ContentNodeCard, type ContentFlowNode } from "../node/ContentNodeCard";
import { createContentProjectSyncKey } from "./flow-sync-key";
import {
	type CanvasContextMenuState,
	type CanvasCreateMenuState,
	GraphOverlayLayer,
	type PendingConnectionMenu,
	type SidePanelLayout,
} from "./GraphOverlayLayer";
import { CONTENT_ASSET_DRAG_MIME } from "./asset-drag";
import {
	type ContentNodeActions,
	getConnectionPointerPosition,
	getNextClipStart,
	resolveContentFlowConnection,
	toContentFlowEdges,
	toContentFlowNodes,
} from "./graph-flow-adapters";
import { CONTENT_FLOW_SOURCE_HANDLE_ID } from "./flow-handles";
import {
	applySelectedNodeIdsToFlowEdges,
	applySelectedNodeIdsToFlowNodes,
	reconcileSelectedNodeIds,
} from "./selection-state";
import { SelectionToolbar } from "./SelectionToolbar";
import { DEFAULT_CANVAS_TOOL, getCanvasInteraction } from "./canvas-tools";
import { collectDroppedMediaFiles, dataTransferHasFiles, importDroppedMediaFiles } from "../node/dropped-media";
import { MATERIAL_PRESET_MIME, findMaterialPreset, getMaterialPresetText } from "./material-presets";
import { resolveNodeExecutionPrompt } from "../node/prompt-sources";
import { resolveScriptSourceText } from "../node/script-generation";
import { CanvasDock, type CanvasInputMode } from "./CanvasDock";
import { BranchCompareDialog } from "./BranchCompareDialog";
import { StoryboardView } from "./StoryboardView";
import { CanvasSubBar } from "./CanvasSubBar";
import type { ContentWorkspaceSaveState } from "../project/workspace";
import { NodeParamDock } from "./NodeParamDock";
import { computeFlowDockAnchor } from "./dock-anchor";
import { getDirectorBranches } from "./director-branches";
import { ContentSemanticEdge, type ContentSemanticEdgeData } from "./SemanticEdge";
import { ContentFlowingConnectionLine } from "./FlowingConnectionLine";
import { getContentNodePortChannel } from "../node/ContentNodeHandle";
import { parseDefaultKindNodeName } from "../project/node-semantics";
import {
	DEFAULT_CONTENT_CANVAS_KEYBINDINGS,
	type ContentCanvasKeybindings,
} from "./canvas-keybindings";
import {
	DEFAULT_CONTENT_CANVAS_VIEWPORT,
	type ContentCanvasViewportConfig,
} from "./canvas-viewport";

const nodeTypes: NodeTypes = { contentNode: ContentNodeCard };
const CANVAS_BACKGROUND = (
	<Background variant={BackgroundVariant.Dots} gap={20} size={1} color="var(--otv-dot-color)" />
);
const CREATE_MENU_SIZE = { width: 320, height: 420 };
const CONNECTION_MENU_SIZE = { width: 320, height: 340 };
const CONTEXT_MENU_SIZE = { width: 228, height: 132 };
const DEFAULT_EDGE_OPTIONS = { interactionWidth: 28 };
const EDGE_TYPES = { semantic: ContentSemanticEdge };
const PRO_OPTIONS = { hideAttribution: true };

interface GraphWorkspaceProps {
	project: ContentProjectDocument;
	assetPreviewUrls: ReadonlyMap<string, string>;
	models: readonly ContentModelDescriptor[];
	/** Project story entities shown on the director node (upstream `project.entities`). */
	entities?: readonly ContentStoryEntity[];
	onDispatch: (commands: readonly ContentProjectCommand[], history?: ContentHistoryMetadata) => Promise<void>;
	history?: ContentProjectHistoryView;
	onUndo?: () => Promise<void>;
	onRedo?: () => Promise<void>;
	onRunNode: (nodeId: string) => Promise<void>;
	onRunImageEdit?: (nodeId: string, edit: ContentImageEditRequest) => Promise<void>;
	onImportAssets: (
		nodeId: string,
		files: readonly ImportedContentAsset[],
		history?: ContentHistoryMetadata,
	) => Promise<void>;
	onImportReferences: (nodeId: string, files: readonly ImportedContentReference[], slotId?: string) => Promise<void>;
	onSelectedNodeIdsChange: (nodeIds: readonly string[]) => void;
	onOpenSettings: () => void;
	onOpenWorkspaceTool?: (tool: "timeline" | "interactive" | "remake") => void;
	onOpenStudioPage?: (page: "remake" | "interactive" | "projects" | "assets" | "templates" | "skills") => void;
	onUploadAssets?: (files: readonly File[]) => Promise<void>;
	onOpenInteractiveLast?: () => void;
	onOpenNodeWorkbench?: (
		target: "editor" | "director3d" | "remake",
		nodeId?: string,
		options?: { initialTab?: "scene" | "actors" | "cameras" | "props" | "light" | "snapshots" },
	) => void;
	onStage3DAction?: (nodeId: string, action: "syncCameras" | "modelingCode") => void;
	onStage3DAIBuild?: (nodeId: string, prompt: string) => Promise<void> | void;
	onEditorAction?: (
		nodeId: string,
		action: "open" | "quickCompose" | "mixCut" | "subtitleMode" | "batchDrama",
	) => void;
	onDirectorAction?: (
		nodeId: string,
		action: "breakdown" | "characters",
		prompt: string,
		options: { aspectRatio?: string; quality?: string; autoBuild?: boolean; modelKey?: string },
	) => Promise<void>;
	onScriptAction?: (
		nodeId: string,
		action: "generate" | "characters",
		prompt: string,
		options?: { modelKey?: string },
	) => Promise<void>;
	onSpawnAudioToVideo?: (nodeId: string) => Promise<void>;
	onRunAll?: () => void;
	onRunNodeIds?: (nodeIds: readonly string[]) => void;
	onSaveTemplate?: (name: string) => void;
	onRenderStoryboard?: (options?: { withSubtitles?: boolean }) => Promise<void>;
	registerShortcutScope?: PluginRegisterShortcutScope | null;
	keybindings?: Readonly<ContentCanvasKeybindings>;
	viewportConfig?: Readonly<ContentCanvasViewportConfig>;
	/** False while a workbench / studio overlay covers the canvas; becoming true refits the viewport. */
	canvasActive?: boolean;
	onViewModeChange?: (mode: "canvas" | "storyboard") => void;
	/** External request to switch the canvas/storyboard view; `seq` increments per request. */
	viewModeRequest?: { mode: "canvas" | "storyboard"; seq: number };
	canvasState?: ContentCanvasState;
	onSwitchCanvas?: (canvasId: string) => void;
	onCreateCanvas?: (name: string) => void;
	onRenameCanvas?: (canvasId: string, name: string) => void;
	onDeleteCanvas?: (canvasId: string) => void | Promise<void>;
	saveState?: ContentWorkspaceSaveState;
	onRetrySave?: () => void | Promise<void>;
	onCancelJob?: (jobId: string) => void | Promise<void>;
}

const DEFAULT_SINGLE_CANVAS_STATE: ContentCanvasState = {
	activeCanvasId: "default",
	canvases: [{ id: "default", name: "" }],
};
const NOOP_CANVAS_CALLBACK = () => undefined;

export function GraphWorkspace({
	project,
	assetPreviewUrls,
	models,
	entities = [],
	onDispatch,
	history = { canUndo: false, canRedo: false },
	onUndo = async () => undefined,
	onRedo = async () => undefined,
	onRunNode,
	onRunImageEdit = async () => undefined,
	onImportAssets,
	onImportReferences,
	onSelectedNodeIdsChange,
	onOpenSettings,
	onOpenWorkspaceTool,
	onOpenStudioPage,
	onUploadAssets,
	onOpenInteractiveLast,
	onOpenNodeWorkbench,
	onStage3DAction,
	onStage3DAIBuild,
	onEditorAction,
	onDirectorAction,
	onScriptAction,
	onSpawnAudioToVideo,
	onRunAll,
	onRunNodeIds,
	onSaveTemplate,
	onRenderStoryboard,
	registerShortcutScope = null,
	keybindings = DEFAULT_CONTENT_CANVAS_KEYBINDINGS,
	viewportConfig = DEFAULT_CONTENT_CANVAS_VIEWPORT,
	canvasActive = true,
	onViewModeChange,
	viewModeRequest,
	canvasState = DEFAULT_SINGLE_CANVAS_STATE,
	onSwitchCanvas = NOOP_CANVAS_CALLBACK,
	onCreateCanvas = NOOP_CANVAS_CALLBACK,
	onRenameCanvas = NOOP_CANVAS_CALLBACK,
	onDeleteCanvas = NOOP_CANVAS_CALLBACK,
	saveState,
	onRetrySave,
	onCancelJob,
}: GraphWorkspaceProps) {
	const { t, locale } = useTranslation();
	const latestProjectRef = useRef(project);
	latestProjectRef.current = project;
	const flowContainerRef = useRef<HTMLDivElement>(null);
	const flowInstanceRef = useRef<ReactFlowInstance<ContentFlowNode, Edge> | null>(null);
	const alignmentGuidesLayerRef = useRef<AlignmentGuidesLayerHandle>(null);
	/**
	 * React Flow fires `onPaneClick` on the same mouseup that ends a connection drag.
	 * Without this guard, `closeMenus()` immediately wipes the create-connected-node menu
	 * opened by `onConnectEnd`.
	 */
	const suppressNextPaneClickRef = useRef(false);
	const canvasDropDepthRef = useRef(0);
	const [canvasTool, setCanvasTool] = useState(DEFAULT_CANVAS_TOOL);
	const [canvasZoom, setCanvasZoom] = useState(viewportConfig.defaultZoom);
	const stageRef = useRef<HTMLDivElement>(null);
	const [flowViewport, setFlowViewport] = useState({ x: 0, y: 0, zoom: viewportConfig.defaultZoom });
	const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
	const [draggingNodePosition, setDraggingNodePosition] = useState<{ nodeId: string; x: number; y: number } | null>(
		null,
	);
	const singleSelectedFlowNodeRef = useRef<ContentFlowNode | undefined>(undefined);
	const pendingViewportRef = useRef<{ x: number; y: number; zoom: number } | null>(null);
	const viewportFrameRef = useRef<number | null>(null);
	const pendingDragPositionRef = useRef<{ nodeId: string; x: number; y: number } | null>(null);
	const scheduleViewportUpdate = useCallback((viewport: { x: number; y: number; zoom: number }) => {
		pendingViewportRef.current = viewport;
		if (viewportFrameRef.current !== null) return;
		viewportFrameRef.current = window.requestAnimationFrame(() => {
			viewportFrameRef.current = null;
			const next = pendingViewportRef.current;
			pendingViewportRef.current = null;
			if (!next) return;
			// The dock anchor is the only viewport consumer; without a single selected node there is
			// nothing to reposition, so pan frames stay out of React state.
			if (singleSelectedFlowNodeRef.current) {
				setFlowViewport((previous) =>
					previous.x === next.x && previous.y === next.y && previous.zoom === next.zoom ? previous : next,
				);
			}
			const percent = Math.round(next.zoom * 100);
			if (percent !== lastReportedZoomPercentRef.current) {
				lastReportedZoomPercentRef.current = percent;
				setCanvasZoom(next.zoom);
			}
		});
	}, []);
	useEffect(
		() => () => {
			if (viewportFrameRef.current !== null) window.cancelAnimationFrame(viewportFrameRef.current);
		},
		[],
	);
	const lastReportedZoomPercentRef = useRef(Math.round(viewportConfig.defaultZoom * 100));
	const storyboardAssetKinds = useMemo(
		() => new Map(project.assets.map((asset) => [asset.id, asset.kind])),
		[project.assets],
	);
	const [viewMode, setViewModeState] = useState<"canvas" | "storyboard">("canvas");
	const setViewMode = useCallback(
		(mode: "canvas" | "storyboard") => {
			setViewModeState(mode);
			onViewModeChange?.(mode);
		},
		[onViewModeChange],
	);
	const viewModeRequestSeq = viewModeRequest?.seq;
	const viewModeRequestMode = viewModeRequest?.mode;
	useEffect(() => {
		if (viewModeRequestSeq === undefined || !viewModeRequestMode) return;
		setViewMode(viewModeRequestMode);
		// Only react to a new external request (seq), not to callback identity changes.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [viewModeRequestSeq]);
	const [minimapVisible, setMinimapVisible] = useState(() => {
		try {
			return localStorage.getItem("astravia.content.minimapVisible") !== "false";
		} catch {
			return true;
		}
	});
	const [canvasInputMode, setCanvasInputModeState] = useState<CanvasInputMode>(() => {
		try {
			const stored = localStorage.getItem("astravia.content.inputMode");
			return stored === "trackpad" || stored === "mouse" ? stored : "auto";
		} catch {
			return "auto";
		}
	});
	const setCanvasInputMode = useCallback((mode: CanvasInputMode) => {
		setCanvasInputModeState(mode);
		try {
			localStorage.setItem("astravia.content.inputMode", mode);
		} catch {
			// Storage is optional; the mode still applies for this session.
		}
	}, []);
	const [sidePanelLayout, setSidePanelLayout] = useState<SidePanelLayout>({
		open: false,
		pinned: false,
		expanded: false,
	});
	const nodeClipboardRef = useRef<ContentNode[]>([]);
	const [canvasDropActive, setCanvasDropActive] = useState(false);
	const [importingCanvasDrop, setImportingCanvasDrop] = useState(false);
	const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
	const [promptFocus, setPromptFocus] = useState<{ nodeId: string; count: number }>({ nodeId: "", count: 0 });
	const [connecting, setConnecting] = useState(false);
	const [connectOrigin, setConnectOrigin] = useState<ContentCanvasConnectOrigin | null>(null);
	const selectedNodeIdsRef = useRef<readonly string[]>([]);
	const boxSelectionActiveRef = useRef(false);
	const [pendingMenu, setPendingMenu] = useState<PendingConnectionMenu | null>(null);
	const [canvasMenu, setCanvasMenu] = useState<CanvasCreateMenuState | null>(null);
	const [contextMenu, setContextMenu] = useState<CanvasContextMenuState | null>(null);
	const [branchCompareOpen, setBranchCompareOpen] = useState(false);
	const activeSelectedNodeIds = useMemo(
		() => selectedNodeIds.filter((nodeId) => project.graph.nodes.some((node) => node.id === nodeId)),
		[project.graph.nodes, selectedNodeIds],
	);
	selectedNodeIdsRef.current = selectedNodeIds;
	const selectedNodeIdSet = useMemo(() => new Set(activeSelectedNodeIds), [activeSelectedNodeIds]);
	useEffect(() => {
		onSelectedNodeIdsChange(activeSelectedNodeIds);
	}, [activeSelectedNodeIds, onSelectedNodeIdsChange]);
	const [spacePressed, setSpacePressed] = useState(false);
	useEffect(() => {
		const INTERACTIVE_SPACE_SELECTOR =
			"input, textarea, select, [contenteditable='true'], button, a[href], summary, [role='button'], [role='menuitem'], [role='tab'], [role='checkbox'], [role='switch']";
		const isInteractiveTarget = (target: EventTarget | null) =>
			target instanceof HTMLElement && target.closest(INTERACTIVE_SPACE_SELECTOR) !== null;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.code !== "Space" || event.repeat || event.defaultPrevented) return;
			// The workspace stays mounted behind other activity tabs; ignore Space while the canvas is hidden.
			const surface = flowContainerRef.current;
			if (!surface || surface.getClientRects().length === 0) return;
			if (isInteractiveTarget(event.target)) return;
			event.preventDefault();
			setSpacePressed(true);
		};
		const onKeyUp = (event: KeyboardEvent) => {
			if (event.code === "Space") setSpacePressed(false);
		};
		const onBlur = () => setSpacePressed(false);
		window.addEventListener("keydown", onKeyDown);
		window.addEventListener("keyup", onKeyUp);
		window.addEventListener("blur", onBlur);
		return () => {
			window.removeEventListener("keydown", onKeyDown);
			window.removeEventListener("keyup", onKeyUp);
			window.removeEventListener("blur", onBlur);
		};
	}, []);
	const canvasInteraction = getCanvasInteraction(canvasTool, spacePressed);
	const projectSyncKey = `${createContentProjectSyncKey(
		{
			projectId: project.projectId,
			revision: project.revision,
			updatedAt: project.updatedAt,
			nodeCount: project.graph.nodes.length,
			edgeCount: project.graph.edges.length,
		},
		models,
	)}\u0000${[...assetPreviewUrls].map(([assetId, url]) => `${assetId}:${url}`).join("\u0001")}`;

	const closeMenus = useCallback(() => {
		setPendingMenu(null);
		setCanvasMenu(null);
		setContextMenu(null);
	}, []);
	const commitNodeSelection = useCallback((requestedNodeIds: readonly string[], synchronizeFlowNodes: boolean) => {
		const nextNodeIds = [...new Set(requestedNodeIds)];
		const nextNodeIdSet = new Set(nextNodeIds);
		selectedNodeIdsRef.current = nextNodeIds;
		setSelectedNodeIds((current) => reconcileSelectedNodeIds(current, nextNodeIds));

		const instance = flowInstanceRef.current;
		if (!instance) return;
		if (synchronizeFlowNodes) {
			instance.setNodes((nodes) => applySelectedNodeIdsToFlowNodes(nodes, nextNodeIdSet));
		}
		instance.setEdges((edges) => applySelectedNodeIdsToFlowEdges(edges, nextNodeIdSet));
	}, []);
	const applyNodeSelection = useCallback(
		(requestedNodeIds: readonly string[]) => commitNodeSelection(requestedNodeIds, true),
		[commitNodeSelection],
	);
	const onSelectionStart = useCallback<
		NonNullable<ReactFlowProps<ContentFlowNode, Edge>["onSelectionStart"]>
	>(() => {
		boxSelectionActiveRef.current = true;
		flowContainerRef.current?.classList.add("is-box-selecting");
	}, []);
	const onSelectionChange = useCallback<
		NonNullable<ReactFlowProps<ContentFlowNode, Edge>["onSelectionChange"]>
	>(
		({ nodes: selectedNodes }) => {
			if (boxSelectionActiveRef.current) return;
			commitNodeSelection(
				selectedNodes.map((node) => node.id),
				false,
			);
		},
		[commitNodeSelection],
	);
	const finishBoxSelection = useCallback(() => {
		flowContainerRef.current?.classList.remove("is-box-selecting");
		if (!boxSelectionActiveRef.current) return;
		boxSelectionActiveRef.current = false;
		const selectedNodeIds = (flowInstanceRef.current?.getNodes() ?? [])
			.filter((node) => node.selected)
			.map((node) => node.id);
		commitNodeSelection(selectedNodeIds, false);
	}, [commitNodeSelection]);
	const onSelectionEnd = useCallback<
		NonNullable<ReactFlowProps<ContentFlowNode, Edge>["onSelectionEnd"]>
	>(() => finishBoxSelection(), [finishBoxSelection]);

	useEffect(
		() => () => {
			flowContainerRef.current?.classList.remove("is-box-selecting");
		},
		[],
	);

	const actions = useMemo<ContentNodeActions>(
		() => ({
			onDelete: (nodeId) => {
				if (project.graph.nodes.find((node) => node.id === nodeId)?.locked) return;
				applyNodeSelection(selectedNodeIdsRef.current.filter((id) => id !== nodeId));
				void onDispatch([{ type: "node.delete", nodeId }]);
			},
			onDuplicate: (nodeId) => void onDispatch([{ type: "node.duplicate", nodeId }]),
			onBranchNode: async (nodeId) => {
				const id = crypto.randomUUID();
				await onDispatch([{ type: "node.branch", nodeId, id }]);
				applyNodeSelection([id]);
			},
			onPortClick: (nodeId, side, point) => {
				const node = project.graph.nodes.find((candidate) => candidate.id === nodeId);
				const instance = flowInstanceRef.current;
				if (!node || !instance) return;
				const direction = side === "left" ? "target" : "source";
				const kinds = listCompatibleNodeKinds(project, node, direction);
				if (kinds.length === 0) return;
				const bounds = flowContainerRef.current?.getBoundingClientRect();
				if (!bounds) return;
				const menuPosition = clampCanvasOverlayPosition(
					{ left: point.x - bounds.left + 8, top: point.y - bounds.top + 8 },
					CONNECTION_MENU_SIZE,
					{ width: bounds.width, height: bounds.height },
				);
				if (!menuPosition) return;
				suppressNextPaneClickRef.current = true;
				setCanvasMenu(null);
				setContextMenu(null);
				setPendingMenu({
					...menuPosition,
					position: instance.screenToFlowPosition(point),
					nodeId,
					direction,
					kinds,
				});
			},
			onToggleLock: (nodeId) => {
				const node = project.graph.nodes.find((candidate) => candidate.id === nodeId);
				if (node) void onDispatch([{ type: "node.lock", nodeId, locked: !node.locked }]);
			},
			onRename: async (nodeId, name) => {
				await onDispatch([{ type: "node.rename", nodeId, name }]);
			},
			onUpdate: async (nodeId, data) => {
				const node = project.graph.nodes.find((candidate) => candidate.id === nodeId);
				const commands: ContentProjectCommand[] = [{ type: "node.update", nodeId, data }];
				if (
					node &&
					!node.locked &&
					!node.manualSize &&
					(node.kind === "image-generator" || node.kind === "video-generator" || node.kind === "editor") &&
					data.aspectRatio !== node.data.aspectRatio
				) {
					const isEmpty = isContentNodeEmpty(node.kind, data);
					const currentFallback = isEmpty
						? getContentNodeEmptySize(node.kind, node.data.aspectRatio)
						: getContentNodeSize(node.kind, node.data.aspectRatio);
					const current = {
						width: node.width ?? currentFallback.width,
						height: node.height ?? currentFallback.height,
					};
					const next = isEmpty
						? getContentNodeEmptySize(node.kind, data.aspectRatio)
						: getContentNodeSize(node.kind, data.aspectRatio);
					if (next.width !== current.width || next.height !== current.height) {
						commands.push({
							type: "node.resize",
							nodeId,
							...next,
							automatic: true,
							position: {
								x: node.position.x + (current.width - next.width) / 2,
								y: node.position.y + (current.height - next.height) / 2,
							},
						});
					}
				}
				await onDispatch(commands);
			},
			onResize: (nodeId, position, width, height) => {
				// A pending resizer/rAF callback can outlive a deleted node; never dispatch for a node
				// that is no longer part of the latest project.
				if (!latestProjectRef.current.graph.nodes.some((candidate) => candidate.id === nodeId)) return;
				void onDispatch([{ type: "node.resize", nodeId, position, width, height }]);
			},
			onAutoResize: (nodeId, width, height) => {
				const node = latestProjectRef.current.graph.nodes.find((candidate) => candidate.id === nodeId);
				if (!node || node.manualSize) return;
				if (node.width === width && node.height === height) return;
				void onDispatch([
					{ type: "node.resize", nodeId, position: node.position, width, height, automatic: true },
				]);
			},
			onRunNode,
			onRunImageEdit,
			onImportAssets,
			onImportReferences,
			onSetKeyframeSource: (nodeId, slotId, assetId, sourceNodeId) =>
				onDispatch([
					{
						type: "node.set-keyframe-source",
						targetNodeId: nodeId,
						slotId,
						assetId,
						...(sourceNodeId ? { sourceNodeId } : {}),
					},
				]),
			onClearKeyframeSource: (nodeId, slotId) =>
				onDispatch([{ type: "node.clear-keyframe-source", targetNodeId: nodeId, slotId }]),
			onOpenNodeWorkbench,
			onRequestPromptFocus: (nodeId) => {
				applyNodeSelection([nodeId]);
				setPromptFocus((current) => ({
					nodeId,
					count: current.nodeId === nodeId ? current.count + 1 : 1,
				}));
			},
			onStage3DAction,
			onStage3DAIBuild,
			onEditorAction,
			onDirectorAction,
			onScriptAction,
			onSpawnAudioToVideo,
			onAddToTimeline: (nodeId) =>
				onDispatch([
					{
						type: "timeline.clip.add",
						clip: {
							trackId: "video-1",
							sourceNodeId: nodeId,
							start: getNextClipStart(project, "video-1"),
							duration: 5,
							sourceIn: 0,
							speed: 1,
						},
					},
				]),
		}),
		[applyNodeSelection, onDispatch, onDirectorAction, onEditorAction, onImportAssets, onImportReferences, onOpenNodeWorkbench, onRunImageEdit, onRunNode, onScriptAction, onStage3DAction, onStage3DAIBuild, project],
	);
	const directorBranches = useMemo(
		() => getDirectorBranches(project.graph.nodes, project.graph.edges),
		[project.graph.edges, project.graph.nodes],
	);
	const synchronizedNodesBase = useMemo(
		() => toContentFlowNodes(project, models, actions, assetPreviewUrls, entities),
		[actions, assetPreviewUrls, entities, models, project],
	);
	const synchronizedNodes = useMemo(() => {
		if (!directorBranches || directorBranches.other.size === 0) return synchronizedNodesBase;
		const currentLabel = t("canvas.branch.current");
		const otherLabel = t("canvas.branch.other");
		return synchronizedNodesBase.map((node) => {
			const branchLabel = directorBranches.current.has(node.id)
				? currentLabel
				: directorBranches.other.has(node.id)
					? otherLabel
					: undefined;
			return branchLabel ? { ...node, data: { ...node.data, branchLabel } } : node;
		});
	}, [directorBranches, synchronizedNodesBase, t]);
	const deleteFlowEdge = useCallback(
		(edgeId: string) => {
			void onDispatch([{ type: "edge.delete", edgeId }]);
		},
		[onDispatch],
	);
	const [recentEdgeIds, setRecentEdgeIds] = useState<ReadonlySet<string>>(() => new Set());
	const knownEdgeIdsRef = useRef<Set<string> | null>(null);
	const recentEdgeTimersRef = useRef<Map<string, number>>(new Map());
	useEffect(() => {
		const currentIds = new Set(project.graph.edges.map((edge) => edge.id));
		const known = knownEdgeIdsRef.current;
		knownEdgeIdsRef.current = currentIds;
		if (!known) return;
		const added = [...currentIds].filter((edgeId) => !known.has(edgeId));
		if (added.length === 0) return;
		setRecentEdgeIds((previous) => {
			const next = new Set(previous);
			for (const edgeId of added) next.add(edgeId);
			return next;
		});
		for (const edgeId of added) {
			const existing = recentEdgeTimersRef.current.get(edgeId);
			if (existing !== undefined) window.clearTimeout(existing);
			const timer = window.setTimeout(() => {
				recentEdgeTimersRef.current.delete(edgeId);
				setRecentEdgeIds((previous) => {
					if (!previous.has(edgeId)) return previous;
					const next = new Set(previous);
					next.delete(edgeId);
					return next;
				});
			}, 2400);
			recentEdgeTimersRef.current.set(edgeId, timer);
		}
	}, [project.graph.edges]);
	useEffect(
		() => () => {
			for (const timer of recentEdgeTimersRef.current.values()) window.clearTimeout(timer);
			recentEdgeTimersRef.current.clear();
		},
		[],
	);
	const synchronizedEdges = useMemo(() => {
		const nodeById = new Map(project.graph.nodes.map((node) => [node.id, node]));
		return toContentFlowEdges(project).map((edge) => {
			const sourceNode = nodeById.get(edge.source);
			const targetNode = nodeById.get(edge.target);
			const channel = sourceNode ? getContentNodePortChannel(sourceNode.kind, "right") : "text";
			const animated =
				sourceNode?.status === "running" ||
				sourceNode?.status === "queued" ||
				targetNode?.status === "running" ||
				targetNode?.status === "queued";
			const flowing =
				animated ||
				recentEdgeIds.has(edge.id) ||
				activeSelectedNodeIds.includes(edge.source) ||
				activeSelectedNodeIds.includes(edge.target);
			const data: ContentSemanticEdgeData = { channel, flowing, onDelete: deleteFlowEdge };
			return { ...edge, type: "semantic", animated, data };
		});
	}, [project, activeSelectedNodeIds, deleteFlowEdge, recentEdgeIds]);
	const singleSelectedFlowNode = useMemo(
		() =>
			activeSelectedNodeIds.length === 1
				? synchronizedNodes.find((node) => node.id === activeSelectedNodeIds[0])
				: undefined,
		[activeSelectedNodeIds, synchronizedNodes],
	);
	singleSelectedFlowNodeRef.current = singleSelectedFlowNode;
	useEffect(() => {
		if (!singleSelectedFlowNode || viewMode !== "canvas") return;
		const viewport = flowInstanceRef.current?.getViewport();
		if (viewport) setFlowViewport({ x: viewport.x, y: viewport.y, zoom: viewport.zoom });
	}, [singleSelectedFlowNode?.id, viewMode]);
	const appliedProjectSyncKeyRef = useRef(projectSyncKey);
	const latestFlowSyncRef = useRef({
		projectSyncKey,
		nodes: synchronizedNodes,
		edges: synchronizedEdges,
	});
	latestFlowSyncRef.current = {
		projectSyncKey,
		nodes: synchronizedNodes,
		edges: synchronizedEdges,
	};

	useEffect(() => {
		const instance = flowInstanceRef.current;
		if (!instance || appliedProjectSyncKeyRef.current === projectSyncKey) return;
		appliedProjectSyncKeyRef.current = projectSyncKey;
		const selectedNodeIdSet = new Set(selectedNodeIdsRef.current);
		instance.setNodes(applySelectedNodeIdsToFlowNodes(synchronizedNodes, selectedNodeIdSet));
		instance.setEdges(applySelectedNodeIdsToFlowEdges(synchronizedEdges, selectedNodeIdSet));
	}, [projectSyncKey, synchronizedEdges, synchronizedNodes]);

	const addNode = useCallback(
		(
			kind: ContentNodeKind,
			requestedCenter?: { x: number; y: number },
			nameOverride?: string,
			dataOverride?: ContentNode["data"],
		) => {
			const nodeId = crypto.randomUUID();
			const bounds = flowContainerRef.current?.getBoundingClientRect();
			const instance = flowInstanceRef.current;
			const center =
				requestedCenter ??
				(bounds && instance
					? instance.screenToFlowPosition({ x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 })
					: { x: 260, y: 180 });
			const data = createDefaultContentNodeData(kind, dataOverride);
			const size = isContentNodeEmpty(kind, data)
				? getContentNodeEmptySize(kind, data.aspectRatio)
				: getContentNodeSize(kind, data.aspectRatio);
			const position = { x: center.x - size.width / 2, y: center.y - size.height / 2 };
			const name =
				nameOverride?.trim() ||
				`${t(`node.kind.${kind}`)} ${project.graph.nodes.filter((node) => node.kind === kind).length + 1}`;
			void onDispatch([{ type: "node.add", node: { id: nodeId, kind, name, position, data } }]).then(() =>
				applyNodeSelection([nodeId]),
			);
		},
		[applyNodeSelection, onDispatch, project.graph.nodes, t],
	);

	const addAssetToCanvas = useCallback(
		(assetId: string, requestedCenter?: { x: number; y: number }) => {
			const asset = project.assets.find((candidate) => candidate.id === assetId);
			if (!asset) return;
			const nodeId = crypto.randomUUID();
			const bounds = flowContainerRef.current?.getBoundingClientRect();
			const instance = flowInstanceRef.current;
			const center =
				requestedCenter ??
				(bounds && instance
					? instance.screenToFlowPosition({ x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 })
					: { x: 260, y: 180 });
			const aspectRatio =
				asset.width && asset.height
					? asset.width >= asset.height
						? `${Math.max(1, Math.round(asset.width / asset.height))}:1`
						: `1:${Math.max(1, Math.round(asset.height / asset.width))}`
					: undefined;
			const data = createDefaultContentNodeData("asset", {
				assetId,
				assetIds: [assetId],
				...(aspectRatio ? { aspectRatio } : {}),
			});
			const size = getContentNodeSize("asset", data.aspectRatio);
			const position = { x: center.x - size.width / 2, y: center.y - size.height / 2 };
			void onDispatch([
				{
					type: "node.add",
					node: {
						id: nodeId,
						kind: "asset",
						name: asset.name,
						position,
						data,
					},
				},
			]).then(() => applyNodeSelection([nodeId]));
		},
		[applyNodeSelection, onDispatch, project.assets, project.graph.nodes.length],
	);

	const dataTransferHasMaterialPreset = (dataTransfer: DataTransfer) =>
		Array.from(dataTransfer.types ?? []).includes(MATERIAL_PRESET_MIME);
	const dataTransferHasContentAsset = (dataTransfer: DataTransfer) =>
		Array.from(dataTransfer.types ?? []).includes(CONTENT_ASSET_DRAG_MIME);
	const handleCanvasDragEnter = useCallback((event: DragEvent<HTMLDivElement>) => {
		if (dataTransferHasMaterialPreset(event.dataTransfer) || dataTransferHasContentAsset(event.dataTransfer)) {
			event.preventDefault();
			return;
		}
		if (!dataTransferHasFiles(event.dataTransfer)) return;
		event.preventDefault();
		canvasDropDepthRef.current += 1;
		setCanvasDropActive(true);
	}, []);
	const handleCanvasDragOver = useCallback((event: DragEvent<HTMLDivElement>) => {
		if (dataTransferHasMaterialPreset(event.dataTransfer) || dataTransferHasContentAsset(event.dataTransfer)) {
			event.preventDefault();
			event.dataTransfer.dropEffect = "copy";
			return;
		}
		if (!dataTransferHasFiles(event.dataTransfer)) return;
		event.preventDefault();
		event.dataTransfer.dropEffect = "copy";
	}, []);
	const handleCanvasDragLeave = useCallback((event: DragEvent<HTMLDivElement>) => {
		if (!dataTransferHasFiles(event.dataTransfer)) return;
		event.preventDefault();
		canvasDropDepthRef.current = Math.max(0, canvasDropDepthRef.current - 1);
		if (canvasDropDepthRef.current === 0) setCanvasDropActive(false);
	}, []);
	const handleCanvasDrop = useCallback(
		async (event: DragEvent<HTMLDivElement>) => {
			const droppedPresetId = event.dataTransfer.getData(MATERIAL_PRESET_MIME);
			if (droppedPresetId) {
				event.preventDefault();
				const preset = findMaterialPreset(droppedPresetId);
				const instance = flowInstanceRef.current;
				if (!preset || !instance) return;
				const center = instance.screenToFlowPosition({ x: event.clientX, y: event.clientY });
				addNode("prompt", center, getMaterialPresetText(preset, locale).name, {
					prompt: preset.promptSnippet,
					...(preset.aspectHint ? { aspectRatio: preset.aspectHint } : {}),
				});
				return;
			}
			const droppedAssetId = event.dataTransfer.getData(CONTENT_ASSET_DRAG_MIME);
			if (droppedAssetId) {
				event.preventDefault();
				const instance = flowInstanceRef.current;
				if (!instance) return;
				addAssetToCanvas(droppedAssetId, instance.screenToFlowPosition({ x: event.clientX, y: event.clientY }));
				return;
			}
			if (!dataTransferHasFiles(event.dataTransfer)) return;
			event.preventDefault();
			const dataTransfer = event.dataTransfer;
			const pointer = { x: event.clientX, y: event.clientY };
			canvasDropDepthRef.current = 0;
			setCanvasDropActive(false);
			const instance = flowInstanceRef.current;
			if (!instance) return;

			setImportingCanvasDrop(true);
			try {
				const files = await collectDroppedMediaFiles(dataTransfer);
				if (files.length === 0) return;
				const historyGroupId = crypto.randomUUID();
				const kind = "asset";
				const nodeId = crypto.randomUUID();
				const center = instance.screenToFlowPosition(pointer);
				const data = createDefaultContentNodeData(kind);
				const size = getContentNodeSize(kind, data.aspectRatio);
				const position = { x: center.x - size.width / 2, y: center.y - size.height / 2 };
				const name = `${t(`node.kind.${kind}`)} ${project.graph.nodes.filter((node) => node.kind === kind).length + 1}`;
				closeMenus();
				await onDispatch([{ type: "node.add", node: { id: nodeId, kind, name, position } }], {
					groupId: historyGroupId,
				});
				applyNodeSelection([nodeId]);
				await importDroppedMediaFiles(files, (batch) =>
					onImportAssets(nodeId, batch, {
						groupId: historyGroupId,
						action: { kind: "asset.import", count: files.length },
					}),
				);
			} finally {
				setImportingCanvasDrop(false);
			}
		},
		[addAssetToCanvas, addNode, applyNodeSelection, closeMenus, locale, onDispatch, onImportAssets, project.graph.nodes, t],
	);

	const clampOverlay = useCallback((clientX: number, clientY: number, size: { width: number; height: number }) => {
		const bounds = flowContainerRef.current?.getBoundingClientRect();
		if (!bounds) return null;
		return clampCanvasOverlayPosition(
			{ left: clientX - bounds.left + 8, top: clientY - bounds.top + 8 },
			size,
			{ width: bounds.width, height: bounds.height },
		);
	}, []);

	const openCanvasMenu = useCallback(
		(clientX: number, clientY: number) => {
			const instance = flowInstanceRef.current;
			const position = clampOverlay(clientX, clientY, CREATE_MENU_SIZE);
			if (!position || !instance) return;
			setPendingMenu(null);
			setContextMenu(null);
			setCanvasMenu({ ...position, position: instance.screenToFlowPosition({ x: clientX, y: clientY }) });
		},
		[clampOverlay],
	);

	const isValidConnection = useCallback(
		(connection: Connection | Edge) => Boolean(resolveContentFlowConnection(project, connection)),
		[project],
	);

	const handleConnectEnd = useCallback(
		(event: MouseEvent | TouchEvent, state: FinalConnectionState) => {
			if (
				!shouldOpenConnectionCreateMenu({
					isValid: state.isValid,
					fromNodeId: state.fromNode?.id,
					toNodeId: state.toNode?.id,
					hasFromHandle: Boolean(state.fromHandle),
				}) ||
				!state.fromNode ||
				!state.fromHandle ||
				!flowInstanceRef.current
			) {
				return;
			}

			setConnecting(false);
			const pointer = getConnectionPointerPosition(event);
			if (!pointer) return;
			const menuPosition = clampOverlay(pointer.x, pointer.y, CONNECTION_MENU_SIZE);
			if (!menuPosition) return;

			const node = project.graph.nodes.find((item) => item.id === state.fromNode?.id);
			if (!node) return;

			let direction = state.fromHandle.type as "source" | "target";
			if (direction !== "source" && direction !== "target") {
				direction = state.fromHandle.id === CONTENT_FLOW_SOURCE_HANDLE_ID ? "source" : "target";
			}

			const kinds = listCompatibleNodeKinds(project, node, direction);
			if (kinds.length === 0) return;

			// Swallow the pane click that React Flow synthesizes on the same mouseup.
			suppressNextPaneClickRef.current = true;
			setCanvasMenu(null);
			setContextMenu(null);
			setPendingMenu({
				...menuPosition,
				position: flowInstanceRef.current.screenToFlowPosition(pointer),
				nodeId: state.fromNode.id,
				direction,
				kinds,
			});
		},
		[clampOverlay, project],
	);

	const createConnectedNode = useCallback(
		(kind: ContentNodeKind, nameOverride?: string) => {
			if (!pendingMenu) return;
			const nodeId = crypto.randomUUID();
			const data = createDefaultContentNodeData(kind);
			const size = isContentNodeEmpty(kind, data)
				? getContentNodeEmptySize(kind, data.aspectRatio)
				: getContentNodeSize(kind, data.aspectRatio);
			const position = {
				x: pendingMenu.position.x - size.width / 2,
				y: pendingMenu.position.y - size.height / 2,
			};
			const name =
				nameOverride?.trim() ||
				`${t(`node.kind.${kind}`)} ${project.graph.nodes.filter((node) => node.kind === kind).length + 1}`;
			const candidateNode: ContentNode = {
				id: nodeId,
				kind,
				name,
				position,
				...size,
				status: "idle",
				data,
			};
			const candidateProject: ContentProjectDocument = {
				...project,
				graph: { ...project.graph, nodes: [...project.graph.nodes, candidateNode] },
			};
			const existingNode = project.graph.nodes.find((node) => node.id === pendingMenu.nodeId);
			if (!existingNode) return;
			const sourceNode = pendingMenu.direction === "source" ? existingNode : candidateNode;
			const targetNode = pendingMenu.direction === "source" ? candidateNode : existingNode;
			const connection = resolveContentConnection(candidateProject, sourceNode, targetNode);
			if (!connection) return;
			void onDispatch([
				{ type: "node.add", node: { id: nodeId, kind, name, position } },
				{ type: "edge.connect", source: sourceNode.id, target: targetNode.id, ...connection },
			]);
			applyNodeSelection([nodeId]);
			setPendingMenu(null);
		},
		[applyNodeSelection, onDispatch, pendingMenu, project, t],
	);

	const selectedProjectNodes = useMemo(
		() => project.graph.nodes.filter((node) => selectedNodeIdSet.has(node.id)),
		[project.graph.nodes, selectedNodeIdSet],
	);
	const movableSelectedNodes = useMemo(
		() => selectedProjectNodes.filter((node) => !node.locked),
		[selectedProjectNodes],
	);
	const applyPlacements = useCallback(
		(placements: readonly { nodeId: string; position: { x: number; y: number } }[]) => {
			if (placements.length > 0) {
				void onDispatch(placements.map(({ nodeId, position }) => ({ type: "node.move", nodeId, position })));
			}
		},
		[onDispatch],
	);
	const alignSelection = useCallback(
		(alignment: ContentNodeAlignment) => applyPlacements(alignContentNodes(movableSelectedNodes, alignment)),
		[applyPlacements, movableSelectedNodes],
	);
	const layoutSelection = useCallback(
		(layout: ContentNodeLayout) => applyPlacements(layoutContentNodes(movableSelectedNodes, layout)),
		[applyPlacements, movableSelectedNodes],
	);
	const autoLayoutAll = useCallback(() => {
		applyPlacements(layoutContentNodes(project.graph.nodes.filter((node) => !node.locked), "grid"));
	}, [applyPlacements, project.graph.nodes]);
	const onInit = useCallback(
		(instance: ReactFlowInstance<ContentFlowNode, Edge>) => {
			flowInstanceRef.current = instance;
			const latest = latestFlowSyncRef.current;
			const selectedNodeIdSet = new Set(selectedNodeIdsRef.current);
			appliedProjectSyncKeyRef.current = latest.projectSyncKey;
			instance.setNodes(applySelectedNodeIdsToFlowNodes(latest.nodes, selectedNodeIdSet));
			instance.setEdges(applySelectedNodeIdsToFlowEdges(latest.edges, selectedNodeIdSet));
			// Fit the content: allow zooming out for large graphs, cap at the default zoom.
			const zoom = viewportConfig.defaultZoom;
			if (latest.nodes.length > 0) {
				void instance.fitView({ minZoom: viewportConfig.minZoom, maxZoom: zoom, padding: 0.16 });
			} else {
				void instance.setViewport({ x: 0, y: 0, zoom });
			}
		},
		[viewportConfig.defaultZoom, viewportConfig.minZoom],
	);

	const refitCanvas = useCallback(() => {
		const instance = flowInstanceRef.current;
		const surface = flowContainerRef.current;
		if (!instance || !surface || surface.getClientRects().length === 0) return;
		if (latestFlowSyncRef.current.nodes.length === 0) return;
		void instance.fitView({
			padding: 0.16,
			duration: 180,
			minZoom: viewportConfig.minZoom,
			maxZoom: viewportConfig.defaultZoom,
		});
	}, [viewportConfig.defaultZoom, viewportConfig.minZoom]);

	// Re-fit when the canvas surface becomes visible again (workbench/studio overlays closed,
	// activity tab switched back) or when the window regains focus after being hidden.
	useEffect(() => {
		const surface = flowContainerRef.current;
		if (!surface) return;
		let wasVisible = false;
		const check = () => {
			const visible = surface.getClientRects().length > 0;
			if (visible && !wasVisible) refitCanvas();
			wasVisible = visible;
		};
		check();
		const observer =
			typeof IntersectionObserver !== "undefined" ? new IntersectionObserver(check) : null;
		observer?.observe(surface);
		window.addEventListener("focus", check);
		return () => {
			observer?.disconnect();
			window.removeEventListener("focus", check);
		};
	}, [refitCanvas]);

	const previousCanvasActiveRef = useRef(canvasActive);
	useEffect(() => {
		if (previousCanvasActiveRef.current === canvasActive) return;
		previousCanvasActiveRef.current = canvasActive;
		if (!canvasActive) return;
		const timer = window.setTimeout(() => refitCanvas(), 60);
		return () => window.clearTimeout(timer);
	}, [canvasActive, refitCanvas]);

	const lastCanvasIdRef = useRef(canvasState.activeCanvasId);
	useEffect(() => {
		if (lastCanvasIdRef.current === canvasState.activeCanvasId) return;
		lastCanvasIdRef.current = canvasState.activeCanvasId;
		const timer = window.setTimeout(() => refitCanvas(), 120);
		return () => window.clearTimeout(timer);
	}, [canvasState.activeCanvasId, refitCanvas]);
	const onConnect = useCallback<NonNullable<ReactFlowProps<ContentFlowNode, Edge>["onConnect"]>>(
		(connection) => {
			const resolved = resolveContentFlowConnection(project, connection);
			if (!connection.source || !connection.target || !resolved) return;
			void onDispatch([
				{
					type: "edge.connect",
					source: connection.source,
					target: connection.target,
					...resolved,
				},
			]);
		},
		[onDispatch, project],
	);
	const onNodeClick = useCallback(() => {
		// Do not kill a just-opened drop menu if the connect ended over the source node.
		if (suppressNextPaneClickRef.current) {
			suppressNextPaneClickRef.current = false;
			return;
		}
		closeMenus();
	}, [closeMenus]);
	const onNodeContextMenu = useCallback<
		NonNullable<ReactFlowProps<ContentFlowNode, Edge>["onNodeContextMenu"]>
	>(
		(event, node) => {
			event.preventDefault();
			const position = clampOverlay(event.clientX, event.clientY, CONTEXT_MENU_SIZE);
			if (!position) return;
			applyNodeSelection([node.id]);
			setCanvasMenu(null);
			setPendingMenu(null);
			setContextMenu({ type: "node", nodeId: node.id, ...position });
		},
		[applyNodeSelection, clampOverlay],
	);
	const onEdgeContextMenu = useCallback<
		NonNullable<ReactFlowProps<ContentFlowNode, Edge>["onEdgeContextMenu"]>
	>(
		(event, edge) => {
			event.preventDefault();
			const position = clampOverlay(event.clientX, event.clientY, CONTEXT_MENU_SIZE);
			if (!position) return;
			setCanvasMenu(null);
			setPendingMenu(null);
			setContextMenu({ type: "edge", edgeId: edge.id, ...position });
		},
		[clampOverlay],
	);
	const onPaneClick = useCallback<NonNullable<ReactFlowProps<ContentFlowNode, Edge>["onPaneClick"]>>(
		(event) => {
			if (suppressNextPaneClickRef.current) {
				suppressNextPaneClickRef.current = false;
				// Keep the connection-create menu opened by onConnectEnd.
				return;
			}
			applyNodeSelection([]);
			closeMenus();
			if (event.detail === 2) openCanvasMenu(event.clientX, event.clientY);
		},
		[applyNodeSelection, closeMenus, openCanvasMenu],
	);
	const onPaneContextMenu = useCallback<
		NonNullable<ReactFlowProps<ContentFlowNode, Edge>["onPaneContextMenu"]>
	>(
		(event) => {
			event.preventDefault();
			openCanvasMenu(event.clientX, event.clientY);
		},
		[openCanvasMenu],
	);
	const pendingAlignmentNodeIdRef = useRef<string | null>(null);
	const alignmentGuideFrameRef = useRef<number | null>(null);
	const flushAlignmentGuides = useCallback(() => {
		alignmentGuideFrameRef.current = null;
		const pendingDrag = pendingDragPositionRef.current;
		if (pendingDrag) {
			pendingDragPositionRef.current = null;
			setDraggingNodePosition(pendingDrag);
		}
		const activeNodeId = pendingAlignmentNodeIdRef.current;
		const flowInstance = flowInstanceRef.current;
		if (!activeNodeId || !flowInstance) return;
		const threshold = 6 / flowInstance.getZoom();
		alignmentGuidesLayerRef.current?.update(
			findContentFlowAlignmentGuides(flowInstance.getNodes(), activeNodeId, threshold),
		);
	}, []);
	const cancelPendingAlignmentGuides = useCallback(() => {
		pendingAlignmentNodeIdRef.current = null;
		if (alignmentGuideFrameRef.current !== null) {
			cancelAnimationFrame(alignmentGuideFrameRef.current);
			alignmentGuideFrameRef.current = null;
		}
	}, []);
	useEffect(() => cancelPendingAlignmentGuides, [cancelPendingAlignmentGuides]);
	const onNodeDrag = useCallback<NonNullable<ReactFlowProps<ContentFlowNode, Edge>["onNodeDrag"]>>(
		(_, node) => {
			pendingDragPositionRef.current = { nodeId: node.id, x: node.position.x, y: node.position.y };
			pendingAlignmentNodeIdRef.current = node.id;
			if (alignmentGuideFrameRef.current === null) {
				alignmentGuideFrameRef.current = requestAnimationFrame(flushAlignmentGuides);
			}
		},
		[flushAlignmentGuides],
	);
	const onNodeDragStop = useCallback<
		NonNullable<ReactFlowProps<ContentFlowNode, Edge>["onNodeDragStop"]>
	>(
		(_, __, draggedNodes) => {
			pendingDragPositionRef.current = null;
			setDraggingNodePosition(null);
			cancelPendingAlignmentGuides();
			alignmentGuidesLayerRef.current?.clear();
			const movableNodeIds = new Set(project.graph.nodes.filter((node) => !node.locked).map((node) => node.id));
			void onDispatch(
				draggedNodes
					.filter((node) => movableNodeIds.has(node.id))
					.map((node) => ({ type: "node.move", nodeId: node.id, position: node.position })),
			);
		},
		[cancelPendingAlignmentGuides, onDispatch, project.graph.nodes],
	);

	/** Host ShortcutScopeStack (not RF deleteKeyCode) so Delete participates in app/plugin scopes. */
	const deleteSelection = useCallback(() => {
		const lockedIds = new Set(project.graph.nodes.filter((node) => node.locked).map((node) => node.id));
		const nodeIdsToDelete = activeSelectedNodeIds.filter((nodeId) => !lockedIds.has(nodeId));
		const edgeIdsToDelete = (flowInstanceRef.current?.getEdges() ?? [])
			.filter((edge) => edge.selected)
			.map((edge) => edge.id);
		const commands: ContentProjectCommand[] = [
			...nodeIdsToDelete.map((nodeId) => ({ type: "node.delete" as const, nodeId })),
			...edgeIdsToDelete.map((edgeId) => ({ type: "edge.delete" as const, edgeId })),
		];
		if (commands.length === 0) return false;
		void onDispatch(commands);
		if (nodeIdsToDelete.length > 0) {
			const removed = new Set(nodeIdsToDelete);
			applyNodeSelection(selectedNodeIdsRef.current.filter((nodeId) => !removed.has(nodeId)));
		}
		return true;
	}, [activeSelectedNodeIds, applyNodeSelection, onDispatch, project.graph.nodes]);

	const isGraphSurfaceActive = useCallback(() => {
		const el = flowContainerRef.current;
		// Activity tabs stay mounted but use Tailwind `hidden` when inactive.
		return Boolean(el && el.getClientRects().length > 0);
	}, []);

	useEffect(() => {
		const onPaste = (event: ClipboardEvent) => {
			const target = event.target as HTMLElement | null;
			if (
				target &&
				(target.tagName === "INPUT" ||
					target.tagName === "TEXTAREA" ||
					target.tagName === "SELECT" ||
					target.isContentEditable)
			) {
				return;
			}
			const files = Array.from(event.clipboardData?.files ?? []).filter(
				(file) =>
					file.type.startsWith("image/") ||
					file.type.startsWith("video/") ||
					file.type.startsWith("audio/") ||
					/\.(png|jpe?g|webp|gif|bmp|mp4|mov|webm|m4v|mp3|wav|m4a)$/i.test(file.name),
			);
			if (files.length === 0 || !isGraphSurfaceActive()) return;
			const instance = flowInstanceRef.current;
			if (!instance) return;
			event.preventDefault();
			const rect = flowContainerRef.current?.getBoundingClientRect();
			const center = rect
				? instance.screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
				: { x: 260, y: 180 };
			const historyGroupId = crypto.randomUUID();
			const nodeId = crypto.randomUUID();
			const kind = "asset" as const;
			const position = { x: center.x - 150, y: center.y - 120 };
			const name = `${t("node.kind.asset")} ${project.graph.nodes.filter((node) => node.kind === kind).length + 1}`;
			void (async () => {
				let created = false;
				try {
					await onDispatch([{ type: "node.add", node: { id: nodeId, kind, name, position } }], {
						groupId: historyGroupId,
					});
					created = true;
					applyNodeSelection([nodeId]);
					await importDroppedMediaFiles(
						files.map((file) => ({ file, name: file.name })),
						(batch) =>
							onImportAssets(nodeId, batch, {
								groupId: historyGroupId,
								action: { kind: "asset.import", count: files.length },
							}),
					);
				} catch {
					if (created) {
						applyNodeSelection([]);
						await onDispatch([{ type: "node.delete", nodeId }]).catch(() => undefined);
					}
				}
			})();
		};
		window.addEventListener("paste", onPaste);
		return () => window.removeEventListener("paste", onPaste);
	}, [applyNodeSelection, isGraphSurfaceActive, onDispatch, onImportAssets, project.graph.nodes, t]);


	const canDeleteViaShortcut = useCallback(() => {
		if (!isGraphSurfaceActive()) return false;
		const lockedIds = new Set(project.graph.nodes.filter((node) => node.locked).map((node) => node.id));
		if (activeSelectedNodeIds.some((nodeId) => !lockedIds.has(nodeId))) return true;
		return (flowInstanceRef.current?.getEdges() ?? []).some((edge) => edge.selected);
	}, [activeSelectedNodeIds, isGraphSurfaceActive, project.graph.nodes]);

	const deleteShortcutBindings = useMemo(
		(): readonly PluginShortcutBinding[] => [
			{
				key: keybindings.deleteSelection,
				when: "not-editable",
				preventDefault: false,
				stopPropagation: false,
				run: (event) => {
					if (!deleteSelection()) return;
					event.preventDefault();
					event.stopPropagation();
				},
			},
			{
				key: keybindings.deleteSelectionAlternative,
				when: "not-editable",
				preventDefault: false,
				stopPropagation: false,
				run: (event) => {
					if (!deleteSelection()) return;
					event.preventDefault();
					event.stopPropagation();
				},
			},
		],
		[deleteSelection, keybindings.deleteSelection, keybindings.deleteSelectionAlternative],
	);

	usePluginShortcutScope(registerShortcutScope, {
		id: "graph-delete",
		kind: "surface",
		enabled: canDeleteViaShortcut,
		bindings: deleteShortcutBindings,
	});

	const historyShortcutBindings = useMemo(
		(): readonly PluginShortcutBinding[] => [
			{
				key: keybindings.undo,
				when: "not-editable",
				run: () => void onUndo(),
			},
			{
				key: keybindings.redo,
				when: "not-editable",
				run: () => void onRedo(),
			},
			{
				key: keybindings.redoAlternative,
				when: "not-editable",
				run: () => void onRedo(),
			},
		],
		[keybindings.redo, keybindings.redoAlternative, keybindings.undo, onRedo, onUndo],
	);
	usePluginShortcutScope(registerShortcutScope, {
		id: "graph-history",
		kind: "surface",
		enabled: isGraphSurfaceActive,
		bindings: historyShortcutBindings,
	});

	const canSelectAllViaShortcut = useCallback(
		() => isGraphSurfaceActive() && project.graph.nodes.length > 0,
		[isGraphSurfaceActive, project.graph.nodes.length],
	);
	const selectAllShortcutBindings = useMemo(
		(): readonly PluginShortcutBinding[] => [
			{
				key: keybindings.selectAll,
				when: "not-editable",
				run: () => {
					applyNodeSelection(project.graph.nodes.map((node) => node.id));
					closeMenus();
				},
			},
		],
		[applyNodeSelection, closeMenus, keybindings.selectAll, project.graph.nodes],
	);

	usePluginShortcutScope(registerShortcutScope, {
		id: "graph-select-all",
		kind: "surface",
		enabled: canSelectAllViaShortcut,
		bindings: selectAllShortcutBindings,
	});

	const applyMaterialPreset = useCallback(
		(preset: {
			name: string;
			promptSnippet: string;
			aspectHint?: string;
		}) => {
			const selected = project.graph.nodes.filter((node) => activeSelectedNodeIds.includes(node.id));
			const target =
				selected.length === 1 &&
				["prompt", "image-generator", "video-generator", "audio-generator", "stage3d", "editor"].includes(selected[0]!.kind)
					? selected[0]!
					: null;
			if (target) {
				const current = target.data.prompt?.trim() ?? "";
				if (current.includes(preset.promptSnippet)) return;
				void onDispatch([
					{
						type: "node.update",
						nodeId: target.id,
						data: {
							prompt: current ? `${current}, ${preset.promptSnippet}` : preset.promptSnippet,
							...(preset.aspectHint ? { aspectRatio: preset.aspectHint } : {}),
						},
					},
				]);
				return;
			}
			addNode("prompt", undefined, preset.name, {
				prompt: preset.promptSnippet,
				...(preset.aspectHint ? { aspectRatio: preset.aspectHint } : {}),
			});
		},
		[activeSelectedNodeIds, addNode, onDispatch, project.graph.nodes],
	);
	const fitContent = useCallback(() => {
		void flowInstanceRef.current?.fitView({ duration: 240, padding: 0.16 });
	}, []);
	const resetZoom = useCallback(() => {
		void flowInstanceRef.current?.zoomTo(viewportConfig.defaultZoom, { duration: 180 });
	}, [viewportConfig.defaultZoom]);
	const setZoomPercent = useCallback((percent: number) => {
		void flowInstanceRef.current?.zoomTo(percent / 100, { duration: 120 });
	}, []);
	const canvasMarginLeft =
		viewMode === "storyboard"
			? "0px"
			: sidePanelLayout.open && sidePanelLayout.pinned
				? `calc(var(--otv-rail-w) + ${sidePanelLayout.expanded ? "var(--otv-drawer-expanded-w, 540px)" : "var(--otv-drawer-w)"} + var(--od-space-20))`
				: "var(--otv-rail-w)";
	const runningNodeCount = project.graph.nodes.filter(
		(node) => node.status === "running" || node.status === "queued",
	).length;
	const runDisabledReason = useMemo(() => {
		const runnableNodes = project.graph.nodes.filter(
			(node) =>
				node.kind === "image-generator" ||
				node.kind === "video-generator" ||
				node.kind === "audio-generator" ||
				node.kind === "script" ||
				node.kind === "director",
		);
		if (runnableNodes.length === 0) return t("error.noRunnableNodes");
		const hasPrompt = runnableNodes.some((node) => {
			if (resolveNodeExecutionPrompt(project, node).trim()) return true;
			return node.kind === "script" && Boolean(resolveScriptSourceText(node.data).trim());
		});
		return hasPrompt ? undefined : t("error.promptRequired");
	}, [project, t]);
	const focusNodes = useCallback((nodeIds: readonly string[]) => {
		const instance = flowInstanceRef.current;
		if (!instance || nodeIds.length === 0) return;
		const requestedNodeIds = new Set(nodeIds);
		const nodes = instance.getNodes().filter((node) => requestedNodeIds.has(node.id));
		if (nodes.length === 0) return;
		void instance.fitView({ nodes, duration: 240, padding: 0.28 });
	}, []);
	const viewportShortcutBindings = useMemo(
		(): readonly PluginShortcutBinding[] => [
			{ key: keybindings.fitView, when: "not-editable", run: () => fitContent() },
			{ key: keybindings.zoomReset, when: "not-editable", run: () => resetZoom() },
			{ key: keybindings.zoomIn, when: "not-editable", run: () => void flowInstanceRef.current?.zoomIn({ duration: 150 }) },
			{ key: keybindings.zoomOut, when: "not-editable", run: () => void flowInstanceRef.current?.zoomOut({ duration: 150 }) },
		],
		[fitContent, keybindings.fitView, keybindings.zoomIn, keybindings.zoomOut, keybindings.zoomReset, resetZoom],
	);
	usePluginShortcutScope(registerShortcutScope, {
		id: "graph-viewport",
		kind: "surface",
		enabled: isGraphSurfaceActive,
		bindings: viewportShortcutBindings,
	});
	const toolShortcutBindings = useMemo(
		(): readonly PluginShortcutBinding[] => [
			{ key: keybindings.selectTool, when: "not-editable", run: () => setCanvasTool("select") },
			{ key: keybindings.panTool, when: "not-editable", run: () => setCanvasTool("pan") },
			{ key: keybindings.autoLayout, when: "not-editable", run: () => autoLayoutAll() },
		],
		[autoLayoutAll, keybindings.autoLayout, keybindings.panTool, keybindings.selectTool],
	);
	usePluginShortcutScope(registerShortcutScope, {
		id: "graph-tools",
		kind: "surface",
		enabled: isGraphSurfaceActive,
		bindings: toolShortcutBindings,
	});
	const clipboardShortcutBindings = useMemo(
		(): readonly PluginShortcutBinding[] => [
			{
				key: keybindings.copySelection,
				when: "not-editable",
				run: () => {
					if (activeSelectedNodeIds.length === 0 || window.getSelection()?.toString()) return;
					nodeClipboardRef.current = project.graph.nodes
						.filter((node) => activeSelectedNodeIds.includes(node.id))
						.map((node) => structuredClone(node));
				},
			},
			{
				key: keybindings.pasteSelection,
				when: "not-editable",
				run: () => {
					if (nodeClipboardRef.current.length === 0) return;
					const commands: ContentProjectCommand[] = nodeClipboardRef.current.map((node) => ({
						type: "node.add",
						node: {
							...structuredClone(node),
							id: crypto.randomUUID(),
							position: { x: node.position.x + 48, y: node.position.y + 48 },
						},
					}));
					void onDispatch(commands);
				},
			},
			{
				key: keybindings.duplicateSelection,
				when: "not-editable",
				run: () => {
					if (activeSelectedNodeIds.length === 0) return;
					void onDispatch(activeSelectedNodeIds.map((nodeId) => ({ type: "node.duplicate", nodeId })));
				},
			},
		],
		[
			activeSelectedNodeIds,
			keybindings.copySelection,
			keybindings.duplicateSelection,
			keybindings.pasteSelection,
			onDispatch,
			project.graph.nodes,
		],
	);
	usePluginShortcutScope(registerShortcutScope, {
		id: "graph-clipboard",
		kind: "surface",
		enabled: isGraphSurfaceActive,
		bindings: clipboardShortcutBindings,
	});

	useEffect(() => {
		const el = stageRef.current;
		if (!el) return;
		const measure = () => {
			const rect = el.getBoundingClientRect();
			const next = { width: Math.round(rect.width), height: Math.round(rect.height) };
			setStageSize((prev) => (prev.width === next.width && prev.height === next.height ? prev : next));
		};
		measure();
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(measure);
		observer.observe(el);
		return () => observer.disconnect();
	}, []);
	const handleMiniMapClick = useCallback(
		(_event: unknown, point: { x: number; y: number }) => {
			const instance = flowInstanceRef.current;
			if (!instance) return;
			void instance.setCenter(point.x, point.y, { zoom: instance.getZoom() });
		},
		[],
	);
	const compactMinimap = Boolean(
		singleSelectedFlowNode && (stageSize.width < 640 || stageSize.height < 600),
	);
	const minimapElement = useMemo(
		() =>
			minimapVisible ? (
				<MiniMap
					className="otv-minimap"
					pannable
					zoomable
					position="bottom-right"
					ariaLabel={t("canvas.minimap.aria")}
					maskStrokeColor="var(--otv-focus)"
					maskStrokeWidth={2}
					style={compactMinimap ? { width: 112, height: 84 } : undefined}
					onClick={handleMiniMapClick}
				/>
			) : null,
		[compactMinimap, handleMiniMapClick, minimapVisible, t],
	);
	const dockAnchorProps = useMemo(() => {
		if (!singleSelectedFlowNode || stageSize.width === 0 || stageSize.height === 0) return {};
		const anchor = computeFlowDockAnchor({
			node: {
				position:
					draggingNodePosition && draggingNodePosition.nodeId === singleSelectedFlowNode.id
						? { x: draggingNodePosition.x, y: draggingNodePosition.y }
						: singleSelectedFlowNode.position,
				width: singleSelectedFlowNode.width ?? singleSelectedFlowNode.measured?.width ?? 320,
				height: singleSelectedFlowNode.height ?? singleSelectedFlowNode.measured?.height ?? 240,
			},
			viewport: flowViewport,
			stage: stageSize,
			kind: singleSelectedFlowNode.data.kind,
		});
		return {
			anchorStyle: anchor.style,
			placement: anchor.placement,
			popoverDirection: anchor.popoverDirection,
		};
	}, [singleSelectedFlowNode, flowViewport, stageSize, draggingNodePosition]);
	// Upstream CanvasWorkspace: while a node dock is open, move the minimap out of its way
	// (left side if free, otherwise above) so interactions near the dock are not blocked.
	useLayoutEffect(() => {
		const stage = stageRef.current;
		if (!minimapVisible || !stage || !singleSelectedFlowNode || viewMode !== "canvas") return;
		const map = stage.querySelector<HTMLElement>(".otv-minimap");
		const dock = stage.querySelector<HTMLElement>(".otv-param-dock-wrap");
		const bar = stage.querySelector<HTMLElement>(".otv-canvas-bottom-bar");
		if (!map || !dock || !bar) return;
		const place = () => {
			const frame = stage.getBoundingClientRect();
			const panel = dock.getBoundingClientRect();
			const bottom = bar.getBoundingClientRect().top - 16;
			const blocked =
				panel.right + 8 > frame.right - 16 - map.offsetWidth &&
				panel.bottom + 8 > bottom - map.offsetHeight;
			const top = frame.top + 12;
			const leftFree = panel.left - frame.left >= map.offsetWidth + 24;
			map.style.inset = !blocked
				? ""
				: leftFree
					? `auto auto ${frame.bottom - bottom}px 16px`
					: `${top - frame.top}px 16px auto auto`;
		};
		place();
		const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
		observer?.observe(dock);
		window.addEventListener("resize", place);
		return () => {
			observer?.disconnect();
			window.removeEventListener("resize", place);
			map.style.removeProperty("inset");
		};
	}, [dockAnchorProps, minimapVisible, singleSelectedFlowNode, viewMode]);

	return (
		<div className="flex h-full min-w-0 flex-1 flex-col">
			{viewMode === "canvas" ? (
				<CanvasSubBar
					project={project}
					canvasState={canvasState}
					history={history}
					onSwitchCanvas={onSwitchCanvas}
					onCreateCanvas={onCreateCanvas}
					onRenameCanvas={onRenameCanvas}
					onDeleteCanvas={onDeleteCanvas}
					onUndo={() => void onUndo()}
					onRedo={() => void onRedo()}
					onFitContent={fitContent}
					onFocusNodes={focusNodes}
					onResetZoom={resetZoom}
					onOpenSettings={onOpenSettings}
					onOpenStudio={() => onOpenStudioPage?.("projects")}
					onOpenRemake={() => onOpenStudioPage?.("remake")}
					onOpenEditor={() => onOpenWorkspaceTool?.("timeline")}
					onSaveTemplate={onSaveTemplate}
					onExport={() => onOpenWorkspaceTool?.("timeline")}
					branchCompareSummary={
						directorBranches
							? { current: directorBranches.current.size, other: directorBranches.other.size }
							: null
					}
					onOpenBranchCompare={() => setBranchCompareOpen(true)}
					saveState={saveState}
					onRetrySave={onRetrySave}
					onCancelJob={onCancelJob}
				/>
			) : null}
			<div
				ref={flowContainerRef}
				className={`content-creation-flow otv-flow-wrap relative min-h-0 flex-1 overflow-hidden${canvasTool === "pan" || spacePressed ? " otv-space-panning" : ""}`}
				data-connecting={connecting ? "true" : undefined}
				data-connect-channel={
					connectOrigin
						? getContentNodePortChannel(
								connectOrigin.nodeKind,
								connectOrigin.handleType === "target" ? "left" : "right",
							)
						: undefined
				}
				onDragEnter={handleCanvasDragEnter}
				onDragOver={handleCanvasDragOver}
				onDragLeave={handleCanvasDragLeave}
				onDrop={(event) => void handleCanvasDrop(event)}
				onPointerCancelCapture={finishBoxSelection}
			>
				<div
					ref={stageRef}
					className="relative h-full min-h-0 min-w-0 flex-1 transition-[margin-left] duration-200 ease-out"
					style={{ marginLeft: canvasMarginLeft }}
				>
							<ContentCanvasConnectingProvider
								connecting={connecting}
								origin={connectOrigin}
								pending={{
									downstreamNodeId: pendingMenu?.direction === "source" ? pendingMenu.nodeId : undefined,
									upstreamNodeId: pendingMenu?.direction === "target" ? pendingMenu.nodeId : undefined,
								}}
							>
			<ContentCanvasSelectionProvider count={activeSelectedNodeIds.length}>
					<ReactFlow<ContentFlowNode, Edge>
						defaultNodes={synchronizedNodes}
						defaultEdges={synchronizedEdges}
						nodeTypes={nodeTypes}
						edgeTypes={EDGE_TYPES}
						connectionLineComponent={ContentFlowingConnectionLine}
						defaultEdgeOptions={DEFAULT_EDGE_OPTIONS}
						// Keyboard delete is handled by host ShortcutScopeStack (usePluginShortcutScope).
						deleteKeyCode={null}
						proOptions={PRO_OPTIONS}
						onInit={onInit}
						onMove={(_event, viewport) => {
							scheduleViewportUpdate({ x: viewport.x, y: viewport.y, zoom: viewport.zoom });
						}}
						elevateNodesOnSelect={false}
						elevateEdgesOnSelect={false}
						onSelectionChange={onSelectionChange}
						onSelectionStart={onSelectionStart}
						onSelectionEnd={onSelectionEnd}
						onConnect={onConnect}
							onConnectStart={(_event, params) => {
								setConnecting(true);
								setConnectOrigin(() => {
									const fromNode = params.nodeId
										? project.graph.nodes.find((node) => node.id === params.nodeId)
										: undefined;
									if (!fromNode || !params.handleType) return null;
									return { nodeId: fromNode.id, nodeKind: fromNode.kind, handleType: params.handleType };
								});
							}}
							onConnectEnd={(event, state) => {
								setConnecting(false);
								setConnectOrigin(null);
								handleConnectEnd(event, state);
							}}
						isValidConnection={isValidConnection}
						selectionOnDrag={canvasInteraction.selectionOnDrag}
						selectionKeyCode={null}
						selectionMode={SelectionMode.Partial}
						panOnDrag={canvasInteraction.panOnDrag}
						nodesDraggable={canvasTool !== "pan"}
						nodesConnectable={canvasTool !== "pan"}
						elementsSelectable={canvasTool !== "pan"}
						minZoom={viewportConfig.minZoom}
						maxZoom={viewportConfig.maxZoom}
						defaultViewport={{ x: 0, y: 0, zoom: viewportConfig.defaultZoom }}
						zoomOnDoubleClick={false}
						zoomOnScroll={canvasInputMode !== "trackpad"}
						panOnScroll={canvasInputMode === "trackpad"}
						zoomOnPinch={canvasInputMode !== "mouse"}
						onNodeClick={onNodeClick}
						onNodeContextMenu={onNodeContextMenu}
						onEdgeContextMenu={onEdgeContextMenu}
						onPaneClick={onPaneClick}
						onPaneContextMenu={onPaneContextMenu}
						onNodeDrag={onNodeDrag}
						onNodeDragStop={onNodeDragStop}
					>
						{CANVAS_BACKGROUND}
						{viewMode === "canvas" ? (
							<>
								<AlignmentGuidesLayer ref={alignmentGuidesLayerRef} />
								{minimapElement}
							</>
						) : null}
					</ReactFlow>
				</ContentCanvasSelectionProvider>
			</ContentCanvasConnectingProvider>
				{viewMode === "canvas" ? (
					<>
				<SelectionToolbar
					nodeIds={activeSelectedNodeIds}
					allLocked={selectedProjectNodes.length > 0 && selectedProjectNodes.every((node) => node.locked)}
					onAlign={alignSelection}
					onLayout={layoutSelection}
					onRunSelected={() => {
						void (async () => {
							for (const nodeId of activeSelectedNodeIds) {
								await onRunNode(nodeId);
							}
						})();
					}}
					onDuplicate={() =>
						void onDispatch(activeSelectedNodeIds.map((nodeId) => ({ type: "node.duplicate", nodeId })))
					}
					onDelete={() => {
						const lockedIds = new Set(selectedProjectNodes.filter((node) => node.locked).map((node) => node.id));
						const deletableIds = activeSelectedNodeIds.filter((nodeId) => !lockedIds.has(nodeId));
						if (deletableIds.length === 0) return;
						void onDispatch(deletableIds.map((nodeId) => ({ type: "node.delete", nodeId })));
						applyNodeSelection(activeSelectedNodeIds.filter((nodeId) => lockedIds.has(nodeId)));
					}}
					onToggleLock={() => {
						const locked = !selectedProjectNodes.every((node) => node.locked);
						void onDispatch(activeSelectedNodeIds.map((nodeId) => ({ type: "node.lock", nodeId, locked })));
					}}
					onClearSelection={() => applyNodeSelection([])}
				/>
				<CanvasDock
					viewMode={viewMode}
					onOpenInteractive={() => {
						if (onOpenInteractiveLast) {
							onOpenInteractiveLast();
							return;
						}
						if (onOpenStudioPage) onOpenStudioPage("interactive");
						else onOpenWorkspaceTool?.("interactive");
					}}
					onViewModeChange={(mode) => {
						setViewMode(mode);
						if (mode === "storyboard") {
							setCanvasMenu(null);
							setPendingMenu(null);
							setContextMenu(null);
						}
					}}
					minimapVisible={minimapVisible}
					onToggleMinimap={() =>
						setMinimapVisible((value) => {
							const next = !value;
							try {
								localStorage.setItem("astravia.content.minimapVisible", String(next));
							} catch {
								// ignore storage failures
							}
							return next;
						})
					}
					activeTool={canvasTool}
					onAutoLayout={autoLayoutAll}
					onToolChange={setCanvasTool}
					zoomPercent={Math.round(canvasZoom * 100)}
					onSetZoom={setZoomPercent}
					onFitView={() => void flowInstanceRef.current?.fitView({ duration: 240, padding: 0.16 })}
					nodeCount={project.graph.nodes.length}
					runCount={runningNodeCount}
					runDisabledReason={runDisabledReason}
					onRunAll={onRunAll}
					onRunNodeIds={onRunNodeIds}
					directorBranches={directorBranches}
					inputMode={canvasInputMode}
					onInputModeChange={setCanvasInputMode}
				/>
					</>
				) : null}
				{viewMode === "storyboard" ? (
					<div className="otv-sb-stage" data-testid="storyboard-stage">
						<StoryboardView
							nodes={project.graph.nodes}
							assets={project.assets}
							assetPreviewUrls={assetPreviewUrls}
							assetKinds={storyboardAssetKinds}
							timeline={project.timeline}
							subtitleCues={project.timeline.subtitles ?? []}
							projectTitle={project.workflow.title}
							aspectRatio={
								(project.workflow as { aspectRatio?: string }).aspectRatio ??
								project.graph.nodes.find((node) => node.kind === "video-generator" || node.kind === "editor")
									?.data.aspectRatio ??
								"16:9"
							}
							onFocusNode={(nodeId) => {
								setViewMode("canvas");
								applyNodeSelection([nodeId]);
								focusNodes([nodeId]);
							}}
							onBackToCanvas={() => setViewMode("canvas")}
							onOpenInteractive={() => {
								if (onOpenInteractiveLast) {
									onOpenInteractiveLast();
									return;
								}
								if (onOpenStudioPage) onOpenStudioPage("interactive");
								else onOpenWorkspaceTool?.("interactive");
							}}
							onAddNode={(kind) => addNode(kind)}
							onUploadAssets={onUploadAssets}
							onRenameNode={async (nodeId, name) => {
								await onDispatch([{ type: "node.rename", nodeId, name }]);
							}}
							onDuplicateNode={actions.onDuplicate}
							onDeleteNode={actions.onDelete}
							onRenderStoryboard={onRenderStoryboard}
							onApplyConsistency={async (patch) => {
								const targets = project.graph.nodes.filter(
									(node) =>
										node.kind === "image-generator" ||
										node.kind === "video-generator" ||
										node.kind === "audio-generator",
								);
								if (targets.length === 0) return;
								await onDispatch(
									targets.map((node) => ({
										type: "node.update" as const,
										nodeId: node.id,
										data: {
											...(patch.aspectRatio ? { aspectRatio: patch.aspectRatio } : {}),
											...(patch.providerId ? { providerId: patch.providerId } : {}),
											...(patch.modelId ? { modelId: patch.modelId } : {}),
										},
									})),
								);
							}}
						/>
					</div>
				) : null}
				{viewMode === "canvas" && singleSelectedFlowNode ? <NodeParamDock
						key={singleSelectedFlowNode.id}
						node={singleSelectedFlowNode}
						focusPromptRequest={promptFocus.nodeId === singleSelectedFlowNode.id ? promptFocus.count : 0}
						{...dockAnchorProps}
					/> : null}
				</div>
				<GraphOverlayLayer
					onOpenWorkspaceTool={onOpenWorkspaceTool}
					onOpenStudioPage={onOpenStudioPage}
					onAutoLayout={autoLayoutAll}
					selectedNodeIds={activeSelectedNodeIds}
					nodes={project.graph.nodes.map((node) => {
						const assetId =
							node.data.assetId ??
							node.data.assetIds?.find((candidate) => project.assets.some((asset) => asset.id === candidate));
						const asset = assetId ? project.assets.find((candidate) => candidate.id === assetId) : undefined;
						const thumbUrl = asset ? (assetPreviewUrls.get(asset.id) ?? asset.previewUrl) : undefined;
						return {
							id: node.id,
							name: (() => {
								const raw = node.name?.trim() ?? "";
								const ordinal = parseDefaultKindNodeName(node.kind, raw);
								if (ordinal !== null) return `${t(`node.kind.${node.kind}`)}${ordinal ? ` ${ordinal}` : ""}`;
								return raw || t(`node.kind.${node.kind}`);
							})(),
							kind: node.kind,
							status: node.status,
							thumbUrl,
							assetKind: asset?.kind,
							modelId: node.data.modelId,
							prompt: resolveNodeExecutionPrompt(project, node),
							locked: Boolean(node.locked),
						};
					})}
					assets={project.assets.map((asset) => ({
						id: asset.id,
						name: asset.name,
						kind: asset.kind,
						source: asset.blobId ? ("local" as const) : ("generated" as const),
						previewUrl: assetPreviewUrls.get(asset.id) ?? asset.previewUrl,
						duration: asset.duration,
					}))}
					onRunNode={(nodeId) => void onRunNode(nodeId)}
					onAddAssetToCanvas={(assetId) => addAssetToCanvas(assetId)}
					onUploadAssets={onUploadAssets}
					onFocusNode={(nodeId) => {
						applyNodeSelection([nodeId]);
						focusNodes([nodeId]);
					}}
					onAddNamedNode={(kind, name, center) => addNode(kind, center, name)}
					onAddPromptNode={(name, prompt) => addNode("prompt", undefined, name, { prompt })}
					onApplyMaterialPreset={applyMaterialPreset}
					onSidePanelLayoutChange={setSidePanelLayout}
					onOpenSettings={onOpenSettings}
					keybindings={keybindings}
					storyboardActive={viewMode === "storyboard"}
					activeTool={canvasTool}
					nodeCount={project.graph.nodes.length}
					canvasMenu={canvasMenu}
					pendingMenu={pendingMenu}
					contextMenu={contextMenu}
					contextNodeLocked={Boolean(
						contextMenu?.type === "node" && project.graph.nodes.find((node) => node.id === contextMenu.nodeId)?.locked,
					)}
					canUndo={history.canUndo}
					canRedo={history.canRedo}
					onUndo={() => void onUndo()}
					onRedo={() => void onRedo()}
					onAddNode={addNode}
					onToolChange={setCanvasTool}
					onCreateConnectedNode={createConnectedNode}
					onCloseCanvasMenu={() => setCanvasMenu(null)}
					onClosePendingMenu={() => setPendingMenu(null)}
					onDuplicateNode={actions.onDuplicate}
					onBranchNode={(nodeId) => void actions.onBranchNode?.(nodeId)}
					onToggleNodeLock={actions.onToggleLock}
					onDeleteNode={actions.onDelete}
					onDeleteEdge={(edgeId) => void onDispatch([{ type: "edge.delete", edgeId }])}
					onCloseContextMenu={() => setContextMenu(null)}
				/>
				{viewMode === "canvas" && branchCompareOpen && directorBranches ? (
					<BranchCompareDialog
						branches={directorBranches}
						nodes={project.graph.nodes}
						assets={project.assets}
						assetPreviewUrls={assetPreviewUrls}
						onLocateNode={(nodeId) => {
							setBranchCompareOpen(false);
							applyNodeSelection([nodeId]);
							focusNodes([nodeId]);
						}}
						onClose={() => setBranchCompareOpen(false)}
					/>
				) : null}
				{viewMode === "canvas" && (canvasDropActive || importingCanvasDrop) ? (
					<div className="otv-canvas-drop-overlay">
						<div className="otv-canvas-drop-pill">
							<span className="icon-[lucide--folder-input] block size-4 text-muted-foreground" aria-hidden="true" />
							<span>{t(importingCanvasDrop ? "assetNode.importing" : "canvas.drop.createAsset")}</span>
						</div>
					</div>
				) : null}
			</div>
		</div>
	);
}
