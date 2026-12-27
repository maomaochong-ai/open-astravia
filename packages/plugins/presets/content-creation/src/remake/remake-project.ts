import type { ContentProjectCommand } from "../project/commands";
import { remakeDialogueText, type RemakePlan, type RemakeShot } from "./remake-plan";

/** Project asset ids attached to the generated nodes so canvas cards show real media covers. */
export interface RemakeProjectMedia {
	readonly characterImages?: readonly string[];
	readonly sceneImages?: readonly string[];
	readonly shotVideos?: readonly string[];
	readonly outputVideo?: string;
}

export interface RemakeModelRef {
	readonly providerId: string;
	readonly modelId: string;
}

export interface RemakeProjectModels {
	readonly image?: RemakeModelRef;
	readonly video?: RemakeModelRef;
}

export interface RemakeProjectMappingOptions {
	readonly idPrefix?: string;
	readonly includeOutputNode?: boolean;
	readonly characterLabel?: string;
	readonly sceneLabel?: string;
	readonly shotLabel?: string;
	readonly outputLabel?: string;
	readonly media?: RemakeProjectMedia;
	readonly models?: RemakeProjectModels;
	/** `text-to-video` sets the video node mode and drops reference image edges; image-to-video keeps them. */
	readonly shotSource?: "image-to-video" | "text-to-video";
	/** Director node that owns these shot nodes; links every shot video so branch derivation can find it. */
	readonly directorNodeId?: string;
}

export interface RemakeProjectNodeMap {
	readonly characters: Readonly<Record<string, string>>;
	readonly scenes: Readonly<Record<string, string>>;
	readonly shotPrompts: readonly string[];
	readonly shotVideos: readonly string[];
	readonly outputNodeId?: string;
}

export interface RemakeProjectMappingResult {
	readonly commands: readonly ContentProjectCommand[];
	readonly nodeIds: RemakeProjectNodeMap;
}

const SUPPORTED_ASPECT_RATIOS = new Set(["1:1", "16:9", "9:16", "4:3", "3:4"]);

function safeIdPart(value: string, fallback: string): string {
	const cleaned = value.trim().replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
	return cleaned || fallback;
}

function aspectRatioForPlan(plan: RemakePlan): string | undefined {
	return SUPPORTED_ASPECT_RATIOS.has(plan.aspectRatio) ? plan.aspectRatio : undefined;
}

function mediaAt(ids: readonly string[] | undefined, index: number): string | undefined {
	return ids && ids.length > 0 ? ids[index % ids.length] : undefined;
}

function characterPrompt(character: RemakePlan["characters"][number]): string {
	return [
		character.role ? `${character.name}（${character.role}）` : character.name,
		character.description,
		character.visualPrompt,
		character.voiceStyle ? `声线：${character.voiceStyle}` : undefined,
	]
		.filter((part): part is string => Boolean(part?.trim()))
		.join("\n");
}

function scenePrompt(scene: RemakePlan["scenes"][number]): string {
	return [scene.name, scene.description, scene.visualPrompt]
		.filter((part): part is string => Boolean(part?.trim()))
		.join("\n");
}

export function remakeShotPrompt(
	shot: RemakeShot,
	index: number,
	plan: RemakePlan,
	directed?: RemakeShot,
): string {
	const current = directed ?? shot;
	const scene = plan.scenes.find((candidate) => candidate.id === current.sceneId);
	const characters = current.characterIds
		.map((id) => plan.characters.find((character) => character.id === id)?.name ?? id)
		.filter(Boolean);
	const lines = remakeDialogueText(current.lines);
	const cut = current.cutToNext;
	return [
		`镜头 ${index + 1}：${current.title}`,
		`场景：${scene?.name ?? current.sceneId}`,
		characters.length > 0 ? `角色：${characters.join("、")}` : undefined,
		`机位：${current.camera}`,
		`画面：${current.visualPrompt}`,
		`动作：${current.motionPrompt}`,
		lines ? `台词：\n${lines}` : undefined,
		cut
			? `衔接：${cut.kind === "action" ? "动作" : "反应"}，${cut.leadOut} → ${cut.nextFrame}（${cut.match}）`
			: undefined,
		current.handoff ? `镜间关系：${current.handoff}` : undefined,
		current.timeJump ? "时间跳跃" : undefined,
	]
		.filter((part): part is string => Boolean(part))
		.join("\n");
}

/**
 * Convert a Remake plan into project commands without touching storage.
 * Every character, scene, shot prompt, shot video and the final output node is created and linked.
 */
