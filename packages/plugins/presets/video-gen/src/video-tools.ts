import type {
	PluginContext,
	PluginMediaArtifact,
	PluginMediaInput,
	PluginMediaProviderDescriptor,
	PluginStoredBlobRef,
} from "@astravia-org/plugin-sdk";
import { PluginMediaError } from "@astravia-org/plugin-sdk";
import { GENERATE_VIDEO_TOOL_DESCRIPTION } from "./tool-descriptions";
import type { PluginVideoRef, VideoRepository } from "./video-repository";

interface GenerateVideoInput {
	description?: string;
	prompt: string;
	aspectRatio?: string;
	resolution?: string;
	durationSeconds?: number;
	sourceVideoId?: string;
	sourceVideoPath?: string;
	sourceImagePath?: string;
}

type VideoGenerationMode = "text-to-video" | "image-to-video" | "video-to-video";

const PREVIEW_CARD_TYPE = "video-gen:preview";
const VIDEO_REFS_OPEN = "<astravia-videos>";
const VIDEO_REFS_CLOSE = "</astravia-videos>";
const SCOPE_USE = ["im-claw", "conversation", "project", "cli"] as const;
const HISTORY_TAB_ID = "history";
const BUILTIN_VIDEO_PROVIDER_ID = "desktop-app:astravia";
const AUTO_PROVIDER_ID = "__auto__";

const generateParameters = {
	type: "object",
	properties: {
		description: { type: "string", description: "Short description of this tool call." },
		prompt: {
			type: "string",
			description:
				"Detailed English video prompt covering subject, action over time, camera movement, style, lighting, mood, and constraints.",
		},
		aspectRatio: {
			type: "string",
			description: "Output aspect ratio such as 16:9, 9:16, or 1:1. Omit to use the provider default.",
		},
		resolution: {
			type: "string",
			description: "Provider-defined resolution option such as 720p or 1080p. Omit to use the default.",
		},
		durationSeconds: {
			type: "number",
			description: "Desired clip duration in seconds. Omit to use the provider default.",
		},
		sourceVideoId: {
			type: "string",
			description: "Generated video id from an earlier generate_video call to create a new version from.",
		},
		sourceVideoPath: {
			type: "string",
			description: "Absolute local video path to transform. Use instead of sourceVideoId for local videos.",
		},
		sourceImagePath: {
			type: "string",
			description: "Absolute local image path to animate as the first frame.",
		},
	},
	required: ["prompt"],
	additionalProperties: false,
};

function cards(videos: PluginVideoRef[]): unknown[] {
	if (videos.length === 0) return [];
	return [
		{
			type: PREVIEW_CARD_TYPE,
			key: videos[0]?.rootId,
			payload: { videos },
		},
	];
}

function result(videos: PluginVideoRef[]): Record<string, unknown> {
	const marker =
		videos.length > 0 ? `${VIDEO_REFS_OPEN}${JSON.stringify(videos)}${VIDEO_REFS_CLOSE}` : "";
	return {
		ok: videos.length > 0,
		summary: `Generated ${videos.length} video(s). ${marker}`,
		videos,
		cards: cards(videos),
	};
}

function videoFailure(error: PluginMediaError): Record<string, unknown> {
	const message = ((): string => {
		switch (error.code) {
			case "quota-exhausted":
				return "The user's video generation quota is used up, so no video can be produced right now. Tell the user their quota is exhausted and do not retry.";
			case "not-entitled":
				return "The user's current plan does not include this video generation service. Tell the user to check their subscription or service plan, and do not retry.";
			case "provider-unavailable":
			case "operation-unsupported":
				if (error.message.startsWith("The selected video provider")) {
					return `${error.message}. Ask the user to update the route in Settings → Agent → Video, and do not retry.`;
				}
				return "No installed video provider can perform this video operation. Tell the user to configure a video service in Settings → Agent → Video, and do not retry.";
			default:
				return `Video generation failed: ${error.message}`;
		}
	})();
	return { ok: false, retryable: error.retryable, error: message };
}

