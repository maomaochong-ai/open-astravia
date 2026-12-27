import type { ContentNodeData, ContentNodeInputBinding } from "../project/types";
import { contentPromptDocumentsEqual } from "./prompt-document";

/**
 * Semantic equality for the rendered node payload. Callbacks are omitted by JSON serialization and
 * are routed through a stable delegate, so node cards can skip re-rendering when only project
 * references changed.
 */
export function contentFlowNodeDataEqual(
	left: Record<string, unknown>,
	right: Record<string, unknown>,
): boolean {
	if (left === right) return true;
	return JSON.stringify(left) === JSON.stringify(right);
}

export function contentNodeDataEqual(left: ContentNodeData, right: ContentNodeData): boolean {
	return (
		left.prompt === right.prompt &&
		left.outputText === right.outputText &&
		left.modelKey === right.modelKey &&
		left.errorMessage === right.errorMessage &&
		optionalPromptDocumentsEqual(left.promptDocument, right.promptDocument) &&
		promptOptimizationsEqual(left.promptOptimization, right.promptOptimization) &&
		left.voice === right.voice &&
		left.autoCreateWorkflow === right.autoCreateWorkflow &&
		scriptShotsEqual(left.scriptShots, right.scriptShots) &&
		left.stage3d === right.stage3d &&
		left.assetId === right.assetId &&
		stringArraysEqual(left.assetIds, right.assetIds) &&
		left.aspectRatio === right.aspectRatio &&
		left.quality === right.quality &&
		left.duration === right.duration &&
		left.resolution === right.resolution &&
		left.providerId === right.providerId &&
		left.modelId === right.modelId &&
		left.modeId === right.modeId &&
		(left.promptSourceNodeId ?? null) === (right.promptSourceNodeId ?? null) &&
		inputBindingsEqual(left.inputs, right.inputs)
	);
}

function scriptShotsEqual(
	left: ContentNodeData["scriptShots"],
	right: ContentNodeData["scriptShots"],
): boolean {
	if (left === right) return true;
	if ((left?.length ?? 0) === 0 && (right?.length ?? 0) === 0) return true;
	if (!left || !right || left.length !== right.length) return false;
	return left.every((shot, index) => {
		const candidate = right[index];
		return (
			candidate !== undefined &&
			shot.id === candidate.id &&
			shot.index === candidate.index &&
			shot.title === candidate.title &&
			shot.scene === candidate.scene &&
			shot.camera === candidate.camera &&
			shot.visualPrompt === candidate.visualPrompt &&
			shot.motionPrompt === candidate.motionPrompt &&
			shot.dialogue === candidate.dialogue &&
			shot.sfxPrompt === candidate.sfxPrompt &&
			shot.lighting === candidate.lighting &&
			shot.handoff === candidate.handoff &&
			shot.sceneId === candidate.sceneId &&
			JSON.stringify(shot.characters) === JSON.stringify(candidate.characters) &&
			JSON.stringify(shot.lines) === JSON.stringify(candidate.lines) &&
			shot.durationSec === candidate.durationSec &&
			shot.imageNodeId === candidate.imageNodeId &&
			shot.videoNodeId === candidate.videoNodeId &&
			shot.audioNodeId === candidate.audioNodeId &&
			shot.promptNodeId === candidate.promptNodeId
		);
	});
}

function promptOptimizationsEqual(
	left: ContentNodeData["promptOptimization"],
	right: ContentNodeData["promptOptimization"],
): boolean {
	if (left === right) return true;
	if (!left || !right) return false;
	return (
		left.text === right.text &&
		left.modelKey === right.modelKey &&
		left.createdAt === right.createdAt
	);
}

function optionalPromptDocumentsEqual(
	left: ContentNodeData["promptDocument"],
	right: ContentNodeData["promptDocument"],
): boolean {
	if (left === right) return true;
	if (!left || !right) return false;
	return contentPromptDocumentsEqual(left, right);
}

function stringArraysEqual(left: readonly string[] | undefined, right: readonly string[] | undefined): boolean {
	if (left === right) return true;
	if ((left?.length ?? 0) === 0 && (right?.length ?? 0) === 0) return true;
	if (!left || !right || left.length !== right.length) return false;
	return left.every((value, index) => value === right[index]);
}

function inputBindingsEqual(
	left: readonly ContentNodeInputBinding[] | undefined,
	right: readonly ContentNodeInputBinding[] | undefined,
): boolean {
	if (left === right) return true;
	if ((left?.length ?? 0) === 0 && (right?.length ?? 0) === 0) return true;
	if (!left || !right || left.length !== right.length) return false;
	return left.every((binding, index) => {
		const candidate = right[index];
		return (
			candidate !== undefined &&
			binding.id === candidate.id &&
			binding.assetId === candidate.assetId &&
			binding.slotId === candidate.slotId &&
			binding.sourceNodeId === candidate.sourceNodeId
		);
	});
}
