import { useTranslation } from "@astravia-org/plugin-sdk";
import { type CSSProperties, useEffect, useState } from "react";
import { getContentNodeDefinition } from "../node/definitions";
import type { ContentFlowNode } from "../node/ContentNodeCard";
import { ContentNodeEditor } from "../node/ContentNodeEditor";
import { resolveScriptSourceText } from "../node/script-generation";
import { useDialogFocus } from "./use-dialog-focus";

const STAGE3D_ACTOR_COLORS = ["#38bdf8", "#f472b6", "#34d399", "#fb923c", "#a78bfa", "#facc15"];
const STAGE3D_LIGHT_MOODS = ["day", "night", "neon", "golden", "overcast"] as const;

interface FlowDockAnchorProps {
	anchorStyle?: CSSProperties;
	placement?: "bottom" | "top";
	popoverDirection?: "up" | "down";
}

function EditorDock({
	node,
	anchorStyle,
	placement = "bottom",
	popoverDirection = "up",
}: { node: ContentFlowNode } & FlowDockAnchorProps) {
	const { t } = useTranslation();
	const data = node.data;
	const summary = data.editorSummary ?? {
		visualCount: 0,
		audioCount: 0,
		clipCount: 0,
		subtitleCount: 0,
		aspectRatio: data.nodeData.aspectRatio ?? "16:9",
		resolution: "720P",
	};
	const openEditor = () => {
		if (data.onEditorAction) data.onEditorAction("open");
		else data.onOpenNodeWorkbench?.("editor");
	};
	return (
		<div
			className="cc-param-dock-wrap nowheel"
			data-node-id={node.id}
			data-placement={placement}
			data-popover-direction={popoverDirection}
			data-expanded="false"
			data-testid="editor-param-dock"
			style={anchorStyle}
		>
			<div className="cc-param-dock cc-param-dock-slim">
				<div className="cc-dock-workbench-header">
					<div className="cc-dock-workbench-badges">
						<span className="cc-badge cc-badge-accent">
							<span className="icon-[lucide--timeline] block size-3" aria-hidden="true" />
							<span>
								{summary.aspectRatio} · {summary.resolution}
							</span>
						</span>
						<span className="cc-badge">
							{t("studio.editor.chip.clips", { count: summary.clipCount })}
						</span>
						<span className="cc-badge cc-dock-workbench-summary">
							{t("studio.editor.cardStats", {
								visuals: summary.visualCount,
								audio: summary.audioCount,
								subtitles: summary.subtitleCount,
							})}
						</span>
					</div>
					<div className="cc-dock-workbench-actions">
						{data.onEditorAction ? (
							<button
								type="button"
								className="cc-dock-inline-btn"
								data-testid="dock-editor-quick-compose"
								title={t("studio.editor.action.directCompose")}
								onClick={() => data.onEditorAction?.("quickCompose")}
							>
								<span className="icon-[lucide--zap] block size-3" aria-hidden="true" />
								<span>{t("studio.editor.action.directCompose")}</span>
							</button>
						) : null}
						<button
							type="button"
							className="cc-subbar-btn cc-subbar-export-btn"
							data-testid="dock-open-video-editor-btn"
							onClick={openEditor}
						>
							<span className="icon-[lucide--monitor-play] block size-3" aria-hidden="true" />
							<span>{t("studio.editor.action.open")}</span>
						</button>
					</div>
				</div>
			</div>
		</div>
	);
}

