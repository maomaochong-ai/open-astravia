// @vitest-environment jsdom

import { render, waitFor } from "@testing-library/react";
import type { LexicalCommand } from "lexical";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	handler: null as ((event: ClipboardEvent) => boolean) | null,
	insertClipboardMessage: vi.fn(),
	persistBase64Images: vi.fn(
		async (_images: readonly unknown[], _sessionId: string | null, _source: string) => [
			"C:/persisted/one.png",
			"C:/persisted/two.png",
		],
	),
	persistImageFiles: vi.fn(
		async (_files: readonly File[], _sessionId: string | null, _source: string) => [
			"C:/persisted/one.png",
			"C:/persisted/two.png",
		],
	),
	pasteUserMessage: vi.fn(),
	pathForFile: vi.fn((_file: File) => ""),
	insertInputParts: vi.fn(),
	recordInputImagesAdded: vi.fn(),
	recordInputFilesAdded: vi.fn(),
}));

vi.mock("@lexical/react/LexicalComposerContext", () => ({
	useLexicalComposerContext: () => [
		{
			registerCommand: (
				_command: LexicalCommand<ClipboardEvent>,
				handler: (event: ClipboardEvent) => boolean,
			) => {
				mocks.handler = handler;
				return vi.fn();
			},
		},
	],
}));
vi.mock("../clipboard-message", () => ({ insertClipboardMessage: mocks.insertClipboardMessage }));
vi.mock("../persistImages", () => ({
	persistBase64Images: mocks.persistBase64Images,
	persistImageFiles: mocks.persistImageFiles,
}));
vi.mock("@shared/lib/app-monitor-events", () => ({
	recordInputImagesAdded: mocks.recordInputImagesAdded,
	recordInputFilesAdded: mocks.recordInputFilesAdded,
}));
vi.mock("../inputEditorHandle", () => ({
	$insertInputParts: vi.fn(),
	insertInputParts: mocks.insertInputParts,
}));

const { PasteImagePlugin } = await import("./PasteImagePlugin");

