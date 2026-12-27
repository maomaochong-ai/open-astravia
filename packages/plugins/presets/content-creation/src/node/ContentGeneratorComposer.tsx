import { useTranslation } from "@astravia-org/plugin-sdk";
import { useEffect, useMemo, useRef, useState } from "react";
import {
	assignContentReferenceSlots,
	isContentReferenceSlotCompatibleWithMode,
	isContentReferenceSlotDeclared,
	listAcceptedReferenceKinds,
	outputKindForNodeKind,
	shouldResolveStrictContentGenerationMode,
	slotIdForReferenceKind,
} from "../generation/model-inputs";
import { resolveContentAspectRatio } from "../generation/aspect-ratio";
import { inferImageDimensionsFromUrl, type ImageDimensions } from "../generation/image-dimensions";
import { resolveSupportedModelOption } from "../generation/model-options";
import type {
	ContentModelDescriptor,
	ContentReferenceKind,
	ImportedContentReference,
} from "../generation/types";
import type {
	ContentAsset,
	ContentNodeData,
	ContentNodeInputBinding,
	ContentNodeKind,
	ContentNodeStatus,
	GenerationJob,
} from "../project/types";
import { contentNodeDataEqual } from "./content-node-data-equal";
import { ContentGenerationControls } from "./ContentGenerationControls";
import {
	ContentGeneratorPromptEditor,
	type ContentGeneratorAssetMention,
} from "./ContentGeneratorPromptEditor";
import { ContentReferenceInput } from "./ContentReferenceInput";
import { createImportedMediaFile } from "./imported-media-file";
import { contentPromptText } from "./prompt-document";
import { ContentVideoReferenceInput } from "./ContentVideoReferenceInput";
import type { ConnectedContentAsset } from "./material-assets";
import { NodeEditorPanel } from "./NodeEditorPanel";
import {
	resolveConnectedPromptSources,
	resolveContentPrompt,
	type ConnectedPromptSource,
} from "./prompt-sources";
import type { ContentAssetReferenceCandidate } from "./reference-candidates";
import type { ContentKeyframeReference, ContentKeyframeSlotId } from "./keyframe-sources";

interface ContentGeneratorComposerProps {
	kind: Extract<ContentNodeKind, "image-generator" | "video-generator" | "audio-generator">;
	status: ContentNodeStatus;
	data: ContentNodeData;
	models: readonly ContentModelDescriptor[];
	connectedAssets: readonly ConnectedContentAsset[];
	connectedPrompts: readonly ConnectedPromptSource[];
	mentionAssets: readonly ContentAssetReferenceCandidate[];
	keyframeReferences: readonly ContentKeyframeReference[];
	referenceAssets: readonly { binding: ContentNodeInputBinding; asset: ContentAsset }[];
	job?: GenerationJob;
	onUpdate: (data: ContentNodeData) => Promise<void>;
	onRunNode: () => Promise<void>;
	onCancelJob?: (jobId: string) => void | Promise<void>;
	onImportReferences: (files: readonly ImportedContentReference[], slotId?: string) => Promise<void>;
	onSetKeyframeSource: (
		slotId: ContentKeyframeSlotId,
		assetId: string,
		sourceNodeId?: string,
	) => Promise<void>;
	onClearKeyframeSource: (slotId: ContentKeyframeSlotId) => Promise<void>;
}

const AUDIO_DOCK_TABS = [
	{ modeId: "text-to-speech", labelKey: "node.audio.mode.tts", tagKey: "node.audio.tag.tts", icon: "icon-[lucide--mic]" },
	{ modeId: "text-to-music", labelKey: "node.audio.mode.music", tagKey: "node.audio.tag.bgm", icon: "icon-[lucide--music]" },
	{ modeId: "text-to-sfx", labelKey: "node.audio.mode.sfx", tagKey: "node.audio.tag.sfx", icon: "icon-[lucide--audio-lines]" },
] as const;