function Stage3DDock({
	node,
	anchorStyle,
	placement = "bottom",
	popoverDirection = "up",
}: { node: ContentFlowNode } & FlowDockAnchorProps) {
	const { t } = useTranslation();
	const data = node.data;
	const stage = data.nodeData.stage3d;
	const actors = Array.isArray(stage?.actors) ? stage.actors : [];
	const lightMood = stage?.lightMood ?? "neon";
	const prompt = stage?.prompt ?? "";
	const [sending, setSending] = useState(false);
	const updateStage = (patch: Record<string, unknown>) => {
		void data.onUpdate({ ...data.nodeData, stage3d: { ...stage, ...patch } });
	};
	const buildWithAgent = async () => {
		const brief = prompt.trim();
		if (!brief || sending || !data.onStage3DAIBuild) return;
		setSending(true);
		try {
			await data.onStage3DAIBuild(brief);
		} catch {
			// The panel reports the failure; keep the dock spinner from rejecting.
		} finally {
			setSending(false);
		}
	};
	const aiDisabled = sending || !prompt.trim() || !data.onStage3DAIBuild;
	const cycleLighting = () => {
		const index = STAGE3D_LIGHT_MOODS.indexOf(lightMood as (typeof STAGE3D_LIGHT_MOODS)[number]);
		const next = STAGE3D_LIGHT_MOODS[(index + 1) % STAGE3D_LIGHT_MOODS.length]!;
		updateStage({ lightMood: next });
	};
	const addActor = () => {
		const actor = {
			id: `actor-${Date.now().toString(36)}-${actors.length}`,
			name: t("studio.d3d.actorLabel", { label: String(actors.length + 1) }),
			x: 50 + (actors.length % 3) * 8 - 8,
			y: 42,
			yaw: 0,
			scale: 1,
			color: STAGE3D_ACTOR_COLORS[actors.length % STAGE3D_ACTOR_COLORS.length],
			pose: "standing",
			visible: true,
		};
		updateStage({ actors: [...actors, actor] });
	};
	return (
		<div
			className="cc-param-dock-wrap nowheel"
			data-node-id={node.id}
			data-placement={placement}
			data-popover-direction={popoverDirection}
			data-expanded="false"
			data-testid="stage3d-param-dock"
			style={anchorStyle}
		>
			<div className="cc-param-dock cc-param-dock-slim">
				<div className="cc-dock-body">
					<textarea
						className="cc-dock-textarea nodrag nowheel"
						rows={2}
						value={prompt}
						onChange={(event) => updateStage({ prompt: event.target.value })}
						onKeyDown={(event) => {
							if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
								event.preventDefault();
								void buildWithAgent();
							}
						}}
						placeholder={t("node.stage3d.dockPlaceholder")}
						data-testid="stage3d-ai-prompt-input"
					/>
				</div>
				<div className="cc-dock-footer-bar">
					<div className="cc-dock-footer-controls">
						<button
							type="button"
							className="cc-dock-inline-btn"
							onClick={() => data.onOpenNodeWorkbench?.("director3d", { initialTab: "props" })}
							title={t("studio.d3d.uploadModel")}
						>
							<span className="icon-[lucide--upload] block size-3" aria-hidden="true" />
							<span>{t("node.stage3d.upload")}</span>
						</button>
						<span className="cc-dock-sep" aria-hidden="true" />
						<button
							type="button"
							className="cc-dock-inline-btn"
							onClick={cycleLighting}
							title={t("node.stage3d.lightingHint")}
						>
							<span className="icon-[lucide--sun] block size-3" aria-hidden="true" />
							<span>{t(`studio.d3d.mood.${lightMood}`)}</span>
						</button>
						<span className="cc-dock-sep" aria-hidden="true" />
						<button
							type="button"
							className="cc-dock-inline-btn"
							onClick={addActor}
							title={t("studio.d3d.addActor")}
						>
							<span className="icon-[lucide--user-plus] block size-3" aria-hidden="true" />
							<span>
								+ {t("node.stage3d.figure")} ({actors.length})
							</span>
						</button>
						<span className="cc-dock-sep" aria-hidden="true" />
						<button
							type="button"
							className="cc-dock-inline-btn"
							onClick={() => data.onStage3DAction?.("modelingCode")}
							title={t("studio.d3d.modelCode")}
						>
							<span className="icon-[lucide--code] block size-3" aria-hidden="true" />
							<span>{t("studio.d3d.modelCode")}</span>
						</button>
						<span className="cc-dock-sep" aria-hidden="true" />
						<button
							type="button"
							className="cc-dock-inline-btn"
							onClick={() => data.onOpenNodeWorkbench?.("director3d")}
							title={t("studio.d3d.openHint")}
						>
							<span className="icon-[lucide--maximize-2] block size-3" aria-hidden="true" />
							<span>{t("studio.d3d.openEditor")}</span>
						</button>
					</div>
					<div className="cc-dock-footer-right">
						<button
							type="button"
							className="cc-subbar-btn cc-subbar-export-btn"
							disabled={aiDisabled}
							title={
								!prompt.trim()
									? t("node.stage3d.aiPromptRequired")
									: !data.onStage3DAIBuild
										? t("node.stage3d.aiUnavailable")
										: t("node.stage3d.aiBuild")
							}
							data-testid="stage3d-ai-build-btn"
							onClick={() => void buildWithAgent()}
						>
							<span
								className={`${sending ? "icon-[lucide--loader-circle] animate-spin" : "icon-[lucide--sparkles]"} block size-3`}
								aria-hidden="true"
							/>
							<span>{t("node.stage3d.aiBuild")}</span>
						</button>
					</div>
				</div>
			</div>
		</div>
	);
}

