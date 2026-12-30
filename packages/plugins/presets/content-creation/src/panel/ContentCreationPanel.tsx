import { useActivityTab, usePromptAttachment, useTranslation } from "@astravia-org/plugin-sdk";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ContentProjectCommand } from "../project/commands";
import type { ContentHistoryMetadata, ContentProjectHistoryView } from "../project/history";
import type { ContentProjectDocument } from "../project/types";
import type { ContentCanvasState } from "../project/repository";
import type { ImportedContentAsset, ImportedContentReference } from "../generation/types";
import type { ContentImageEditRequest } from "../image-edit/image-edit-document";
import type { ContentCreationPluginRuntime } from "../plugin/runtime";
import {
	ContentCreationRuntimeProvider,
	useContentCreationRuntime,
} from "../plugin/runtime-context";
import { GraphWorkspace } from "../canvas/GraphWorkspace";
import {
	closeCanvasTab,
	closedCanvasTabIds,
	nextCanvasTabAfterClose,
	restoreCanvasTab,
} from "../canvas/canvas-tab-store";
import { CanvasDocumentTabs } from "../canvas/CanvasDocumentTabs";
import { createImportedMediaData, createImportedMediaFileBatch } from "../node/imported-media-file";
import { RemakeWorkbench } from "../remake/RemakeWorkbench";
import { ContentStudioHub, type StudioPage } from "../studio/ContentStudioHub";
import {
	closeStoryTab,
	isStoryTabClosed,
	rememberLastStory,
} from "../interactive/InteractiveStoryWorkbench";
import { Director3DWorkbench } from "../studio/Director3DWorkbench";
import { resolveSubtitleStyle } from "../timeline/editor-filters";
import type { ContentScriptShot, ContentStage3DNodeData } from "../project/types";
import type { ContentStoryEntity } from "../agent/entity-extraction";
import type { RemakePlan } from "../remake/remake-plan";
import { parseDefaultKindNodeName } from "../project/node-semantics";
import { resolveNodeExecutionPrompt } from "../node/prompt-sources";
import { formatDirectorOutputText } from "../node/director-output";
import {
	buildScriptGenerationPrompt,
	parseScriptGenerationResponse,
	resolveScriptSourceText,
} from "../node/script-generation";
import { canvasAssetScopeKey, collectCanvasAssets } from "../canvas/canvas-asset-scope";
import { isStaleContentCommandError } from "../project/dispatch-errors";
import { VideoEditorWorkbench } from "../studio/VideoEditorWorkbench";
import {
	CONTENT_SELECTION_PROMPT_ATTACHMENT_ID,
	createContentSelectionPromptAttachment,
	isCurrentContentSelectionPromptAttachment,
} from "../plugin/selection-prompt-context";

export function ContentCreationPanel({ runtime }: { runtime: ContentCreationPluginRuntime }) {
	return (
		<ContentCreationRuntimeProvider runtime={runtime}>
			<ContentCreationPanelContent />
		</ContentCreationRuntimeProvider>
	);
}

