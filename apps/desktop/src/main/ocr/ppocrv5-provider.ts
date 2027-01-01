import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import type { OcrProviderRegistration } from "./ocr-provider-registry.js";
import { runImagesOcr } from "./pdf-ocr.js";

const MIME_IMAGE_EXTENSIONS: Readonly<Record<string, string>> = {
	"image/png": "png",
	"image/jpeg": "jpg",
	"image/jpg": "jpg",
	"image/webp": "webp",
	"image/bmp": "bmp",
	"image/gif": "gif",
};

const SUPPORTED_IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif"]);

async function normalizeImagePaths(
	inputs: readonly { readonly id: string; readonly mimeType?: string }[],
	getInputPath: (id: string) => Promise<string>,
): Promise<{ paths: string[]; cleanup: () => Promise<void> }> {
	const rawPaths = await Promise.all(inputs.map((input) => getInputPath(input.id)));
	let directory: string | null = null;
	const paths: string[] = [];
	try {
		for (let index = 0; index < rawPaths.length; index += 1) {
			const rawPath = rawPaths[index]!;
			if (SUPPORTED_IMAGE_EXTENSIONS.has(extname(rawPath).toLowerCase())) {
				paths.push(rawPath);
				continue;
			}
			const extension = MIME_IMAGE_EXTENSIONS[String(inputs[index]?.mimeType ?? "").toLowerCase()];
			if (!extension) {
				paths.push(rawPath);
				continue;
			}
			if (!directory) directory = await mkdtemp(join(tmpdir(), "astravia-ocr-"));
			const target = join(directory, `input-${index + 1}.${extension}`);
			await copyFile(rawPath, target);
			paths.push(target);
		}
		return {
			paths,
			cleanup: async () => {
				if (directory) await rm(directory, { recursive: true, force: true }).catch(() => undefined);
			},
		};
	} catch (error) {
		if (directory) await rm(directory, { recursive: true, force: true }).catch(() => undefined);
		throw error;
	}
}

export const PP_OCRV5_DESCRIPTOR = {
	id: "desktop-app:ppocrv5",
	displayName: "PP-OCRv5",
	ownerId: "desktop-app",
	protocolVersion: 1 as const,
	processing: "local" as const,
	execution: "sync" as const,
	status: "ready" as const,
	input: {
		kinds: ["image" as const],
		mimeTypes: ["image/png", "image/jpeg", "image/webp", "image/bmp", "image/gif"],
		acceptsInlineBytes: false,
		acceptsUrl: true,
	},
	output: {
		granularities: ["text" as const, "line" as const],
		supportsConfidence: true,
		supportsPolygon: true,
		supportsLanguageDetection: false,
	},
} satisfies NonNullable<OcrProviderRegistration["descriptor"]>;

export function createPpOcrV5Provider(): OcrProviderRegistration {
	return {
		descriptor: PP_OCRV5_DESCRIPTOR,
		recognize: async (request, context) => {
			const normalized = await normalizeImagePaths(request.inputs, context.getInputPath);
			try {
				if (context.signal.aborted) throw context.signal.reason ?? new DOMException("OCR cancelled", "AbortError");
				const result = await runImagesOcr({
					images: normalized.paths.map((imagePath) => ({ imagePath })),
					langs: [...(request.languages ?? ["ch", "en"])],
					debug: false,
					onProgress: ({ page, total, phase }) =>
						context.reportProgress({
							phase: phase === "done" ? "finalizing" : "processing",
							completed: phase === "done" ? total : Math.max(0, page - 1),
							total,
							itemId: request.inputs[page - 1]?.id,
						}),
				});
				const items = request.inputs.map((input, index) => {
					const page = result.pages[index];
					const pageWidth = page?.width ?? 0;
					const pageHeight = page?.height ?? 0;
					const blocks = (page?.lines ?? [])
						.filter((line) => line.text.trim().length > 0)
						.map((line) => ({
							level: "line" as const,
							text: line.text.trim(),
							...(Number.isFinite(line.confidence)
								? { confidence: Math.max(0, Math.min(1, line.confidence)) }
								: {}),
							...(line.box.length >= 3
								? {
										polygon: line.box.map(([x, y]) => ({
											x: Math.max(0, Math.min(1, x)),
											y: Math.max(0, Math.min(1, y)),
										})),
									}
								: {}),
						}));
					return {
						id: input.id,
						status: "ok" as const,
						text: page?.text ?? "",
						width: page?.width,
						height: page?.height,
						confidence: page?.confidence === undefined ? undefined : page.confidence / 100,
						...(pageWidth > 0 && pageHeight > 0 && blocks.length > 0
							? {
									document: {
										pages: [
											{
												pageNumber: 1,
												width: pageWidth,
												height: pageHeight,
												blocks,
											},
										],
									},
								}
							: {}),
					};
				});
				context.reportProgress({
					phase: "finalizing",
					completed: request.inputs.length,
					total: request.inputs.length,
				});
				return { protocolVersion: 1, providerId: PP_OCRV5_DESCRIPTOR.id, model: "PP-OCRv5", items };
			} finally {
				await normalized.cleanup();
			}
		},
	};
}