function ScriptDockActions({ node }: { node: ContentFlowNode }) {
	const { t } = useTranslation();
	const data = node.data;
	const shots = data.nodeData.scriptShots ?? [];
	const [extracting, setExtracting] = useState(false);
	const [generating, setGenerating] = useState(false);
	const promptTrim = data.nodeData.prompt?.trim() ?? "";
	const connectedText = data.connectedPrompts
		.map((source) => source.prompt.trim())
		.filter(Boolean)
		.join("\n\n");
	const runPrompt = promptTrim || connectedText;
	const sourceText = resolveScriptSourceText(data.nodeData);
	const isBusy = data.status === "running" || data.status === "queued";
	const generate = async () => {
		if (!runPrompt) {
			void data.onUpdate({ ...data.nodeData, prompt: t("node.script.starter.script") });
			return;
		}
		if (generating || isBusy) return;
		if (!data.onScriptAction) {
			data.onRequestPromptFocus?.();
			return;
		}
		setGenerating(true);
		try {
			await data.onScriptAction("generate", runPrompt, {
				...(data.nodeData.modelKey ? { modelKey: data.nodeData.modelKey } : {}),
			});
		} catch {
			// The panel reports the failure; keep the dock spinner from rejecting.
		} finally {
			setGenerating(false);
		}
	};
	const addShot = () => {
		const nextIndex = shots.length + 1;
		void data.onUpdate({
			...data.nodeData,
			scriptShots: [
				...shots,
				{
					id: `shot-${Date.now().toString(36)}-${nextIndex}`,
					index: nextIndex,
					title: t("node.script.shot.defaultTitle", { index: nextIndex }),
					scene: t("node.script.shot.defaultScene"),
					camera: "Medium Close-Up",
					visualPrompt: "",
					dialogue: "",
					durationSec: 5,
				},
			],
		});
	};
	const extract = async () => {
		if (!sourceText || extracting) return;
		setExtracting(true);
		try {
			if (data.onScriptAction) {
				await data.onScriptAction("characters", sourceText, {
					...(data.nodeData.modelKey ? { modelKey: data.nodeData.modelKey } : {}),
				});
			} else {
				await data.onDirectorAction?.("characters", sourceText, {});
			}
		} catch {
			// The panel reports the failure; keep the dock spinner from rejecting.
		} finally {
			setExtracting(false);
		}
	};
	return (
		<div className="cc-dock-script-actions nodrag" style={{ display: "flex", flexWrap: "wrap", gap: "var(--od-space-4)", marginBottom: "var(--od-space-6)" }}>
			<button
				type="button"
				className="cc-dock-inline-btn"
				data-testid="dock-script-generate"
				disabled={generating || isBusy}
				onClick={() => void generate()}
			>
				<span
					className={`${generating ? "icon-[lucide--loader-circle] animate-spin" : "icon-[lucide--sparkles]"} block size-3`}
					aria-hidden="true"
				/>
				<span>{t("node.script.try.generate")}</span>
			</button>
			<button type="button" className="cc-dock-inline-btn" data-testid="dock-script-add-shot" onClick={addShot}>
				<span className="icon-[lucide--plus] block size-3" aria-hidden="true" />
				<span>{t("node.script.addShotCount", { count: shots.length })}</span>
			</button>
			<button
				type="button"
				className="cc-dock-inline-btn"
				data-testid="dock-script-extract"
				disabled={!sourceText || extracting}
				onClick={() => void extract()}
			>
				<span
					className={`${extracting ? "icon-[lucide--loader-circle] animate-spin" : "icon-[lucide--users]"} block size-3`}
					aria-hidden="true"
				/>
				<span>{t("node.script.extract")}</span>
			</button>
		</div>
	);
}

