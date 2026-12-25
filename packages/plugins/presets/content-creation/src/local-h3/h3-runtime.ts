export type H3Workflow = "t2va" | "fl2va" | "ref2va";

export interface H3RuntimeConfig {
	readonly bin: string;
	readonly modelDir: string;
	readonly loras?: readonly string[];
	readonly roughMode?: number;
	readonly steps?: number;
	readonly ramBudgetMib?: number;
	readonly vramBudgetMib?: number;
	readonly gpu?: number;
}

export interface H3InvocationInput {
	readonly prompt: string;
	readonly aspectRatio?: string;
	readonly resolution?: string;
	readonly durationSeconds?: number;
	readonly outputPath: string;
	readonly firstImagePath?: string;
	readonly lastImagePath?: string;
	readonly referenceImagePaths?: readonly string[];
	readonly seed?: number;
	readonly fps?: number;
}

export interface H3InvocationPlan {
	readonly workflow: H3Workflow;
	readonly width: number;
	readonly height: number;
	readonly frames: number;
	readonly args: readonly string[];
}

export const H3_DEFAULT_FPS = 24;
export const H3_MAX_DURATION_SECONDS = 10;
const H3_MAX_PIXELS = 768 * 1344;
const H3_STEP = 32;

function round32(value: number): number {
	return Math.max(256, Math.round(value / H3_STEP) * H3_STEP);
}

/** 按画幅与分辨率档位计算 H3 输出尺寸，保持 32 像素对齐并限制总像素。 */
export function computeH3Dimensions(aspectRatio?: string, resolution?: string): { width: number; height: number } {
	const tier = resolution === "1080p" ? 1088 : resolution === "720p" ? 736 : resolution === "360p" ? 352 : 480;
	let width: number;
	let height: number;
	switch (aspectRatio) {
		case "9:16":
			width = round32(tier);
			height = round32((tier * 16) / 9);
			break;
		case "1:1": {
			const side = round32(resolution === "1080p" ? 1024 : resolution === "720p" ? 768 : resolution === "360p" ? 384 : 512);
			return { width: side, height: side };
		}
		case "4:3":
			width = round32((tier * 4) / 3);
			height = round32(tier);
			break;
		case "3:4":
			width = round32(tier);
			height = round32((tier * 4) / 3);
			break;
		case "16:9":
		default:
			width = round32((tier * 16) / 9);
			height = round32(tier);
			break;
	}
	while (width * height > H3_MAX_PIXELS && width > 256 && height > 256) {
		width = Math.max(256, width - H3_STEP);
		height = Math.max(256, height - H3_STEP);
	}
	return { width, height };
}

export function resolveH3Workflow(input: Pick<H3InvocationInput, "firstImagePath" | "lastImagePath" | "referenceImagePaths">): H3Workflow {
	if (input.firstImagePath || input.lastImagePath) return "fl2va";
	if (input.referenceImagePaths && input.referenceImagePaths.length > 0) return "ref2va";
	return "t2va";
}

export function h3FramesForDuration(durationSeconds: number | undefined, fps = H3_DEFAULT_FPS): number {
	const duration = Number.isFinite(durationSeconds) ? Math.min(H3_MAX_DURATION_SECONDS, Math.max(1, Number(durationSeconds))) : 5;
	return Math.max(1, Math.round(duration * fps));
}

/** 构建 h3-ncnn-vulkan CLI 参数；插件只负责纯规划，实际进程由宿主能力执行。 */
export function buildH3Args(config: H3RuntimeConfig, input: H3InvocationInput, plan: Omit<H3InvocationPlan, "args">): string[] {
	const args = [
		"-m",
		config.modelDir,
		"-t",
		plan.workflow,
		"-p",
		input.prompt,
		"-s",
		`${plan.width},${plan.height}`,
		"-f",
		String(plan.frames),
		"-o",
		input.outputPath,
	];
	if (plan.workflow === "fl2va") {
		if (input.firstImagePath) args.push("-i", input.firstImagePath);
		if (input.lastImagePath) args.push("--last-image", input.lastImagePath);
	} else if (plan.workflow === "ref2va") {
		for (const reference of input.referenceImagePaths ?? []) args.push("-i", reference);
	}
	if (config.steps !== undefined && config.steps > 0) args.push("-l", String(config.steps));
	if (input.seed !== undefined) args.push("-r", String(input.seed));
	if (config.roughMode !== undefined) args.push("--rough-mode", String(config.roughMode));
	if (config.gpu !== undefined) args.push("-g", String(config.gpu));
	if (config.ramBudgetMib !== undefined && config.ramBudgetMib >= 0) args.push("--ram-budget", String(config.ramBudgetMib));
	if (config.vramBudgetMib !== undefined && config.vramBudgetMib >= 0) args.push("--vram-budget", String(config.vramBudgetMib));
	for (const lora of config.loras ?? []) args.push("--lora", lora);
	return args;
}

export function planH3Invocation(config: H3RuntimeConfig, input: H3InvocationInput): H3InvocationPlan {
	const workflow = resolveH3Workflow(input);
	const dimensions = computeH3Dimensions(input.aspectRatio, input.resolution);
	const frames = h3FramesForDuration(input.durationSeconds, input.fps);
	const plan = { workflow, ...dimensions, frames };
	return { ...plan, args: buildH3Args(config, input, plan) };
}

/** 与 content-creation Provider 能力描述兼容的本地 H3 模型清单。 */
export function h3ContentModelDescriptor() {
	return {
		providerId: "local-h3",
		modelId: "h3-local",
		displayName: "Local H3 (h3-ncnn-vulkan)",
		outputKind: "video" as const,
		modes: [
			{
				id: "text-to-video" as const,
				inputs: [],
				audioGeneration: "optional" as const,
			},
			{
				id: "image-to-video" as const,
				inputs: [
					{ id: "firstFrame", accepts: ["image" as const], minItems: 1, maxItems: 1 },
					{ id: "lastFrame", accepts: ["image" as const], minItems: 0, maxItems: 1 },
				],
				minTotalItems: 1,
				audioGeneration: "optional" as const,
			},
			{
				id: "reference-to-video" as const,
				inputs: [{ id: "references", accepts: ["image" as const], minItems: 1, maxItems: 9 }],
				audioGeneration: "optional" as const,
			},
		],
		aspectRatios: ["9:16", "16:9", "1:1", "4:3", "3:4"],
		durations: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
		resolutions: ["360p", "480p", "720p", "1080p"],
		defaultResolution: "480p",
	};
}
