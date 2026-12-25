import {
	directRemakeContinuity,
	editRemakeDialogue,
	planRemakeRetakes,
	validateRemakePlan,
	type RemakeLine,
	type RemakePlan,
	type RemakeShot,
	type RemakeTakeReview,
} from "../../remake/remake-plan";
import type { RemakeAdaptationInput, RemakeAdaptationResult } from "../../remake/adaptation";
import type { ReferenceBreakdown, ReferenceBreakdownOptions } from "../../remake/reference-breakdown";

export const CONTENT_REMAKE_OPERATION_DESCRIPTION = `
Plan and inspect a short-drama remake without spending quota. Actions:
- validate_plan: check characters/scenes/shot dialogue timing/continuity/take duration against allowed model durations.
- edit_dialogue: re-time an edited "角色：台词" block within one shot duration.
- direct_continuity: compile cutToNext cues into adjacent shot prompts.
- plan_retakes: turn take review issues into a minimal retake list.
- apply_plan: validate the plan and create character, scene, shot prompt/video and output nodes in the project graph.
- breakdown_reference: run FFmpeg scene detection on a reference video and return duration, dimensions and shot windows.
- adapt_plan: ask the configured AI model to turn source material plus optional reference breakdown into a validated RemakePlan; set apply=true to create the project graph in the same step.
`.trim();

const lineSchema = {
	type: "object",
	properties: {
		speakerName: { type: "string", minLength: 1 },
		text: { type: "string", minLength: 1 },
		startSec: { type: "number" },
		endSec: { type: "number" },
	},
	required: ["speakerName", "text", "startSec", "endSec"],
	additionalProperties: false,
} as const;

const cutSchema = {
	type: "object",
	properties: {
		kind: { type: "string", enum: ["action", "reaction"] },
		leadOut: { type: "string", minLength: 1 },
		nextFrame: { type: "string", minLength: 1 },
		match: { type: "string", minLength: 1 },
	},
	required: ["kind", "leadOut", "nextFrame", "match"],
	additionalProperties: false,
} as const;

const shotSchema = {
	type: "object",
	properties: {
		index: { type: "number" },
		takeId: { type: "string" },
		handoff: { type: "string", enum: ["continue", "reverse", "reset"] },
		timeJump: { type: "boolean" },
		title: { type: "string" },
		sceneId: { type: "string" },
		characterIds: { type: "array", items: { type: "string" } },
		durationSec: { type: "number" },
		camera: { type: "string" },
		visualPrompt: { type: "string" },
		motionPrompt: { type: "string" },
		lines: { type: "array", items: lineSchema },
		cutToNext: cutSchema,
		dialogue: { type: "string" },
	},
	required: ["title", "sceneId", "characterIds", "durationSec", "camera", "visualPrompt", "motionPrompt", "lines"],
	additionalProperties: false,
} as const;

const planSchema = {
	type: "object",
	properties: {
		adaptedTitle: { type: "string" },
		logline: { type: "string" },
		aspectRatio: { type: "string" },
		characters: {
			type: "array",
			items: {
				type: "object",
				properties: {
					id: { type: "string" },
					name: { type: "string" },
					role: { type: "string" },
					description: { type: "string" },
					visualPrompt: { type: "string" },
					voiceStyle: { type: "string" },
				},
				required: ["id", "name", "visualPrompt"],
				additionalProperties: true,
			},
		},
		scenes: {
			type: "array",
			items: {
				type: "object",
				properties: {
					id: { type: "string" },
					name: { type: "string" },
					description: { type: "string" },
					visualPrompt: { type: "string" },
				},
				required: ["id", "name", "visualPrompt"],
				additionalProperties: true,
			},
		},
		shots: { type: "array", items: shotSchema },
	},
	required: ["adaptedTitle", "logline", "aspectRatio", "characters", "scenes", "shots"],
	additionalProperties: false,
} as const;

