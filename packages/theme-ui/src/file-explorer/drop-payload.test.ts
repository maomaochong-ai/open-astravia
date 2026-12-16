import { describe, expect, it } from "vitest";
import { detectFileTreeDropKind, parseFileUriList, parseInternalDragPaths, readDroppedFilePaths } from "./drop-payload";

function transfer(data: Record<string, string>, extras: { types?: string[]; files?: number } = {}) {
	const types = extras.types ?? Object.keys(data);
	return {
		types,
		files: { length: extras.files ?? 0 },
		getData: (mime: string) => data[mime] ?? "",
	} as unknown as DataTransfer;
}

describe("detectFileTreeDropKind", () => {
	it("accepts the in-app payload as an internal move", () => {
		const kind = detectFileTreeDropKind({
			type: "dragover",
			dataTransfer: transfer({ "application/astravia-path": '["C:\\\\a.txt"]' }),
		});
		expect(kind).toBe("internal");
	});

	it("accepts a Windows native drag that only reports text/plain", () => {
		// CF_HDROP 拖回同一窗口时 Chromium 常常只剩 text/plain；只认 "Files" 会让
		// dragover 不 preventDefault，松手后文件弹回原目录。
		expect(detectFileTreeDropKind({ type: "dragover", dataTransfer: transfer({ "text/plain": "C:\\a.txt" }) })).toBe(
			"files",
		);
	});

	it("treats an empty type list as a native file drag", () => {
		expect(detectFileTreeDropKind({ type: "dragover", dataTransfer: transfer({}, { types: [] }) })).toBe("files");
	});

	it("reads the file list on drop even when types are unhelpful", () => {
		expect(
			detectFileTreeDropKind({
				type: "drop",
				dataTransfer: transfer({}, { types: ["text/plain"], files: 2 }),
			}),
		).toBe("files");
		expect(
			detectFileTreeDropKind({
				type: "drop",
				dataTransfer: transfer({}, { types: ["text/uri-list"] }),
			}),
		).toBe("files");
	});

	it("does not claim events without a dataTransfer", () => {
		expect(detectFileTreeDropKind({ type: "dragover", dataTransfer: null })).toBeNull();
	});
});

describe("parseInternalDragPaths", () => {
	it("parses the JSON array and filters non-strings", () => {
		expect(parseInternalDragPaths('["/a/b","",3]')).toEqual(["/a/b"]);
	});

	it("falls back to the legacy single path", () => {
		expect(parseInternalDragPaths("/a/b")).toEqual(["/a/b"]);
		expect(parseInternalDragPaths("")).toEqual([]);
	});
});

describe("parseFileUriList", () => {
	it("restores Windows absolute paths from file URLs", () => {
		expect(parseFileUriList("file:///C:/work/My%20File.txt\r\n# comment\r\n")).toEqual(["C:/work/My File.txt"]);
	});

	it("keeps POSIX paths", () => {
		expect(parseFileUriList("file:///home/me/a.ts")).toEqual(["/home/me/a.ts"]);
	});
});

describe("readDroppedFilePaths", () => {
	it("prefers the in-app payload over the URI list", () => {
		expect(
			readDroppedFilePaths(
				transfer({
					"application/astravia-path": '["C:\\\\proj\\\\a.ts"]',
					"text/uri-list": "file:///C:/other/b.ts",
				}),
			),
		).toEqual(["C:\\proj\\a.ts"]);
	});

	it("falls back to the URI list, then text/plain", () => {
		expect(readDroppedFilePaths(transfer({ "text/uri-list": "file:///C:/proj/a.ts" }))).toEqual(["C:/proj/a.ts"]);
		expect(readDroppedFilePaths(transfer({ "text/plain": "file:///C:/proj/b.ts" }))).toEqual(["C:/proj/b.ts"]);
		expect(readDroppedFilePaths(transfer({ "text/plain": "not a path" }))).toEqual([]);
		expect(readDroppedFilePaths(null)).toEqual([]);
	});
});
