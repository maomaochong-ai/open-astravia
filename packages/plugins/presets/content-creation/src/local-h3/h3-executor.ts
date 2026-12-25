import type { PluginCommandApi, PluginFsApi } from "@astravia-org/plugin-sdk";
import { resolveContentPath } from "../shared/path";
import { runLongContentProcess } from "../shared/process";
import {
	planH3Invocation,
	type H3InvocationInput,
	type H3InvocationPlan,
	type H3RuntimeConfig,
} from "./h3-runtime";

export interface H3ExecutionRequest {
	readonly cwd: string;
	readonly config: H3RuntimeConfig;
	readonly input: H3InvocationInput;
	readonly timeoutMs?: number;
}

export interface H3ExecutionResult {
	readonly ok: true;
	readonly plan: H3InvocationPlan;
	readonly outputPath: string;
	readonly exitCode: number | null;
	readonly output: string;
	readonly size?: number;
}

export type H3ExecutionErrorCode =
	| "h3-input-invalid"
	| "h3-model-not-found"
	| "h3-input-media-not-found"
	| "h3-command-failed"
	| "h3-output-missing";

export class H3ExecutionError extends Error {
	constructor(
		message: string,
		readonly code: H3ExecutionErrorCode,
		readonly details?: Record<string, unknown>,
	) {
		super(message);
	}
}

export interface H3ExecutionPorts {
	readonly command: Pick<PluginCommandApi, "spawn">;
	readonly fs: PluginFsApi;
}

export async function executeH3Invocation(
	ports: H3ExecutionPorts,
	request: H3ExecutionRequest,
): Promise<H3ExecutionResult> {
	const cwd = request.cwd?.trim();
	if (!cwd) throw new H3ExecutionError("cwd is required", "h3-input-invalid");
	if (!request.config.bin?.trim()) throw new H3ExecutionError("H3 binary is required", "h3-input-invalid");
	if (!request.config.modelDir?.trim()) throw new H3ExecutionError("H3 model directory is required", "h3-input-invalid");
	if (!request.input.prompt?.trim()) throw new H3ExecutionError("prompt is required", "h3-input-invalid");
	if (!request.input.outputPath?.trim()) throw new H3ExecutionError("outputPath is required", "h3-input-invalid");

	const modelDir = resolveContentPath(cwd, request.config.modelDir);
	if (!(await ports.fs.stat(modelDir))) {
		throw new H3ExecutionError(`H3 model directory not found: ${request.config.modelDir}`, "h3-model-not-found", {
			modelDir: request.config.modelDir,
		});
	}
	const mediaInputs = [
		request.input.firstImagePath,
		request.input.lastImagePath,
		...(request.input.referenceImagePaths ?? []),
	].filter((value): value is string => Boolean(value?.trim()));
	for (const mediaPath of mediaInputs) {
		const resolved = resolveContentPath(cwd, mediaPath);
		if (!(await ports.fs.stat(resolved))) {
			throw new H3ExecutionError(`H3 media input not found: ${mediaPath}`, "h3-input-media-not-found", {
				path: mediaPath,
			});
		}
	}

	const plan = planH3Invocation(request.config, request.input);
	const outputResolved = resolveContentPath(cwd, request.input.outputPath);
	const outputDirectory = outputResolved.replace(/[/\\][^/\\]+$/, "");
	if (outputDirectory && outputDirectory !== outputResolved) {
		await ports.fs.createDirectory(outputDirectory).catch(() => undefined);
	}

	const process = await runLongContentProcess(ports.command, request.config.bin, plan.args, {
		cwd,
		timeoutMs: request.timeoutMs,
	});
	if (process.exitCode !== 0) {
		throw new H3ExecutionError("H3 process exited with an error", "h3-command-failed", {
			exitCode: process.exitCode,
			output: process.output.slice(-4000),
		});
	}
	const outputStat = await ports.fs.stat(outputResolved);
	if (!outputStat) {
		throw new H3ExecutionError("H3 finished without producing the output file", "h3-output-missing", {
			outputPath: request.input.outputPath,
		});
	}
	return {
		ok: true,
		plan,
		outputPath: request.input.outputPath,
		exitCode: process.exitCode,
		output: process.output.slice(-4000),
		size: outputStat.size,
	};
}