function ContentCreationPanelContent() {
	const runtime = useContentCreationRuntime();
	const { cwd } = useActivityTab();
	const { t } = useTranslation();
	const [project, setProject] = useState<ContentProjectDocument | null>(null);
	const [history, setHistory] = useState<ContentProjectHistoryView>(() => workspaceHistoryEmpty());
	const [error, setError] = useState<string | null>(null);
	const [assetPreviewUrls, setAssetPreviewUrls] = useState<ReadonlyMap<string, string>>(new Map());
	const [directorEntities, setDirectorEntities] = useState<readonly ContentStoryEntity[]>([]);
	const [selectedNodeIds, setSelectedNodeIds] = useState<readonly string[]>([]);
	const [modelRevision, setModelRevision] = useState(0);
	const [studioPage, setStudioPage] = useState<StudioPage | null>(null);
	const [storyboardViewActive, setStoryboardViewActive] = useState(false);
	const [viewModeRequest, setViewModeRequest] = useState<{ mode: "canvas" | "storyboard"; seq: number }>();
	const [restoreInteractiveLast, setRestoreInteractiveLast] = useState(false);
	const [interactiveStoryTabs, setInteractiveStoryTabs] = useState<
		Array<{ id: string; title: string; updatedAt: string }>
	>([]);
	const [nodeWorkbench, setNodeWorkbench] = useState<"editor" | "director3d" | "remake-editor" | null>(null);
	const [closedCanvasIds, setClosedCanvasIds] = useState<readonly string[]>(() => closedCanvasTabIds(cwd));
	const [canvasState, setCanvasState] = useState<ContentCanvasState>({
		activeCanvasId: "default",
		canvases: [{ id: "default", name: "" }],
	});
	const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
	const [directorLaunch, setDirectorLaunch] = useState<{
		sourceNodeId?: string;
		initialStageData?: ContentStage3DNodeData;
		initialTab?: "scene" | "actors" | "cameras" | "props" | "light" | "snapshots";
		initialModelCodeOpen?: boolean;
		autoSyncCameras?: boolean;
	} | null>(null);
	const [editorInitialTab, setEditorInitialTab] = useState<"canvas" | "assets" | "subtitles">("canvas");
	const promptAttachment = usePromptAttachment();
	const directorRunsRef = useRef(new Set<string>());
	const scriptRunsRef = useRef(new Set<string>());
	const runControllersRef = useRef(new Map<string, AbortController>());
	const publishedSelectionRef = useRef<string | null>(null);
	const dismissedSelectionRef = useRef<string | null>(null);
	const previousSelectionRef = useRef("");
	const workspace = runtime.workspace;
	const generation = runtime.generation;

	// Respond to runtime.requestCanvasViewMode(...) calls from studio views (e.g. Remake stage "Open storyboard").
	useEffect(() => {
		return runtime.subscribeCanvasViewMode((mode) => {
			setViewModeRequest((previous) => ({ mode, seq: (previous?.seq ?? 0) + 1 }));
		});
	}, [runtime]);
	const assetPreviewResolver = runtime.assetPreviewResolver;
	const refreshDirectorEntities = useCallback(
		(projectId: string | undefined) => {
			if (!projectId) {
				setDirectorEntities([]);
				return Promise.resolve<readonly ContentStoryEntity[]>([]);
			}
			return runtime
				.readPluginJson(projectEntitiesStorageKey(projectId))
				.then((raw) => {
					const entities = parseStoredDirectorEntities(raw);
					setDirectorEntities(entities);
					return entities;
				})
				.catch(() => {
					setDirectorEntities([]);
					return [] as readonly ContentStoryEntity[];
				});
		},
		[runtime],
	);
	useEffect(() => {
		void refreshDirectorEntities(project?.projectId);
	}, [project?.projectId, refreshDirectorEntities]);
	const models = useMemo(() => generation.listModels(), [generation, modelRevision]);
	useEffect(() => {
		runtime.setSelectedNodeIds(selectedNodeIds);
	}, [runtime, selectedNodeIds]);
	const selectionSignature = useMemo(
		() => `${project?.projectId ?? ""}\u0000${[...selectedNodeIds].sort().join("\u0001")}`,
		[project?.projectId, selectedNodeIds],
	);
	const selectionAttachment = useMemo(() => {
		if (!project || selectedNodeIds.length === 0) return null;
		const selectedNodes = project.graph.nodes.filter((node) => selectedNodeIds.includes(node.id));
		if (selectedNodes.length === 0) return null;
		// 输入框逐条画出条目，所以按节点给名字；label 只是没有 labels 时的回退说法。
		const names = selectedNodes.map((node) => {
			const raw = node.name?.trim() ?? "";
			const ordinal = parseDefaultKindNodeName(node.kind, raw);
			if (ordinal !== null) return `${t(`node.kind.${node.kind}`)}${ordinal ? ` ${ordinal}` : ""}`;
			return raw || t(`node.kind.${node.kind}`);
		});
		const label = names.length === 1 ? names[0] : t("selection.count", { count: selectedNodes.length });
		return createContentSelectionPromptAttachment(project, selectedNodeIds, label, names);
	}, [project, selectedNodeIds, t]);

	useEffect(
		() => runtime.subscribeModels(() => setModelRevision((revision) => revision + 1)),
		[runtime],
	);

	useEffect(() => {
		const selectionChanged = previousSelectionRef.current !== selectionSignature;
		if (selectionChanged) {
			previousSelectionRef.current = selectionSignature;
			publishedSelectionRef.current = null;
			dismissedSelectionRef.current = null;
		}
		if (!selectionAttachment) {
			if (promptAttachment?.id === CONTENT_SELECTION_PROMPT_ATTACHMENT_ID) {
				runtime.publishPromptAttachment(null);
			}
			publishedSelectionRef.current = null;
			return;
		}
		if (promptAttachment && promptAttachment.id !== CONTENT_SELECTION_PROMPT_ATTACHMENT_ID) {
			publishedSelectionRef.current = null;
			return;
		}
		if (!promptAttachment && publishedSelectionRef.current === selectionSignature) {
			dismissedSelectionRef.current = selectionSignature;
			publishedSelectionRef.current = null;
			return;
		}
		if (dismissedSelectionRef.current === selectionSignature) return;
		if (isCurrentContentSelectionPromptAttachment(promptAttachment, selectionAttachment)) {
			publishedSelectionRef.current = selectionSignature;
			return;
		}
		runtime.publishPromptAttachment(selectionAttachment);
		publishedSelectionRef.current = selectionSignature;
	}, [promptAttachment, runtime, selectionAttachment, selectionSignature]);

	useEffect(
		() => () => {
			runtime.setSelectedNodeIds([]);
			runtime.publishPromptAttachment(null);
		},
		[runtime],
	);

	useEffect(() => {
		let active = true;
		setProject(workspace.getSnapshot(cwd));
		setHistory(workspace.getHistoryView(cwd));
		setSaveState(workspace.getSaveState(cwd));
		setSelectedNodeIds([]);
		setError(null);
		const unsubscribe = workspace.subscribe(cwd, () => {
			if (active) {
				setProject(workspace.getSnapshot(cwd));
				setHistory(workspace.getHistoryView(cwd));
			}
		});
		const unsubscribeSave = workspace.subscribeSave(cwd, () => {
			if (active) setSaveState(workspace.getSaveState(cwd));
		});
		void workspace
			.load(cwd)
			.then(() => generation.recoverActiveJobs(cwd))
			.catch((loadError) => {
				if (!active) return;
				setError(t("error.load"));
				runtime.notifyError(t("error.load"), loadError);
			});
		return () => {
			active = false;
			unsubscribe();
			unsubscribeSave();
		};
	}, [cwd, generation, runtime, t, workspace]);
	useEffect(() => {
		let active = true;
		let timer: ReturnType<typeof setTimeout> | undefined;
		let generation = 0;
		let signature: string | null = null;
		const apply = (next: typeof canvasState) => {
			// 画布列表只在增删改名/切换画布后变化；节点拖动、平移缩放、侧栏开关都会触发
			// workspace 订阅，若每次都写入新对象会让整块面板重渲染并带动宿主布局抖动。
			const nextSignature = `${next.activeCanvasId}\u0000${next.canvases
				.map((canvas) => `${canvas.id}\u0001${canvas.name}`)
				.join("\u0002")}`;
			if (nextSignature === signature) return;
			signature = nextSignature;
			setCanvasState(next);
		};
		const refreshNow = () => {
			const requestId = ++generation;
			void workspace
				.listCanvases(cwd)
				.then((next) => {
					// 快速连续切换/增删画布时，早发起的请求可能后返回；只接受最新一次的响应。
					if (active && requestId === generation) apply(next);
				})
				.catch(() => undefined);
		};
		const scheduleRefresh = () => {
			if (timer !== undefined) return;
			timer = setTimeout(() => {
				timer = undefined;
				refreshNow();
			}, 80);
		};
		refreshNow();
		const unsubscribe = workspace.subscribe(cwd, scheduleRefresh);
		return () => {
			active = false;
			if (timer !== undefined) clearTimeout(timer);
			unsubscribe();
		};
	}, [cwd, workspace]);
	useEffect(() => {
		setClosedCanvasIds(closedCanvasTabIds(cwd));
	}, [cwd]);
	useEffect(() => {
		let active = true;
		if (!cwd) {
			setInteractiveStoryTabs([]);
			return () => {
				active = false;
			};
		}
		void (runtime.interactiveStories?.load
			? runtime.interactiveStories.load(cwd, project?.workflow.title)
			: Promise.resolve([])
		)
			.then((stories) => {
				if (!active) return;
				setInteractiveStoryTabs(
					[...stories]
						.filter((story) => !isStoryTabClosed(cwd, story.id))
						.map((story) => ({ id: story.id, title: story.title, updatedAt: story.updatedAt }))
						.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)),
				);
			})
			.catch(() => {
				if (active) setInteractiveStoryTabs([]);
			});
		return () => {
			active = false;
		};
	}, [cwd, project?.projectId, project?.workflow.title, runtime, studioPage]);
	const canvasAssetScope = useMemo(() => (project ? collectCanvasAssets(project) : []), [project]);
	const canvasAssetScopeKeyValue = useMemo(
		() => (project ? canvasAssetScopeKey(project.cwd, canvasAssetScope) : ""),
		[canvasAssetScope, project],
	);
	const projectRef = useRef(project);
	projectRef.current = project;
	useEffect(() => {
		let active = true;
		const currentProject = projectRef.current;
		if (!currentProject || canvasAssetScopeKeyValue === "") {
			setAssetPreviewUrls((current) => (current.size === 0 ? current : new Map()));
			return () => {
				active = false;
			};
		}
		// Only resolve previews for the canvas asset working set; unrelated project assets
		// (timeline-only or other canvases) are not needed to paint this canvas.
		const assets = collectCanvasAssets(currentProject);
		void assetPreviewResolver.resolveAll(currentProject.cwd, assets).then((urls) => {
			if (active) {
				setAssetPreviewUrls((current) => (previewUrlMapsEqual(current, urls) ? current : urls));
			}
		});
		return () => {
			active = false;
		};
	}, [assetPreviewResolver, canvasAssetScopeKeyValue]);

	const dispatch = useCallback(
		async (commands: readonly ContentProjectCommand[], historyMetadata?: ContentHistoryMetadata) => {
			try {
				setError(null);
				await workspace.dispatch(cwd, commands, undefined, historyMetadata);
			} catch (dispatchError) {
				// Late async callbacks (auto-height/rAF/generation completion) may target a node the
				// user already deleted; that is a stale update, not a save failure.
				if (isStaleContentCommandError(dispatchError)) return;
				setError(t("error.save"));
				runtime.notifyError(t("error.save"), dispatchError);
			}
		},
		[cwd, runtime, t, workspace],
	);
	const runImageEdit = useCallback(
		async (nodeId: string, edit: ContentImageEditRequest) => {
			if (!cwd) {
				setError(t("error.outputWorkspaceRequired"));
				runtime.notifyError(t("error.outputWorkspaceRequired"), new Error("workspace is required"));
				return;
			}
			try {
				setError(null);
				await generation.runImageEdit(cwd, nodeId, edit);
			} catch (generationError) {
				if (isStaleContentCommandError(generationError)) return;
				setError(t("error.generate"));
				runtime.notifyError(t("error.generate"), generationError);
			}
		},
		[cwd, generation, runtime, t],
	);
	const retrySave = useCallback(async () => {
		try {
			await workspace.retrySave(cwd);
		} catch (retryError) {
			setError(t("error.save"));
			runtime.notifyError(t("error.save"), retryError);
		}
	}, [cwd, runtime, t, workspace]);
	const cancelJob = useCallback(
		async (jobId: string) => {
			try {
				await generation.cancelJob(cwd, jobId);
			} catch (cancelError) {
				if (isStaleContentCommandError(cancelError)) return;
				runtime.notifyError(t("error.cancelJob"), cancelError);
			}
		},
		[cwd, generation, runtime, t],
	);
	const cancelNodeAction = useCallback((nodeId: string) => {
		runControllersRef.current.get(nodeId)?.abort(new DOMException("cancelled", "AbortError"));
	}, []);
	const restoreHistory = useCallback(
		async (direction: "undo" | "redo") => {
			try {
				setError(null);
				if (direction === "undo") await workspace.undo(cwd);
				else await workspace.redo(cwd);
			} catch (historyError) {
				setError(t("error.historyRestore"));
				runtime.notifyError(t("error.historyRestore"), historyError);
			}
		},
		[cwd, runtime, t, workspace],
	);
	const switchCanvas = useCallback(
		(canvasId: string) => {
			if (!cwd) return;
			restoreCanvasTab(cwd, canvasId);
			setClosedCanvasIds((previous) => (previous.includes(canvasId) ? previous.filter((id) => id !== canvasId) : previous));
			void workspace.switchCanvas(cwd, canvasId).catch((switchError: unknown) => {
				runtime.notifyError(t("canvas.tabs.switchFailed"), switchError);
			});
		},
		[cwd, runtime, t, workspace],
	);
	const createCanvas = useCallback(
		(name: string) => {
			if (!cwd) return;
			void workspace
				.createCanvas(cwd, name)
				.then(({ canvas }) => {
					// Reflect the new canvas immediately instead of waiting for the debounced list refresh,
					// otherwise the tab bar briefly points at the previous canvas while the stage is empty.
					setCanvasState((current) => ({
						activeCanvasId: canvas.id,
						canvases: current.canvases.some((entry) => entry.id === canvas.id)
							? current.canvases
							: [...current.canvases, canvas],
					}));
				})
				.catch((createError: unknown) => {
					runtime.notifyError(t("canvas.tabs.createFailed"), createError);
				});
		},
		[cwd, runtime, t, workspace],
	);
	const renameCanvas = useCallback(
		(canvasId: string, name: string) => {
			if (!cwd) return;
			void workspace.renameCanvas(cwd, canvasId, name).catch((renameError: unknown) => {
				runtime.notifyError(t("canvas.tabs.rename"), renameError);
			});
		},
		[cwd, runtime, t, workspace],
	);
	const deleteCanvas = useCallback(
		async (canvasId: string) => {
			if (!cwd) throw new Error(t("error.outputWorkspaceRequired"));
			await workspace.deleteCanvas(cwd, canvasId);
		},
		[cwd, t, workspace],
	);
	const openCanvasIds = canvasState.canvases
		.filter((canvas) => !closedCanvasIds.includes(canvas.id) || canvas.id === canvasState.activeCanvasId)
		.map((canvas) => canvas.id);
	const requestCloseCanvasTab = useCallback(
		(canvas: { id: string; name: string; nodeCount: number }) => {
			if (!cwd) return;
			const nextCanvasId = nextCanvasTabAfterClose(canvasState.canvases, closedCanvasIds, canvas.id);
			// Keep at least one tab open; the last open canvas tab cannot be closed.
			if (!nextCanvasId) return;
			closeCanvasTab(cwd, canvas.id);
			setClosedCanvasIds((previous) => (previous.includes(canvas.id) ? previous : [...previous, canvas.id]));
			if (canvasState.activeCanvasId === canvas.id) {
				switchCanvas(nextCanvasId);
			}
		},
		[canvasState, closedCanvasIds, cwd, switchCanvas],
	);
	const runDirectorAction = useCallback(
		async (
			nodeId: string,
			action: "breakdown" | "characters",
			prompt: string,
			options: { aspectRatio?: string; quality?: string; autoBuild?: boolean; modelKey?: string },
		) => {
			if (directorRunsRef.current.has(nodeId)) return;
			directorRunsRef.current.add(nodeId);
			const controller = new AbortController();
			runControllersRef.current.set(nodeId, controller);
			const hasNode = Boolean(project?.graph.nodes.some((node) => node.id === nodeId));
			if (hasNode) {
				await dispatch(
					[
						{ type: "node.status", nodeId, status: "running" },
						{ type: "node.update", nodeId, data: { errorMessage: undefined } },
					],
					{ record: false },
				);
			}
			let succeeded = false;
			let cancelled = false;
			let failureMessage: string | null = null;
			try {
				if (!cwd) throw new Error(t("studio.remake.workspaceRequired"));
				if (!prompt.trim()) throw new Error(t("director.promptRequired"));
				if (typeof runtime.getModels === "function") {
					const catalog = await runtime.getModels().catch(() => null);
					if (catalog && catalog.models.length === 0) {
						throw new Error(t("nodeEditor.modelUnavailable"));
					}
				}
				const directorNode = project?.graph.nodes.find((node) => node.id === nodeId);
				const aspectRatio = options.aspectRatio ?? directorNode?.data.aspectRatio;
				const modelKey = options.modelKey ?? directorNode?.data.modelKey;
				const adapted = await runtime.adaptRemakePlan({
					sourceText: prompt,
					...(aspectRatio ? { aspectRatio } : {}),
					...(modelKey ? { modelKey } : {}),
					targetDurationSec: 60,
					signal: controller.signal,
				});
				if (!adapted.validation.ok) {
					throw new Error(t("director.validationFailed", { count: adapted.validation.issues.length }));
				}
				// The dock aspect selector is the source of truth for the adapted plan ratio.
				const plan = aspectRatio && adapted.plan.aspectRatio !== aspectRatio
					? { ...adapted.plan, aspectRatio }
					: adapted.plan;
				// Node execution writes the adapted shots/output back onto the director node so its eyebrow and downstream text readers see the result.
				const scriptShots = buildDirectorScriptShots(plan);
				const outputText = formatDirectorOutputText(scriptShots, {
					title: plan.adaptedTitle,
					labels: {
						title: t("director.output.title"),
						scene: t("director.output.scene"),
						camera: t("director.output.camera"),
						visual: t("director.output.visual"),
						dialogue: t("director.output.dialogue"),
					},
					separator: t("director.output.separator"),
				});
				if (hasNode) {
					await dispatch([{ type: "node.update", nodeId, data: { scriptShots, outputText } }]);
				}
				if (action === "breakdown") {
					if (options.autoBuild === false) {
						runtime.notify(t("director.planReady", { title: plan.adaptedTitle }));
						succeeded = true;
						return;
					}
					const applied = await runtime.applyRemakePlan(cwd, plan, {
						idPrefix: `director-${crypto.randomUUID().slice(0, 6)}`,
						characterLabel: t("remake.node.character"),
						sceneLabel: t("remake.node.scene"),
						shotLabel: t("remake.node.shot"),
						outputLabel: t("remake.node.output"),
						...(hasNode ? { directorNodeId: nodeId } : {}),
					});
					// Bind generated shot nodes so branch derivation knows the current shot branch.
					const boundShots = scriptShots.map((shot, index) => ({
						...shot,
						...(applied.nodeMap.shotPrompts[index] ? { promptNodeId: applied.nodeMap.shotPrompts[index] } : {}),
						...(applied.nodeMap.shotVideos[index] ? { videoNodeId: applied.nodeMap.shotVideos[index] } : {}),
					}));
					if (hasNode) {
						await dispatch([{ type: "node.update", nodeId, data: { scriptShots: boundShots } }]);
					}
					runtime.notify(t("director.breakdownDone", { shots: plan.shots.length, nodes: applied.nodeCount }));
					succeeded = true;
					return;
				}
				const baseX = (directorNode?.position.x ?? 320) + 360;
				const baseY = directorNode?.position.y ?? 200;
				const commands = plan.characters.map((character, index) => ({
					type: "node.add" as const,
					node: {
						id: crypto.randomUUID(),
						kind: "prompt" as const,
						name: `角色 · ${character.name}`,
						purpose: character.role,
						position: { x: baseX, y: baseY + index * 170 },
						data: {
							prompt: [
								character.name,
								character.role,
								character.description,
								character.visualPrompt,
								character.voiceStyle ? `声线：${character.voiceStyle}` : undefined,
							]
								.filter(Boolean)
								.join("\n"),
						},
					},
				}));
				if (commands.length === 0) throw new Error(t("director.noCharacters"));
				await dispatch(commands);
				if (project?.projectId) {
					const key = projectEntitiesStorageKey(project.projectId);
					const existing = parseStoredDirectorEntities(await runtime.readPluginJson(key).catch(() => null));
					const merged = mergeDirectorEntities(existing, plan);
					await runtime.writePluginJson(key, merged).catch(() => undefined);
					setDirectorEntities(merged);
				}
				runtime.notify(t("director.charactersDone", { count: commands.length }));
				succeeded = true;
			} catch (directorError) {
				if (controller.signal.aborted) {
					cancelled = true;
					return;
				}
				failureMessage = directorError instanceof Error ? directorError.message : String(directorError);
				runtime.notifyError(t("error.director"), directorError);
				throw directorError;
			} finally {
				if (runControllersRef.current.get(nodeId) === controller) {
					runControllersRef.current.delete(nodeId);
				}
				if (hasNode) {
					const commands: ContentProjectCommand[] = [
						{ type: "node.status", nodeId, status: succeeded || cancelled ? "idle" : "failed" },
					];
					if (!succeeded && !cancelled && failureMessage) {
						commands.push({ type: "node.update", nodeId, data: { errorMessage: failureMessage } });
					}
					await dispatch(commands, { record: false });
				}
				directorRunsRef.current.delete(nodeId);
			}
		},
		[cwd, dispatch, project?.graph.nodes, project?.projectId, runtime, t],
	);
	const runScriptAction = useCallback(
		async (
			nodeId: string,
			action: "generate" | "characters",
			prompt: string,
			options: { modelKey?: string } = {},
		) => {
			if (scriptRunsRef.current.has(nodeId)) return;
			scriptRunsRef.current.add(nodeId);
			const controller = new AbortController();
			runControllersRef.current.set(nodeId, controller);
			const hasNode = Boolean(project?.graph.nodes.some((node) => node.id === nodeId));
			if (hasNode) {
				await dispatch(
					[
						{ type: "node.status", nodeId, status: "running" },
						{ type: "node.update", nodeId, data: { errorMessage: undefined } },
					],
					{ record: false },
				);
			}
			let succeeded = false;
			let cancelled = false;
			let failureMessage: string | null = null;
			try {
				const scriptNode = project?.graph.nodes.find((node) => node.id === nodeId);
				const sourceText = prompt.trim() || resolveScriptSourceText(scriptNode?.data ?? {});
				if (!sourceText) throw new Error(t("node.script.sourceRequired"));
				if (typeof runtime.getModels === "function") {
					const catalog = await runtime.getModels().catch(() => null);
					if (catalog && catalog.models.length === 0) {
						throw new Error(t("nodeEditor.modelUnavailable"));
					}
				}
				const modelKey = options.modelKey ?? scriptNode?.data.modelKey;
				if (action === "generate") {
					const generationPrompt = buildScriptGenerationPrompt(sourceText);
					const response = await runtime.completeRemakeText({
						...(modelKey ? { modelKey } : {}),
						systemPrompt: generationPrompt.systemPrompt,
						prompt: generationPrompt.prompt,
						signal: controller.signal,
					});
					const parsed = parseScriptGenerationResponse(response.text, sourceText);
					const outputText =
						parsed.outputText ??
						formatDirectorOutputText(parsed.scriptShots, {
							labels: {
								title: t("director.output.title"),
								scene: t("director.output.scene"),
								camera: t("director.output.camera"),
								visual: t("director.output.visual"),
								dialogue: t("director.output.dialogue"),
							},
							separator: t("director.output.separator"),
						});
					if (hasNode) {
						await dispatch([
							{ type: "node.update", nodeId, data: { scriptShots: parsed.scriptShots, outputText } },
						]);
					}
					runtime.notify(t("node.script.generated", { count: parsed.scriptShots.length }));
					succeeded = true;
					return;
				}
				const extraction = await runtime.extractContentEntities({
					text: sourceText,
					...(modelKey ? { modelKey } : {}),
					signal: controller.signal,
				});
				const existing = projectEntitiesStorageKey(project?.projectId ?? "");
				const stored = project?.projectId
					? parseStoredDirectorEntities(await runtime.readPluginJson(existing).catch(() => null))
					: [];
				const merged = mergeScriptEntities(stored, extraction.entities);
				const existingNodeNames = new Set(
					(project?.graph.nodes ?? []).map((node) => node.name?.trim().toLowerCase() ?? ""),
				);
				const baseX = (scriptNode?.position.x ?? 320) + 420;
				const baseY = scriptNode?.position.y ?? 200;
				const created = extraction.entities.filter(
					(entity) => entity.kind === "character" && !existingNodeNames.has(entity.name.trim().toLowerCase()),
				);
				const commands: ContentProjectCommand[] = created.map((entity, index) => ({
					type: "node.add",
					node: {
						id: crypto.randomUUID(),
						kind: "prompt",
						name: entity.name,
						purpose: `character: ${entity.description}`.slice(0, 200),
						position: { x: baseX, y: baseY + index * 170 },
						data: { prompt: entity.visualPrompt || entity.description },
					},
				}));
				if (commands.length > 0) await dispatch(commands);
				if (project?.projectId) {
					await runtime.writePluginJson(existing, merged).catch(() => undefined);
					setDirectorEntities(merged);
				}
				runtime.notify(t("node.script.extractDone", { count: extraction.entities.length }));
				succeeded = true;
			} catch (scriptError) {
				if (controller.signal.aborted) {
					cancelled = true;
					return;
				}
				failureMessage = scriptError instanceof Error ? scriptError.message : String(scriptError);
				runtime.notifyError(t("error.script"), scriptError);
				throw scriptError;
			} finally {
				if (runControllersRef.current.get(nodeId) === controller) {
					runControllersRef.current.delete(nodeId);
				}
				if (hasNode) {
					const commands: ContentProjectCommand[] = [
						{ type: "node.status", nodeId, status: succeeded || cancelled ? "idle" : "failed" },
					];
					if (!succeeded && !cancelled && failureMessage) {
						commands.push({ type: "node.update", nodeId, data: { errorMessage: failureMessage } });
					}
					await dispatch(commands, { record: false });
				}
				scriptRunsRef.current.delete(nodeId);
			}
		},
		[dispatch, project, runtime, t],
	);
	const runNode = useCallback(
		async (nodeId: string) => {
			const node = project?.graph.nodes.find((candidate) => candidate.id === nodeId);
			if (node?.kind === "director" && project) {
				const prompt = resolveNodeExecutionPrompt(project, node);
				if (!prompt.trim()) {
					runtime.notify(t("director.promptRequired"));
					return;
				}
				try {
					await runDirectorAction(nodeId, "breakdown", prompt, {
						autoBuild: node.data.autoCreateWorkflow !== false,
					});
				} catch {
					// runDirectorAction already reported the failure.
				}
				return;
			}
			if (node?.kind === "script" && project) {
				const prompt = resolveNodeExecutionPrompt(project, node);
				if (!prompt.trim() && !resolveScriptSourceText(node.data)) {
					runtime.notify(t("node.script.sourceRequired"));
					return;
				}
				try {
					await runScriptAction(nodeId, "generate", prompt, {
						...(node.data.modelKey ? { modelKey: node.data.modelKey } : {}),
					});
				} catch {
					// runScriptAction already reported the failure.
				}
				return;
			}
			if (!cwd) {
				setError(t("error.outputWorkspaceRequired"));
				runtime.notifyError(t("error.outputWorkspaceRequired"), new Error("workspace is required"));
				return;
			}
			try {
				setError(null);
				await generation.runNode(cwd, nodeId);
			} catch (generationError) {
				// A job/node removed by clearing or replacing the canvas is a stale callback, not a failure.
				if (isStaleContentCommandError(generationError)) return;
				// The job owns the async user-facing error; synchronous preflight failures still need a visible reason.
				console.error("[plugin:content-creation] generation failed", generationError);
				const message = generationError instanceof Error ? generationError.message : String(generationError);
				if (message.includes("requires a prompt") || message.includes("requires a workspace output directory")) {
					const key = message.includes("prompt") ? "error.promptRequired" : "error.outputWorkspaceRequired";
					setError(t(key));
					runtime.notifyError(t(key), new Error(t(key)));
					return;
				}
				setError(t("error.generate"));
				runtime.notifyError(t("error.generate"), generationError);
			}
		},
		[cwd, generation, project, runDirectorAction, runScriptAction, runtime, t],
	);
	const runAllNodes = useCallback(() => {
		if (!cwd) return;
		void (async () => {
			const nodes = project?.graph.nodes ?? [];
			let ranDirector = false;
			let ranScript = false;
			for (const node of nodes) {
				if (node.kind !== "script" || !project) continue;
				const prompt = resolveNodeExecutionPrompt(project, node);
				if (!prompt.trim() && !resolveScriptSourceText(node.data)) continue;
				try {
					await runScriptAction(node.id, "generate", prompt, {
						...(node.data.modelKey ? { modelKey: node.data.modelKey } : {}),
					});
					ranScript = true;
				} catch {
					// runScriptAction already reported the failure; continue with remaining nodes.
				}
			}
			for (const node of nodes) {
				if (node.kind !== "director" || !project) continue;
				const prompt = resolveNodeExecutionPrompt(project, node);
				if (!prompt.trim()) continue;
				try {
					await runDirectorAction(node.id, "breakdown", prompt, {
						autoBuild: node.data.autoCreateWorkflow !== false,
					});
					ranDirector = true;
				} catch {
					// runDirectorAction already reported the failure; continue with remaining nodes.
				}
			}
			const hasGenerationNodes = nodes.some(
				(node) =>
					node.kind === "image-generator" ||
					node.kind === "video-generator" ||
					node.kind === "audio-generator",
			);
			if (!hasGenerationNodes && (ranDirector || ranScript)) return;
			await runtime.prepareAllGenerationRun(cwd);
		})().catch((error: unknown) => {
			if (isStaleContentCommandError(error)) return;
			const message = error instanceof Error ? error.message : String(error);
			if (message.includes("no executable generation nodes")) {
				runtime.notify(t("error.noRunnableNodes"));
				return;
			}
			if (message.includes("requires a prompt")) {
				runtime.notifyError(t("error.promptRequired"), new Error(t("error.promptRequired")));
				return;
			}
			runtime.notifyError(t("error.generate"), error);
		});
	}, [cwd, project, runDirectorAction, runScriptAction, runtime, t]);
	const runScopedNodes = useCallback(
		(nodeIds: readonly string[]) => {
			if (!cwd) return;
			void (async () => {
				const nodes = project?.graph.nodes ?? [];
				for (const node of nodes) {
					if (node.kind !== "script" || !nodeIds.includes(node.id) || !project) continue;
					const prompt = resolveNodeExecutionPrompt(project, node);
					if (!prompt.trim() && !resolveScriptSourceText(node.data)) continue;
					try {
						await runScriptAction(node.id, "generate", prompt, {
							...(node.data.modelKey ? { modelKey: node.data.modelKey } : {}),
						});
					} catch {
						// runScriptAction already reported the failure.
					}
				}
				for (const node of nodes) {
					if (node.kind !== "director" || !nodeIds.includes(node.id) || !project) continue;
					const prompt = resolveNodeExecutionPrompt(project, node);
					if (!prompt.trim()) continue;
					try {
						await runDirectorAction(node.id, "breakdown", prompt, {
							autoBuild: node.data.autoCreateWorkflow !== false,
						});
					} catch {
						// runDirectorAction already reported the failure.
					}
				}
				const generatorIds = nodeIds.filter((nodeId) => {
					const node = nodes.find((candidate) => candidate.id === nodeId);
					return (
						node?.kind === "image-generator" ||
						node?.kind === "video-generator" ||
						node?.kind === "audio-generator"
					);
				});
				if (generatorIds.length === 0) return;
				await runtime.prepareRemakeGenerationRun(cwd, generatorIds);
			})().catch((error: unknown) => {
				if (isStaleContentCommandError(error)) return;
				const message = error instanceof Error ? error.message : String(error);
				if (message.includes("no executable generation nodes")) {
					runtime.notify(t("error.noRunnableNodes"));
					return;
				}
				if (message.includes("requires a prompt")) {
					runtime.notifyError(t("error.promptRequired"), new Error(t("error.promptRequired")));
					return;
				}
				runtime.notifyError(t("error.generate"), error);
			});
		},
		[cwd, project, runDirectorAction, runScriptAction, runtime, t],
	);
	const runSpawnAudioToVideo = useCallback(
		async (nodeId: string) => {
			const audioNode = project?.graph.nodes.find((node) => node.id === nodeId);
			if (!audioNode) return;
			const videoId = crypto.randomUUID();
			await dispatch([
				{
					type: "node.add",
					node: {
						id: videoId,
						kind: "video-generator",
						name: t("node.kind.video-generator"),
						position: { x: (audioNode.position.x ?? 0) + 440, y: audioNode.position.y ?? 0 },
						data: { duration: 5, resolution: "720p" },
					},
				},
				{ type: "edge.connect", source: nodeId, target: videoId, sourceHandle: "audio" },
			]);
		},
		[dispatch, project?.graph.nodes, t],
	);
	const runEditorAction = useCallback(
		async (
			nodeId: string,
			action: "open" | "quickCompose" | "mixCut" | "subtitleMode" | "batchDrama",
		) => {
			if (action === "open") {
				setEditorInitialTab("canvas");
				setNodeWorkbench("editor");
				return;
			}
			if (action === "subtitleMode") {
				if (project) {
					const node = project.graph.nodes.find((candidate) => candidate.id === nodeId);
					const commands: ContentProjectCommand[] = [];
					if (node && node.data.aspectRatio !== "9:16") {
						commands.push({ type: "node.update", nodeId, data: { ...node.data, aspectRatio: "9:16" } });
					}
					if ((project.timeline.subtitles ?? []).length === 0) {
						commands.push({
							type: "timeline.subtitle.add",
							subtitle: {
								startMs: 0,
								endMs: 2500,
								text: t("studio.remake.stage.subtitleExample"),
							},
						});
					}
					if (commands.length > 0) await dispatch(commands);
				}
				setEditorInitialTab("subtitles");
				setNodeWorkbench("editor");
				return;
			}
			if (action === "batchDrama") {
				if (cwd && project) {
					const node = project.graph.nodes.find((candidate) => candidate.id === nodeId);
					const sourceIds = new Set(
						project.graph.edges.filter((edge) => edge.target === nodeId).map((edge) => edge.source),
					);
					const existingClips = new Set(
						project.timeline.tracks.flatMap((track) => track.clips.map((clip) => clip.assetId)).filter(Boolean),
					);
					const commands: ContentProjectCommand[] = [];
					let videoStart =
						project.timeline.tracks
							.find((track) => track.id === "video-1")
							?.clips.reduce((max, clip) => Math.max(max, clip.start + clip.duration), 0) ?? 0;
					let videoIndex = 0;
					for (const source of project.graph.nodes.filter((candidate) => sourceIds.has(candidate.id))) {
						const assetIds =
							source.kind === "asset"
								? [source.data.assetId, ...(source.data.assetIds ?? [])].filter(Boolean)
								: [source.data.assetId].filter(Boolean);
						for (const assetId of assetIds as string[]) {
							if (existingClips.has(assetId)) continue;
							const asset = project.assets.find((item) => item.id === assetId);
							if (!asset || asset.kind === "audio") continue;
							const duration = asset.duration ?? 5;
							commands.push({
								type: "timeline.clip.add",
								clip: {
									trackId: "video-1",
									assetId,
									start: videoStart,
									duration,
									sourceIn: 0,
									speed: 1,
									contrast: 1.08,
									saturation: 0.92,
									...(videoIndex > 0 ? { transition: "fade" as const, transitionDuration: 0.4 } : {}),
								},
							});
							videoStart += duration;
							videoIndex += 1;
						}
					}
					if (node && node.data.aspectRatio !== "9:16") {
						commands.push({ type: "node.update", nodeId, data: { ...node.data, aspectRatio: "9:16" } });
					}
					if (commands.length > 0) await dispatch(commands);
				}
				setEditorInitialTab("canvas");
				setNodeWorkbench("editor");
				return;
			}
			if (!cwd) {
				runtime.notify(t("studio.remake.workspaceRequired"));
				return;
			}
			try {
				if (action === "mixCut") {
					if (project) {
						const node = project.graph.nodes.find((candidate) => candidate.id === nodeId);
						const sourceIds = new Set(
							project.graph.edges.filter((edge) => edge.target === nodeId).map((edge) => edge.source),
						);
						const sourceNodes = project.graph.nodes.filter((node) => sourceIds.has(node.id));
						const existingClips = new Set(
							project.timeline.tracks.flatMap((track) => track.clips.map((clip) => clip.assetId)).filter(Boolean),
						);
						const commands: ContentProjectCommand[] = [];
						let videoStart =
							project.timeline.tracks
								.find((track) => track.id === "video-1")
								?.clips.reduce((max, clip) => Math.max(max, clip.start + clip.duration), 0) ?? 0;
						let audioStart =
							project.timeline.tracks
								.find((track) => track.id === "audio-1")
								?.clips.reduce((max, clip) => Math.max(max, clip.start + clip.duration), 0) ?? 0;
						let videoIndex = 0;
						for (const source of sourceNodes) {
							const assetIds =
								source.kind === "asset"
									? [source.data.assetId, ...(source.data.assetIds ?? [])].filter(Boolean)
									: [source.data.assetId].filter(Boolean);
							for (const assetId of assetIds as string[]) {
								if (existingClips.has(assetId)) continue;
								const asset = project.assets.find((item) => item.id === assetId);
								if (!asset) continue;
								const isAudio = asset.kind === "audio";
								const duration = asset.duration ?? 5;
								commands.push({
									type: "timeline.clip.add",
									clip: {
										trackId: isAudio ? "audio-1" : "video-1",
										assetId,
										start: isAudio ? audioStart : videoStart,
										duration,
										sourceIn: 0,
										speed: 1,
										...(isAudio || videoIndex === 0
											? {}
											: { transition: "dissolve" as const, transitionDuration: 0.5 }),
									},
								});
								if (isAudio) audioStart += duration;
								else {
									videoStart += duration;
									videoIndex += 1;
								}
							}
						}
						if (node && node.data.aspectRatio !== "16:9") {
							commands.push({ type: "node.update", nodeId, data: { ...node.data, aspectRatio: "16:9" } });
						}
						if (commands.length > 0) await dispatch(commands);
					}
					setEditorInitialTab("canvas");
					setNodeWorkbench("editor");
					return;
				}
			} catch (error) {
				runtime.notifyError(t("timeline.export.failed"), error);
			}
		},
		[cwd, dispatch, project, runtime, t],
	);
	const renderTimelineFromStoryboard = useCallback(
		async (options?: { withSubtitles?: boolean }) => {
			if (!cwd || !project) return;
			const hasVideoClips = project.timeline.tracks.some(
				(track) => track.kind === "video" && track.clips.length > 0,
			);
			if (!hasVideoClips) return;
			const withSubtitles = options?.withSubtitles !== false;
			const subtitleStyle = resolveSubtitleStyle(
				{ fontSize: 32, color: "#ffffff", outlineColor: "#000000", alignment: "bottom" },
				project.timeline.subtitlePreset ?? "classic",
			);
			try {
				await runtime.renderTimeline(cwd, {
					subtitleCues: withSubtitles ? (project.timeline.subtitles ?? []) : [],
					subtitleStyle,
					fps: 30,
				});
			} catch (renderError) {
				runtime.notifyError(t("canvas.storyboard.renderFailed"), renderError);
			}
		},
		[cwd, project, runtime, t],
	);
	const syncStage3DCaptures = useCallback(
		async (
			nodeId: string | undefined,
			basePosition: { x: number; y: number },
			captures: { label: string; prompt: string; imageDataUrl: string }[],
			stageData: ContentStage3DNodeData | undefined,
		): Promise<string[]> => {
			if (!cwd || !captures.length) return [];
			const created = captures.map((capture) => ({
				id: crypto.randomUUID(),
				capture,
			}));
			try {
				await dispatch(
					captures.map((capture, index) => ({
						type: "node.add" as const,
						node: {
							id: created[index]!.id,
							kind: "asset" as const,
							name: `${capture.label} · 3D`,
							position: { x: basePosition.x + 420, y: basePosition.y + index * 190 },
							data: { prompt: capture.prompt },
						},
					})),
				);
				for (const item of created) {
					const imported = createImportedMediaData(
						item.capture.imageDataUrl,
						`camera-${Date.now()}-${item.id.slice(0, 6)}.png`,
					);
					if (!imported) throw new Error("invalid 3D capture image data");
					await generation.importAssets(cwd, item.id, [imported]);
				}
				const linked = created.map((item) => item.id);
				if (nodeId && stageData) {
					const cameras = Array.isArray(stageData.cameras) ? stageData.cameras : [];
					await dispatch([
						{
							type: "node.update",
							nodeId,
							data: {
								stage3d: {
									...stageData,
									cameras: cameras.map((camera, index) => ({
										...camera,
										...(linked[index] ? { linkedNodeId: linked[index] } : {}),
									})),
								} as ContentStage3DNodeData,
							},
						},
					]);
				}
				return linked;
			} catch (syncError) {
				runtime.notifyError(t("studio.d3d.snapshotFailed"), syncError);
				return [];
			}
		},
		[cwd, dispatch, generation, runtime, t],
	);
	const runStage3DAction = useCallback(
		(nodeId: string, action: "syncCameras" | "modelingCode") => {
			const node = project?.graph.nodes.find((candidate) => candidate.id === nodeId);
			const stage = node?.data.stage3d;
			if (action === "modelingCode") {
				setDirectorLaunch({ sourceNodeId: nodeId, initialStageData: stage, initialTab: "props", initialModelCodeOpen: true });
				setNodeWorkbench("director3d");
				return;
			}
			const cameras = Array.isArray(stage?.cameras) ? stage.cameras : [];
			if (cameras.length === 0) {
				runtime.notify(t("studio.d3d.noCameras"));
				return;
			}
			setDirectorLaunch({ sourceNodeId: nodeId, initialStageData: stage, initialTab: "cameras", autoSyncCameras: true });
			setNodeWorkbench("director3d");
		},
		[project?.graph.nodes, runtime, t],
	);
	const runStage3DAIBuild = useCallback(
		async (_nodeId: string, prompt: string) => {
			const brief = prompt.trim();
			if (!brief) {
				runtime.notify(t("node.stage3d.aiPromptRequired"));
				return;
			}
			if (!cwd) {
				runtime.notify(t("error.outputWorkspaceRequired"));
				return;
			}
			try {
				await runtime.askAgentBuild3D(cwd, brief);
				runtime.notify(t("node.stage3d.agentSent"));
			} catch (agentError) {
				runtime.notifyError(t("node.stage3d.agentFailed"), agentError);
				throw agentError;
			}
		},
		[cwd, runtime, t],
	);
	const importReferences = useCallback(
		async (nodeId: string, files: readonly ImportedContentReference[], slotId?: string) => {
			try {
				setError(null);
				await generation.importReferences(cwd, nodeId, files, slotId);
			} catch (importError) {
				setError(t("error.importReference"));
				runtime.notifyError(t("error.importReference"), importError);
			}
		},
		[cwd, generation, runtime, t],
	);
	const importAssets = useCallback(
		async (nodeId: string, files: readonly ImportedContentAsset[], historyMetadata?: ContentHistoryMetadata) => {
			try {
				setError(null);
				await generation.importAssets(cwd, nodeId, files, historyMetadata);
			} catch (importError) {
				setError(t("error.importAsset"));
				runtime.notifyError(t("error.importAsset"), importError);
			}
		},
		[cwd, generation, runtime, t],
	);

	if (!project) {
		return (
			<div className="flex h-full items-center justify-center bg-background text-[13px] text-muted-foreground">
				{error ?? t("state.loading")}
			</div>
		);
	}

	return (
		<div className="cc-canvas-root flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
			{error ? (
				<div
					className="cc-canvas-error-banner flex shrink-0 items-center justify-between gap-3 border-b border-destructive/40 bg-destructive/10 px-3.5 py-1.5 text-xs text-destructive"
					role="alert"
					data-testid="canvas-error-banner"
				>
					<span className="min-w-0 flex-1 break-words">{error}</span>
					<button
						type="button"
						className="cc-subbar-icon-btn shrink-0"
						title={t("action.close")}
						aria-label={t("action.close")}
						data-testid="canvas-error-close"
						onClick={() => setError(null)}
					>
						<span className="icon-[lucide--x] block size-3.5" aria-hidden="true" />
					</button>
				</div>
			) : null}
			{!studioPage && !nodeWorkbench && !storyboardViewActive ? (
				<div className="cc-canvas-doc-tabs" data-testid="canvas-document-tabs">
					<div className="cc-row1-tabs" role="tablist" aria-label={t("canvas.tabs.openDocuments")}>
						<CanvasDocumentTabs
							canvases={canvasState.canvases.filter((canvas) => openCanvasIds.includes(canvas.id))}
							activeCanvasId={canvasState.activeCanvasId}
							activeNodeCount={project?.graph.nodes.length}
							onSelect={switchCanvas}
							onRequestClose={requestCloseCanvasTab}
						/>
						{interactiveStoryTabs.map((story) => (
							<div
								key={`interactive:${story.id}`}
								role="tab"
								tabIndex={0}
								aria-selected={false}
								className="cc-tab-pill"
								data-testid={`interactive-doc-tab-${story.id}`}
								title={story.title}
								onClick={() => {
									rememberLastStory(cwd, story.id, "edit");
									setRestoreInteractiveLast(true);
									setStudioPage("interactive");
								}}
								onKeyDown={(event) => {
									if (event.key === "Enter" || event.key === " ") {
										event.preventDefault();
										rememberLastStory(cwd, story.id, "edit");
										setRestoreInteractiveLast(true);
										setStudioPage("interactive");
									}
								}}
							>
								<span className="icon-[lucide--clapperboard] block size-3 shrink-0" aria-hidden="true" />
								<span className="cc-tab-label">{story.title}</span>
								<button
									type="button"
									className="cc-tab-close"
									title={t("canvas.tabs.close")}
									aria-label={`${t("canvas.tabs.close")} · ${story.title}`}
									data-testid={`interactive-doc-tab-close-${story.id}`}
									onClick={(event) => {
										event.stopPropagation();
										closeStoryTab(cwd, story.id);
										setInteractiveStoryTabs((current) => current.filter((item) => item.id !== story.id));
									}}
								>
									<span className="icon-[lucide--x] block size-3" aria-hidden="true" />
								</button>
							</div>
						))}
					</div>
				</div>
			) : null}
			<main className="relative flex min-h-0 flex-1 overflow-hidden">
				<GraphWorkspace
					project={project}
					assetPreviewUrls={assetPreviewUrls}
					models={models}
					entities={directorEntities}
					canvasState={canvasState}
					canvasActive={!nodeWorkbench && !studioPage}
					covered={Boolean(nodeWorkbench || studioPage)}
					onViewModeChange={(mode) => setStoryboardViewActive(mode === "storyboard")}
					viewModeRequest={viewModeRequest}
					onSwitchCanvas={switchCanvas}
					onCreateCanvas={createCanvas}
					onRenameCanvas={renameCanvas}
					onDeleteCanvas={deleteCanvas}
					registerShortcutScope={runtime.registerShortcutScope}
					onDispatch={dispatch}
					history={history}
					onUndo={() => restoreHistory("undo")}
					onRedo={() => restoreHistory("redo")}
					onRunNode={runNode}
					onRunImageEdit={runImageEdit}
					onImportAssets={importAssets}
					onImportReferences={importReferences}
					onSelectedNodeIdsChange={setSelectedNodeIds}
					onOpenSettings={runtime.openSettings}
					onOpenWorkspaceTool={(tool) => {
						if (tool === "timeline") setNodeWorkbench("editor");
						else if (tool === "remake") setStudioPage("remake");
						else setStudioPage("interactive");
					}}
					onOpenStudioPage={(page) => {
						setRestoreInteractiveLast(false);
						setStudioPage(page);
					}}
					onUploadAssets={async (files) => {
						if (!cwd || files.length === 0) return;
						const { imported, failed } = await createImportedMediaFileBatch(files);
						if (imported.length === 0) {
							runtime.notifyError(t("canvas.assets.uploadFailed"), failed[0]?.error ?? new Error("no importable media"));
							return;
						}
						try {
							await generation.importProjectAssets(cwd, imported);
							if (failed.length > 0) {
								runtime.notify(t("canvas.assets.uploadSkipped", { count: failed.length }));
							}
						} catch (error) {
							runtime.notifyError(t("canvas.assets.uploadFailed"), error);
						}
					}}
					onOpenInteractiveLast={() => {
						setRestoreInteractiveLast(true);
						setStudioPage("interactive");
					}}
					onOpenNodeWorkbench={(target, nodeId, options) => {
						if (target === "remake") setStudioPage("remake");
						else if (target === "director3d") {
							const node = project?.graph.nodes.find((candidate) => candidate.id === nodeId);
							const sourceNodeId = node?.kind === "stage3d" ? node.id : options?.sourceNodeId;
							const initialStageData =
								node?.kind === "stage3d" ? node.data.stage3d : options?.initialStageData;
							setDirectorLaunch(
								sourceNodeId
									? {
											sourceNodeId,
											...(initialStageData ? { initialStageData } : {}),
											...(options?.initialTab ? { initialTab: options.initialTab } : {}),
											...(options?.initialModelCodeOpen ? { initialModelCodeOpen: true } : {}),
										}
									: null,
							);
							setNodeWorkbench("director3d");
						} else setNodeWorkbench(target);
					}}
					onStage3DAction={runStage3DAction}
					onStage3DAIBuild={runStage3DAIBuild}
					onEditorAction={runEditorAction}
					onDirectorAction={runDirectorAction}
					onScriptAction={runScriptAction}
					onSpawnAudioToVideo={runSpawnAudioToVideo}
					saveState={saveState}
					onRetrySave={retrySave}
					onCancelJob={cancelJob}
					onCancelNodeAction={cancelNodeAction}
					onRenderStoryboard={renderTimelineFromStoryboard}
					onRunAll={runAllNodes}
					onRunNodeIds={runScopedNodes}
					onSaveTemplate={(name) => {
						if (!cwd) {
							runtime.notify(t("error.outputWorkspaceRequired"));
							return;
						}
						void runtime
							.saveCustomTemplate(cwd, name)
							.then(() => runtime.notify(t("studio.templates.custom.saved")))
							.catch((saveError: unknown) =>
								runtime.notifyError(t("studio.templates.custom.saveFailed"), saveError),
							);
					}}
				/>
				{nodeWorkbench === "editor" ? (
					<div className="absolute inset-0 z-50 bg-background">
						<VideoEditorWorkbench
							runtime={runtime}
							cwd={cwd}
							project={project}
							initialTab={editorInitialTab}
							onClose={() => setNodeWorkbench(null)}
						/>
					</div>
				) : null}
				{nodeWorkbench === "director3d" ? (
					<div className="absolute inset-0 z-50 bg-background">
						<Director3DWorkbench
							initialStageData={directorLaunch?.initialStageData}
							sourceNodeId={directorLaunch?.sourceNodeId}
							initialTab={directorLaunch?.initialTab}
							initialModelCodeOpen={directorLaunch?.initialModelCodeOpen}
							autoSyncCameras={directorLaunch?.autoSyncCameras}
							onSyncCameras={async (captures, stageData) => {
								const source = directorLaunch?.sourceNodeId ? project?.graph.nodes.find((candidate) => candidate.id === directorLaunch.sourceNodeId) : undefined;
								const linked = await syncStage3DCaptures(directorLaunch?.sourceNodeId, source?.position ?? { x: 320, y: 200 }, captures, stageData as ContentStage3DNodeData);
								if (linked.length) runtime.notify(t("director.camerasSyncedToCanvas", { count: linked.length }));
								return linked;
							}}
							onClose={() => {
								setNodeWorkbench(null);
								setDirectorLaunch(null);
							}}
							onApplyPrompt={(name, prompt, imageDataUrl, stageData, sourceNodeId) => {
								if (stageData) {
									const payload = { prompt, stage3d: { ...(stageData as ContentStage3DNodeData), ...(imageDataUrl ? { snapshotUrl: imageDataUrl } : {}) } };
									if (sourceNodeId) {
										void dispatch([{ type: "node.update", nodeId: sourceNodeId, data: payload }]).then(() => {
											setNodeWorkbench(null);
											setDirectorLaunch(null);
										});
										return;
									}
									void dispatch([
										{
											type: "node.add",
											node: {
												kind: "stage3d",
												name: t("studio.d3d.nodeName"),
												position: { x: 320, y: 200 },
												data: payload,
											},
										},
									]).then(() => {
										setNodeWorkbench(null);
										setDirectorLaunch(null);
									});
									return;
								}
								if (imageDataUrl && cwd) {
									const nodeId = crypto.randomUUID();
									void (async () => {
										try {
											await dispatch([
												{
													type: "node.add",
													node: {
														id: nodeId,
														kind: "asset",
														name,
														position: { x: 320, y: 200 },
													},
												},
											]);
											const imported = createImportedMediaData(
												imageDataUrl,
												`stage3d-${Date.now()}.png`,
											);
											if (!imported) throw new Error("invalid 3D snapshot image data");
											await generation.importAssets(cwd, nodeId, [imported]);
											setNodeWorkbench(null);
										} catch (error) {
											runtime.notifyError(t("studio.d3d.snapshotFailed"), error);
										}
									})();
									return;
								}
								void dispatch([
									{
										type: "node.add",
										node: {
											kind: "prompt",
											name,
											position: { x: 320, y: 200 },
											data: { prompt },
										},
									},
								]).then(() => setNodeWorkbench(null));
							}}
						/>
					</div>
				) : null}
				{nodeWorkbench === "remake-editor" ? (
					<div className="absolute inset-0 z-50 flex flex-col bg-background">
						<div className="flex h-10 shrink-0 items-center gap-2 border-b border-border/60 px-3">
							<button
								type="button"
								className="rounded-lg border border-border/70 px-2.5 py-1 text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground"
								onClick={() => setNodeWorkbench(null)}
							>
								{t("studio.nav.backToCanvas")}
							</button>
							<button
								type="button"
								className="rounded-lg border border-border/70 px-2.5 py-1 text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground"
								onClick={() => {
									setNodeWorkbench(null);
									setStudioPage("remake");
								}}
							>
								{t("studio.nav.backToRemakeWorkspace")}
							</button>
							<span className="text-xs font-medium">{t("mode.remake")}</span>
						</div>
						<div className="min-h-0 flex-1 overflow-hidden">
							<RemakeWorkbench runtime={runtime} />
						</div>
					</div>
				) : null}
				{studioPage ? (
					<ContentStudioHub
						runtime={runtime}
						cwd={cwd}
						initialPage={studioPage}
						restoreInteractiveLast={restoreInteractiveLast}
						onClose={() => {
							setRestoreInteractiveLast(false);
							setStudioPage(null);
						}}
						onOpenRemakeEditor={() => {
							setStudioPage(null);
							setNodeWorkbench("remake-editor");
						}}
					/>
				) : null}
			</main>
		</div>
	);
}

