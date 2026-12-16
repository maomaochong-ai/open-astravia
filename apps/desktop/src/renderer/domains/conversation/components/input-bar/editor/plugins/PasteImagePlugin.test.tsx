// @vitest-environment jsdom

import { toastsAtom } from "@shared/store/toast-atoms";
import { render, waitFor } from "@testing-library/react";
import { getDefaultStore } from "jotai";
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
	persistPastedText: vi.fn(async (_text: string, _sessionId: string | null): Promise<string | null> => "C:/cache/draft/pasted-1.txt"),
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
vi.mock("@shared/lib/persist-pasted-text", async (importOriginal) => ({
	...(await importOriginal<typeof import("@shared/lib/persist-pasted-text")>()),
	persistPastedText: mocks.persistPastedText,
}));
vi.mock("@shared/i18n", () => ({
	i18n: { t: (key: string, options?: { names?: string }) => `${key}: ${options?.names ?? ""}` },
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
		mocks.persistPastedText.mockClear();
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
		let prevented = 0;
		const preventDefault = () => {
			prevented += 1;
		};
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
		expect(prevented).toBe(1);
		// 整段调用序列一起断言：文件与文件夹按原路径、图片落盘后的路径，只插入一批。
		await waitFor(() =>
			expect(mocks.insertInputParts.mock.calls).toEqual([
				[
					[
						{ kind: "file", path: "/Users/me/adir", isDirectory: true },
						{ kind: "file", path: "/Users/me/notes.txt", isDirectory: false },
						{ kind: "image", path: "C:/persisted/pic.png" },
					],
				],
			]),
		);
		// 只有图片落盘，文档和文件夹不复制。
		expect(mocks.persistImageFiles.mock.calls).toEqual([[[picture], null, "paste"]]);
		expect(mocks.pasteUserMessage.mock.calls).toEqual([]);
		expect(mocks.recordInputFilesAdded.mock.calls).toEqual([
			[
				"paste",
				[
					{ path: "/Users/me/adir", name: "adir", isDirectory: true, sizeBytes: 0 },
					{ path: "/Users/me/notes.txt", name: "notes.txt", isDirectory: false, sizeBytes: 1 },
				],
			],
		]);
	});

	it("远程项目里从访达粘贴的文件先复制进会话缓存，文件夹拒绝并提示", async () => {
		const stageLocalAttachments = vi.fn(async (_sessionId: string, sourcePaths: readonly string[]) =>
			sourcePaths.map((sourcePath) =>
				sourcePath.endsWith("adir")
					? { sourcePath, status: "rejected" as const, reason: "directory" as const }
					: {
							sourcePath,
							status: "staged" as const,
							path: "/Users/me/.astravia/image-cache/rt-1/attachments/ab12/notes.txt",
							sizeBytes: 1,
						},
			),
		);
		Object.assign(window.astravia, { dialog: { stageLocalAttachments } });
		getDefaultStore().set(toastsAtom, []);
		render(<PasteImagePlugin runtimeId="rt-1" cwd="ssh://build-01/srv/app" />);
		const folder = new File([], "adir", { type: "" });
		const text = new File([new Uint8Array([1])], "notes.txt", { type: "text/plain" });
		const paths = new Map<File, string>([
			[folder, "/Users/me/adir"],
			[text, "/Users/me/notes.txt"],
		]);
		mocks.pathForFile.mockImplementation((file: File) => paths.get(file) ?? "");
		mocks.persistImageFiles.mockResolvedValueOnce([]);
		const item = (file: File, isDirectory: boolean) => ({
			kind: "file",
			type: file.type,
			getAsFile: () => file,
			webkitGetAsEntry: () => ({ isDirectory }),
		});
		const event = {
			clipboardData: { items: [item(folder, true), item(text, false)], getData: vi.fn(() => "") },
			preventDefault: vi.fn(),
		} as unknown as ClipboardEvent;

		expect(mocks.handler?.(event)).toBe(true);

		await waitFor(() =>
			expect(mocks.insertInputParts.mock.calls).toEqual([
				[
					[
						{
							kind: "file",
							path: "/Users/me/.astravia/image-cache/rt-1/attachments/ab12/notes.txt",
							isDirectory: false,
						},
					],
				],
			]),
		);
		expect(stageLocalAttachments.mock.calls).toEqual([["rt-1", ["/Users/me/adir", "/Users/me/notes.txt"]]]);
		expect(getDefaultStore().get(toastsAtom).map((toast) => toast.message)).toEqual([
			"chat:inputBar.remoteAttachment.directory: adir",
		]);
	});

	const textPaste = (text: string, preventDefault: () => void = vi.fn()) =>
		({
			clipboardData: { items: [], getData: vi.fn((type: string) => (type === "text/plain" ? text : "")) },
			preventDefault,
		}) as unknown as ClipboardEvent;

	it("saves an oversized plain-text paste as a .txt and inserts it as a file token", async () => {
		render(<PasteImagePlugin />);
		let defaultPrevented = 0;
		const json = JSON.stringify(Array.from({ length: 2000 }, (_, id) => ({ id, note: "some text" })));

		expect(mocks.handler?.(textPaste(json, () => defaultPrevented++))).toBe(true);
		expect(defaultPrevented).toBe(1);
		await waitFor(() =>
			expect(mocks.insertInputParts.mock.calls).toEqual([
				[[{ kind: "file", path: "C:/cache/draft/pasted-1.txt", isDirectory: false }]],
			]),
		);
		expect(mocks.persistPastedText.mock.calls).toEqual([[json, null]]);
	});

	it("leaves ordinary plain-text pastes to the editor", () => {
		render(<PasteImagePlugin />);
		let defaultPrevented = 0;

		expect(mocks.handler?.(textPaste('{"a": 1}', () => defaultPrevented++))).toBe(false);
		expect(defaultPrevented).toBe(0);
		expect(mocks.persistPastedText.mock.calls).toEqual([]);
		expect(mocks.insertInputParts.mock.calls).toEqual([]);
	});

	it("falls back to inserting the original text when saving it fails", async () => {
		render(<PasteImagePlugin />);
		mocks.persistPastedText.mockResolvedValueOnce(null);
		const lines = Array.from({ length: 600 }, (_, index) => `line ${index}`).join("\n");

		expect(mocks.handler?.(textPaste(lines))).toBe(true);
		await waitFor(() => expect(mocks.insertInputParts.mock.calls).toEqual([[[{ kind: "text", text: lines }]]]));
	});
});
