import { describe, expect, it, vi } from "vitest";
import { buildStoryPackage, buildZip } from "../src/interactive/export-zip";
import { ContentInteractiveStoryStore } from "../src/interactive/interactive-story-store";
import { InteractiveExportBlockedError, createLocalInteractiveApi } from "../src/interactive/local-api";
import { createStoryFromTemplate } from "../src/interactive/templates";
import type { ContentCreationPluginRuntime } from "../src/plugin/runtime";
import { createContentProject } from "../src/project/types";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function parseStoredEntries(bytes: Uint8Array): Map<string, Uint8Array> {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const entries = new Map<string, Uint8Array>();
	let offset = 0;
	while (offset + 4 <= bytes.length && view.getUint32(offset, true) === 0x04034b50) {
		const size = view.getUint32(offset + 18, true);
		const nameLength = view.getUint16(offset + 26, true);
		const extraLength = view.getUint16(offset + 28, true);
		const name = textDecoder.decode(bytes.subarray(offset + 30, offset + 30 + nameLength));
		const dataStart = offset + 30 + nameLength + extraLength;
		entries.set(name, bytes.subarray(dataStart, dataStart + size));
		offset = dataStart + size;
	}
	return entries;
}

function createExportRuntime(options: { withZip?: boolean } = {}) {
	const json = new Map<string, unknown>();
	const store = new ContentInteractiveStoryStore({
		readJson: async (key) => json.get(key) ?? null,
		writeJson: async (key, value) => {
			json.set(key, value);
		},
	});
	const project = createContentProject("C:/project");
	const exportZip = vi.fn(async (_base64: string, _fileName: string) => "/saved/package.zip");
	const exportHtml = vi.fn(async (_html: string, _fileName: string) => "/saved/story.html");
	const runtime = {
		interactiveStories: store,
		workspace: { load: vi.fn(async () => project) },
		notify: vi.fn(),
		...(options.withZip === false ? {} : { exportInteractiveStoryZip: exportZip }),
		exportInteractiveStoryHtml: exportHtml,
	} as unknown as ContentCreationPluginRuntime;
	return { runtime, exportZip, exportHtml };
}