export function buildRemakeProjectCommands(
	plan: RemakePlan,
	options: RemakeProjectMappingOptions = {},
): RemakeProjectMappingResult {
	const prefix = options.idPrefix?.trim() || "remake";
	const characterLabel = options.characterLabel ?? "角色";
	const sceneLabel = options.sceneLabel ?? "场景";
	const shotLabel = options.shotLabel ?? "镜头";
	const outputLabel = options.outputLabel ?? "成片输出";
	const aspectRatio = aspectRatioForPlan(plan);
	const commands: ContentProjectCommand[] = [];
	const characterIds: Record<string, string> = {};
	const sceneIds: Record<string, string> = {};
	const shotPrompts: string[] = [];
	const shotVideos: string[] = [];

	const media = options.media;
	const textToVideo = options.shotSource === "text-to-video";
	const modelData = (model: RemakeModelRef | undefined): Record<string, string> =>
		model ? { providerId: model.providerId, modelId: model.modelId } : {};

	plan.characters.forEach((character, index) => {
		const nodeId = `${prefix}-character-${safeIdPart(character.id, String(index + 1))}`;
		const assetId = mediaAt(media?.characterImages, index);
		characterIds[character.id] = nodeId;
		commands.push({
			type: "node.add",
			node: {
				id: nodeId,
				kind: "image-generator",
				name: `${characterLabel} · ${character.name}`,
				purpose: character.role || character.description || `${characterLabel}参考图`,
				position: { x: 0, y: index * 340 },
				data: {
					prompt: characterPrompt(character),
					...(aspectRatio ? { aspectRatio } : {}),
					...(assetId ? { assetId } : {}),
					...modelData(options.models?.image),
				},
			},
		});
	});

	plan.scenes.forEach((scene, index) => {
		const nodeId = `${prefix}-scene-${safeIdPart(scene.id, String(index + 1))}`;
		const assetId = mediaAt(media?.sceneImages, index);
		sceneIds[scene.id] = nodeId;
		commands.push({
			type: "node.add",
			node: {
				id: nodeId,
				kind: "image-generator",
				name: `${sceneLabel} · ${scene.name}`,
				purpose: scene.description || `${sceneLabel}参考图`,
				position: { x: 0, y: (plan.characters.length + index) * 340 },
				data: {
					prompt: scenePrompt(scene),
					...(aspectRatio ? { aspectRatio } : {}),
					...(assetId ? { assetId } : {}),
					...modelData(options.models?.image),
				},
			},
		});
	});

	const baseX = 420;
	plan.shots.forEach((shot, index) => {
		const promptId = `${prefix}-shot-${index + 1}-prompt`;
		const videoId = `${prefix}-shot-${index + 1}-video`;
		const prompt = remakeShotPrompt(shot, index, plan);
		shotPrompts.push(promptId);
		shotVideos.push(videoId);
		const y = index * 360;
		commands.push({
			type: "node.add",
			node: {
				id: promptId,
				kind: "prompt",
				name: `${shotLabel} ${index + 1} · ${shot.title}`,
				purpose: shot.camera || shot.title,
				position: { x: baseX, y },
				data: { prompt },
			},
		});
		const shotVideoAssetId = mediaAt(media?.shotVideos, index);
		commands.push({
			type: "node.add",
			node: {
				id: videoId,
				kind: "video-generator",
				name: `${shotLabel} ${index + 1} · ${shot.title}`,
				purpose: `${shot.camera || shot.title}${shot.takeId ? ` · take ${shot.takeId}` : ""}`,
				position: { x: baseX + 340, y },
				data: {
					prompt,
					duration: shot.durationSec,
					...(aspectRatio ? { aspectRatio } : {}),
					...(shotVideoAssetId ? { assetId: shotVideoAssetId } : {}),
					...(textToVideo ? { modeId: "text-to-video" } : {}),
					...modelData(options.models?.video),
				},
			},
		});
		commands.push({
			type: "edge.connect",
			source: promptId,
			target: videoId,
			sourceHandle: "text",
			targetHandle: "prompt",
		});
		if (options.directorNodeId) {
			commands.push({
				type: "edge.connect",
				source: options.directorNodeId,
				target: videoId,
				sourceHandle: "text",
				targetHandle: "prompt",
			});
		}
		// Text-to-video runs without reference images, so scene/character image edges are omitted.
		if (!textToVideo) {
			const sceneSourceId = sceneIds[shot.sceneId];
			if (sceneSourceId) {
				commands.push({
					type: "edge.connect",
					source: sceneSourceId,
					target: videoId,
					sourceHandle: "image",
					targetHandle: "image",
					role: "referenceImages",
				});
			}
			for (const characterId of shot.characterIds) {
				const sourceId = characterIds[characterId];
				if (!sourceId) continue;
				commands.push({
					type: "edge.connect",
					source: sourceId,
					target: videoId,
					sourceHandle: "image",
					targetHandle: "image",
					role: "referenceImages",
				});
			}
		}
	});

	let outputNodeId: string | undefined;
	if (options.includeOutputNode !== false) {
		outputNodeId = `${prefix}-output`;
		commands.push({
			type: "node.add",
			node: {
				id: outputNodeId,
				kind: "editor",
				name: plan.adaptedTitle || outputLabel,
				purpose: outputLabel,
				position: { x: baseX + 720, y: 0 },
				data: (() => {
					const assetId = media?.outputVideo ?? mediaAt(media?.shotVideos, 0);
					return {
						...(aspectRatio ? { aspectRatio } : {}),
						...(assetId ? { assetId } : {}),
					};
				})(),
			},
		});
		for (const videoId of shotVideos) {
			commands.push({
				type: "edge.connect",
				source: videoId,
				target: outputNodeId,
				sourceHandle: "video",
				targetHandle: "media",
			});
		}
	}

	commands.unshift({
		type: "workflow.update",
		workflow: {
			title: plan.adaptedTitle.trim() || "Remake",
			objective: plan.logline,
			...(outputNodeId
				? {
						deliverables: [
							{ type: "content" as const, fromNode: outputNodeId, description: plan.logline || plan.adaptedTitle },
						],
					}
				: {}),
		},
	});

	return {
		commands,
		nodeIds: {
			characters: characterIds,
			scenes: sceneIds,
			shotPrompts,
			shotVideos,
			...(outputNodeId ? { outputNodeId } : {}),
		},
	};
}
