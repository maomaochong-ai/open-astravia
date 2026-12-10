import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	RuntimeConfigurationCenter,
	RuntimeConfigurationSnapshotCoordinator,
} from "@astravia/runtime-core/configuration";
import type { RuntimeSnapshotAcquireContext } from "@astravia/runtime-core/kernel";
import { CODING_IMAGE_CONFIGURATION } from "@astravia/runtime-tools";
import { PhotonImage, resize, SamplingFilter } from "@silvia-odwyer/photon-node";
import { describe, expect, it } from "vitest";
import { createReadTool, createReadToolRegistration, type ImageResizeOptions } from "../../../src/coding/index.js";
import type { ReadBehaviorSubject, ReadBehaviorSubjectOptions } from "./read-behavior-contract.js";
import { defineReadBehaviorContract } from "./read-behavior-contract.js";

interface ReadImageDetails {
	readonly image?: {
		readonly processedMimeType?: string;
	};
}

// 这条用例要加载 Photon 的 WASM 并真的缩放一张 4K JPEG：在慢机器或与其它测试并行时
// 接近 20s 很常见，超时会变成「随机红」。放宽到 45s，它测的是行为不是速度。
const REAL_IMAGE_PROCESSING_TIMEOUT_MS = 45_000;

function createRuntimeSubject(cwd: string, options?: ReadBehaviorSubjectOptions): ReadBehaviorSubject {
	const registration = createReadToolRegistration(cwd, options);
	return {
		definition: {
			name: registration.tool.name,
			label: registration.tool.label,
			description: registration.tool.description,
			schema: registration.tool.inputSchema,
		},
		execute(input, signal = new AbortController().signal) {
			return registration.tool.execute({
				sessionId: "session-1",
				turnId: "turn-1",
				toolCallId: "runtime-read-contract",
				input,
				signal,
			});
		},
	};
}

defineReadBehaviorContract("runtime", createRuntimeSubject);