export function NodeParamDock({
	node,
	focusPromptRequest = 0,
	anchorStyle,
	placement = "bottom",
	popoverDirection = "up",
}: {
	node: ContentFlowNode;
	focusPromptRequest?: number;
} & FlowDockAnchorProps) {
	const { t } = useTranslation();
	const data = node.data;
	const definition = getContentNodeDefinition(data.kind);
	const [promptExpanded, setPromptExpanded] = useState(false);
	const [promptDraft, setPromptDraft] = useState("");
	const expandedDialogRef = useDialogFocus<HTMLDivElement>();

	useEffect(() => {
		if (!promptExpanded) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			event.stopPropagation();
			setPromptExpanded(false);
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => window.removeEventListener("keydown", onKeyDown, true);
	}, [promptExpanded]);

	const anchorProps = { anchorStyle, placement, popoverDirection };
	if (data.kind === "editor") return <EditorDock node={node} {...anchorProps} />;
	if (data.kind === "stage3d") return <Stage3DDock node={node} {...anchorProps} />;

	return (
		<div
			className="cc-param-dock-wrap nowheel"
			data-node-id={node.id}
			data-placement={placement}
			data-popover-direction={popoverDirection}
			data-expanded={promptExpanded ? "true" : "false"}
			data-testid="node-param-dock"
			style={anchorStyle}
		>
			<div className="cc-param-dock cc-param-dock-slim">
				{data.kind === "prompt" || data.kind === "director" ? (
					<div className="cc-dock-expand-row">
						<button
							type="button"
							className="cc-dock-inline-btn"
							data-testid="dock-expand-prompt-btn"
							onClick={() => {
								setPromptDraft(String(data.nodeData.prompt ?? ""));
								setPromptExpanded(true);
							}}
						>
							<span className="icon-[lucide--maximize-2] block size-3.5" aria-hidden="true" />
							<span>{t("canvas.dock.expandPrompt")}</span>
						</button>
					</div>
				) : null}
			<div className="cc-dock-body">
				{data.generationTakes && data.generationTakes.length > 1 ? (
					<div className="cc-dock-takes-row">
						<span className="cc-subtle">{t("canvas.dock.takes")}</span>
						<div className="cc-node-takes" role="group" aria-label={t("canvas.dock.takes")}>
							{data.generationTakes.map((take, index) => {
								const active = data.nodeData.assetId === take.assetId;
								return (
									<button
										key={take.assetId}
										type="button"
										className={`cc-badge cc-take-chip${active ? " active" : ""}`}
										aria-pressed={active}
										data-testid={`dock-take-${index + 1}`}
										onClick={() => {
											if (active) return;
											void data.onUpdate({ ...data.nodeData, assetId: take.assetId });
										}}
									>
										{t("canvas.dock.takeLabel", { index: index + 1 })}
									</button>
								);
							})}
						</div>
					</div>
				) : null}
				{data.kind === "script" ? <ScriptDockActions node={node} /> : null}
				<ContentNodeEditor
						kind={data.kind}
						name={data.name}
						status={data.status}
						data={data.nodeData}
						properties={definition.properties}
						models={data.models}
						assets={data.assets}
						connectedAssets={data.connectedAssets}
						connectedPrompts={data.connectedPrompts}
						mentionAssets={data.mentionAssets}
						keyframeReferences={data.keyframeReferences}
						referenceAssets={data.referenceAssets}
						focusPromptRequest={focusPromptRequest}
						onUpdate={data.onUpdate}
						onRename={data.onRename}
						job={data.job}
						onCancelJob={data.onCancelJob}
						onCancelNodeAction={data.onCancelNodeAction}
						onRunNode={data.onRunNode}
						onImportAssets={data.onImportAssets}
						onImportReferences={data.onImportReferences}
						onSetKeyframeSource={data.onSetKeyframeSource}
						onClearKeyframeSource={data.onClearKeyframeSource}
						onAddToTimeline={data.onAddToTimeline}
						onOpenNodeWorkbench={data.onOpenNodeWorkbench}
						onDirectorAction={data.onDirectorAction}
					/>
				</div>
			</div>
			{promptExpanded ? (
				<div
					ref={expandedDialogRef}
					className="cc-dock-expanded-backdrop"
					role="dialog"
					aria-modal="true"
					aria-label={t("canvas.dock.expandPrompt")}
					data-testid="dock-expanded-backdrop"
				>
					<div className="cc-dock-expanded-panel">
						<textarea
							className="cc-textarea cc-dock-expanded-textarea"
							data-testid="dock-expanded-textarea"
							value={promptDraft}
							autoFocus
							onChange={(event) => setPromptDraft(event.target.value)}
						/>
						<footer className="cc-dock-expanded-actions">
							<button
								type="button"
								className="cc-subbar-btn"
								data-testid="dock-expanded-cancel"
								onClick={() => setPromptExpanded(false)}
							>
								{t("subbar.action.cancel")}
							</button>
							<button
								type="button"
								className="cc-subbar-btn cc-subbar-export-btn"
								data-testid="dock-expanded-save"
								onClick={() => {
									void data.onUpdate({
										...data.nodeData,
										prompt: promptDraft,
										promptDocument: undefined,
										outputText: undefined,
										promptOptimization: undefined,
									});
									setPromptExpanded(false);
								}}
							>
								{t("canvas.dock.savePrompt")}
							</button>
						</footer>
					</div>
				</div>
			) : null}
		</div>
	);
}
