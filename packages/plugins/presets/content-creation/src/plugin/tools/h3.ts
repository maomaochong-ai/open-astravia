import type { PluginCommandApi, PluginFsApi } from "@astravia-org/plugin-sdk";
import { H3ExecutionError, executeH3Invocation } from "../../local-h3/h3-executor";
import {
	computeH3Dimensions,
	h3ContentModelDescriptor,
	planH3Invocation,
	resolveH3Workflow,
	type H3InvocationInput,
	type H3RuntimeConfig,
} from "../../local-h3/h3-runtime";

export const CONTENT_H3_OPERATION_DESCRIPTION = `
Describe, plan and execute the local H3 runtime. describe/plan/dimensions are pure; execute launches the declared h3-ncnn-vulkan binary through the host command capability after its permission is granted.
`.trim();

export const CONTENT_H3_INPUT_SCHEMA = {
	oneOf: [
		{
			type: "object",
			properties: { action: { const: "describe" } },
			required: ["action"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				action: { const: "plan" },
				config: {
					type: "object",
					properties: {
						bin: { type: "string" },
						modelDir: { type: "string" },
						loras: { type: "array", items: { type: "string" } },
						roughMode: { type: "number" },
						steps: { type: "number" },
						ramBudgetMib: { type: "number" },
						vramBudgetMib: { type: "number" },
						gpu: { type: "number" },
					},
					required: ["bin", "modelDir"],
					additionalProperties: false,
				},
				input: {
					type: "object",
					properties: {
						prompt: { type: "string", minLength: 1 },
						aspectRatio: { type: "string" },
						resolution: { type: "string" },
						durationSeconds: { type: "number" },
						outputPath: { type: "string", minLength: 1 },
						firstImagePath: { type: "string" },
						lastImagePath: { type: "string" },
						referenceImagePaths: { type: "array", items: { type: "string" } },
						seed: { type: "number" },
						fps: { type: "number" },
					},
					required: ["prompt", "outputPath"],
					additionalProperties: false,
				},
			},
			required: ["action", "config", "input"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				action: { const: "dimensions" },
				aspectRatio: { type: "string" },
				resolution: { type: "string" },
			},
			required: ["action"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				action: { const: "execute" },
				cwd: { type: "string", minLength: 1 },
				timeoutMs: { type: "number" },
				config: {
					type: "object",
					properties: {
						bin: { type: "string" },
						modelDir: { type: "string" },
						loras: { type: "array", items: { type: "string" } },
						roughMode: { type: "number" },
						steps: { type: "number" },
						ramBudgetMib: { type: "number" },
						vramBudgetMib: { type: "number" },
						gpu: { type: "number" },
					},
					required: ["bin", "modelDir"],
					additionalProperties: false,
				},
				input: {
					type: "object",
					properties: {
						prompt: { type: "string", minLength: 1 },
						aspectRatio: { type: "string" },
						resolution: { type: "string" },
						durationSeconds: { type: "number" },
						outputPath: { type: "string", minLength: 1 },
						firstImagePath: { type: "string" },
						lastImagePath: { type: "string" },
						referenceImagePaths: { type: "array", items: { type: "string" } },
						seed: { type: "number" },
						fps: { type: "number" },
					},
					required: ["prompt", "outputPath"],
					additionalProperties: false,
				},
			},
			required: ["action", "cwd", "config", "input"],
			additionalProperties: false,
		},
	],
} as const;

export type H3Input =
	| { action: "describe" }
	| { action: "plan"; config: H3RuntimeConfig; input: H3InvocationInput }
	| { action: "dimensions"; aspectRatio?: string; resolution?: string }
	| { action: "execute"; cwd: string; config: H3RuntimeConfig; input: H3InvocationInput; timeoutMs?: number };

export interface ContentH3RuntimePorts {
	command: Pick<PluginCommandApi, "spawn">;
	fs: PluginFsApi;
}

export async function executeContentH3(input: H3Input, ports?: ContentH3RuntimePorts) {
	switch (input.action) {
		case "describe":
			return { ok: true, model: h3ContentModelDescriptor() };
		case "plan":
			return {
				ok: true,
				workflow: resolveH3Workflow(input.input),
				plan: planH3Invocation(input.config, input.input),
				model: h3ContentModelDescriptor(),
			};
		case "dimensions":
			return { ok: true, ...computeH3Dimensions(input.aspectRatio, input.resolution) };
		case "execute": {
			if (!ports?.command || !ports.fs) {
				return {
					ok: false,
					retryable: false,
					code: "h3-runtime-unavailable",
					error: "The host command capability is not available in this context.",
				};
			}
			try {
				return await executeH3Invocation(ports, {
					cwd: input.cwd,
					config: input.config,
					input: input.input,
					timeoutMs: input.timeoutMs,
				});
			} catch (error) {
				if (error instanceof H3ExecutionError) {
					return { ok: false, retryable: false, code: error.code, error: error.message, details: error.details };
				}
				return {
					ok: false,
					retryable: true,
					code: "h3-command-failed",
					error: error instanceof Error ? error.message : String(error),
				};
			}
		}
	}
}
