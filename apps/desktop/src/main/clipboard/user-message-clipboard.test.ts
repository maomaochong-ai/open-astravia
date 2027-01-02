import type { NativeImage } from "electron";
import { describe, expect, it, vi } from "vitest";
import {
	createUserMessageClipboardHtml,
	createUserMessageClipboardRtf,
	pasteUserMessageClipboard,
	readUserMessageClipboard,
	type UserMessageClipboardDependencies,
	type UserMessageClipboardPasteDependencies,
	writeUserMessageClipboard,
} from "./user-message-clipboard";

function fakeImage(dataUrl: string): NativeImage {
	return {
		isEmpty: () => false,
		toDataURL: vi.fn(() => dataUrl),
	} as unknown as NativeImage;
}

function dependencies(
	images: Record<string, NativeImage>,
	overrides: Partial<UserMessageClipboardDependencies> = {},
): UserMessageClipboardDependencies {
	return {
		clipboard: { write: vi.fn() },
		nativeImage: { createFromDataURL: vi.fn((dataUrl) => images[dataUrl] ?? fakeImage(dataUrl)) },
		readFile: vi.fn(async () => Buffer.from([1, 2, 3])),
		assertPathReadable: vi.fn(),
		...overrides,
	};
}

function writtenPayload(write: ReturnType<typeof vi.fn>): Record<string, unknown> {
	return write.mock.calls[0]?.[0] as Record<string, unknown>;
}

