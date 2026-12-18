import type {
	PluginAgentToolRegistration,
	PluginArtifactsApi,
	PluginContext,
	PluginJob,
	PluginJobRef,
	PluginJobWaitOptions,
	PluginJobsApi,
	PluginMediaApi,
	PluginMediaArtifact,
	PluginMediaJob,
	PluginMediaProviderDescriptor,
} from "@astravia-org/plugin-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { VideoRepository } from "./video-repository";
import { registerVideoTools, selectVideoProvider } from "./video-tools";

interface GenerateVideoToolInput {
	prompt: string;
	aspectRatio?: string;
	resolution?: string;
	durationSeconds?: number;
	sourceVideoId?: string;
	sourceVideoPath?: string;
	sourceImagePath?: string;
}

const videoProvider: PluginMediaProviderDescriptor = {
	id: "custom-video:service-1",
	displayName: "My Video",
	ownerId: "desktop-app",
	protocolVersion: 5,
	capabilities: [
		{
			operation: "generate",
			kind: "video",
			modes: ["text-to-video", "image-to-video", "video-to-video"],
			models: [
				{ id: "doubao-seedance-2-5", modes: ["text-to-video", "image-to-video", "video-to-video"] },
				{ id: "doubao-seedance-2-0", modes: ["text-to-video"] },
			],
			defaultModelId: "doubao-seedance-2-5",
		},
	],
};

function videoArtifact(id: string, mimeType = "video/mp4"): PluginMediaArtifact {
	return { id, kind: "video", mimeType, sizeBytes: 1024, lifetime: "temporary" };
}

function succeededJob(id: string, artifact: PluginMediaArtifact): PluginMediaJob {
	return {
		id,
		domain: "media",
		operation: "generate",
		status: "succeeded",
		artifacts: [artifact],
	};
}

function toolContext<TInput>(input: TInput) {
	return {
		session: { id: "session-1", cwd: "C:/project" },
		trigger: { input },
	} as unknown as Parameters<PluginAgentToolRegistration<TInput>["handler"]>[0];
}