describe("PasteImagePlugin", () => {
	beforeEach(() => {
		mocks.handler = null;
		mocks.insertClipboardMessage.mockClear();
		mocks.persistBase64Images.mockClear();
		mocks.persistImageFiles.mockClear();
		mocks.pasteUserMessage.mockReset();
		mocks.recordInputImagesAdded.mockClear();
		mocks.recordInputFilesAdded.mockClear();
		mocks.insertInputParts.mockClear();
		mocks.pathForFile.mockReset();
		mocks.pathForFile.mockReturnValue("");
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: {
				clipboard: { pasteUserMessage: mocks.pasteUserMessage },
				fs: { pathForFile: mocks.pathForFile },
			},
		});
	});

	it("persists a native rich clipboard entry in main and restores its text-image structure", async () => {
		render(<PasteImagePlugin />);
		const preventDefault = vi.fn();
		const duplicatedNativeFile = new File([new Uint8Array([9])], "native.png", { type: "image/png" });
		mocks.pasteUserMessage.mockResolvedValue({
			text: "before @C:/old/one.png after @C:/old/two.png",
			images: [
				{ path: "C:/persisted/one.png", format: "png", sizeBytes: 3, width: 10, height: 20 },
				{ path: "C:/persisted/two.png", format: "png", sizeBytes: 3, width: 30, height: 40 },
			],
		});
		const getData = vi.fn(() => {
			throw new Error("synchronous HTML clipboard read should not run");
		});
		const event = {
			clipboardData: {
				items: [
					{
						kind: "file",
						type: "image/png",
						getAsFile: () => duplicatedNativeFile,
					},
				],
				getData,
			},
			preventDefault,
		} as unknown as ClipboardEvent;

		expect(mocks.handler?.(event)).toBe(true);
		expect(preventDefault).toHaveBeenCalledOnce();
		expect(getData).not.toHaveBeenCalled();
		await waitFor(() => expect(mocks.pasteUserMessage).toHaveBeenCalledWith("draft"));
		expect(mocks.persistBase64Images).not.toHaveBeenCalled();
		expect(mocks.persistImageFiles).not.toHaveBeenCalled();
		expect(mocks.recordInputImagesAdded).toHaveBeenCalledWith("paste", [
			{ path: "C:/persisted/one.png", format: "png", sizeBytes: 3, width: 10, height: 20 },
			{ path: "C:/persisted/two.png", format: "png", sizeBytes: 3, width: 30, height: 40 },
		]);
		expect(mocks.insertClipboardMessage).toHaveBeenCalledWith(
			"before @C:/old/one.png after @C:/old/two.png",
			["C:/persisted/one.png", "C:/persisted/two.png"],
		);
	});

	it("persists non-Astravia image files through the fallback and inserts all paths as one batch", async () => {
		render(<PasteImagePlugin />);
		const preventDefault = vi.fn();
		const nativeFile = new File([new Uint8Array([9])], "native.png", { type: "image/png" });
		mocks.pasteUserMessage.mockResolvedValue(null);
		const event = {
			clipboardData: {
				items: [{ kind: "file", type: "image/png", getAsFile: () => nativeFile }],
				getData: vi.fn(),
			},
			preventDefault,
		} as unknown as ClipboardEvent;

		expect(mocks.handler?.(event)).toBe(true);
		await waitFor(() => expect(mocks.persistImageFiles).toHaveBeenCalledWith([nativeFile], null, "paste"));
		await waitFor(() =>
			expect(mocks.insertClipboardMessage).toHaveBeenCalledWith("", [
				"C:/persisted/one.png",
				"C:/persisted/two.png",
			]),
		);
		expect(mocks.persistBase64Images).not.toHaveBeenCalled();
	});

	it("inserts Finder-copied files and folders as path tokens, persisting only the copied images", async () => {
		render(<PasteImagePlugin />);
		const preventDefault = vi.fn();
		const folder = new File([], "adir", { type: "" });
		const picture = new File([new Uint8Array([9])], "pic.png", { type: "image/png" });
		const text = new File([new Uint8Array([1])], "notes.txt", { type: "text/plain" });
		const paths = new Map<File, string>([
			[folder, "/Users/me/adir"],
			[picture, "/Users/me/pic.png"],
			[text, "/Users/me/notes.txt"],
		]);
		mocks.pathForFile.mockImplementation((file: File) => paths.get(file) ?? "");
		mocks.persistImageFiles.mockResolvedValueOnce(["C:/persisted/pic.png"]);
		const item = (file: File, isDirectory: boolean) => ({
			kind: "file",
			type: file.type,
			getAsFile: () => file,
			webkitGetAsEntry: () => ({ isDirectory }),
		});
		const event = {
			clipboardData: {
				items: [item(folder, true), item(picture, false), item(text, false)],
				getData: vi.fn(() => ""),
			},
			preventDefault,
		} as unknown as ClipboardEvent;

		expect(mocks.handler?.(event)).toBe(true);
		expect(preventDefault).toHaveBeenCalledOnce();
		await waitFor(() =>
			expect(mocks.insertInputParts).toHaveBeenCalledWith([
				{ kind: "file", path: "/Users/me/adir", isDirectory: true },
				{ kind: "file", path: "/Users/me/notes.txt", isDirectory: false },
				{ kind: "image", path: "C:/persisted/pic.png" },
			]),
		);
		expect(mocks.persistImageFiles).toHaveBeenCalledWith([picture], null, "paste");
		expect(mocks.pasteUserMessage).not.toHaveBeenCalled();
		expect(mocks.recordInputFilesAdded).toHaveBeenCalledWith("paste", [
			{ path: "/Users/me/adir", name: "adir", isDirectory: true, sizeBytes: 0 },
			{ path: "/Users/me/notes.txt", name: "notes.txt", isDirectory: false, sizeBytes: 1 },
		]);
	});
});