function supportsVideoMode(provider: PluginMediaProviderDescriptor, mode: VideoGenerationMode): boolean {
	return provider.capabilities.some(
		(capability) =>
			capability.operation === "generate" &&
			capability.kind === "video" &&
			capability.modes.includes(mode),
	);
}

export function selectVideoProvider(
	providers: readonly PluginMediaProviderDescriptor[],
	mode: VideoGenerationMode,
	preferredProviderId?: string,
): PluginMediaProviderDescriptor {
	const candidates = providers.filter((provider) => supportsVideoMode(provider, mode));
	if (preferredProviderId && preferredProviderId !== AUTO_PROVIDER_ID) {
		const preferred = candidates.find((provider) => provider.id === preferredProviderId);
		if (preferred) return preferred;
		throw new PluginMediaError({
			code: "provider-unavailable",
			message: `The selected video provider is unavailable or does not support ${mode}: ${preferredProviderId}`,
			retryable: false,
		});
	}
	const provider = candidates.find((candidate) => candidate.id === BUILTIN_VIDEO_PROVIDER_ID) ?? candidates[0];
	if (!provider) {
		throw new PluginMediaError({
			code: "provider-unavailable",
			message: `No media provider supports ${mode}`,
			retryable: false,
		});
	}
	return provider;
}

export function selectVideoModel(
	provider: PluginMediaProviderDescriptor,
	mode: VideoGenerationMode,
	preferredModelId?: string,
): string | undefined {
	const capabilities = provider.capabilities.filter(
		(
			capability,
		): capability is Extract<PluginMediaProviderDescriptor["capabilities"][number], { operation: "generate" }> =>
			capability.operation === "generate" && capability.kind === "video" && capability.modes.includes(mode),
	);
	if (preferredModelId) {
		const available = capabilities.some(
			(capability) =>
				!capability.models ||
				capability.models.some((model) => model.id === preferredModelId && model.modes.includes(mode)),
		);
		if (!available) {
			throw new PluginMediaError({
				code: "provider-unavailable",
				message: `The selected video model is unavailable or does not support ${mode}: ${preferredModelId}`,
				retryable: false,
			});
		}
		return preferredModelId;
	}
	return capabilities
		.map((capability) => {
			const preferred = capability.models?.find(
				(model) => model.id === capability.defaultModelId && model.modes.includes(mode),
			);
			return preferred?.id ?? capability.models?.find((model) => model.modes.includes(mode))?.id;
		})
		.find((modelId): modelId is string => modelId !== undefined);
}

const ROUTE_KEYS = {
	"text-to-video": { providerId: "textToVideoProviderId", modelId: "textToVideoModelId" },
	"image-to-video": { providerId: "imageToVideoProviderId", modelId: "imageToVideoModelId" },
	"video-to-video": { providerId: "videoToVideoProviderId", modelId: "videoToVideoModelId" },
} as const;

async function findProviderAndModel(
	ctx: PluginContext,
	mode: VideoGenerationMode,
): Promise<{ providerId: string; modelId?: string }> {
	const providers = await ctx.media.listProviders();
	const settings = await ctx.official.agent.getVideoGeneration();
	const keys = ROUTE_KEYS[mode];
	const provider = selectVideoProvider(providers, mode, settings[keys.providerId]);
	return { providerId: provider.id, modelId: selectVideoModel(provider, mode, settings[keys.modelId]) };
}

function requireVideoArtifact(artifact: PluginMediaArtifact | undefined): PluginMediaArtifact {
	if (!artifact || artifact.kind !== "video") {
		throw new PluginMediaError({
			code: "provider-failed",
			message: "Media provider did not return a video artifact",
			retryable: false,
		});
	}
	return artifact;
}

