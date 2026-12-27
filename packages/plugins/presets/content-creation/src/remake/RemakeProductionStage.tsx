import { useTranslation } from "@astravia-org/plugin-sdk";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ContentCreationPluginRuntime } from "../plugin/runtime";
import type { ContentNode, ContentNodeData, ContentProjectDocument } from "../project/types";
import type { RemakePlan, RemakeShot } from "./remake-plan";
import { remakeShotPrompt, type RemakeProjectNodeMap } from "./remake-project";
import { filmClock, seekFilm } from "./film-review";
import { Button } from "../interactive/ig-ui";
import {
	RiArrowRightLine,
	RiCheckLine,
	RiCloseLine,
	RiDownloadLine,
	RiFileCopyLine,
	RiFileTextLine,
	RiFilmLine,
	RiPauseFill,
	RiPenLine,
	RiPlayFill,
	RiRefreshLine,
	RiSparklingLine,
	RiVideoAddLine,
} from "../interactive/ig-icons";
import { RemakeModal } from "./RemakeModal";

export interface RemakeProductionStageProps {
	runtime: ContentCreationPluginRuntime;
	cwd: string | null;
	appliedNodeIds: readonly string[];
	nodeMap?: RemakeProjectNodeMap | null;
	plan: RemakePlan;
	onApply: () => void | Promise<void>;
	onPrepare: () => void | Promise<void>;
	onOpenCanvas?: () => void;
	onOpenStoryboard?: () => void;
	onUpdatePlan?: (plan: RemakePlan) => void;
}

interface ReviewIssue {
	readonly shotIndex: number;
	readonly reason: string;
	readonly suggestion: string;
	/** Optional timestamp (seconds from film start) for jumping back into the finished film. */
	readonly atSec?: number;
}

function nodeStatusTone(status: ContentNode["status"]): "neutral" | "review" | "done" | "error" {
	if (status === "succeeded") return "done";
	if (status === "failed") return "error";
	if (status === "running" || status === "queued") return "review";
	return "neutral";
}

function formatElapsed(seconds: number): string {
	const safe = Math.max(0, Math.floor(seconds));
	const minutes = Math.floor(safe / 60);
	const rest = safe % 60;
	return `${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
}

type Translate = (key: string, params?: Record<string, string | number>) => string;

function buildStageBrief(plan: RemakePlan, t: Translate): string {
	const lines: string[] = [
		t("remake.stage.briefTitle", { title: plan.adaptedTitle }),
		plan.logline || "",
	];
	for (const character of plan.characters) {
		const role = character.role ? t("remake.stage.briefRole", { role: character.role }) : "";
		lines.push(t("remake.stage.briefCharacter", { name: `${character.name}${role}` }));
	}
	for (const [index, shot] of plan.shots.entries()) {
		lines.push(`S${String(index + 1).padStart(2, "0")} ${shot.title} · ${shot.durationSec}s · ${shot.camera}`);
		lines.push(t("remake.stage.briefVisual", { text: shot.visualPrompt }));
		lines.push(t("remake.stage.briefMotion", { text: shot.motionPrompt }));
		for (const line of shot.lines) {
			lines.push(t("remake.stage.briefLine", { speaker: line.speakerName, text: line.text }));
		}
	}
	return lines.filter(Boolean).join("\n");
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Parse the first JSON object/array out of a model response (tolerates ```json fences). */
function extractJson(text: string): unknown {
	const cleaned = text.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "").trim();
	try {
		return JSON.parse(cleaned);
	} catch {
		const match = /(\{[\s\S]*\}|\[[\s\S]*\])/.exec(cleaned);
		if (match) {
			try {
				return JSON.parse(match[1]!);
			} catch {
				return null;
			}
		}
		return null;
	}
}

function buildRevisionPrompt(plan: RemakePlan, shot: RemakeShot, index: number, note: string): string {
	return [
		`Shot ${index + 1}: ${shot.title}`,
		`Camera: ${shot.camera}`,
		`Current visualPrompt: ${shot.visualPrompt}`,
		`Current motionPrompt: ${shot.motionPrompt}`,
		`Duration: ${shot.durationSec}s`,
		plan.logline ? `Story logline: ${plan.logline}` : undefined,
		`Director note: ${note}`,
		"Rewrite this shot's visualPrompt and motionPrompt to satisfy the director note. Keep them concise and compatible with the shot duration.",
	]
		.filter(Boolean)
		.join("\n");
}

function buildReviewPrompt(plan: RemakePlan): string {
	const lines = plan.shots.map((shot, index) => {
		const lines = shot.lines.map((line) => `${line.speakerName}：${line.text}`).join(" / ");
		return [
			`Shot ${index + 1}: ${shot.title} (${shot.durationSec}s)`,
			`  visual: ${shot.visualPrompt}`,
			`  motion: ${shot.motionPrompt}`,
			lines ? `  dialogue: ${lines}` : undefined,
		]
			.filter(Boolean)
			.join("\n");
	});
	return [`Title: ${plan.adaptedTitle}`, plan.logline ? `Logline: ${plan.logline}` : undefined, ...lines]
		.filter(Boolean)
		.join("\n");
}

function StageShotPreview({ src, label }: { src: string; label: string }) {
	const { t } = useTranslation();
	const videoRef = useRef<HTMLVideoElement>(null);
	const [playing, setPlaying] = useState(false);
	useEffect(() => {
		setPlaying(false);
	}, [src]);
	useEffect(() => {
		return () => {
			const video = videoRef.current;
			if (video && !video.paused) video.pause();
		};
	}, []);
	const toggle = () => {
		const video = videoRef.current;
		if (!video) return;
		if (video.paused) {
			void video.play().catch(() => setPlaying(false));
			return;
		}
		video.pause();
	};
	const playLabel = t(playing ? "action.pause" : "action.play");
	return (
		<>
			<video
				ref={videoRef}
				className="rmk-stage-shot-preview"
				src={src}
				playsInline
				preload="metadata"
				aria-label={label}
				onClick={toggle}
				onPlay={() => setPlaying(true)}
				onPause={() => setPlaying(false)}
				onEnded={() => setPlaying(false)}
			/>
			<button
				type="button"
				className="rmk-stage-shot-play"
				data-playing={playing}
				aria-label={playLabel}
				title={playLabel}
				onClick={(event) => {
					event.stopPropagation();
					toggle();
				}}
			>
				{playing ? <RiPauseFill size={14} aria-hidden /> : <RiPlayFill size={14} aria-hidden />}
			</button>
		</>
	);
}