export const CONTENT_REMAKE_INPUT_SCHEMA = {
	oneOf: [
		{
			type: "object",
			properties: {
				action: { const: "validate_plan" },
				plan: planSchema,
				allowedDurations: { type: "array", items: { type: "number" } },
			},
			required: ["action", "plan"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				action: { const: "edit_dialogue" },
				dialogue: { type: "string" },
				originalLines: { type: "array", items: lineSchema },
				durationSec: { type: "number" },
			},
			required: ["action", "dialogue", "durationSec"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				action: { const: "direct_continuity" },
				shots: { type: "array", items: shotSchema },
			},
			required: ["action", "shots"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				action: { const: "breakdown_reference" },
				videoPath: { type: "string", minLength: 1 },
				subtitlePath: { type: "string" },
				sceneThreshold: { type: "number" },
				maxShots: { type: "number" },
				timeoutMs: { type: "number" },
			},
			required: ["action", "videoPath"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				action: { const: "adapt_plan" },
				sourceText: { type: "string", minLength: 1 },
				title: { type: "string" },
				aspectRatio: { type: "string" },
				targetDurationSec: { type: "number" },
				allowedDurations: { type: "array", items: { type: "number" } },
				language: { type: "string" },
				modelKey: { type: "string" },
				breakdown: {
					type: "object",
					properties: {
						videoPath: { type: "string" },
						durationSec: { type: "number" },
						width: { type: "number" },
						height: { type: "number" },
						sceneThreshold: { type: "number" },
						shots: {
							type: "array",
							items: {
								type: "object",
								properties: {
									index: { type: "number" },
									startSec: { type: "number" },
									endSec: { type: "number" },
									durationSec: { type: "number" },
									lines: {
										type: "array",
										items: {
											type: "object",
											properties: {
												startSec: { type: "number" },
												endSec: { type: "number" },
												text: { type: "string" },
												speaker: { type: "string" },
											},
											required: ["startSec", "endSec", "text"],
											additionalProperties: false,
										},
									},
								},
								required: ["index", "startSec", "endSec", "durationSec"],
								additionalProperties: false,
							},
						},
					},
					required: ["videoPath", "durationSec", "sceneThreshold", "shots"],
					additionalProperties: false,
				},
				apply: { type: "boolean" },
				idPrefix: { type: "string" },
				includeOutputNode: { type: "boolean" },
			},
			required: ["action", "sourceText"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				action: { const: "apply_plan" },
				plan: planSchema,
				idPrefix: { type: "string" },
				includeOutputNode: { type: "boolean" },
			},
			required: ["action", "plan"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				action: { const: "plan_retakes" },
				shots: {
					type: "array",
					items: {
						type: "object",
						properties: { takeId: { type: "string" }, durationSec: { type: "number" } },
						required: ["takeId", "durationSec"],
						additionalProperties: false,
					},
				},
				reviews: {
					type: "array",
					items: {
						type: "object",
						properties: {
							takeId: { type: "string" },
							status: { type: "string", enum: ["passed", "issues", "unavailable"] },
							issues: {
								type: "array",
								items: {
									type: "object",
									properties: {
										atSec: { type: "number" },
										kind: { type: "string", enum: ["picture", "motion", "sound", "story"] },
										reason: { type: "string" },
										suggestion: { type: "string" },
									},
									required: ["atSec", "kind", "reason", "suggestion"],
									additionalProperties: false,
								},
							},
						},
						required: ["takeId", "status", "issues"],
						additionalProperties: false,
					},
				},
			},
			required: ["action", "shots", "reviews"],
			additionalProperties: false,
		},
	],
} as const;

export type RemakeInput =
	| { action: "validate_plan"; plan: RemakePlan; allowedDurations?: number[] }
	| { action: "edit_dialogue"; dialogue: string; originalLines?: RemakeLine[]; durationSec: number }
	| { action: "direct_continuity"; shots: RemakeShot[] }
	| { action: "plan_retakes"; shots: { takeId: string; durationSec: number }[]; reviews: RemakeTakeReview[] }
	| {
			action: "breakdown_reference";
			videoPath: string;
			subtitlePath?: string;
			sceneThreshold?: number;
			maxShots?: number;
			timeoutMs?: number;
	  }
	| {
			action: "adapt_plan";
			sourceText: string;
			title?: string;
			aspectRatio?: string;
			targetDurationSec?: number;
			allowedDurations?: number[];
			language?: string;
			modelKey?: string;
			breakdown?: ReferenceBreakdown;
			apply?: boolean;
			idPrefix?: string;
			includeOutputNode?: boolean;
	  }
	| {
			action: "apply_plan";
			plan: RemakePlan;
			idPrefix?: string;
			includeOutputNode?: boolean;
	  };

export interface ContentRemakeRuntimeContext {
	readonly cwd: string;
	readonly applyPlan: (
		cwd: string,
		plan: RemakePlan,
		options: { idPrefix?: string; includeOutputNode?: boolean },
	) => Promise<{
		projectId: string;
		revision: number;
		graph: { nodes: readonly unknown[]; edges: readonly unknown[] };
	}>;
	readonly breakdownReference?: (
		cwd: string,
		options: ReferenceBreakdownOptions,
	) => Promise<ReferenceBreakdown>;
	readonly adaptPlan?: (input: RemakeAdaptationInput) => Promise<RemakeAdaptationResult>;
}