describe("read runtime boundaries", () => {
	it("binds native image settings from the shared Runtime Configuration protocol", async () => {
		const center = new RuntimeConfigurationCenter();
		center.definitions.upsert({
			source: { id: "runtime-tools", revision: "1" },
			definition: CODING_IMAGE_CONFIGURATION,
		});
		center.layers.replaceSource({ id: "test-settings", revision: "1" }, [
			{
				id: "test.images",
				revision: "1",
				precedence: 100,
				values: { [CODING_IMAGE_CONFIGURATION.id]: { resize: { maxWidth: 640 } } },
			},
		]);
		const captured: ImageResizeOptions[] = [];
		const registration = createReadToolRegistration(process.cwd(), {
			configurationSource: new RuntimeConfigurationSnapshotCoordinator(center),
			operations: {
				async access() {},
				async detectImageMimeType() {
					return "image/png";
				},
				async readFile() {
					return Buffer.from("image");
				},
			},
			imageProcessor: {
				async resize(buffer, mimeType, options) {
					if (!options) throw new Error("Expected configured resize options");
					captured.push(options);
					return {
						data: buffer.toString("base64"),
						mimeType,
						originalWidth: 10,
						originalHeight: 10,
						width: 10,
						height: 10,
						wasResized: false,
					};
				},
			},
		});
		const binding = registration.tool.bindForTurn?.(turnContext("configured-read"));
		if (!binding) throw new Error("Expected configured Read binding");

		expect(registration.configuration).toEqual({
			configurationIds: [CODING_IMAGE_CONFIGURATION.id],
			requiredConfigurationIds: [CODING_IMAGE_CONFIGURATION.id],
			support: "native",
		});
		await binding.tool.execute({
			sessionId: "session-1",
			turnId: "configured-read",
			toolCallId: "configured-read-call",
			input: { path: "image.png" },
			signal: new AbortController().signal,
		});
		expect(captured).toHaveLength(1);
		expect(captured[0]?.maxWidth).toBe(640);
		expect(captured[0]?.maxHeight).toBe(CODING_IMAGE_CONFIGURATION.defaultValue.resize.maxHeight);
		await binding.release();
		await center.close();
	});

	it("keeps the image processor behind an injectable read boundary", async () => {
		let resizeCount = 0;
		const tool = createReadTool(process.cwd(), {
			operations: {
				async access() {},
				async detectImageMimeType() {
					return "image/png";
				},
				async readFile() {
					return Buffer.from("image");
				},
			},
			imageProcessor: {
				async resize() {
					resizeCount += 1;
					return {
						data: Buffer.from("processed").toString("base64"),
						mimeType: "image/png",
						originalWidth: 10,
						originalHeight: 10,
						width: 10,
						height: 10,
						wasResized: false,
					};
				},
			},
		});

		const result = await tool.execute({
			sessionId: "session-1",
			turnId: "turn-1",
			toolCallId: "runtime-image",
			input: { path: "remote-image" },
			signal: new AbortController().signal,
		});

		expect(resizeCount).toBe(1);
		expect(result.content.some((item) => item.type === "image")).toBe(true);
	});

	it("reads a PDF through the injected text reader instead of refusing it as binary", async () => {
		const directory = await mkdtemp(join(tmpdir(), "astravia-read-pdf-"));
		const pdfPath = join(directory, "paper.pdf");
		// 真的 PDF 头，足够让扩展名与内容都长得像二进制；能不能读由注入的端口决定。
		await writeFile(pdfPath, Buffer.from("%PDF-1.7\n%\u0000\u0000\u0000\u0000\n", "latin1"));
		const calls: string[] = [];
		try {
			const tool = createReadTool(directory, {
				readPdf: async (absolutePath) => {
					calls.push(absolutePath);
					return "=== Page 1 (text_layer) ===\nHello from the text layer";
				},
			});
			const result = await tool.execute({
				sessionId: "session-1",
				turnId: "turn-1",
				toolCallId: "runtime-read-pdf",
				input: { path: pdfPath },
				signal: new AbortController().signal,
			});

			expect(calls).toEqual([pdfPath]);
			expect(result.content).toEqual([
				{ type: "text", text: "=== Page 1 (text_layer) ===\nHello from the text layer" },
			]);
			expect(result.details).toMatchObject({ pdf: { path: pdfPath } });
		} finally {
			await rm(directory, { recursive: true, force: true });
		}
	});

	it("still refuses a PDF as binary when no text reader is injected", async () => {
		const directory = await mkdtemp(join(tmpdir(), "astravia-read-pdf-fallback-"));
		const pdfPath = join(directory, "paper.pdf");
		await writeFile(pdfPath, Buffer.from("%PDF-1.7\n%\u0000\u0000\u0000\u0000\n", "latin1"));
		try {
			const result = await createReadTool(directory).execute({
				sessionId: "session-1",
				turnId: "turn-1",
				toolCallId: "runtime-read-pdf-fallback",
				input: { path: pdfPath },
				signal: new AbortController().signal,
			});

			const first = result.content[0];
			if (first?.type !== "text") throw new Error("Expected a text hint for the binary PDF");
			expect(first.text).toContain("Binary file detected");
		} finally {
			await rm(directory, { recursive: true, force: true });
		}
	});

	it(
		"resizes a real 3840x2160 JPEG through the production read path",
		async () => {
			const directory = await mkdtemp(join(tmpdir(), "astravia-read-large-image-"));
			const imagePath = join(directory, "large.jpg");
			const source = PhotonImage.new_from_byteslice(
				Buffer.from(
					"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
					"base64",
				),
			);
			const large = resize(source, 3840, 2160, SamplingFilter.Nearest);
			try {
				await writeFile(imagePath, large.get_bytes_jpeg(90));
			} finally {
				large.free();
				source.free();
			}

			try {
				const result = await createReadTool(directory).execute({
					sessionId: "session-1",
					turnId: "turn-1",
					toolCallId: "runtime-large-image",
					input: { path: imagePath },
					signal: new AbortController().signal,
				});

				expect(result.content.map((item) => item.type)).toEqual(["text", "image"]);
				const image = result.content[1];
				if (image?.type !== "image") throw new Error("Expected resized image content");
				const decoded = PhotonImage.new_from_byteslice(Buffer.from(image.data, "base64"));
				try {
					expect(decoded.get_width()).toBe(1280);
					expect(decoded.get_height()).toBe(720);
				} finally {
					decoded.free();
				}
				expect(result.details).toMatchObject({
					image: {
						originalMimeType: "image/jpeg",
						originalWidth: 3840,
						originalHeight: 2160,
						processedWidth: 1280,
						processedHeight: 720,
						wasResized: true,
					},
				});
				expect((result.details as ReadImageDetails | undefined)?.image?.processedMimeType).toBe(image.mimeType);
			} finally {
				await rm(directory, { recursive: true, force: true });
			}
		},
		REAL_IMAGE_PROCESSING_TIMEOUT_MS,
	);
});

function turnContext(operationId: string): RuntimeSnapshotAcquireContext {
	return {
		sessionId: "session-1",
		operationId,
		reason: "turn",
		signal: new AbortController().signal,
	};
}