export function ContentGeneratorComposer({
	kind,
	status,
	data,
	models,
	connectedAssets,
	connectedPrompts,
	mentionAssets,
	keyframeReferences,
	referenceAssets,
	job,
	onUpdate,
	onRunNode,
	onCancelJob,
	onImportReferences,
	onSetKeyframeSource,
	onClearKeyframeSource,
}: ContentGeneratorComposerProps) {
	const { t } = useTranslation();
	const [draft, setDraft] = useState(data);
	const outputKind = outputKindForNodeKind(kind);
	const availableModels = useMemo(
		() => models.filter((model) => model.outputKind === outputKind),
		[models, outputKind],
	);
	const assetById = useMemo(
		() =>
			new Map(
				[
					...referenceAssets.map(({ asset }) => asset),
					...keyframeReferences.map(({ asset }) => asset),
					...connectedAssets.map(({ asset }) => asset),
					...mentionAssets.map(({ asset }) => asset),
				].map((asset) => [asset.id, asset]),
			),
		[connectedAssets, keyframeReferences, mentionAssets, referenceAssets],
	);
	const boundReferenceAssets = (draft.inputs ?? []).flatMap((binding) => {
		const asset = assetById.get(binding.assetId);
		return asset ? [{ binding, asset }] : [];
	});
	const resolvedKeyframeAssets = keyframeReferences.map(({ slotId, asset, sourceNodeId }) => ({
		binding: {
			id: `keyframe:${slotId}:${sourceNodeId ?? asset.id}`,
			assetId: asset.id,
			slotId,
			...(sourceNodeId ? { sourceNodeId } : {}),
		},
		asset,
	}));
	const boundAssetIds = new Set(boundReferenceAssets.map(({ asset }) => asset.id));
	// A connected image edge with a keyframe role (firstFrame/lastFrame) is already exposed through
	// keyframeReferences; listing it again as an edge reference counts the same image twice and
	// makes single-slot video modes reject it as incompatible.
	const keyframeSlotAssets = new Set(
		resolvedKeyframeAssets.map(({ binding, asset }) => `${binding.slotId}:${asset.id}`),
	);
	const connectedEdgeReferences = mentionAssets.flatMap((candidate) => {
		if (candidate.origin !== "connected" || !candidate.sourceNodeId || boundAssetIds.has(candidate.asset.id)) {
			return [];
		}
		const slotId =
			candidate.slotId ??
			(candidate.asset.kind === "image"
				? "referenceImages"
				: candidate.asset.kind === "video"
					? "referenceVideos"
					: "referenceAudios");
		if (keyframeSlotAssets.has(`${slotId}:${candidate.asset.id}`)) return [];
		return [
			{
				binding: {
					id: `edge:${candidate.sourceNodeId}:${candidate.asset.id}`,
					assetId: candidate.asset.id,
					slotId,
					sourceNodeId: candidate.sourceNodeId,
				} satisfies ContentNodeInputBinding,
				asset: candidate.asset,
				retained: false,
			},
		];
	});
	const selectedReferenceAssets = [
		...boundReferenceAssets.map((reference) => ({ ...reference, retained: true })),
		...resolvedKeyframeAssets
			.filter(
				({ binding }) =>
					!boundReferenceAssets.some(
						(reference) =>
							reference.binding.slotId === binding.slotId && reference.asset.id === binding.assetId,
					),
			)
			.map((reference) => ({ ...reference, retained: false })),
		...connectedEdgeReferences,
	];
	const selectedPromptSources = resolveConnectedPromptSources(connectedPrompts, draft);
	const localAssetIds = new Set(selectedReferenceAssets.map(({ asset }) => asset.id));
	const promptReferenceAssets = selectedPromptSources.flatMap((source) => source.references).filter(
		({ asset }, index, references) =>
			!localAssetIds.has(asset.id) && references.findIndex((candidate) => candidate.asset.id === asset.id) === index,
	);
	const promptReferenceKinds = promptReferenceAssets.map(({ asset }) => asset.kind);
	const selectedModel =
		availableModels.find(
			(model) => model.providerId === draft.providerId && model.modelId === draft.modelId,
		) ??
		availableModels.find(
			(model) =>
				assignGeneratorReferences(model, selectedReferenceAssets, promptReferenceKinds, draft.modeId).mode !== null,
		) ??
		availableModels[0];
	const resolution = selectedModel
		? assignGeneratorReferences(selectedModel, selectedReferenceAssets, promptReferenceKinds, draft.modeId)
		: { mode: null, reason: null, references: [], assignedSlotIds: [] };
	const referenceShapes = resolution.references;
	const activeReferenceAssets = selectedModel
		? selectedReferenceAssets.filter(({ binding, asset }) =>
				isContentReferenceSlotCompatibleWithMode(selectedModel, resolution.mode?.id ?? draft.modeId, {
					slotId: binding.slotId,
					kind: asset.kind,
				}),
			)
		: selectedReferenceAssets;
	// Upload / canvas-reference stay available whenever any model mode accepts media: picking a
	// reference switches the effective mode (e.g. text-to-image -> image-to-image) instead of
	// greying out the entry on the current reference-less mode.
	const acceptedKinds = selectedModel ? listAcceptedReferenceKinds(selectedModel, referenceShapes) : [];
	const selectedAssetIds = new Set([
		...activeReferenceAssets.map(({ asset }) => asset.id),
		...promptReferenceAssets.map(({ asset }) => asset.id),
	]);
	const connectedReferenceOptions = connectedAssets
		.filter(({ asset }) => !selectedAssetIds.has(asset.id))
		.map((candidate) => ({
			...candidate,
			slotId: selectedModel
				? slotIdForReferenceKind(
						selectedModel,
						referenceShapes,
						candidate.asset.kind,
						resolution.mode?.id ?? draft.modeId,
					)
				: null,
		}));
	// Canvas reference mirrors the model dock's 「画布参考」 entry: every project asset is
	// selectable, not only assets already wired by an edge.
	const canvasReferenceOptions = mentionAssets
		.filter((candidate) => !selectedAssetIds.has(candidate.asset.id))
		.filter((candidate, index, list) => list.findIndex((other) => other.asset.id === candidate.asset.id) === index)
		.map((candidate) => ({
			asset: candidate.asset,
			sourceNodeId: candidate.sourceNodeId,
			slotId:
				candidate.slotId ??
				(selectedModel
					? slotIdForReferenceKind(
							selectedModel,
							referenceShapes,
							candidate.asset.kind,
							resolution.mode?.id ?? draft.modeId,
						)
					: null),
		}));
	const promptReferenceAssetIds = new Set(promptReferenceAssets.map(({ asset }) => asset.id));
	const generatorAssetMentions: ContentGeneratorAssetMention[] = mentionAssets.flatMap((candidate) => {
		const binding = (draft.inputs ?? []).find(({ assetId }) => assetId === candidate.asset.id);
		if (!binding && promptReferenceAssetIds.has(candidate.asset.id)) return [];
		const slotId =
			binding?.slotId ??
			candidate.slotId ??
			(selectedModel
				? slotIdForReferenceKind(
						selectedModel,
						referenceShapes,
						candidate.asset.kind,
						resolution.mode?.id ?? draft.modeId,
					)
				: null);
		return slotId ? [{ candidate, slotId, binding }] : [];
	});
	const isRunning = status === "running" || status === "queued";
	const activeJobId =
		isRunning && (job?.status === "running" || job?.status === "queued") ? job.id : undefined;
	const resolvedPrompt = resolveContentPrompt(connectedPrompts, draft);
	const canGenerate = Boolean(selectedModel && resolution.mode && resolvedPrompt && !isRunning);
	const aspectRatioAssets = [...activeReferenceAssets, ...promptReferenceAssets].map(({ asset }) => asset);
	const firstImage = kind === "video-generator" ? aspectRatioAssets.find(({ kind }) => kind === "image") : undefined;
	const inferredImageDimensions = useInferredImageDimensions(firstImage);
	const resolvedAspectRatio = selectedModel && selectedModel.outputKind !== "audio"
		? resolveContentAspectRatio({
				outputKind: selectedModel.outputKind,
				explicitAspectRatio: draft.aspectRatio,
				supportedAspectRatios: selectedModel.aspectRatios,
				references: aspectRatioAssets.map((asset) =>
					asset.id === firstImage?.id && inferredImageDimensions
						? { ...asset, ...inferredImageDimensions }
						: asset,
				),
			})
		: undefined;
	const selectedInputMode = selectedModel?.modes.find(
		(mode) => mode.id === (resolution.mode?.id ?? draft.modeId),
	) ?? selectedModel?.modes[0];
	const hasReferenceInputs = (selectedInputMode?.inputs.length ?? 0) > 0;
	const uploadInputRef = useRef<HTMLInputElement>(null);
	const [activeChipMenu, setActiveChipMenu] = useState<string | null>(null);

	useEffect(() => setDraft(data), [data]);

	const commit = (next: ContentNodeData) => {
		setDraft((current) => (contentNodeDataEqual(current, next) ? current : next));
		if (!contentNodeDataEqual(data, next)) void onUpdate(next);
	};
	const appendPromptPreset = (value: string) => {
		if (draft.promptDocument) {
			const segments = [...draft.promptDocument.segments];
			const last = segments.at(-1);
			if (last?.type === "text") {
				segments[segments.length - 1] = { ...last, text: last.text.trim() ? `${last.text.trim()}, ${value}` : value };
			} else {
				segments.push({ type: "text", text: ` ${value}` });
			}
			const document = { version: 1 as const, segments };
			commit({ ...draft, prompt: contentPromptText(document), promptDocument: document });
			return;
		}
		const current = draft.prompt?.trim() ?? "";
		commit({ ...draft, prompt: current ? `${current}, ${value}` : value });
	};
	const selectConnectedReference = (option: {
		asset: ConnectedContentAsset["asset"];
		sourceNodeId?: string;
		slotId: string | null;
	}) => {
		if (!option.slotId) return;
		commit({
			...draft,
			inputs: [
				...(draft.inputs ?? []),
				{
					id: crypto.randomUUID(),
					assetId: option.asset.id,
					slotId: option.slotId,
					...(option.sourceNodeId ? { sourceNodeId: option.sourceNodeId } : {}),
				},
			],
		});
		setActiveChipMenu(null);
	};
	const importFiles = async (files: readonly File[]) => {
		if (files.length === 0) return;
		const next = selectedModel
			? { ...draft, providerId: selectedModel.providerId, modelId: selectedModel.modelId }
			: draft;
		if (selectedModel) {
			setDraft(next);
			await onUpdate(next);
		}
		await onImportReferences(await Promise.all(files.map((file) => createImportedMediaFile(file))));
	};
	const promptChips = [
		{
			id: "style",
			labelKey: "nodeEditor.prompt.chip.style",
			options: [
				["nodeEditor.prompt.style.cinematic", "cinematic film still, dramatic lighting"],
				["nodeEditor.prompt.style.realistic", "photorealistic, natural texture"],
				["nodeEditor.prompt.style.anime", "anime key visual, clean lineart"],
				["nodeEditor.prompt.style.watercolor", "watercolor illustration"],
				["nodeEditor.prompt.style.cyberpunk", "cyberpunk neon glow"],
			],
		},
		{
			id: "color",
			labelKey: "nodeEditor.prompt.chip.color",
			options: [
				["nodeEditor.prompt.color.tealOrange", "teal and orange color grading"],
				["nodeEditor.prompt.color.monochrome", "black and white"],
				["nodeEditor.prompt.color.pastel", "soft pastel palette"],
				["nodeEditor.prompt.color.contrast", "high contrast"],
			],
		},
		kind === "video-generator"
			? {
					id: "camera",
					labelKey: "nodeEditor.prompt.chip.camera",
					options: [
						["nodeEditor.prompt.camera.dollyIn", "slow dolly-in, push toward the subject"],
						["nodeEditor.prompt.camera.pan", "horizontal pan following the subject"],
						["nodeEditor.prompt.camera.orbit", "orbiting camera around the subject"],
						["nodeEditor.prompt.camera.tilt", "crane tilt up revealing the scene"],
					],
				}
			: {
					id: "composition",
					labelKey: "nodeEditor.prompt.chip.composition",
					options: [
						["nodeEditor.prompt.composition.center", "centered composition"],
						["nodeEditor.prompt.composition.thirds", "rule of thirds"],
						["nodeEditor.prompt.composition.closeup", "close-up shot"],
						["nodeEditor.prompt.composition.topdown", "top-down view"],
					],
				},
		{
			id: "preset",
			labelKey: "nodeEditor.prompt.chip.preset",
			options: [
				["nodeEditor.prompt.preset.product", "studio product hero shot, clean background"],
				["nodeEditor.prompt.preset.character", "character turnaround sheet, consistent design"],
				["nodeEditor.prompt.preset.environment", "environment concept art, wide shot"],
				["nodeEditor.prompt.preset.storyboard", "storyboard frame, clear action"],
			],
		},
	];
	const submit = () => {
		if (!canGenerate || !selectedModel || !resolution.mode) return;
		const next = {
			...draft,
			providerId: selectedModel.providerId,
			modelId: selectedModel.modelId,
			modeId: resolution.mode.id,
			...(kind === "video-generator"
				? {
						duration: resolveSupportedModelOption(draft.duration, selectedModel.durations),
						resolution: resolveSupportedModelOption(
							draft.resolution,
							selectedModel.resolutions,
							selectedModel.defaultResolution,
						),
					}
				: {}),
		};
		setDraft(next);
		void onUpdate(next).then(onRunNode);
	};
	const compatibilityMessage = resolution.reason
		? t(
				resolution.reason === "missing-required-input"
					? "nodeEditor.reference.required"
					: "nodeEditor.reference.incompatible",
			)
		: null;

	return (
		<>
			<NodeEditorPanel className="relative min-w-0 w-full">
			{kind === "audio-generator" ? (
				<div className="cc-dock-audio-tabs mb-2" data-testid="dock-audio-mode-tabs">
					{AUDIO_DOCK_TABS.map((tab) => {
						const active = (draft.modeId ?? "text-to-speech") === tab.modeId;
						return (
							<button
								key={tab.modeId}
								type="button"
								disabled={isRunning}
								className="cc-dock-audio-tab"
								data-active={active ? "true" : "false"}
								onClick={() => commit({ ...draft, modeId: tab.modeId })}
							>
								<span className="cc-dock-audio-tab-inner">
									<span className={`${tab.icon} block size-3 shrink-0`} aria-hidden="true" />
									<span>{t(tab.labelKey)}</span>
									<span className="cc-dock-audio-tag">{t(tab.tagKey)}</span>
								</span>
							</button>
						);
					})}
				</div>
			) : null}
			<div className="mb-2 flex flex-wrap items-center gap-1.5">
				{kind === "audio-generator" ? null : promptChips.map((chip) => (
					<button
						key={chip.id}
						type="button"
						disabled={isRunning}
						className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-muted/30 px-2.5 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:border-border hover:text-foreground disabled:opacity-40"
						onClick={() => setActiveChipMenu((current) => (current === chip.id ? null : chip.id))}
					>
						{t(chip.labelKey)}
						<span className="icon-[lucide--chevron-down] block size-3" aria-hidden="true" />
					</button>
				))}
				<button
					type="button"
					disabled={isRunning || acceptedKinds.length === 0}
					className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-muted/30 px-2.5 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:border-border hover:text-foreground disabled:opacity-40"
					onClick={() => uploadInputRef.current?.click()}
				>
					<span className="icon-[lucide--upload] block size-3" aria-hidden="true" />
					{t("nodeEditor.prompt.chip.upload")}
				</button>
				<button
					type="button"
					disabled={isRunning || acceptedKinds.length === 0}
					className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-muted/30 px-2.5 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:border-border hover:text-foreground disabled:opacity-40"
					onClick={() => setActiveChipMenu((current) => (current === "canvas" ? null : "canvas"))}
				>
					<span className="icon-[lucide--images] block size-3" aria-hidden="true" />
					{t("nodeEditor.prompt.chip.canvasReference")}
				</button>
				<input
					ref={uploadInputRef}
					className="hidden"
					type="file"
					multiple
					accept={acceptedKinds.map((kind) => `${kind}/*`).join(",")}
					disabled={isRunning || acceptedKinds.length === 0}
					onChange={(event) => {
						const files = Array.from(event.target.files ?? []);
						event.target.value = "";
						void importFiles(files);
					}}
				/>
			</div>
			{activeChipMenu ? (
				<div className="mb-2 flex flex-wrap gap-1.5 rounded-xl border border-border/60 bg-muted/20 p-2">
					{activeChipMenu === "canvas"
						? canvasReferenceOptions.length === 0
							? (
								<span className="text-[11px] text-muted-foreground">
									{t("nodeEditor.reference.noAssets")}
								</span>
							)
							: canvasReferenceOptions.map((option) => (
									<button
										key={option.asset.id}
										type="button"
										disabled={!option.slotId || isRunning}
										className="rounded-lg border border-border/60 bg-background/70 px-2 py-1 text-[11px] text-foreground disabled:opacity-40"
										onClick={() => selectConnectedReference(option)}
									>
										{option.asset.name}
									</button>
								))
						: promptChips
								.find((chip) => chip.id === activeChipMenu)
								?.options.map(([labelKey, value]) => (
									<button
										key={labelKey}
										type="button"
										className="rounded-lg border border-border/60 bg-background/70 px-2 py-1 text-[11px] text-foreground hover:border-primary/45"
										onClick={() => {
											appendPromptPreset(value);
											setActiveChipMenu(null);
										}}
									>
										{t(labelKey)}
									</button>
								))}
				</div>
			) : null}
			<ContentGeneratorPromptEditor
				data={draft}
				sources={connectedPrompts}
				assetMentions={generatorAssetMentions}
				disabled={isRunning}
				onDraftChange={setDraft}
				onCommit={commit}
			/>
			{hasReferenceInputs ? (
				<div className="my-2 rounded-xl border border-border/50 bg-muted/15 px-2 py-1.5">
					<div className="mb-1 flex items-center gap-1.5 px-0.5 text-[10px] text-muted-foreground">
						<span className="icon-[lucide--library] block size-3" aria-hidden="true" />
						<span>{t("nodeEditor.reference.section")}</span>
					</div>
					{kind === "video-generator" ? (
						<ContentVideoReferenceInput
							modeId={resolution.mode?.id ?? draft.modeId}
							model={selectedModel}
							references={activeReferenceAssets}
							connectedReferences={connectedReferenceOptions}
							acceptedKinds={acceptedKinds}
							keyframeReferences={keyframeReferences}
							keyframeCandidates={mentionAssets}
							disabled={isRunning}
							onImport={async (files, slotId) => {
								if (!selectedModel) return;
								const next = { ...draft, providerId: selectedModel.providerId, modelId: selectedModel.modelId };
								setDraft(next);
								await onUpdate(next);
								await onImportReferences(files, slotId);
							}}
							onRemove={(bindingId) => {
								commit({ ...draft, inputs: (draft.inputs ?? []).filter((binding) => binding.id !== bindingId) });
							}}
							onSelectKeyframe={(slotId, candidate) =>
								void onSetKeyframeSource(
									slotId,
									candidate.asset.id,
									candidate.sourceNodeId,
								)
							}
							onRemoveKeyframe={(slotId) => void onClearKeyframeSource(slotId)}
							onSelectConnected={({ sourceNodeId, asset, slotId }) => {
								if (!slotId) return;
								commit({
									...draft,
									inputs: [
										...(draft.inputs ?? []),
										{ id: crypto.randomUUID(), assetId: asset.id, slotId, sourceNodeId },
									],
								});
							}}
						/>
					) : (
						<ContentReferenceInput
							compact
							references={activeReferenceAssets}
							connectedReferences={connectedReferenceOptions}
							acceptedKinds={acceptedKinds}
							disabled={isRunning}
							onImport={async (files) => {
								if (!selectedModel) return;
								const next = { ...draft, providerId: selectedModel.providerId, modelId: selectedModel.modelId };
								setDraft(next);
								await onUpdate(next);
								await onImportReferences(files);
							}}
							onRemove={(bindingId) => {
								commit({ ...draft, inputs: (draft.inputs ?? []).filter((binding) => binding.id !== bindingId) });
							}}
							onSelectConnected={({ sourceNodeId, asset, slotId }) => {
								if (!slotId) return;
								commit({
									...draft,
									inputs: [
										...(draft.inputs ?? []),
										{ id: crypto.randomUUID(), assetId: asset.id, slotId, sourceNodeId },
									],
								});
							}}
						/>
					)}
				</div>
			) : null}
			{compatibilityMessage ? (
				<p className="mb-2 rounded-md bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive">
					{compatibilityMessage}
				</p>
			) : null}
			<ContentGenerationControls
				kind={kind}
				draft={draft}
				models={availableModels}
				selectedModel={selectedModel}
				resolvedAspectRatio={resolvedAspectRatio}
				resolvedModeId={resolution.mode?.id ?? draft.modeId}
				isRunning={isRunning}
				activeJobId={activeJobId}
				onCancelJob={onCancelJob}
				canGenerate={canGenerate}
				onChange={commit}
				onModelChange={(model) => {
					const nextMode = assignGeneratorReferences(
						model,
						selectedReferenceAssets,
						promptReferenceKinds,
					).mode;
					const aspectRatio =
						draft.aspectRatio && model.aspectRatios.includes(draft.aspectRatio) ? draft.aspectRatio : undefined;
					commit({
						...draft,
						providerId: model.providerId,
						modelId: model.modelId,
						modeId: nextMode?.id,
						aspectRatio,
						...(kind === "video-generator"
							? {
									duration: resolveSupportedModelOption(draft.duration, model.durations),
									resolution: resolveSupportedModelOption(
										draft.resolution,
										model.resolutions,
										model.defaultResolution,
									),
								}
							: {}),
					});
				}}
				onSubmit={submit}
			/>
			</NodeEditorPanel>
		</>
	);
}

