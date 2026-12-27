import { useTranslation } from "@astravia-org/plugin-sdk";
import { type ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import type { ImportedContentReference } from "../generation/types";
import { CONTENT_PROMPT_NODE_OPTIMIZATION_PROFILE } from "../prompt-optimization/prompt-optimization-service";
import { serializeContentPromptForOptimization } from "../prompt-optimization/serialize-content-prompt";
import { usePromptOptimization } from "../prompt-optimization/usePromptOptimization";
import type {
	ContentAsset,
	ContentNodeData,
	ContentNodeInputBinding,
	ContentPromptDocument,
} from "../project/types";
import {
	contentPromptText,
	contentPromptSourceSignature,
	createContentPromptDocument,
	listContentPromptBindingIds,
} from "./prompt-document";
import { NodeEditorPanel } from "./NodeEditorPanel";
import { NodeModelPicker } from "./NodeModelPicker";
import type { PromptMentionOption } from "./PromptMentionMenu";
import { PromptRichTextInput, type PromptMentionInsertion } from "./PromptRichTextInput";
import { PROMPT_REFERENCE_SLOT_ID, type ConnectedPromptSource } from "./prompt-sources";
import type { ContentAssetReferenceCandidate } from "./reference-candidates";
import { createImportedMediaFile } from "./imported-media-file";

interface DirectorPromptConfig {
	readonly aspectRatio?: string;
	readonly modelKey?: string;
	readonly autoBuild?: boolean;
	readonly onRun?: (
		prompt: string,
		options: { aspectRatio?: string; modelKey?: string; autoBuild: boolean },
	) => Promise<void>;
}

interface ContentPromptEditorProps {
	data: ContentNodeData;
	mentionAssets: readonly ContentAssetReferenceCandidate[];
	connectedPrompts?: readonly ConnectedPromptSource[];
	referenceAssets: readonly { binding: ContentNodeInputBinding; asset: ContentAsset }[];
	focusPromptRequest: number;
	onUpdate: (data: ContentNodeData) => Promise<void>;
	onImportReferences: (files: readonly ImportedContentReference[]) => Promise<void>;
	onCancelRun?: () => void;
	director?: DirectorPromptConfig;
	/** "prompt" writes the optimized copy back into the editable prompt; "output" keeps it as the visible optimized draft. */
	optimizationTarget?: "prompt" | "output";
}

const EMPTY_PROMPT_LABELS = new Map<string, string>();

export function ContentPromptEditor({
	data,
	mentionAssets,
	connectedPrompts = [],
	referenceAssets,
	focusPromptRequest,
	onUpdate,
	onImportReferences,
	onCancelRun,
	director,
	optimizationTarget = "output",
}: ContentPromptEditorProps) {
	const { t } = useTranslation();
	const fileInputRef = useRef<HTMLInputElement>(null);
	const panelRef = useRef<HTMLDivElement>(null);
	const draftRef = useRef(data);
	const [mentionRequest, setMentionRequest] = useState(0);
	const [promptLength, setPromptLength] = useState(
		() => contentPromptText(createContentPromptDocument(data)).length,
	);
	const [directorRunning, setDirectorRunning] = useState(false);
	const [directorError, setDirectorError] = useState<string | null>(null);
	const [isOptimizing, setIsOptimizing] = useState(false);
	const [hasPromptContent, setHasPromptContent] = useState(() => hasOptimizableContent(data));
	const { selectedModelKey, setSelectedModelKey, optimizePrompt, reportError } = usePromptOptimization(
		data.modelKey ?? data.promptOptimization?.modelKey,
	);
	useEffect(() => {
		if (data.modelKey) setSelectedModelKey(data.modelKey);
	}, [data.modelKey, setSelectedModelKey]);
	const applyModelKey = (modelKey: string | null) => {
		if (!modelKey) return;
		setSelectedModelKey(modelKey);
		if (draftRef.current.modelKey === modelKey) return;
		const next = { ...draftRef.current, modelKey };
		draftRef.current = next;
		void onUpdate(next);
	};
	const removeReferenceLabel = t("nodeEditor.reference.remove");
	const assetById = useMemo(
		() =>
			new Map(
				[
					...referenceAssets.map(({ asset }) => asset),
					...mentionAssets.map(({ asset }) => asset),
				].map((asset) => [asset.id, asset]),
			),
		[mentionAssets, referenceAssets],
	);
	const assetByBindingId = useMemo(
		() =>
			new Map(
				(data.inputs ?? []).flatMap((binding) => {
					const asset = assetById.get(binding.assetId);
					return asset ? [[binding.id, asset] as const] : [];
				}),
			),
		[data.inputs, assetById],
	);
	const promptDocument = useMemo(() => createContentPromptDocument(data), [data]);
	const mentionOptions: PromptMentionOption[] = [
		...connectedPrompts.map((source) => ({
			type: "prompt" as const,
			source,
			label: source.label?.trim() || t("nodeEditor.prompt.mention.nodeSource"),
		})),
		...mentionAssets.map((candidate) => ({
			type: "asset" as const,
			candidate,
		})),
	];

	useEffect(() => {
		draftRef.current = data;
		setHasPromptContent(hasOptimizableContent(data));
		setPromptLength(contentPromptText(createContentPromptDocument(data)).length);
	}, [data]);

	const updateDraft = (promptDocument: ContentPromptDocument) => {
		const referencedBindingIds = new Set(listContentPromptBindingIds(promptDocument));
		const next = {
			...draftRef.current,
			prompt: contentPromptText(promptDocument),
			promptDocument,
			outputText: undefined,
			promptOptimization: undefined,
			inputs: (draftRef.current.inputs ?? []).filter((binding) =>
				referencedBindingIds.has(binding.id),
			),
		};
		draftRef.current = next;
		setHasPromptContent(hasOptimizableContent(next));
		setPromptLength(next.prompt?.length ?? 0);
		return next;
	};
	const resolveMention = (option: PromptMentionOption): PromptMentionInsertion | null => {
		if (option.type === "prompt") {
			return { type: "prompt", sourceNodeId: option.source.nodeId, label: option.label };
		}
		const candidate = option.candidate;
		const existingBinding = (draftRef.current.inputs ?? []).find(
			(binding) => binding.assetId === candidate.asset.id,
		);
		const binding =
			existingBinding ??
			({
				id: crypto.randomUUID(),
				assetId: candidate.asset.id,
				slotId: PROMPT_REFERENCE_SLOT_ID,
				sourceNodeId: candidate.sourceNodeId,
			} satisfies ContentNodeInputBinding);
		if (!existingBinding) {
			draftRef.current = {
				...draftRef.current,
				inputs: [...(draftRef.current.inputs ?? []), binding],
			};
			setHasPromptContent(true);
		}
		return { type: "asset", bindingId: binding.id, asset: candidate.asset };
	};
	const handleFiles = async (event: ChangeEvent<HTMLInputElement>) => {
		const files = Array.from(event.target.files ?? []);
		event.target.value = "";
		if (files.length === 0) return;
		await onUpdate(draftRef.current);
		await onImportReferences(await Promise.all(files.map((file) => createImportedMediaFile(file))));
	};
	const handleOptimize = async () => {
		if (!selectedModelKey || isOptimizing) return;
		const requestData = draftRef.current;
		const sourceSignature = contentPromptSourceSignature(requestData);
		const assetMap = new Map(
			(requestData.inputs ?? []).flatMap((binding) => {
				const asset = assetById.get(binding.assetId);
				return asset ? [[binding.id, asset] as const] : [];
			}),
		);
		setIsOptimizing(true);
		try {
			await onUpdate(requestData);
			const optimization = await optimizePrompt({
				source: serializeContentPromptForOptimization(requestData, assetMap),
				modelKey: selectedModelKey,
				profile: CONTENT_PROMPT_NODE_OPTIMIZATION_PROFILE,
			});
			if (contentPromptSourceSignature(draftRef.current) !== sourceSignature) return;
			const replacesPrompt = Boolean(director) || optimizationTarget === "prompt";
			const next = replacesPrompt
				? {
						...draftRef.current,
						prompt: optimization.text,
						promptDocument: undefined,
						promptOptimization: undefined,
						outputText: undefined,
					}
				: { ...draftRef.current, promptOptimization: optimization };
			draftRef.current = next;
			await onUpdate(next);
		} catch (error) {
			reportError(t("error.promptOptimization"), error);
		} finally {
			setIsOptimizing(false);
		}
	};

	const appendPromptText = (suffix: string) => {
		const doc = createContentPromptDocument(draftRef.current);
		const segments = [...doc.segments];
		const last = segments.at(-1);
		if (last?.type === "text") segments[segments.length - 1] = { ...last, text: last.text.trim() ? `${last.text.trim()}，${suffix}` : suffix };
		else segments.push({ type: "text", text: suffix });
		const nextDoc = { ...doc, segments };
		const next = {
			...draftRef.current,
			prompt: contentPromptText(nextDoc),
			promptDocument: nextDoc,
			outputText: undefined,
			promptOptimization: undefined,
		};
		draftRef.current = next;
		setPromptLength(next.prompt?.length ?? 0);
		void onUpdate(next);
	};
	const runDirectorFromDock = async () => {
		if (!director?.onRun || directorRunning) return;
		const prompt = contentPromptText(createContentPromptDocument(draftRef.current)).trim();
		if (!prompt) {
			setDirectorError(t("director.promptRequired"));
			return;
		}
		setDirectorRunning(true);
		setDirectorError(null);
		try {
			await onUpdate(draftRef.current);
			const modelKey = data.modelKey ?? director.modelKey;
			const aspectRatio = data.aspectRatio ?? director.aspectRatio;
			await director.onRun(prompt, {
				...(aspectRatio ? { aspectRatio } : {}),
				...(modelKey ? { modelKey } : {}),
				autoBuild: data.autoCreateWorkflow !== false,
			});
		} catch (error) {
			setDirectorError(error instanceof Error ? error.message : String(error));
		} finally {
			setDirectorRunning(false);
		}
	};
	return (
		<NodeEditorPanel className="min-w-0 w-full">
			{director ? (
				<div ref={panelRef}>
					<div className="mb-2 flex flex-wrap items-center gap-1.5">
						<button
							type="button"
							className="inline-flex items-center gap-1 rounded-lg border border-border/60 bg-muted/30 px-2.5 py-1 text-[11px] font-medium text-muted-foreground hover:text-foreground"
							onClick={() => fileInputRef.current?.click()}
						>
							+ {t("nodeEditor.prompt.chip.upload")}
						</button>
						<button
							type="button"
							className="inline-flex items-center gap-1 rounded-lg border border-border/60 bg-muted/30 px-2.5 py-1 text-[11px] font-medium text-muted-foreground hover:text-foreground"
							onClick={() => {
								const input = panelRef.current?.querySelector('[contenteditable="true"]');
								if (input instanceof HTMLElement) input.focus();
								setMentionRequest((current) => current + 1);
							}}
						>
							{t("nodeEditor.prompt.chip.canvasReference")}
						</button>
						<div className="inline-flex flex-wrap items-center gap-1">
							<span className="text-[10px] text-muted-foreground">{t("nodeEditor.prompt.chip.preset")}</span>
							{[
								["director.preset.suspense", "director.presetValue.suspense"],
								["director.preset.romance", "director.presetValue.romance"],
								["director.preset.guofeng", "director.presetValue.guofeng"],
								["director.preset.commerce", "director.presetValue.commerce"],
							].map(([labelKey, valueKey]) => (
								<button
									key={labelKey}
									type="button"
									className="rounded-full border border-border/60 px-2 py-0.5 text-[10px] text-muted-foreground hover:border-primary/45 hover:text-foreground"
									onClick={() => appendPromptText(t(valueKey!))}
								>
									{t(labelKey!)}
								</button>
							))}
						</div>
					</div>
				</div>
			) : null}
			<PromptRichTextInput
				document={promptDocument}
				assetByBindingId={assetByBindingId}
				promptLabelByNodeId={EMPTY_PROMPT_LABELS}
				mentionOptions={mentionOptions}
				size="regular"
				label={t("nodeEditor.prompt.original")}
				placeholder={t("nodeEditor.prompt.placeholder")}
				inlineHint={t("nodeEditor.prompt.mention.inlineHint")}
				menuTitle={t("nodeEditor.prompt.mention.title")}
				emptyMessage={t("nodeEditor.prompt.mention.empty")}
				manualTitle={t("nodeEditor.prompt.mention.manual")}
				removeLabel={removeReferenceLabel}
				focusRequest={focusPromptRequest}
				mentionRequest={mentionRequest}
				onResolveMention={resolveMention}
				onChange={(document) => {
					updateDraft(document);
				}}
				onCommit={(document) => void onUpdate(updateDraft(document))}
				onUpload={() => fileInputRef.current?.click()}
				uploadTitle={t("nodeEditor.prompt.mention.upload")}
				optimization={{
					selectedModelKey,
					isOptimizing,
					canOptimize: hasPromptContent,
					onModelChange: setSelectedModelKey,
					onOptimize: handleOptimize,
				}}
			/>
			<input
				ref={fileInputRef}
				className="hidden"
				type="file"
				multiple
				accept="image/*,video/*,audio/*"
				onChange={(event) => void handleFiles(event)}
			/>
			{director ? (
				<>
					<div className="cc-dock-footer-bar" data-testid="director-dock-footer">
						<div className="cc-dock-footer-controls">
							<NodeModelPicker
								value={data.modelKey ?? null}
								onChange={applyModelKey}
								autoSelectDefault
								placeholder={t("director.modelFallback")}
								ariaLabel={t("nodeEditor.model")}
								className="max-w-[180px]"
							/>
							<span className="text-[11px] text-muted-foreground">{t("director.modeText")}</span>
							<select
								aria-label={t("nodeEditor.aspectRatio")}
								className="cc-dock-select"
								value={data.aspectRatio ?? director.aspectRatio ?? "9:16"}
								onChange={(event) => {
									const next = { ...draftRef.current, aspectRatio: event.target.value };
									draftRef.current = next;
									void onUpdate(next);
								}}
							>
								{["9:16", "16:9", "1:1"].map((ratio) => (
									<option key={ratio} value={ratio}>
										{ratio}
									</option>
								))}
							</select>
						</div>
						<div className="cc-dock-footer-right">
							<span className="text-[10px] tabular-nums text-muted-foreground" data-testid="director-prompt-count">
								{promptLength}
							</span>
							{directorRunning && onCancelRun ? (
								<button
									type="button"
									className="cc-subbar-btn cc-dock-stop-btn"
									data-testid="dock-director-stop-btn"
									onClick={onCancelRun}
								>
									<span className="icon-[lucide--square] block size-3" aria-hidden="true" />
									<span>{t("action.stopGenerating")}</span>
								</button>
							) : null}
							{director.onRun ? (
								<button
									type="button"
									className="cc-subbar-btn cc-subbar-export-btn"
									data-testid="dock-director-run-btn"
									disabled={directorRunning || promptLength === 0}
									onClick={() => void runDirectorFromDock()}
								>
									{directorRunning ? (
										<span className="icon-[lucide--loader-circle] block size-3 animate-spin" aria-hidden="true" />
									) : (
										<span className="icon-[lucide--play] block size-3" aria-hidden="true" />
									)}
									<span>{directorRunning ? t("action.generating") : t("action.runNode")}</span>
								</button>
							) : null}
						</div>
					</div>
					{directorError ? (
						<p className="m-0 text-[11px] text-destructive" role="alert">
							{directorError}
						</p>
					) : null}
				</>
			) : (
				<div className="cc-dock-footer-bar" data-testid="prompt-dock-footer">
					<div className="cc-dock-footer-controls">
						<NodeModelPicker
							value={data.modelKey ?? null}
							onChange={applyModelKey}
							autoSelectDefault
							placeholder={t("director.modelFallback")}
							ariaLabel={t("nodeEditor.model")}
							className="max-w-[200px]"
						/>
					</div>
					<div className="cc-dock-footer-right">
						<span className="text-[10px] tabular-nums text-muted-foreground" data-testid="prompt-count">
							{promptLength}
						</span>
					</div>
				</div>
			)}
		</NodeEditorPanel>
	);
}

function hasOptimizableContent(data: ContentNodeData): boolean {
	return createContentPromptDocument(data).segments.some(
		(segment) => segment.type !== "text" || segment.text.trim().length > 0,
	);
}