function workspaceHistoryEmpty(): ContentProjectHistoryView {
	return { canUndo: false, canRedo: false };
}

function projectEntitiesStorageKey(projectId: string): string {
	return `projects/${encodeURIComponent(projectId)}/entities.json`;
}

function parseStoredDirectorEntities(raw: unknown): ContentStoryEntity[] {
	if (!Array.isArray(raw)) return [];
	const entities: ContentStoryEntity[] = [];
	for (const item of raw) {
		if (!item || typeof item !== "object") continue;
		const record = item as Record<string, unknown>;
		const name = typeof record.name === "string" ? record.name.trim() : "";
		if (!name) continue;
		const kind = record.kind === "scene" || record.kind === "prop" ? record.kind : "character";
		const id = typeof record.id === "string" && record.id ? record.id : `ent-${entities.length + 1}`;
		entities.push({
			id,
			name,
			kind,
			description: typeof record.description === "string" ? record.description : name,
			visualPrompt: typeof record.visualPrompt === "string" ? record.visualPrompt : name,
			...(typeof record.voiceId === "string" && record.voiceId ? { voiceId: record.voiceId } : {}),
		});
	}
	return entities;
}

function mergeDirectorEntities(existing: readonly ContentStoryEntity[], plan: RemakePlan): ContentStoryEntity[] {
	const merged = [...existing];
	const upsert = (entity: ContentStoryEntity) => {
		const index = merged.findIndex(
			(candidate) => candidate.name.toLowerCase() === entity.name.toLowerCase() && candidate.kind === entity.kind,
		);
		if (index >= 0) merged[index] = { ...merged[index], ...entity, id: merged[index]?.id ?? entity.id };
		else merged.push(entity);
	};
	for (const character of plan.characters) {
		upsert({
			id: `ent-${character.id}`,
			name: character.name,
			kind: "character",
			description: character.description || character.role || character.name,
			visualPrompt: character.visualPrompt || character.name,
			...(character.voiceStyle ? { voiceId: character.voiceStyle } : {}),
		});
	}
	for (const scene of plan.scenes) {
		upsert({
			id: `ent-${scene.id}`,
			name: scene.name,
			kind: "scene",
			description: scene.description || scene.name,
			visualPrompt: scene.visualPrompt || scene.name,
		});
	}
	return merged;
}

