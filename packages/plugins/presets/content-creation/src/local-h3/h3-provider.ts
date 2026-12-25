import {
	PluginMediaError,
	type PluginCommandApi,
	type PluginFsApi,
} from "@astravia-org/plugin-sdk";
import type { ContentSettingsReader } from "../settings/content-settings";
import { joinContentPath, resolveContentPath } from "../shared/path";
import { executeH3Invocation } from "./h3-executor";
import {
	h3ContentModelDescriptor,
	type H3InvocationInput,
	type H3RuntimeConfig,
} from "./h3-runtime";
import type {
	ContentGenerationRequest,
	ContentModelDescriptor,
	ContentProviderAdapter,
	ContentProviderGenerationContext,
	GeneratedContent,
} from "../generation/types";

const LOCAL_H3_PROVIDER_ID = "local-h3";
const LOCAL_H3_MODEL_ID = "h3-local";
const LOCAL_H3_TIMEOUT_MS = 30 * 60 * 1000;
const LOCAL_H3_TEMP_DIRECTORY = ".content-h3";

function parsePositiveInteger(value: string | undefined): number | undefined {
	const trimmed = value?.trim();
	if (!trimmed) return undefined;
	const parsed = Number(trimmed);
	return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : undefined;
}

function extensionForMimeType(mimeType: string): string {
	const extension = mimeType.split("/")[1]?.split(";")[0]?.trim().toLowerCase();
	switch (extension) {
		case "jpeg": return "jpg";
		case "quicktime": return "mov";
		case "webp": return "webp";
		case "png": return "png";
		default: return extension?.replace(/[^a-z0-9]/g, "") || "bin";
	}
}

export class LocalH3Provider implements ContentProviderAdapter {
	readonly id = LOCAL_H3_PROVIDER_ID;

	constructor(
		private readonly ports: {
			readonly command: Pick<PluginCommandApi, "spawn">;
			readonly fs: PluginFsApi;
			readonly settings: ContentSettingsReader;
		},
	) {}

	private readConfig(): H3RuntimeConfig {
		const settings = this.ports.settings;
		const bin = settings.get("h3Bin")?.trim() || "h3-ncnn-vulkan";
		const modelDir = settings.get("h3ModelDir")?.trim() || "";
		const loras = (settings.get("h3Loras") ?? "")
			.split(/[,\n]/)
			.map((item) => item.trim())
			.filter(Boolean);
		const steps = parsePositiveInteger(settings.get("h3Steps"));
		const ramBudgetMib = parsePositiveInteger(settings.get("h3RamBudgetMib"));
		const vramBudgetMib = parsePositiveInteger(settings.get("h3VramBudgetMib"));
		const gpu = parsePositiveInteger(settings.get("h3Gpu"));
		return {
			bin,
			modelDir,
			...(loras.length > 0 ? { loras } : {}),
			...(steps !== undefined ? { steps } : {}),
			...(ramBudgetMib !== undefined ? { ramBudgetMib } : {}),
			...(vramBudgetMib !== undefined ? { vramBudgetMib } : {}),
			...(gpu !== undefined ? { gpu } : {}),
		};
	}

	listModels(): readonly ContentModelDescriptor[] {
		const config = this.readConfig();
		if (!config.modelDir) return [];
		return [h3ContentModelDescriptor()];
	}

	async generate(
		request: ContentGenerationRequest,
		context: ContentProviderGenerationContext,
	): Promise<GeneratedContent> {
		const config = this.readConfig();
		if (!config.modelDir) {
			throw new PluginMediaError({
				code: "provider-failed",
				message: "Local H3 model directory is not configured. Set it in content-creation settings.",
				retryable: false,
			});
		}
		const cwd = context.cwd?.trim();
		if (!cwd) {
			throw new PluginMediaError({
				code: "provider-failed",
				message: "Local H3 requires a workspace directory.",
				retryable: false,
			});
		}
		if (context.signal?.aborted) {
			throw new PluginMediaError({ code: "cancelled", message: "Local H3 generation was cancelled", retryable: true });
		}

		const token = (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`).slice(0, 12);
		const tempDirectory = joinContentPath(cwd, LOCAL_H3_TEMP_DIRECTORY);
		await this.ports.fs.createDirectory(tempDirectory).catch(() => undefined);
		const tempFiles: string[] = [];
		const referencePaths: string[] = [];
		let firstImagePath: string | undefined;
		let lastImagePath: string | undefined;

		try {
			for (const [index, reference] of request.references.entries()) {
				const stored = await context.readReference(reference);
				const relativePath = `${LOCAL_H3_TEMP_DIRECTORY}/${token}-ref-${index}.${extensionForMimeType(stored.mimeType || reference.mimeType)}`;
				await this.ports.fs.writeFile(joinContentPath(cwd, relativePath), stored.data, "base64");
				tempFiles.push(relativePath);
				if (reference.slotId === "firstFrame") firstImagePath = relativePath;
				else if (reference.slotId === "lastFrame") lastImagePath = relativePath;
				else referencePaths.push(relativePath);
			}

			const outputPath = `${LOCAL_H3_TEMP_DIRECTORY}/${token}-output.mp4`;
			tempFiles.push(outputPath);
			const input: H3InvocationInput = {
				prompt: request.prompt,
				aspectRatio: request.aspectRatio,
				resolution: request.resolution,
				durationSeconds: request.duration,
				outputPath,
				...(firstImagePath ? { firstImagePath } : {}),
				...(lastImagePath ? { lastImagePath } : {}),
				...(referencePaths.length > 0 ? { referenceImagePaths: referencePaths } : {}),
			};
			await context.onProgress?.({ status: "running", progress: 5 });
			const result = await executeH3Invocation(
				{ command: this.ports.command, fs: this.ports.fs },
				{ cwd, config, input, timeoutMs: LOCAL_H3_TIMEOUT_MS },
			);
			if (context.signal?.aborted) {
				throw new PluginMediaError({ code: "cancelled", message: "Local H3 generation was cancelled", retryable: true });
			}
			const file = await this.ports.fs.readBinaryFile(resolveContentPath(cwd, outputPath));
			await context.onProgress?.({ status: "running", progress: 95 });
			return {
				kind: "video",
				mimeType: "video/mp4",
				source: { type: "inline", data: file.data },
				width: result.plan.width,
				height: result.plan.height,
				duration: request.duration,
			};
		} finally {
			for (const tempFile of tempFiles) {
				await this.ports.fs.delete(resolveContentPath(cwd, tempFile)).catch(() => undefined);
			}
		}
	}
}

export { LOCAL_H3_MODEL_ID, LOCAL_H3_PROVIDER_ID };
