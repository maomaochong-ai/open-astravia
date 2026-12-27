import { useTranslation } from "@astravia-org/plugin-sdk";
import { Button } from "@astravia-org/ui";
import { type ChangeEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";
import type {
	ContentModelDescriptor,
	ImportedContentAsset,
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
import type { ContentNodePropertyDefinition } from "./definitions";
import { ContentAssetNodeEditor } from "./ContentAssetNodeEditor";
import { ContentGeneratorComposer } from "./ContentGeneratorComposer";
import { ContentPromptEditor } from "./ContentPromptEditor";
import type { ConnectedContentAsset } from "./material-assets";
import { NodeEditorPanel } from "./NodeEditorPanel";
import type { ConnectedPromptSource } from "./prompt-sources";
import type { ContentAssetReferenceCandidate } from "./reference-candidates";
import type { ContentKeyframeReference, ContentKeyframeSlotId } from "./keyframe-sources";

const FIELD_CLASS =
	"min-w-0 rounded-md border border-border/70 bg-background/60 px-2.5 py-1.5 text-[12px] font-medium text-foreground outline-none transition-colors placeholder:text-muted-foreground/50 focus-visible:border-primary/50";

interface ContentNodeEditorProps {
	kind: ContentNodeKind;
	name: string;
	status: ContentNodeStatus;
	data: ContentNodeData;
	properties: readonly ContentNodePropertyDefinition[];
	models: readonly ContentModelDescriptor[];
	assets: readonly ContentAsset[];
	connectedAssets: readonly ConnectedContentAsset[];
	connectedPrompts: readonly ConnectedPromptSource[];
	mentionAssets: readonly ContentAssetReferenceCandidate[];
	keyframeReferences: readonly ContentKeyframeReference[];
	referenceAssets: readonly { binding: ContentNodeInputBinding; asset: ContentAsset }[];
	focusPromptRequest: number;
	onUpdate: (data: ContentNodeData) => Promise<void>;
	onRename: (name: string) => Promise<void>;
	job?: GenerationJob;
	onRunNode: () => Promise<void>;
	onCancelJob?: (jobId: string) => void | Promise<void>;
	onCancelNodeAction?: () => void;
	onImportAssets: (files: readonly ImportedContentAsset[]) => Promise<void>;
	onImportReferences: (files: readonly ImportedContentReference[], slotId?: string) => Promise<void>;
	onSetKeyframeSource: (
		slotId: ContentKeyframeSlotId,
		assetId: string,
		sourceNodeId?: string,
	) => Promise<void>;
	onClearKeyframeSource: (slotId: ContentKeyframeSlotId) => Promise<void>;
	onAddToTimeline?: () => Promise<void>;
	onOpenNodeWorkbench?: (
		target: "editor" | "director3d" | "remake",
		options?: { initialTab?: "scene" | "actors" | "cameras" | "props" | "light" | "snapshots" },
	) => void;
	onDirectorAction?: (
		action: "breakdown" | "characters",
		prompt: string,
		options: { aspectRatio?: string; quality?: string; autoBuild?: boolean; modelKey?: string },
	) => Promise<void>;
}

export function ContentNodeEditor(props: ContentNodeEditorProps) {
	const { t } = useTranslation();
	if (props.kind === "image-generator" || props.kind === "video-generator" || props.kind === "audio-generator") {
		return <ContentGeneratorComposer {...props} kind={props.kind} />;
	}
	if (props.kind === "stage3d" || props.kind === "editor") return null;
	if (props.kind === "asset") {
		return (
			<ContentAssetNodeEditor
				name={props.name}
				data={props.data}
				assets={props.assets}
				onUpdate={props.onUpdate}
				onRename={props.onRename}
				onImport={props.onImportAssets}
			/>
		);
	}
	if (props.kind === "prompt" || props.kind === "director" || props.kind === "script") {
		const directorAction =
			props.kind === "director" ||
			props.name === t("connectionMenu.item.director") ||
			props.name === t("connectionMenu.item.directorNode");
		return (
			<div className="flex min-w-0 flex-col gap-2">
				<ContentPromptEditor
					data={props.data}
					mentionAssets={props.mentionAssets}
					connectedPrompts={props.connectedPrompts}
					referenceAssets={props.referenceAssets}
					focusPromptRequest={props.focusPromptRequest}
					onUpdate={props.onUpdate}
					onImportReferences={props.onImportReferences}
					onCancelRun={props.onCancelNodeAction}
					optimizationTarget={props.kind === "script" ? "prompt" : "output"}
					{...(directorAction
						? {
								director: {
									aspectRatio: props.data.aspectRatio,
									modelKey: props.data.modelKey,
									autoBuild: props.data.autoCreateWorkflow !== false,
									...(props.onDirectorAction
										? {
												onRun: (
													prompt: string,
													options: { aspectRatio?: string; modelKey?: string; autoBuild: boolean },
												) => props.onDirectorAction!("breakdown", prompt, options),
											}
										: {}),
								},
							}
						: {})}
				/>
			</div>
		);
	}
	return <SimpleContentNodeEditor {...props} />;
}

function SimpleContentNodeEditor({
	kind,
	name,
	data,
	properties,
	focusPromptRequest,
	onUpdate,
	onRename,
	onAddToTimeline,
	onOpenNodeWorkbench,
}: ContentNodeEditorProps) {
	const { t } = useTranslation();
	const [draft, setDraft] = useState(data);
	const [nameDraft, setNameDraft] = useState(name);
	const promptInputRef = useRef<HTMLTextAreaElement>(null);
	useEffect(() => setDraft(data), [data]);
	useEffect(() => setNameDraft(name), [name]);
	useEffect(() => {
		if ((kind !== "prompt" && kind !== "script") || focusPromptRequest === 0) return;
		const frame = window.requestAnimationFrame(() => {
			const input = promptInputRef.current;
			if (!input) return;
			input.focus();
			input.setSelectionRange(input.value.length, input.value.length);
		});
		return () => window.cancelAnimationFrame(frame);
	}, [focusPromptRequest, kind]);
	const handlePromptKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
		if (event.key !== "Enter" || event.shiftKey) return;
		event.preventDefault();
		void onUpdate(draft);
	};

	return (
		<NodeEditorPanel className="min-w-0 w-full">
			<div className="flex flex-col gap-2">
				{properties.map((property) => (
					<label key={property.key} className="flex min-w-0 flex-col gap-1 text-[10px] font-medium text-muted-foreground">
						<span>{t(property.labelKey)}</span>
						{property.key === "name" ? (
							<input
								className={FIELD_CLASS}
								value={nameDraft}
								onChange={(event) => setNameDraft(event.target.value)}
								onBlur={() => void onRename(nameDraft)}
							/>
						) : property.editor === "textarea" ? (
							<textarea
								ref={promptInputRef}
								className={`${FIELD_CLASS} min-h-[72px] resize-none leading-relaxed`}
								value={String(draft[property.key] ?? "")}
								placeholder={property.placeholderKey ? t(property.placeholderKey) : undefined}
								onChange={(event) => setDraft({ ...draft, [property.key]: event.target.value })}
								onBlur={() => void onUpdate(draft)}
								onKeyDown={handlePromptKeyDown}
							/>
						) : (
							<input
								className={FIELD_CLASS}
								value={String(draft[property.key] ?? "")}
								onChange={(event: ChangeEvent<HTMLInputElement>) =>
									setDraft({ ...draft, [property.key]: event.target.value })
								}
								onBlur={() => void onUpdate(draft)}
							/>
						)}
					</label>
				))}
			</div>
			{kind === "output" ? (
				<div className="mt-2 flex justify-end">
					<Button type="button" size="sm" variant="primary" onClick={() => onOpenNodeWorkbench?.("editor")}>
						<span className="icon-[lucide--scissors] block size-3.5 shrink-0" aria-hidden="true" />
						{t("node.action.openEditor")}
					</Button>
				</div>
			) : null}
			{onAddToTimeline && data.assetId ? (
				<div className="mt-2 flex justify-end">
					<Button type="button" size="sm" variant="outline" onClick={() => void onAddToTimeline()}>
						<span className="icon-[lucide--plus] block size-4 shrink-0" aria-hidden="true" />
						{t("action.addToTimeline")}
					</Button>
				</div>
			) : null}
		</NodeEditorPanel>
	);
}