describe("user message clipboard", () => {
	it("marks every image and escapes message text in the HTML format", () => {
		const html = createUserMessageClipboardHtml("<script>alert('x')</script>", [
			"data:image/png;base64,first",
			"data:image/png;base64,second",
		]);

		expect(html).toContain('data-astravia-user-message="1"');
		expect(html.match(/data-astravia-clipboard-image/g)).toHaveLength(2);
		expect(html).toContain("&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;");
		expect(html).not.toContain("<script>");
		expect(html).toContain("white-space: pre-wrap");
	});

	it("keeps text and images together with HTML/RTF and omits the native image format when text is present", async () => {
		const first = fakeImage("data:image/png;base64,AQID");
		const second = fakeImage("data:image/png;base64,BAUG");
		const write = vi.fn();
		const testDependencies = dependencies(
			{
				"data:image/png;base64,AQID": first,
				"data:image/png;base64,BAUG": second,
			},
			{ clipboard: { write } },
		);

		await writeUserMessageClipboard(
			{
				text: "hello",
				images: [
					{ kind: "data-url", dataUrl: "data:image/png;base64,AQID" },
					{ kind: "data-url", dataUrl: "data:image/png;base64,BAUG" },
				],
			},
			testDependencies,
		);

		expect(write).toHaveBeenCalledOnce();
		const payload = writtenPayload(write);
		expect(payload.text).toBe("hello");
		expect(payload.html).toEqual(expect.stringContaining("data:image/png;base64,BAUG"));
		expect(payload.rtf).toEqual(expect.stringContaining("hello"));
		expect(payload.rtf).toEqual(expect.stringContaining("\\pict\\pngblip"));
		// \pict 后必须是图片字节的十六进制，而不是原始 base64 文本。
		expect(payload.rtf).toEqual(expect.stringContaining("010203"));
		expect(payload.rtf).toEqual(expect.stringContaining("040506"));
		expect(payload.rtf).not.toEqual(expect.stringContaining("AQID"));
		expect(payload.image).toBeUndefined();
		expect(first.toDataURL).not.toHaveBeenCalled();
		expect(second.toDataURL).not.toHaveBeenCalled();
	});

	it("reads allowed local image files in main and preserves their raster bytes", async () => {
		const write = vi.fn();
		const readFile = vi.fn(async () => Buffer.from([1, 2, 3]));
		const assertPathReadable = vi.fn();
		const testDependencies = dependencies({}, { clipboard: { write }, readFile, assertPathReadable });

		await writeUserMessageClipboard(
			{
				text: "image",
				images: [{ kind: "file-path", path: "C:/images/copied.png" }],
			},
			testDependencies,
		);

		expect(assertPathReadable).toHaveBeenCalledWith("C:/images/copied.png");
		expect(readFile).toHaveBeenCalledWith("C:/images/copied.png");
		const payload = writtenPayload(write);
		expect(payload.text).toBe("image");
		expect(payload.html).toEqual(expect.stringContaining("data:image/png;base64,AQID"));
		expect(payload.rtf).toEqual(expect.stringContaining("\\pict\\pngblip"));
		expect(payload.rtf).toEqual(expect.stringContaining("010203"));
		expect(payload.image).toBeUndefined();
	});

	it("normalizes markup-capable image formats before embedding them in clipboard HTML", async () => {
		const source = "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=";
		const image = fakeImage("data:image/png;base64,normalized");
		const write = vi.fn();
		const testDependencies = dependencies({ [source]: image }, { clipboard: { write } });

		await writeUserMessageClipboard(
			{ text: "svg", images: [{ kind: "data-url", dataUrl: source }] },
			testDependencies,
		);

		expect(image.toDataURL).toHaveBeenCalledOnce();
		const payload = writtenPayload(write);
		expect(payload.text).toBe("svg");
		expect(payload.html).toEqual(expect.stringContaining("data:image/png;base64,normalized"));
		expect(payload.rtf).toEqual(expect.stringContaining("\\pict\\pngblip"));
		expect(payload.image).toBeUndefined();
	});

	it("writes the native image for image-only messages so image inputs can paste it directly", async () => {
		const image = fakeImage("data:image/png;base64,AQID");
		const write = vi.fn();
		const testDependencies = dependencies({ "data:image/png;base64,AQID": image }, { clipboard: { write } });

		await writeUserMessageClipboard(
			{ text: "", images: [{ kind: "data-url", dataUrl: "data:image/png;base64,AQID" }] },
			testDependencies,
		);

		const payload = writtenPayload(write);
		expect(payload.image).toBe(image);
		expect(payload.rtf).toBeUndefined();
	});

	it("creates an RTF payload with escaped text, line breaks and PNG image data", () => {
		const rtf = createUserMessageClipboardRtf("line1\nline2 {x}\\y", [
			{ dataUrl: "data:image/png;base64,AQID", image: fakeImage("data:image/png;base64,AQID") },
		]);

		expect(rtf).toContain("line1\\par\nline2 \\{x\\}\\\\y");
		expect(rtf).toContain("{\\pict\\pngblip 010203}");
	});

	it("reads only marked Astravia rich messages", () => {
		expect(readUserMessageClipboard({ readHTML: () => "<p>ordinary</p>", readText: () => "ordinary" })).toBeNull();
		expect(
			readUserMessageClipboard({
				readHTML: () => '<div data-astravia-user-message="1"></div>',
				readText: () => "hello",
			}),
		).toEqual({ text: "hello", html: '<div data-astravia-user-message="1"></div>' });
	});

	it("persists rich clipboard images in main and returns only lightweight metadata", async () => {
		const persistImages: UserMessageClipboardPasteDependencies["persistImages"] = vi.fn(async () => [
			{ path: "C:/cache/copied.png", format: "png", sizeBytes: 3, width: 10, height: 20 },
		]);
		const result = await pasteUserMessageClipboard("session-1", {
			clipboard: {
				readHTML: () =>
					'<div data-astravia-user-message="1"><img data-astravia-clipboard-image src="data:image/png;base64,AQID"></div>',
				readText: () => "before @C:/old/copied.png after",
			},
			persistImages,
			createId: () => "generated-id",
		});

		expect(persistImages).toHaveBeenCalledWith("session-1", [
			{ id: "generated-id", data: "AQID", mimeType: "image/png" },
		]);
		expect(result).toEqual({
			text: "before @C:/old/copied.png after",
			images: [{ path: "C:/cache/copied.png", format: "png", sizeBytes: 3, width: 10, height: 20 }],
		});
	});
});