const REVISION_SYSTEM_PROMPT =
	'You are a short-drama director. Reply with exactly one JSON object: {"visualPrompt": string, "motionPrompt": string}. No Markdown, no commentary.';
const REVIEW_SYSTEM_PROMPT =
	'You are a short-drama script reviewer. Reply with exactly one JSON array of issues: [{"shotIndex": number, "reason": string, "suggestion": string, "atSec": number}]. Use 1-based shotIndex; atSec is the optional timestamp in seconds from the start of the film where the issue occurs. Return [] when there are no problems. No Markdown, no commentary.';

export function RemakeProductionStage({
	runtime,
	cwd,
	appliedNodeIds,
	nodeMap = null,
	plan,
	onApply,
	onPrepare,
	onOpenCanvas,
	onOpenStoryboard,
	onUpdatePlan,
}: RemakeProductionStageProps) {
	const { t } = useTranslation();
	const [project, setProject] = useState<ContentProjectDocument | null>(null);
	const [assetPreviews, setAssetPreviews] = useState<ReadonlyMap<string, string>>(() => new Map());
	const [loading, setLoading] = useState(false);
	const [runningAction, setRunningAction] = useState<string | null>(null);
	const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
	const [runErrors, setRunErrors] = useState<Record<string, string>>({});
	const [actionError, setActionError] = useState<string | null>(null);
	const [runStartedAt, setRunStartedAt] = useState<number | null>(null);
	const [elapsed, setElapsed] = useState(0);
	const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
	const copiedTimer = useRef<number | null>(null);
	const loadSeqRef = useRef(0);
	const appliedKey = appliedNodeIds.join("|");
	const [queueIds, setQueueIds] = useState<readonly string[]>([]);
	const cancelledRef = useRef<Set<string>>(new Set());
	const shotElRefs = useRef<Map<number, HTMLLIElement>>(new Map());
	const filmVideoRef = useRef<HTMLVideoElement | null>(null);

	const [revisionShot, setRevisionShot] = useState<number | null>(null);
	const [revisionNote, setRevisionNote] = useState("");
	const [revisionPhase, setRevisionPhase] = useState<"idle" | "suggesting" | "suggested" | "adopting">("idle");
	const [revisionSuggestion, setRevisionSuggestion] = useState<{ visualPrompt: string; motionPrompt: string } | null>(
		null,
	);
	const [revisionError, setRevisionError] = useState<string | null>(null);
	const [reviewPhase, setReviewPhase] = useState<"idle" | "running" | "ready" | "error">("idle");
	const [reviewIssues, setReviewIssues] = useState<readonly ReviewIssue[]>([]);
	const [reviewError, setReviewError] = useState<string | null>(null);
	const [reviewFocus, setReviewFocus] = useState<number | null>(null);
	const reviewRequestRef = useRef(0);
	const [promptShotIndex, setPromptShotIndex] = useState<number | null>(null);
	const [promptCopied, setPromptCopied] = useState(false);
	const promptCopiedTimer = useRef<number | null>(null);

	useEffect(() => {
		if (runStartedAt === null) {
			setElapsed(0);
			return;
		}
		const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - runStartedAt) / 1000)), 1000);
		return () => window.clearInterval(timer);
	}, [runStartedAt]);

	useEffect(() => {
		return () => {
			if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current);
			if (promptCopiedTimer.current !== null) window.clearTimeout(promptCopiedTimer.current);
		};
	}, []);

	const loadProject = useCallback(async () => {
		const load = runtime.workspace?.load;
		const seq = ++loadSeqRef.current;
		if (!cwd || typeof load !== "function") {
			setProject(null);
			setAssetPreviews(new Map());
			return;
		}
		setLoading(true);
		try {
			const next = await load.call(runtime.workspace, cwd);
			// A slow load (run switch, manual refresh or a run finishing in between) must not
			// overwrite the project a newer load has already resolved.
			if (seq !== loadSeqRef.current) return;
			setProject(next ?? null);
			// Persisted assets only carry a filePath/blobId; the runtime preview URL has to be
			// resolved or generated videos look like they finished without any media.
			const assets = next?.assets ?? [];
			const resolver = runtime.assetPreviewResolver;
			if (assets.length > 0 && resolver && typeof resolver.resolveAll === "function") {
				const previews = await resolver.resolveAll(cwd, assets).catch(() => null);
				if (seq !== loadSeqRef.current) return;
				setAssetPreviews(previews ?? new Map());
			} else {
				setAssetPreviews(new Map());
			}
		} catch {
			if (seq !== loadSeqRef.current) return;
			setProject(null);
			setAssetPreviews(new Map());
		} finally {
			if (seq === loadSeqRef.current) setLoading(false);
		}
	}, [cwd, runtime]);

	useEffect(() => {
		if (appliedNodeIds.length === 0) {
			loadSeqRef.current += 1;
			setProject(null);
			setAssetPreviews(new Map());
			return;
		}
		void loadProject();
		return () => {
			loadSeqRef.current += 1;
		};
		// appliedKey tracks appliedNodeIds content without depending on array identity.
	}, [appliedKey, appliedNodeIds.length, loadProject]);

	const appliedNodes = useMemo(() => {
		if (!project || appliedNodeIds.length === 0) return [] as ContentNode[];
		const byId = new Map(project.graph.nodes.map((node) => [node.id, node]));
		return appliedNodeIds
			.map((id) => byId.get(id))
			.filter((node): node is ContentNode => Boolean(node));
	}, [appliedNodeIds, project]);

	const total = appliedNodes.length;
	const succeeded = appliedNodes.filter((node) => node.status === "succeeded").length;
	const percent = total > 0 ? Math.round((succeeded / total) * 100) : 0;

	const shotNodes = plan.shots.map((shot, index) => {
		const mappedId = nodeMap?.shotVideos?.[index] || null;
		const node =
			(mappedId ? appliedNodes.find((candidate) => candidate.id === mappedId) : undefined) ??
			appliedNodes.find((candidate) => candidate.id.endsWith(`-shot-${index + 1}-video`)) ??
			null;
		return { shot, index, node, nodeId: mappedId ?? node?.id ?? null };
	});
	const errorForNode = (node: ContentNode | null): string | undefined => {
		if (!node) return undefined;
		return project?.jobs.find((job) => job.nodeId === node.id && job.error)?.error;
	};
	const previewForNode = (node: ContentNode | null): string | null => {
		if (!node || !project) return null;
		const data = node.data as unknown as Record<string, unknown>;
		if (typeof data.previewUrl === "string" && data.previewUrl) return data.previewUrl;
		const assetIds: string[] = [];
		const outputAsset = typeof data.outputAssetId === "string" ? data.outputAssetId : undefined;
		const assetId = typeof data.assetId === "string" ? data.assetId : undefined;
		if (outputAsset) assetIds.push(outputAsset);
		if (assetId) assetIds.push(assetId);
		for (const job of project.jobs) {
			if (job.nodeId === node.id && job.outputAssetId) assetIds.push(job.outputAssetId);
		}
		for (const id of assetIds) {
			const asset = project.assets.find((candidate) => candidate.id === id);
			if (asset?.previewUrl) return asset.previewUrl;
			const resolved = assetPreviews.get(id);
			if (resolved) return resolved;
		}
		return null;
	};
	const nodePromptFor = (node: ContentNode | null): string | undefined => {
		if (!node) return undefined;
		const data = node.data as unknown as Record<string, unknown>;
		return typeof data.prompt === "string" && data.prompt.trim() ? data.prompt : undefined;
	};
	const countRole = (fragment: string) => {
		const matched = appliedNodes.filter((node) => node.id.includes(fragment));
		return {
			total: matched.length,
			succeeded: matched.filter((node) => node.status === "succeeded").length,
		};
	};
	const characterSummary = countRole("-character-");
	const sceneSummary = countRole("-scene-");
	const editorSummary = countRole("-output");
	const outputNode =
		(nodeMap?.outputNodeId
			? appliedNodes.find((node) => node.id === nodeMap.outputNodeId)
			: undefined) ?? appliedNodes.find((node) => node.id.includes("-output")) ?? null;
	const outputPreview = previewForNode(outputNode);
	const shotSummary = {
		total: plan.shots.length,
		succeeded: shotNodes.filter(({ node }) => node?.status === "succeeded").length,
	};
	const phases = [
		{ key: "characters", label: t("remake.stage.summaryCharacters"), value: characterSummary },
		{ key: "scenes", label: t("remake.stage.summaryScenes"), value: sceneSummary },
		{ key: "shots", label: t("remake.stage.summaryShots"), value: shotSummary },
		{ key: "editor", label: t("remake.stage.summaryEditor"), value: editorSummary },
	] as const;
	const generatorKinds = new Set<ContentNode["kind"]>(["image-generator", "video-generator", "audio-generator"]);
	const runnableNodes = appliedNodes.filter(
		(node) => generatorKinds.has(node.kind) && (node.status === "idle" || node.status === "failed"),
	);
	const failedNodes = appliedNodes.filter(
		(node) => generatorKinds.has(node.kind) && node.status === "failed",
	);

	const runGenerationNode = async (nodeId: string): Promise<void> => {
		let generation: ContentCreationPluginRuntime["generation"] | undefined;
		try {
			generation = runtime.generation;
		} catch {
			generation = undefined;
		}
		const runNode = generation?.runNode;
		if (!generation || typeof runNode !== "function") {
			throw new Error(t("remake.stage.runUnavailable"));
		}
		await runNode.call(generation, cwd ?? "", nodeId);
	};

	const executeNodes = async (nodeIds: readonly string[], actionKey: string) => {
		if (!cwd || nodeIds.length === 0) return;
		let generation: ContentCreationPluginRuntime["generation"] | undefined;
		try {
			generation = runtime.generation;
		} catch {
			generation = undefined;
		}
		const runNode = generation?.runNode;
		if (!generation || typeof runNode !== "function") {
			setActionError(t("remake.stage.runUnavailable"));
			return;
		}
		setRunningAction(actionKey);
		setProgress({ done: 0, total: nodeIds.length });
		setRunStartedAt(Date.now());
		setActionError(null);
		setRunErrors({});
		cancelledRef.current = new Set();
		setQueueIds([...nodeIds]);
		const errors: Record<string, string> = {};
		let done = 0;
		for (const nodeId of nodeIds) {
			// Drop the node from the queue before it starts: only not-yet-started nodes show a cancel action.
			setQueueIds((previous) => previous.filter((id) => id !== nodeId));
			if (!cancelledRef.current.has(nodeId)) {
				try {
					await runNode.call(generation, cwd, nodeId);
				} catch (error) {
					errors[nodeId] = error instanceof Error ? error.message : String(error);
				}
			}
			done += 1;
			setProgress({ done, total: nodeIds.length });
			setRunErrors({ ...errors });
		}
		try {
			await loadProject();
		} catch {
			// status refresh failure should not hide execution results
		}
		setRunningAction(null);
		setProgress(null);
		setRunStartedAt(null);
		setQueueIds([]);
		const failureCount = Object.keys(errors).length;
		if (failureCount > 0) {
			const message = t("remake.stage.someFailed", { count: failureCount });
			setActionError(message);
			if (typeof runtime.notifyError === "function") {
				runtime.notifyError(message, new Error(Object.values(errors)[0] ?? "failed"));
			}
		} else if (typeof runtime.notify === "function") {
			runtime.notify(t("remake.stage.allDone", { count: nodeIds.length }));
		}
	};

	const cancelQueued = (nodeId: string): void => {
		cancelledRef.current.add(nodeId);
		setQueueIds((previous) => previous.filter((id) => id !== nodeId));
	};

	const copyBrief = async () => {
		const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard;
		const writeText = clipboard?.writeText;
		// Only report success when the clipboard is actually available and the write resolves.
		if (typeof writeText !== "function") {
			setCopyState("failed");
			return;
		}
		try {
			await writeText.call(clipboard, buildStageBrief(plan, t));
			setCopyState("copied");
			if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current);
			copiedTimer.current = window.setTimeout(() => setCopyState("idle"), 1800);
		} catch {
			setCopyState("failed");
		}
	};

	const closePromptModal = (): void => {
		setPromptShotIndex(null);
		setPromptCopied(false);
	};
	const promptEntry =
		promptShotIndex !== null && promptShotIndex >= 0 && promptShotIndex < shotNodes.length
			? shotNodes[promptShotIndex]
			: undefined;
	const promptNodeText = promptEntry ? nodePromptFor(promptEntry.node) : undefined;
	const promptCopyText = promptEntry
		? [
				promptEntry.shot.visualPrompt
					? `${t("remake.stage.shotVisualPrompt")}: ${promptEntry.shot.visualPrompt}`
					: "",
				promptEntry.shot.motionPrompt
					? `${t("remake.stage.shotMotionPrompt")}: ${promptEntry.shot.motionPrompt}`
					: "",
				promptNodeText ? `${t("remake.stage.nodePrompt")}: ${promptNodeText}` : "",
			]
				.filter(Boolean)
				.join("\n\n")
		: "";
	const copyShotPrompt = async (): Promise<void> => {
		if (!promptCopyText) return;
		const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard;
		const writeText = clipboard?.writeText;
		if (typeof writeText !== "function") return;
		try {
			await writeText.call(clipboard, promptCopyText);
			setPromptCopied(true);
			if (promptCopiedTimer.current !== null) window.clearTimeout(promptCopiedTimer.current);
			promptCopiedTimer.current = window.setTimeout(() => setPromptCopied(false), 1800);
		} catch {
			setPromptCopied(false);
		}
	};

	const openRevision = (index: number, prefill?: string): void => {
		setRevisionShot(index);
		setRevisionNote(prefill ?? "");
		setRevisionSuggestion(null);
		setRevisionError(null);
		setRevisionPhase("idle");
	};
	const closeRevision = (): void => {
		if (revisionPhase === "suggesting" || revisionPhase === "adopting") return;
		setRevisionShot(null);
		setRevisionNote("");
		setRevisionSuggestion(null);
		setRevisionError(null);
		setRevisionPhase("idle");
	};

	const suggestRevision = async () => {
		if (revisionShot === null) return;
		const shot = plan.shots[revisionShot];
		if (!shot) return;
		if (!revisionNote.trim()) {
			setRevisionError(t("remake.stage.directorNoteRequired"));
			return;
		}
		const complete = runtime.completeRemakeText;
		if (typeof complete !== "function") {
			setRevisionError(t("remake.stage.aiUnavailable"));
			return;
		}
		setRevisionPhase("suggesting");
		setRevisionError(null);
		try {
			const result = await complete.call(runtime, {
				systemPrompt: REVISION_SYSTEM_PROMPT,
				prompt: buildRevisionPrompt(plan, shot, revisionShot, revisionNote.trim()),
			});
			const parsed = extractJson(result?.text ?? "");
			if (!isRecord(parsed)) throw new Error(t("remake.stage.directorInvalidResponse"));
			const visualPrompt = typeof parsed.visualPrompt === "string" ? parsed.visualPrompt.trim() : "";
			const motionPrompt = typeof parsed.motionPrompt === "string" ? parsed.motionPrompt.trim() : "";
			if (!visualPrompt && !motionPrompt) throw new Error(t("remake.stage.directorInvalidResponse"));
			setRevisionSuggestion({
				visualPrompt: visualPrompt || shot.visualPrompt,
				motionPrompt: motionPrompt || shot.motionPrompt,
			});
			setRevisionPhase("suggested");
		} catch (error) {
			setRevisionError(error instanceof Error ? error.message : String(error));
			setRevisionPhase("idle");
			if (typeof runtime.notifyError === "function") {
				runtime.notifyError(t("remake.stage.directorFailed"), error);
			}
		}
	};

	const adoptRevision = async () => {
		if (revisionShot === null || !revisionSuggestion) return;
		const index = revisionShot;
		const shot = plan.shots[index];
		if (!shot) return;
		const original = plan;
		const nextShot: RemakeShot = {
			...shot,
			visualPrompt: revisionSuggestion.visualPrompt,
			motionPrompt: revisionSuggestion.motionPrompt,
		};
		const nextPlan: RemakePlan = {
			...plan,
			shots: plan.shots.map((candidate, candidateIndex) => (candidateIndex === index ? nextShot : candidate)),
		};
		onUpdatePlan?.(nextPlan);
		setRevisionPhase("adopting");
		setRevisionError(null);
		const promptId = nodeMap?.shotPrompts?.[index];
		const canWritePrompt =
			Boolean(promptId) && Boolean(cwd) && typeof runtime.workspace.dispatch === "function";
		let promptUpdated = false;
		try {
			if (canWritePrompt && promptId && cwd) {
				const promptText = remakeShotPrompt(nextShot, index, nextPlan);
				await runtime.workspace.dispatch(cwd, [
					{ type: "node.update", nodeId: promptId, data: { prompt: promptText } as unknown as ContentNodeData },
				]);
				promptUpdated = true;
			}
			const videoId = shotNodes[index]?.nodeId;
			if (videoId && cwd) {
				await runGenerationNode(videoId);
			}
			await loadProject().catch(() => undefined);
			setRevisionShot(null);
			setRevisionNote("");
			setRevisionSuggestion(null);
			setRevisionPhase("idle");
			if (typeof runtime.notify === "function") runtime.notify(t("remake.stage.directorAdopted"));
		} catch (error) {
			onUpdatePlan?.(original);
			// Restore the prompt node as well so plan and canvas do not diverge after a failed re-shoot.
			if (promptUpdated && promptId && cwd && typeof runtime.workspace.dispatch === "function") {
				try {
					const originalPrompt = remakeShotPrompt(shot, index, original);
					await runtime.workspace.dispatch(cwd, [
						{
							type: "node.update",
							nodeId: promptId,
							data: { prompt: originalPrompt } as unknown as ContentNodeData,
						},
					]);
				} catch {
					// The original error is the one surfaced; a failed rollback leaves only the prompt node stale.
				}
			}
			setRevisionError(error instanceof Error ? error.message : String(error));
			setRevisionPhase("suggested");
			if (typeof runtime.notifyError === "function") {
				runtime.notifyError(t("remake.stage.directorFailed"), error);
			}
		}
	};

	const runReview = async () => {
		const requestId = ++reviewRequestRef.current;
		const complete = runtime.completeRemakeText;
		if (typeof complete !== "function") {
			setReviewError(t("remake.stage.aiUnavailable"));
			setReviewPhase("error");
			return;
		}
		setReviewPhase("running");
		setReviewError(null);
		setReviewIssues([]);
		try {
			const result = await complete.call(runtime, {
				systemPrompt: REVIEW_SYSTEM_PROMPT,
				prompt: buildReviewPrompt(plan),
			});
			if (reviewRequestRef.current !== requestId) return;
			const parsed = extractJson(result?.text ?? "");
			const rawList = Array.isArray(parsed)
				? parsed
				: isRecord(parsed) && Array.isArray(parsed.issues)
					? parsed.issues
					: null;
			if (rawList === null) throw new Error(t("remake.stage.reviewInvalidResponse"));
			const issues: ReviewIssue[] = rawList
				.filter(isRecord)
				.map((item) => {
					const atSec =
						typeof item.atSec === "number"
							? item.atSec
							: typeof item.atSec === "string" && item.atSec.trim() !== ""
								? Number(item.atSec)
								: Number.NaN;
					return {
						shotIndex: Math.max(1, Math.round(Number(item.shotIndex) || 1)),
						reason: typeof item.reason === "string" ? item.reason.trim() : "",
						suggestion: typeof item.suggestion === "string" ? item.suggestion.trim() : "",
						...(Number.isFinite(atSec) && atSec >= 0 ? { atSec } : {}),
					};
				})
				.filter((item) => item.reason.length > 0 || item.suggestion.length > 0);
			setReviewIssues(issues);
			setReviewPhase("ready");
		} catch (error) {
			if (reviewRequestRef.current !== requestId) return;
			setReviewError(error instanceof Error ? error.message : String(error));
			setReviewPhase("error");
			if (typeof runtime.notifyError === "function") {
				runtime.notifyError(t("remake.stage.reviewFailed"), error);
			}
		}
	};

	const revisionEntry =
		revisionShot !== null && revisionShot >= 0 && revisionShot < plan.shots.length
			? { index: revisionShot, shot: plan.shots[revisionShot]! }
			: undefined;
	const closeReview = () => {
		reviewRequestRef.current += 1;
		setReviewPhase("idle");
		setReviewError(null);
		setReviewIssues([]);
		setReviewFocus(null);
	};

	const clampShotIndex = (index: number): number =>
		Math.min(Math.max(0, plan.shots.length - 1), Math.max(0, index));

	return (
		<section className="rmk-stage" data-testid="remake-production-stage">
			<div className="rmk-stage-head">
				<h2 className="rmk-stage-title">{t("remake.stage.title")}</h2>
				<span className="rmk-stage-meta">
					{runStartedAt !== null
						? t("remake.stage.elapsed", { time: formatElapsed(elapsed) })
						: null}{" "}
					{t("remake.stage.progress", { done: succeeded, total })}
				</span>
			</div>

			{appliedNodeIds.length === 0 ? (
				<p className="rmk-stage-empty" data-testid="remake-stage-not-applied">
					{t("remake.stage.notApplied")}
				</p>
			) : (
				<>
					<div className="rmk-stage-phases" data-testid="remake-stage-phases">
						{phases.map((phase, phaseIndex) => {
							const done = phase.value.total > 0 && phase.value.succeeded === phase.value.total;
							const active = runningAction !== null && !done;
							return (
								<div key={phase.key} className="rmk-stage-phase" data-done={done} data-active={active}>
									<span className="rmk-stage-phase-label">
										<span className="rmk-formula-num">{String(phaseIndex + 1).padStart(2, "0")}</span>
										{phase.label}
									</span>
									<span className="rmk-stage-phase-val">
										{phase.value.succeeded}/{phase.value.total}
										{active ? (
											<span className="rmk-spin" aria-hidden="true" />
										) : done ? (
											<RiCheckLine size={13} aria-hidden />
										) : null}
									</span>
								</div>
							);
						})}
					</div>
					{runningAction !== null ? (
						<div className="rmk-stage-progress-wrap">
							<div className="rmk-stage-progress-meta">
								<span className="rmk-stage-progress-live">
									<span className="rmk-spin" aria-hidden="true" />
									{runningAction === "all" || runningAction === "retry-failed"
										? t("remake.stage.progressGenerating")
										: t("remake.stage.progressSingle")}
								</span>
								<span className="rmk-stage-meta">
									{t("remake.stage.elapsed", { time: formatElapsed(elapsed) })} ·{" "}
									{t("remake.stage.totalProgress", { percent, done: succeeded, total })}
								</span>
							</div>
							<div
								className="rmk-stage-progress"
								role="progressbar"
								aria-label={t("remake.stage.totalProgress", { percent, done: succeeded, total })}
								aria-valuemin={0}
								aria-valuemax={100}
								aria-valuenow={percent}
							>
								<div className="rmk-stage-progress-bar" style={{ width: `${Math.max(4, percent)}%` }} />
							</div>
						</div>
					) : null}

					<div className="rmk-stage-toolbar">
						{onOpenCanvas ? (
							<Button
								type="button"
								variant="ghost"
								size="md"
								iconAfter={<RiArrowRightLine size={13} aria-hidden />}
								onClick={onOpenCanvas}
								data-testid="remake-stage-open-canvas"
							>
								{t("remake.stage.openCanvas")}
							</Button>
						) : null}
						{onOpenStoryboard ? (
							<Button
								type="button"
								variant="ghost"
								size="md"
								onClick={onOpenStoryboard}
								data-testid="remake-stage-open-storyboard"
							>
								{t("remake.stage.openStoryboard")}
							</Button>
						) : null}
						<Button
							type="button"
							variant="ghost"
							size="md"
							icon={<RiSparklingLine size={13} />}
							loading={reviewPhase === "running"}
							disabled={reviewPhase === "running"}
							onClick={() => void runReview()}
							data-testid="remake-stage-review"
						>
							{reviewPhase === "running" ? t("remake.stage.reviewRunning") : t("remake.stage.review")}
						</Button>
						<Button
							type="button"
							variant="ghost"
							size="md"
							icon={copyState === "copied" ? <RiCheckLine size={13} /> : <RiFileCopyLine size={13} />}
							onClick={() => void copyBrief()}
							data-testid="remake-stage-copy-brief"
						>
							{copyState === "copied"
								? t("remake.stage.briefCopied")
								: copyState === "failed"
									? t("remake.stage.briefCopyFailed")
									: t("remake.stage.copyBrief")}
						</Button>
					</div>

					<div className="rmk-stage-summary">
						<div className="rmk-stage-summary-row">
							<span>{t("remake.stage.planCharacters", { count: plan.characters.length })}</span>
							<span>{t("remake.stage.planShots", { count: plan.shots.length })}</span>
						</div>
					</div>

					{failedNodes.length > 0 ? (
						<div className="rmk-stage-error-bar" role="alert" data-testid="remake-stage-error-bar">
							<span className="rmk-stage-error-text">
								{t("remake.stage.failedBar", { count: failedNodes.length })}
							</span>
							<Button
								type="button"
								variant="secondary"
								size="sm"
								icon={<RiRefreshLine size={12} />}
								disabled={runningAction !== null}
								onClick={() => void executeNodes(failedNodes.map((node) => node.id), "retry-failed")}
								data-testid="remake-retry-failed"
							>
								{t("remake.stage.retryFailed")}
							</Button>
						</div>
					) : null}

					<div className="rmk-stage-block-head">
						<h2 className="rmk-stage-section-title">{t("remake.stage.shotsTitle")}</h2>
						<span className="rmk-stage-meta">
							{t("remake.stage.shotsNote", { done: shotSummary.succeeded, total: shotSummary.total })}
						</span>
					</div>

					<ol className="rmk-stage-shots">
						{shotNodes.map(({ shot, index, node, nodeId }) => {
							const status = node?.status ?? "idle";
							const error =
								errorForNode(node) ??
								(nodeId ? runErrors[nodeId] : undefined) ??
								(node ? runErrors[node.id] : undefined);
							const shotActionKey = `shot-${index}`;
							const shotBusy = runningAction === shotActionKey;
							const preview = previewForNode(node);
							const queued = runningAction === "all" && Boolean(nodeId) && queueIds.includes(nodeId ?? "");
							return (
								<li
									key={`${index}-${shot.title}`}
									ref={(el) => {
										if (el) shotElRefs.current.set(index, el);
										else shotElRefs.current.delete(index);
									}}
									className="rmk-stage-shot"
									data-testid={`remake-shot-card-${index}`}
									data-review-focus={reviewFocus === index}
								>
									<div className="rmk-stage-shot-media" data-empty={!preview}>
										{preview ? (
											<StageShotPreview
												src={preview}
												label={t("remake.stage.previewShot", { index: index + 1 })}
											/>
										) : (
											<span className="rmk-stage-shot-placeholder" aria-hidden="true">
												{status === "running" ? <span className="rmk-spin" /> : <RiFilmLine size={18} />}
											</span>
										)}
										<span className="rmk-stage-shot-badge">
											S{String(index + 1).padStart(2, "0")} · {shot.durationSec}s
										</span>
										<span className="rmk-stage-shot-status" data-tone={nodeStatusTone(status)}>
											{status === "running" ? <span className="rmk-spin" aria-hidden="true" /> : null}
											{t(`remake.stage.status.${status}`)}
										</span>
									</div>
									<div className="rmk-stage-shot-main">
										<strong title={shot.title}>{shot.title || `${t("remake.defaultShotTitle")} ${index + 1}`}</strong>
										{error ? <span className="rmk-stage-shot-error">{error}</span> : null}
									</div>
									<button
										type="button"
										className="rmk-stage-prompt-trigger"
										data-testid={`remake-shot-prompt-${index}`}
										onClick={() => {
											setPromptCopied(false);
											setPromptShotIndex(index);
										}}
									>
										<RiFileTextLine size={12} aria-hidden />
										{t("remake.stage.viewShotPrompt")}
									</button>
									<div className="rmk-stage-shot-actions">
										{queued && nodeId ? (
											<>
													<span className="rmk-stage-chip is-queued">{t("remake.stage.queued")}</span>
													<Button
														type="button"
														variant="secondary"
														size="sm"
														onClick={() => cancelQueued(nodeId)}
														data-testid={`remake-shot-cancel-${index}`}
													>
														{t("remake.stage.cancelQueued")}
													</Button>
											</>
										) : null}
										<Button
											type="button"
											variant="ghost"
											size="sm"
											icon={
												status === "failed" ? (
													<RiRefreshLine size={13} aria-hidden />
												) : (
													<RiVideoAddLine size={13} aria-hidden />
												)
											}
											data-testid={`remake-shot-run-${index}`}
											disabled={!cwd || !nodeId || runningAction !== null}
											onClick={() => {
												if (nodeId) void executeNodes([nodeId], shotActionKey);
											}}
										>
											{shotBusy && progress
												? t("remake.stage.generatingProgress", { done: progress.done, total: progress.total })
												: status === "failed"
													? t("remake.stage.retryShot")
													: status === "succeeded"
														? t("remake.stage.rerunShot")
														: t("remake.stage.runShot")}
										</Button>
										<Button
											type="button"
											variant="secondary"
											size="sm"
											icon={<RiPenLine size={12} aria-hidden />}
											disabled={revisionPhase === "suggesting" || revisionPhase === "adopting"}
											onClick={() => openRevision(index)}
											data-testid={`remake-shot-direction-${index}`}
										>
											{t("remake.stage.directorTitle")}
										</Button>
									</div>
								</li>
							);
						})}
					</ol>

					<div className="rmk-stage-film" data-testid="remake-stage-film">
						{outputPreview ? (
							<video
								ref={filmVideoRef}
								className="rmk-stage-film-video"
								src={outputPreview}
								controls
								playsInline
								preload="metadata"
							/>
						) : (
							<div className="rmk-stage-film-placeholder">
								<RiFilmLine size={20} />
								<span>{t("remake.stage.filmEmpty")}</span>
							</div>
						)}
						<div className="rmk-stage-film-bar">
							<div className="rmk-stage-film-text">
								<strong className="rmk-stage-film-title">
									{t("remake.stage.filmTitle", { title: plan.adaptedTitle })}
								</strong>
								<span className="rmk-stage-film-note">{t("remake.stage.filmNote")}</span>
							</div>
							<div className="rmk-stage-film-actions">
								{onOpenCanvas ? (
									<Button type="button" variant="ghost" size="md" onClick={onOpenCanvas}>
										{t("remake.stage.filmRefine")}
									</Button>
								) : null}
								{outputPreview ? (
									<a
										className="rmk-stage-film-download"
										href={outputPreview}
										download
										aria-label={t("remake.stage.downloadFilm")}
									>
										<RiDownloadLine size={13} />
										{t("remake.stage.downloadFilm")}
									</a>
								) : null}
							</div>
						</div>
					</div>

				</>
			)}

			{actionError ? (
				<p className="rmk-stage-error" role="alert">{actionError}</p>
			) : null}
			<div className="rmk-stage-actions">
				<Button
					type="button"
					variant="plain"
					className="rmk-stage-btn"
					data-testid="remake-generate-all"
					disabled={!cwd || runningAction !== null || runnableNodes.length === 0}
					onClick={() => void executeNodes(runnableNodes.map((node) => node.id), "all")}
				>
					{runningAction === "all" && progress
						? t("remake.stage.generatingProgress", { done: progress.done, total: progress.total })
						: t("remake.stage.generateAll")}
				</Button>
				<Button
					type="button"
					variant="plain"
					className="rmk-stage-btn"
					data-testid="remake-stage-apply"
					onClick={() => void onApply()}
				>
					{t("remake.stage.apply")}
				</Button>
				<Button
					type="button"
					variant="plain"
					className="rmk-stage-btn"
					data-testid="remake-stage-prepare"
					disabled={!cwd || appliedNodeIds.length === 0}
					onClick={() => void onPrepare()}
				>
					{t("remake.stage.prepare")}
				</Button>
				<Button
					type="button"
					variant="plain"
					className="rmk-stage-btn"
					data-testid="remake-stage-refresh"
					aria-busy={loading || undefined}
					disabled={!cwd}
					onClick={() => void loadProject()}
				>
					<RiRefreshLine size={12} />
					{t("remake.stage.refresh")}
				</Button>
			</div>
			{revisionEntry ? (
				<RemakeModal
					title={t("remake.stage.directorTitle")}
					subtitle={`S${String(revisionEntry.index + 1).padStart(2, "0")} · ${
						revisionEntry.shot.title || `${t("remake.defaultShotTitle")} ${revisionEntry.index + 1}`
					} · ${revisionEntry.shot.durationSec}s`}
					testId="remake-shot-revision-modal"
					onClose={() => {
						if (revisionPhase === "suggesting" || revisionPhase === "adopting") return;
						closeRevision();
					}}
				>
					<div className="rmk-stage-revision" data-testid={`remake-shot-revision-${revisionEntry.index}`}>
						<strong>{t("remake.stage.directorTitle")}</strong>
						<textarea
							className="rmk-stage-revision-input"
							maxLength={300}
							value={revisionNote}
							placeholder={t("remake.stage.directorPlaceholder")}
							aria-label={t("remake.stage.directorTitle")}
							onChange={(event) => setRevisionNote(event.target.value)}
							data-testid="remake-shot-revision-note"
						/>
						<div className="rmk-stage-revision-actions">
							<Button
								type="button"
								variant="secondary"
								size="sm"
								icon={<RiSparklingLine size={12} />}
								loading={revisionPhase === "suggesting"}
								disabled={revisionPhase === "suggesting" || revisionPhase === "adopting"}
								onClick={() => void suggestRevision()}
								data-testid="remake-shot-revision-suggest"
							>
								{t("remake.stage.directorSuggest")}
							</Button>
							<Button
								type="button"
								variant="ghost"
								size="sm"
								icon={<RiCloseLine size={12} />}
								disabled={revisionPhase === "suggesting" || revisionPhase === "adopting"}
								onClick={closeRevision}
								data-testid="remake-shot-revision-cancel"
							>
								{t("remake.stage.directorCancel")}
							</Button>
						</div>
						{revisionError ? (
							<p className="rmk-stage-error" role="alert" data-testid="remake-shot-revision-error">
								{revisionError}
							</p>
						) : null}
						{revisionSuggestion ? (
							<div className="rmk-stage-revision-compare">
								<div className="rmk-stage-revision-col">
									<span className="rmk-stage-shot-prompt-label">{t("remake.stage.directorCurrent")}</span>
									<p>{revisionEntry.shot.visualPrompt}</p>
									<p>{revisionEntry.shot.motionPrompt}</p>
								</div>
								<div className="rmk-stage-revision-col">
									<span className="rmk-stage-shot-prompt-label">{t("remake.stage.directorSuggestion")}</span>
									<p>{revisionSuggestion.visualPrompt}</p>
									<p>{revisionSuggestion.motionPrompt}</p>
								</div>
								<Button
									type="button"
									variant="primary"
									size="sm"
									icon={<RiCheckLine size={12} />}
									loading={revisionPhase === "adopting"}
									disabled={revisionPhase === "adopting"}
									onClick={() => void adoptRevision()}
									data-testid="remake-shot-revision-adopt"
								>
									{t("remake.stage.directorAdopt")}
								</Button>
							</div>
						) : null}
					</div>
				</RemakeModal>
			) : null}
			{reviewPhase !== "idle" ? (
				<RemakeModal
					title={t("remake.stage.reviewTitle")}
					subtitle={t("remake.stage.reviewNote")}
					testId="remake-stage-review-modal"
					onClose={closeReview}
					footer={
						<Button
							type="button"
							variant="primary"
							size="sm"
							onClick={closeReview}
							data-testid="remake-stage-review-close"
						>
							{t("remake.modal.close")}
						</Button>
					}
				>
					<div className="rmk-stage-review" data-testid="remake-stage-review-panel">
						<div className="rmk-stage-review-head">
							<strong>{t("remake.stage.reviewTitle")}</strong>
							<span className="rmk-stage-review-note">{t("remake.stage.reviewNote")}</span>
						</div>
						{reviewPhase === "running" ? (
							<p className="rmk-stage-review-note">{t("remake.stage.reviewRunning")}</p>
						) : null}
						{reviewError ? (
							<p className="rmk-stage-error" role="alert">
								{reviewError}
							</p>
						) : null}
						{reviewPhase === "ready" ? (
							<div className="rmk-stage-review-body">
								{reviewIssues.length === 0 ? (
									<p className="rmk-stage-review-note" data-testid="remake-review-empty">
										{t("remake.stage.reviewEmpty")}
									</p>
								) : (
									<>
										<p className="rmk-stage-review-note" data-testid="remake-review-found">
											{t("remake.stage.reviewFound", { count: reviewIssues.length })}
										</p>
										<ul className="rmk-stage-review-list">
											{reviewIssues.map((issue, issueIndex) => (
												<li
													key={`${issue.shotIndex}-${issueIndex}`}
													className="rmk-stage-review-item"
													data-testid={`remake-review-item-${issueIndex}`}
												>
													<div className="rmk-stage-review-lead">
														{issue.atSec !== undefined ? (
															<Button
																type="button"
																variant="secondary"
																size="sm"
																aria-label={t("remake.stage.reviewSeekAria", { time: filmClock(issue.atSec) })}
																onClick={() => seekFilm(filmVideoRef.current, issue.atSec ?? 0)}
																data-testid={`remake-review-seek-${issueIndex}`}
															>
																{filmClock(issue.atSec)}
															</Button>
														) : null}
														<span className="rmk-stage-review-shot">
															{`S${String(issue.shotIndex).padStart(2, "0")}`}
														</span>
													</div>
													<div className="rmk-stage-review-text">
														<span className="rmk-stage-review-reason">{issue.reason}</span>
														<span className="rmk-stage-review-suggestion">{issue.suggestion}</span>
													</div>
													<div className="rmk-stage-review-actions">
														<Button
															type="button"
															variant="ghost"
															size="sm"
															onClick={() => {
																const idx = clampShotIndex(issue.shotIndex - 1);
																setReviewFocus(idx);
																shotElRefs.current.get(idx)?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
															}}
															data-testid={`remake-review-view-${issueIndex}`}
														>
															{t("remake.stage.reviewViewShot")}
														</Button>
														<Button
															type="button"
															variant="ghost"
															size="sm"
															onClick={() => {
																const idx = clampShotIndex(issue.shotIndex - 1);
																setReviewFocus(idx);
																closeReview();
																openRevision(idx, [issue.suggestion, issue.reason].filter(Boolean).join("\n").slice(0, 300));
															}}
															data-testid={`remake-review-adopt-${issueIndex}`}
														>
															{t("remake.stage.reviewAdopt")}
														</Button>
													</div>
												</li>
											))}
										</ul>
									</>
								)}
							</div>
						) : null}
					</div>
				</RemakeModal>
			) : null}
			{promptEntry ? (
				<RemakeModal
					title={t("remake.stage.viewShotPrompt")}
					subtitle={`S${String(promptEntry.index + 1).padStart(2, "0")} · ${
						promptEntry.shot.title || `${t("remake.defaultShotTitle")} ${promptEntry.index + 1}`
					} · ${promptEntry.shot.durationSec}s`}
					testId="remake-shot-prompt-modal"
					onClose={closePromptModal}
					footer={
						<>
							<Button
								type="button"
								variant="secondary"
								size="sm"
								icon={promptCopied ? <RiCheckLine size={12} aria-hidden /> : <RiFileCopyLine size={12} aria-hidden />}
								disabled={!promptCopyText}
								onClick={() => void copyShotPrompt()}
								data-testid="remake-shot-prompt-copy"
							>
								{promptCopied ? t("remake.stage.shotPromptCopied") : t("remake.stage.copyShotPrompt")}
							</Button>
							<Button
								type="button"
								variant="primary"
								size="sm"
								onClick={closePromptModal}
								data-testid="remake-shot-prompt-close"
							>
								{t("remake.modal.close")}
							</Button>
						</>
					}
				>
					<div className="rmk-stage-shot-prompt-body">
						{promptEntry.shot.visualPrompt ? (
							<div className="rmk-stage-prompt-block rmk-prompt-modal-block">
								<span className="rmk-stage-shot-prompt-label">{t("remake.stage.shotVisualPrompt")}</span>
								<p className="rmk-stage-prompt-text">{promptEntry.shot.visualPrompt}</p>
							</div>
						) : null}
						{promptEntry.shot.motionPrompt ? (
							<div className="rmk-stage-prompt-block rmk-prompt-modal-block">
								<span className="rmk-stage-shot-prompt-label">{t("remake.stage.shotMotionPrompt")}</span>
								<p className="rmk-stage-prompt-text">{promptEntry.shot.motionPrompt}</p>
							</div>
						) : null}
						{promptNodeText ? (
							<div
								className="rmk-stage-prompt-block rmk-prompt-modal-block rmk-stage-node-prompt"
								data-testid={`remake-shot-node-prompt-${promptEntry.index}`}
							>
								<span className="rmk-stage-shot-prompt-label">{t("remake.stage.nodePrompt")}</span>
								<p className="rmk-stage-prompt-text">{promptNodeText}</p>
							</div>
						) : null}
						{!promptEntry.shot.visualPrompt && !promptEntry.shot.motionPrompt && !promptNodeText ? (
							<p className="rmk-stage-prompt-empty">{t("remake.stage.noShotPrompt")}</p>
						) : null}
					</div>
				</RemakeModal>
			) : null}
		</section>
	);
}