function mergeScriptEntities(
	existing: readonly ContentStoryEntity[],
	incoming: readonly ContentStoryEntity[],
): ContentStoryEntity[] {
	const merged = [...existing];
	for (const entity of incoming) {
		const index = merged.findIndex(
			(candidate) => candidate.name.toLowerCase() === entity.name.toLowerCase() && candidate.kind === entity.kind,
		);
		if (index >= 0) merged[index] = { ...merged[index], ...entity, id: merged[index]?.id ?? entity.id };
		else merged.push(entity);
	}
	return merged;
}

function buildDirectorScriptShots(plan: RemakePlan): ContentScriptShot[] {
	const sceneNames = new Map(plan.scenes.map((scene) => [scene.id, scene.name]));
	return plan.shots.map((shot, index) => {
		const ordinal = shot.index ?? index + 1;
		const dialogue = shot.lines.map((line) => line.text).filter(Boolean).join("\n") || shot.dialogue || "";
		return {
			id: `shot-${ordinal}`,
			index: ordinal,
			title: shot.title,
			scene: sceneNames.get(shot.sceneId) ?? shot.sceneId,
			...(shot.camera ? { camera: shot.camera } : {}),
			visualPrompt: shot.visualPrompt,
			...(dialogue ? { dialogue } : {}),
			durationSec: shot.durationSec,
		};
	});
}

function previewUrlMapsEqual(
	left: ReadonlyMap<string, string>,
	right: ReadonlyMap<string, string>,
): boolean {
	if (left === right) return true;
	if (left.size !== right.size) return false;
	for (const [assetId, url] of left) {
		if (right.get(assetId) !== url) return false;
	}
	return true;
}