export async function executeContentRemake(input: RemakeInput, runtime?: ContentRemakeRuntimeContext) {
	try {
		switch (input.action) {
			case "validate_plan":
				return validateRemakePlan(input.plan, input.allowedDurations ?? []);
			case "edit_dialogue":
				return { ok: true, lines: editRemakeDialogue(input.dialogue, input.originalLines ?? [], input.durationSec) };
			case "direct_continuity":
				return { ok: true, shots: directRemakeContinuity(input.shots) };
			case "plan_retakes":
				return { ok: true, retakes: planRemakeRetakes(input.shots, input.reviews) };
			case "breakdown_reference": {
				if (!runtime?.breakdownReference) {
					return {
						ok: false,
						retryable: false,
						code: "remake-runtime-unavailable",
						error: "The host FFmpeg capability is not available in this context.",
					};
				}
				const breakdown = await runtime.breakdownReference(runtime.cwd, {
					videoPath: input.videoPath,
					...(input.subtitlePath ? { subtitlePath: input.subtitlePath } : {}),
					...(input.sceneThreshold !== undefined ? { sceneThreshold: input.sceneThreshold } : {}),
					...(input.maxShots !== undefined ? { maxShots: input.maxShots } : {}),
					...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
				});
				return { ok: true, breakdown };
			}
			case "adapt_plan": {
				if (!runtime?.adaptPlan) {
					return {
						ok: false,
						retryable: false,
						code: "remake-runtime-unavailable",
						error: "The host AI capability is not available in this context.",
					};
				}
				const result = await runtime.adaptPlan({
					sourceText: input.sourceText,
					...(input.breakdown ? { breakdown: input.breakdown } : {}),
					...(input.title ? { title: input.title } : {}),
					...(input.aspectRatio ? { aspectRatio: input.aspectRatio } : {}),
					...(input.targetDurationSec !== undefined ? { targetDurationSec: input.targetDurationSec } : {}),
					...(input.allowedDurations ? { allowedDurations: input.allowedDurations } : {}),
					...(input.language ? { language: input.language } : {}),
					...(input.modelKey ? { modelKey: input.modelKey } : {}),
				});
				if (!result.validation.ok) {
					return {
						ok: false,
						retryable: true,
						code: "remake-plan-invalid",
						issues: result.validation.issues,
						plan: result.plan,
						modelKey: result.modelKey,
					};
				}
				if (!input.apply) {
					return { ok: true, plan: result.plan, validation: result.validation, modelKey: result.modelKey };
				}
				if (!runtime.applyPlan) {
					return { ok: false, retryable: false, code: "remake-runtime-unavailable", error: "Workspace apply is unavailable." };
				}
				const project = await runtime.applyPlan(runtime.cwd, result.plan, {
					...(input.idPrefix ? { idPrefix: input.idPrefix } : {}),
					...(input.includeOutputNode !== undefined ? { includeOutputNode: input.includeOutputNode } : {}),
				});
				return {
					ok: true,
					plan: result.plan,
					validation: result.validation,
					modelKey: result.modelKey,
					applied: {
						projectId: project.projectId,
						revision: project.revision,
						nodeCount: project.graph.nodes.length,
						edgeCount: project.graph.edges.length,
					},
				};
			}
			case "apply_plan": {
				if (!runtime) {
					return {
						ok: false,
						retryable: false,
						code: "remake-runtime-unavailable",
						error: "The content workspace is not available in this context.",
					};
				}
				const validation = validateRemakePlan(input.plan, []);
				if (!validation.ok) {
					return { ok: false, retryable: false, code: "remake-plan-invalid", issues: validation.issues };
				}
				const project = await runtime.applyPlan(runtime.cwd, input.plan, {
					...(input.idPrefix ? { idPrefix: input.idPrefix } : {}),
					...(input.includeOutputNode !== undefined ? { includeOutputNode: input.includeOutputNode } : {}),
				});
				return {
					ok: true,
					projectId: project.projectId,
					revision: project.revision,
					nodeCount: project.graph.nodes.length,
					edgeCount: project.graph.edges.length,
				};
			}
		}
	} catch (error) {
		return { ok: false, retryable: false, error: error instanceof Error ? error.message : String(error) };
	}
}