function useInferredImageDimensions(asset: ContentAsset | undefined): ImageDimensions | undefined {
	const source = asset?.previewUrl;
	const key = asset && source ? `${asset.id}:${source}` : undefined;
	const hasDimensions = isPositiveDimension(asset?.width) && isPositiveDimension(asset?.height);
	const [result, setResult] = useState<{ key: string; dimensions?: ImageDimensions }>();

	useEffect(() => {
		if (!key || !source || hasDimensions) return;
		let active = true;
		void inferImageDimensionsFromUrl(source).then((dimensions) => {
			if (active) setResult({ key, dimensions });
		});
		return () => {
			active = false;
		};
	}, [hasDimensions, key, source]);

	return !hasDimensions && key && result?.key === key ? result.dimensions : undefined;
}

function isPositiveDimension(value: number | undefined): value is number {
	return Number.isFinite(value) && (value ?? 0) > 0;
}

function assignGeneratorReferences(
	model: ContentModelDescriptor,
	references: readonly { binding: ContentNodeInputBinding; asset: ContentAsset; retained?: boolean }[],
	unassignedKinds: readonly ContentReferenceKind[],
	preferredModeId?: string,
) {
	const retainedReferences = references.filter((reference) => reference.retained !== false);
	const activeReferenceShapes = references
		.filter((reference) => reference.retained === false)
		.map(({ binding, asset }) => ({ slotId: binding.slotId, kind: asset.kind }));
	const strictPreferredMode =
		shouldResolveStrictContentGenerationMode(
			model,
			preferredModeId,
			retainedReferences.map(({ binding, asset }) => ({ slotId: binding.slotId, kind: asset.kind })),
		) &&
		activeReferenceShapes.every((reference) =>
			isContentReferenceSlotCompatibleWithMode(model, preferredModeId, reference),
		);
	const preferredMode = strictPreferredMode
		? model.modes.find((mode) => mode.id === preferredModeId)
		: undefined;
	const activeReferences = references.filter(({ binding, asset }) => {
		const reference = { slotId: binding.slotId, kind: asset.kind };
		return (
			!preferredMode ||
			isContentReferenceSlotCompatibleWithMode(model, preferredModeId, reference) ||
			!isContentReferenceSlotDeclared(model, binding.slotId)
		);
	});
	const fixedReferences = activeReferences.flatMap(({ binding, asset }) => {
		const reference = { slotId: binding.slotId, kind: asset.kind };
		return isContentReferenceSlotCompatibleWithMode(model, preferredModeId, reference) ? [reference] : [];
	});
	const reassignedKinds = activeReferences.flatMap(({ binding, asset }) => {
		const reference = { slotId: binding.slotId, kind: asset.kind };
		return isContentReferenceSlotCompatibleWithMode(model, preferredModeId, reference) ? [] : [asset.kind];
	});
	return assignContentReferenceSlots(
		model,
		fixedReferences,
		[...reassignedKinds, ...unassignedKinds],
		preferredModeId,
		strictPreferredMode && Boolean(preferredMode),
	);
}