async function generateThroughMedia(
	ctx: PluginContext,
	input: GenerateVideoInput,
	source: PluginMediaInput | undefined,
): Promise<{ blob: PluginStoredBlobRef; providerId: string }> {
	const mode: VideoGenerationMode =
		source?.kind === "video" ? "video-to-video" : source?.kind === "image" ? "image-to-video" : "text-to-video";
	const { providerId, modelId } = await findProviderAndModel(ctx, mode);
	const submitted = await ctx.media.submit({
		operation: "generate",
		providerId,
		kind: "video",
		mode,
		prompt: input.prompt,
		...(modelId ? { modelId } : {}),
		...(input.aspectRatio ? { aspectRatio: input.aspectRatio } : {}),
		...(input.resolution ? { resolution: input.resolution } : {}),
		...(input.durationSeconds !== undefined && input.durationSeconds > 0
			? { durationSeconds: input.durationSeconds }
			: {}),
		inputs: source ? [source] : [],
	});
	const job = await ctx.jobs.wait(submitted, { pollIntervalMs: 2_000 });
	if (job.status === "failed" && job.error) throw new PluginMediaError(job.error);
	if (job.status === "cancelled") {
		throw new PluginMediaError({ code: "cancelled", message: "Video generation was cancelled", retryable: false });
	}
	const artifact = requireVideoArtifact(job.artifacts[0]);
	try {
		const saved = await ctx.artifacts.persist(artifact, { type: "plugin-blob" });
		if (saved.type !== "plugin-blob") throw new Error("Generated video was not saved to plugin storage");
		return {
			blob: { id: saved.blobId, url: saved.url, mimeType: saved.mimeType },
			providerId,
		};
	} finally {
		await ctx.artifacts.release(artifact).catch(() => undefined);
	}
}

function openHistoryTab(ctx: PluginContext, session: { readonly id: string; readonly cwd: string }): void {
	ctx.ui.openActivityTab(HISTORY_TAB_ID, { cwd: session.cwd, sessionId: session.id });
}

export function registerVideoTools(ctx: PluginContext, videoRepository: VideoRepository): void {
	ctx.agent.registerTool<GenerateVideoInput>({
		id: "generate-video",
		name: "generate_video",
		label: "%tool.generate_video%",
		description: GENERATE_VIDEO_TOOL_DESCRIPTION,
		parameters: generateParameters,
		presentsUi: true,
		timeoutMs: 30 * 60 * 1000,
		scope_use: SCOPE_USE,
		handler: async ({ session, trigger }) => {
			const input = trigger.input;
			const sources = [input.sourceVideoId, input.sourceVideoPath, input.sourceImagePath].filter(
				(value): value is string => typeof value === "string" && value.trim().length > 0,
			);
			if (sources.length > 1) {
				return { ok: false, retryable: true, error: "Provide exactly one video or image source." };
			}
			let source: PluginMediaInput | undefined;
			if (input.sourceVideoId) {
				const sourceVideo = await videoRepository.read(input.sourceVideoId);
				if (!sourceVideo) throw new Error("Video source was not found");
				source = {
					kind: "video",
					mimeType: sourceVideo.mimeType,
					source: { type: "plugin-blob", blobId: sourceVideo.id },
				};
			} else if (input.sourceVideoPath) {
				source = { kind: "video", source: { type: "workspace-file", path: input.sourceVideoPath } };
			} else if (input.sourceImagePath) {
				source = { kind: "image", source: { type: "workspace-file", path: input.sourceImagePath } };
			}
			let generated: { blob: PluginStoredBlobRef; providerId: string };
			try {
				generated = await generateThroughMedia(ctx, input, source);
			} catch (error) {
				if (error instanceof PluginMediaError) return videoFailure(error);
				throw error;
			}
			const sourceLineage = input.sourceVideoId ? await videoRepository.lineage(input.sourceVideoId) : [];
			const rootId = sourceLineage[0]?.rootId;
			const video = await videoRepository.persist(generated.blob, {
				rootId,
				parent: input.sourceVideoId,
				providerId: generated.providerId,
				sessionId: session.id,
			});
			openHistoryTab(ctx, session);
			return result([video]);
		},
	});
}