describe("buildZip", () => {
	it("writes STORE entries with local headers, central directory and EOCD", () => {
		const files = [
			{ path: "hello.txt", data: textEncoder.encode("hello world") },
			{ path: "assets/nested.bin", data: new Uint8Array([0, 1, 2, 3, 255]) },
		];
		const bytes = buildZip(files);
		expect(Array.from(bytes.subarray(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);

		const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		const eocdOffset = bytes.length - 22;
		expect(view.getUint32(eocdOffset, true)).toBe(0x06054b50);
		expect(view.getUint16(eocdOffset + 10, true)).toBe(files.length);

		const parsed = parseStoredEntries(bytes);
		expect(Array.from(parsed.keys())).toEqual(["hello.txt", "assets/nested.bin"]);
		expect(textDecoder.decode(parsed.get("hello.txt") ?? new Uint8Array())).toBe("hello world");
		expect(Array.from(parsed.get("assets/nested.bin") ?? new Uint8Array())).toEqual([0, 1, 2, 3, 255]);
	});
});

describe("buildStoryPackage", () => {
	it("bundles the player HTML, story JSON, decoded SVG assets and README", () => {
		const story = createStoryFromTemplate("fork-road", { projectId: "local" });
		story.coverUrl = "https://example.com/external-cover.png";
		const pkg = buildStoryPackage(story, "en-US");

		expect(pkg.fileName.endsWith(".zip")).toBe(true);
		expect(pkg.fileName).not.toMatch(/[\\/:*?"<>|]/);
		const entries = parseStoredEntries(pkg.bytes);
		expect(entries.has("index.html")).toBe(true);
		expect(entries.has("story.json")).toBe(true);
		expect(entries.has("README.txt")).toBe(true);
		const html = textDecoder.decode(entries.get("index.html"));
		expect(html).toContain("<!doctype html>");
		const parsedStory = JSON.parse(textDecoder.decode(entries.get("story.json"))) as { id: string; nodes: unknown[] };
		expect(parsedStory.id).toBe(story.id);
		expect(parsedStory.nodes.length).toBe(story.nodes.length);

		const assetPaths = Array.from(entries.keys()).filter((path) => path.startsWith("assets/"));
		expect(assetPaths.length).toBeGreaterThan(0);
		const svgPath = assetPaths.find((path) => path.endsWith(".svg"));
		expect(svgPath).toBeTruthy();
		const svg = textDecoder.decode(entries.get(svgPath!) ?? new Uint8Array());
		expect(svg).toContain("<svg");

		const readme = textDecoder.decode(entries.get("README.txt"));
		expect(readme).toContain("https://example.com/external-cover.png");
		expect(assetPaths.some((path) => path.includes("external-cover"))).toBe(false);
	});

	it("decodes base64 data URLs and lists external media references only in README", () => {
		const story = createStoryFromTemplate("fork-road", { projectId: "local" });
		const node = story.nodes[0]!;
		const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
		node.media.url = `data:image/png;base64,${btoa(String.fromCharCode(...pngBytes))}`;
		node.media.posterUrl = "https://cdn.example.com/poster.jpg";
		const pkg = buildStoryPackage(story);
		const entries = parseStoredEntries(pkg.bytes);
		const assetPath = Array.from(entries.keys()).find(
			(path) => path.startsWith("assets/node-") && path.endsWith(".png"),
		);
		expect(assetPath).toBeTruthy();
		expect(Array.from(entries.get(assetPath!) ?? new Uint8Array())).toEqual(Array.from(pngBytes));
		const readme = textDecoder.decode(entries.get("README.txt"));
		expect(readme).toContain("https://cdn.example.com/poster.jpg");
		expect(Array.from(entries.keys()).some((path) => path.includes("poster.jpg"))).toBe(false);
	});
});

describe("local-api exportStory('zip')", () => {
	it("saves the ZIP package as base64 and returns a zip blob and filename", async () => {
		const { runtime, exportZip, exportHtml } = createExportRuntime();
		const api = createLocalInteractiveApi(runtime, "C:/project", { translate: (key) => key });
		const story = createStoryFromTemplate("fork-road", { projectId: "local" });
		await api.saveStory("local", story.id, story);

		const result = await api.exportStory("local", story.id, { format: "zip" });
		expect(result.filename.endsWith(".zip")).toBe(true);
		expect(result.summary.format).toBe("zip");
		expect(result.summary.filename).toBe(result.filename);
		expect(result.blob.type).toBe("application/zip");
		expect(exportZip).toHaveBeenCalledOnce();
		const [base64, fileName] = exportZip.mock.calls[0] ?? [];
		expect(fileName).toBe(result.filename);
		const binary = atob(base64);
		const savedBytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
		expect(savedBytes.length).toBe(result.summary.sizeBytes);
		expect(Array.from(savedBytes.subarray(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
		const blobBytes = new Uint8Array(await result.blob.arrayBuffer());
		expect(Array.from(blobBytes.subarray(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
		expect(exportHtml).not.toHaveBeenCalled();
	});

	it("falls back to HTML export when the host does not expose ZIP saving", async () => {
		const { runtime, exportHtml } = createExportRuntime({ withZip: false });
		const api = createLocalInteractiveApi(runtime, "C:/project", { translate: (key) => key });
		const story = createStoryFromTemplate("fork-road", { projectId: "local" });
		await api.saveStory("local", story.id, story);
		const result = await api.exportStory("local", story.id, { format: "zip" });
		expect(result.filename.endsWith(".html")).toBe(true);
		expect(result.blob.type).toBe("text/html");
		expect(result.summary.format).toBe("html");
		expect(exportHtml).toHaveBeenCalledOnce();
		expect(exportHtml.mock.calls[0]?.[1]?.endsWith(".html")).toBe(true);
	});

	it("blocks invalid stories before building a ZIP package", async () => {
		const { runtime, exportZip } = createExportRuntime();
		const api = createLocalInteractiveApi(runtime, "C:/project", { translate: (key) => key });
		const story = createStoryFromTemplate("fork-road", { projectId: "local" });
		story.id = "story-blocked";
		story.nodes = story.nodes.map((node, index) =>
			index === 0 ? { ...node, media: { kind: "placeholder", durationMs: 8000 } } : node,
		);
		await api.saveStory("local", story.id, story);
		await expect(api.exportStory("local", story.id, { format: "zip" })).rejects.toBeInstanceOf(
			InteractiveExportBlockedError,
		);
		expect(exportZip).not.toHaveBeenCalled();
	});
});