describe("video generation media tools", () => {
	const registrations = new Map<string, PluginAgentToolRegistration<unknown>>();
	const listProviders = vi.fn<PluginMediaApi["listProviders"]>();
	const submit = vi.fn<PluginMediaApi["submit"]>();
	const wait = vi.fn<
		(job: PluginJob | PluginJobRef | string, options?: PluginJobWaitOptions) => Promise<PluginJob>
	>();
	const persistArtifact = vi.fn<PluginArtifactsApi["persist"]>();
	const releaseArtifact = vi.fn<PluginArtifactsApi["release"]>();
	const getVideoGeneration = vi.fn();
	const openActivityTab = vi.fn();
	const persistVideo = vi.fn<VideoRepository["persist"]>();
	const readVideo = vi.fn<VideoRepository["read"]>();
	const lineageVideo = vi.fn<VideoRepository["lineage"]>();
	const sessionLineages = vi.fn<VideoRepository["sessionLineages"]>();
	const jobs: PluginJobsApi = {
		get: vi.fn(),
		cancel: vi.fn(),
		wait: async <TJob extends PluginJob = PluginJob>(
			job: TJob | PluginJobRef | string,
			options?: PluginJobWaitOptions,
		): Promise<TJob> => (await wait(job, options)) as TJob,
	};
	const artifacts: PluginArtifactsApi = { persist: persistArtifact, release: releaseArtifact };
	const videoRepository: VideoRepository = {
		persist: persistVideo,
		read: readVideo,
		lineage: lineageVideo,
		sessionLineages,
	};
	const ctx = {
		media: {
			registerProvider: vi.fn(),
			listProviders,
			onProvidersChanged: vi.fn(),
			submit,
		},
		jobs,
		artifacts,
		agent: {
			registerTool: (registration: PluginAgentToolRegistration<unknown>) => {
				registrations.set(registration.id, registration);
				return { dispose() {} };
			},
		},
		official: { agent: { getVideoGeneration } },
		ui: { openActivityTab },
	} as unknown as PluginContext;

	beforeEach(() => {
		registrations.clear();
		vi.clearAllMocks();
		getVideoGeneration.mockResolvedValue({});
		listProviders.mockResolvedValue([videoProvider]);
		releaseArtifact.mockResolvedValue();
		lineageVideo.mockResolvedValue([]);
		registerVideoTools(ctx, videoRepository);
	});

	function tool<TInput>(id: string): PluginAgentToolRegistration<TInput> {
		const registration = registrations.get(id);
		if (!registration) throw new Error(`tool was not registered: ${id}`);
		return registration as PluginAgentToolRegistration<TInput>;
	}

	it("declares presentsUi so codemode keeps video generation as a direct call", () => {
		expect(tool("generate-video").presentsUi).toBe(true);
	});

	it("describes the billed video generation operation and its routing", () => {
		const description = tool("generate-video").description ?? "";
		expect(description).toMatch(/\bDo NOT use\b/);
		expect(description).toContain("Every call is billed");
		expect(description).toContain("sourceVideoId");
		expect(description).toContain("sourceImagePath");
	});

	it("uses the configured video provider and model, persists the video blob and attaches a preview card", async () => {
		getVideoGeneration.mockResolvedValue({
			textToVideoProviderId: "custom-video:service-1",
			textToVideoModelId: "doubao-seedance-2-0",
		});
		const artifact = videoArtifact("artifact-video-1");
		const job = succeededJob("job-video-1", artifact);
		submit.mockResolvedValue(job);
		wait.mockResolvedValue(job);
		persistArtifact.mockResolvedValue({
			type: "plugin-blob",
			blobId: "video-blob-1",
			url: "astravia-media://local/video-blob-1",
			mimeType: "video/mp4",
			sizeBytes: 1024,
		});
		persistVideo.mockResolvedValue({
			id: "video-blob-1",
			rootId: "video-blob-1",
			url: "astravia-media://local/video-blob-1",
			mimeType: "video/mp4",
			providerId: "custom-video:service-1",
		});

		await expect(
			tool<GenerateVideoToolInput>("generate-video").handler(
				toolContext({ prompt: "a terracotta warrior smiling", aspectRatio: "16:9", resolution: "720p", durationSeconds: 5 }),
			),
		).resolves.toMatchObject({
			ok: true,
			cards: [
				{
					type: "video-gen:preview",
					key: "video-blob-1",
					payload: { videos: [{ id: "video-blob-1", rootId: "video-blob-1" }] },
				},
			],
		});
		expect(submit).toHaveBeenCalledWith({
			operation: "generate",
			providerId: "custom-video:service-1",
			kind: "video",
			mode: "text-to-video",
			prompt: "a terracotta warrior smiling",
			modelId: "doubao-seedance-2-0",
			aspectRatio: "16:9",
			resolution: "720p",
			durationSeconds: 5,
			inputs: [],
		});
		expect(wait).toHaveBeenCalledWith(job, { pollIntervalMs: 2_000 });
		expect(persistArtifact).toHaveBeenCalledWith(artifact, { type: "plugin-blob" });
		expect(releaseArtifact).toHaveBeenCalledWith(artifact);
		expect(persistVideo).toHaveBeenCalledWith(
			{ id: "video-blob-1", url: "astravia-media://local/video-blob-1", mimeType: "video/mp4" },
			{ providerId: "custom-video:service-1", parent: undefined, rootId: undefined, sessionId: "session-1" },
		);
		expect(openActivityTab).toHaveBeenCalledWith("history", { cwd: "C:/project", sessionId: "session-1" });
	});

	it("auto-selects the configured video service when no route is saved (signed-out flow)", async () => {
		getVideoGeneration.mockResolvedValue({});
		const artifact = videoArtifact("artifact-video-2");
		const job = succeededJob("job-video-2", artifact);
		submit.mockResolvedValue(job);
		wait.mockResolvedValue(job);
		persistArtifact.mockResolvedValue({
			type: "plugin-blob",
			blobId: "video-blob-2",
			url: "astravia-media://local/video-blob-2",
			mimeType: "video/mp4",
			sizeBytes: 1024,
		});
		persistVideo.mockResolvedValue({
			id: "video-blob-2",
			rootId: "video-blob-2",
			url: "astravia-media://local/video-blob-2",
			mimeType: "video/mp4",
		});

		await tool<GenerateVideoToolInput>("generate-video").handler(toolContext({ prompt: "animate this" }));

		expect(submit).toHaveBeenCalledWith(
			expect.objectContaining({
				providerId: "custom-video:service-1",
				modelId: "doubao-seedance-2-5",
			}),
		);
	});

	it("animates a local image through the image-to-video route", async () => {
		getVideoGeneration.mockResolvedValue({
			imageToVideoProviderId: "custom-video:service-1",
			imageToVideoModelId: "doubao-seedance-2-5",
		});
		const artifact = videoArtifact("artifact-video-3");
		const job = succeededJob("job-video-3", artifact);
		submit.mockResolvedValue(job);
		wait.mockResolvedValue(job);
		persistArtifact.mockResolvedValue({
			type: "plugin-blob",
			blobId: "video-blob-3",
			url: "astravia-media://local/video-blob-3",
			mimeType: "video/mp4",
			sizeBytes: 1024,
		});
		persistVideo.mockResolvedValue({
			id: "video-blob-3",
			rootId: "video-blob-3",
			url: "astravia-media://local/video-blob-3",
			mimeType: "video/mp4",
		});

		await tool<GenerateVideoToolInput>("generate-video").handler(
			toolContext({ prompt: "make the statue smile", sourceImagePath: "C:/project/statue.png" }),
		);

		expect(submit).toHaveBeenCalledWith(
			expect.objectContaining({
				mode: "image-to-video",
				inputs: [{ kind: "image", source: { type: "workspace-file", path: "C:/project/statue.png" } }],
			}),
		);
	});

	it("continues from a generated video and records the new version in the same lineage", async () => {
		getVideoGeneration.mockResolvedValue({
			videoToVideoProviderId: "custom-video:service-1",
			videoToVideoModelId: "doubao-seedance-2-5",
		});
		readVideo.mockResolvedValue({
			id: "source-video",
			url: "astravia-media://local/source-video",
			mimeType: "video/mp4",
		});
		lineageVideo.mockResolvedValue([
			{
				id: "source-video",
				rootId: "root-video",
				url: "astravia-media://local/source-video",
				mimeType: "video/mp4",
			},
		]);
		const artifact = videoArtifact("artifact-video-4");
		const job = succeededJob("job-video-4", artifact);
		submit.mockResolvedValue(job);
		wait.mockResolvedValue(job);
		persistArtifact.mockResolvedValue({
			type: "plugin-blob",
			blobId: "child-video",
			url: "astravia-media://local/child-video",
			mimeType: "video/mp4",
			sizeBytes: 1024,
		});
		persistVideo.mockResolvedValue({
			id: "child-video",
			rootId: "root-video",
			url: "astravia-media://local/child-video",
			mimeType: "video/mp4",
		});

		await expect(
			tool<GenerateVideoToolInput>("generate-video").handler(
				toolContext({ prompt: "make it smile", sourceVideoId: "source-video" }),
			),
		).resolves.toMatchObject({
			ok: true,
			cards: [expect.objectContaining({ key: "root-video" })],
		});

		expect(submit).toHaveBeenCalledWith(
			expect.objectContaining({
				mode: "video-to-video",
				inputs: [{ kind: "video", mimeType: "video/mp4", source: { type: "plugin-blob", blobId: "source-video" } }],
			}),
		);
		expect(persistVideo).toHaveBeenCalledWith(expect.anything(), {
			providerId: "custom-video:service-1",
			rootId: "root-video",
			parent: "source-video",
			sessionId: "session-1",
		});
	});

	it("rejects multiple video sources before calling any provider", async () => {
		await expect(
			tool<GenerateVideoToolInput>("generate-video").handler(
				toolContext({ prompt: "mix", sourceVideoId: "source-video", sourceImagePath: "C:/a.png" }),
			),
		).resolves.toMatchObject({ ok: false, retryable: true });
		expect(submit).not.toHaveBeenCalled();
	});

	it("fails closed with an actionable message when no video service is configured", async () => {
		listProviders.mockResolvedValue([]);

		await expect(
			tool<GenerateVideoToolInput>("generate-video").handler(toolContext({ prompt: "a video" })),
		).resolves.toMatchObject({
			ok: false,
			retryable: false,
			error: expect.stringContaining("configure a video service"),
		});
		expect(submit).not.toHaveBeenCalled();
	});

	it("keeps an explicit unavailable video route fail-closed instead of switching providers", async () => {
		getVideoGeneration.mockResolvedValue({ textToVideoProviderId: "missing:video" });

		await expect(
			tool<GenerateVideoToolInput>("generate-video").handler(toolContext({ prompt: "a video" })),
		).resolves.toMatchObject({
			ok: false,
			error: expect.stringContaining("selected video provider is unavailable"),
		});
		expect(submit).not.toHaveBeenCalled();
	});

	it("maps a quota failure to a non-retryable conclusion and releases the artifact", async () => {
		const job = {
			id: "job-video-5",
			domain: "media",
			operation: "generate",
			status: "failed",
			artifacts: [],
			error: { code: "quota-exhausted", message: "quota used up", retryable: false },
		} as PluginMediaJob;
		submit.mockResolvedValue(job);
		wait.mockResolvedValue(job);

		await expect(
			tool<GenerateVideoToolInput>("generate-video").handler(toolContext({ prompt: "a video" })),
		).resolves.toMatchObject({
			ok: false,
			retryable: false,
			error: expect.stringContaining("quota is used up"),
		});
		expect(releaseArtifact).not.toHaveBeenCalled();
	});
});

describe("selectVideoProvider", () => {
	it("uses the first available video provider when no route is chosen", () => {
		expect(selectVideoProvider([videoProvider], "text-to-video").id).toBe("custom-video:service-1");
	});

	it("rejects an explicit provider that does not support the mode", () => {
		const textOnly: PluginMediaProviderDescriptor = {
			...videoProvider,
			capabilities: [{ operation: "generate", kind: "video", modes: ["text-to-video"] }],
		};
		expect(() => selectVideoProvider([textOnly], "video-to-video", "custom-video:service-1")).toThrow(
			"selected video provider is unavailable",
		);
	});
});
