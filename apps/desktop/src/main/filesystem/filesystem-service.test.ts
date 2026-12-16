import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FILE_EXPLORER_ENTRY_EXISTS_ERROR } from "../../preload/file-explorer-entry-name";
import { FS_EDITABLE_TEXT_ERROR } from "../../preload/fs-types";
import {
	allowProjectRoot,
	createFilesystemEntry,
	deleteFilesystemPath,
	listFilesystemFilesRecursive,
	readEditableTextFile,
	readFilesystemBinaryFile,
	readTextPreviewFile,
	renameFilesystemPath,
	saveEditableTextFile,
} from "./filesystem-service";

describe("deleteFilesystemPath", () => {
	let projectRoot = "";

	beforeEach(async () => {
		projectRoot = await mkdtemp(join(tmpdir(), "astravia-delete-path-"));
		allowProjectRoot(projectRoot);
	});

	afterEach(async () => {
		if (projectRoot) await rm(projectRoot, { recursive: true, force: true });
	});

	it("refuses to delete a registered project root but still deletes children", async () => {
		const child = join(projectRoot, "generated");
		await createFilesystemEntry(projectRoot, "generated", "directory");

		await expect(deleteFilesystemPath(projectRoot)).rejects.toThrow("project root");
		await expect(deleteFilesystemPath(child)).resolves.toBeUndefined();
		await expect(stat(projectRoot)).resolves.toBeDefined();
		await expect(stat(child)).rejects.toMatchObject({ code: "ENOENT" });
	});
});

describe("renameFilesystemPath", () => {
	let projectRoot = "";

	beforeEach(async () => {
		projectRoot = await mkdtemp(join(tmpdir(), "astravia-rename-path-"));
		allowProjectRoot(projectRoot);
	});

	afterEach(async () => {
		if (projectRoot) await rm(projectRoot, { recursive: true, force: true });
	});

	it("renames a file and keeps its content", async () => {
		const from = join(projectRoot, "draft.ts");
		const to = join(projectRoot, "final.ts");
		await writeFile(from, "export const a = 1;", "utf8");

		await renameFilesystemPath(from, to);

		await expect(readFile(to, "utf8")).resolves.toBe("export const a = 1;");
		await expect(stat(from)).rejects.toMatchObject({ code: "ENOENT" });
	});

	it("refuses to overwrite an existing file instead of silently replacing it", async () => {
		const from = join(projectRoot, "a.ts");
		const to = join(projectRoot, "b.ts");
		await writeFile(from, "a", "utf8");
		await writeFile(to, "b", "utf8");

		await expect(renameFilesystemPath(from, to)).rejects.toThrow(FILE_EXPLORER_ENTRY_EXISTS_ERROR);

		// 两者都不能被动过：源文件还在，目标内容还是自己的。
		await expect(readFile(from, "utf8")).resolves.toBe("a");
		await expect(readFile(to, "utf8")).resolves.toBe("b");
	});

	it("allows a case-only rename on a case-insensitive filesystem", async () => {
		const from = join(projectRoot, "readme.md");
		const to = join(projectRoot, "README.md");
		await writeFile(from, "content", "utf8");

		// 大小写不敏感的文件系统上两者是同一个 inode，属于改名而不是覆盖；
		// 大小写敏感的文件系统上目标不存在，正常改名。两种情况都应成功。
		await renameFilesystemPath(from, to);

		await expect(readFile(to, "utf8")).resolves.toBe("content");
	});

	it("is a no-op when the paths are identical", async () => {
		const file = join(projectRoot, "same.ts");
		await writeFile(file, "keep", "utf8");

		await renameFilesystemPath(file, file);

		await expect(readFile(file, "utf8")).resolves.toBe("keep");
	});
});

describe("listFilesystemFilesRecursive", () => {
	let projectRoot = "";

	beforeEach(async () => {
		projectRoot = await mkdtemp(join(tmpdir(), "astravia-list-recursive-"));
		allowProjectRoot(projectRoot);
	});

	afterEach(async () => {
		if (projectRoot) await rm(projectRoot, { recursive: true, force: true });
	});

	async function touch(relPath: string): Promise<void> {
		await mkdir(join(projectRoot, relPath, ".."), { recursive: true });
		await writeFile(join(projectRoot, relPath), "");
	}

	it("lists directories only when asked, without dropping files or walking ignored trees", async () => {
		await touch("README.md");
		await touch("src/deep/a.ts");
		await touch("node_modules/pkg/index.js");
		await mkdir(join(projectRoot, "empty"), { recursive: true });

		const withDirs = await listFilesystemFilesRecursive(projectRoot, { includeDirectories: true });
		const labeled = withDirs
			.map((file) => `${file.relPath.split("\\").join("/")}${file.isDirectory === true ? "/" : ""}`)
			.sort();
		expect(labeled).toEqual(["README.md", "empty/", "src/", "src/deep/", "src/deep/a.ts"]);
	});

	it("keeps only the named files and skips default and extra ignored directories", async () => {
		for (const file of [
			"package.json",
			"src/index.ts",
			"apps/web/package.json",
			"tools/Makefile",
			"node_modules/pkg/package.json",
			"vendor/lib/package.json",
		]) {
			await touch(file);
		}

		const files = await listFilesystemFilesRecursive(projectRoot, {
			names: ["package.json", "Makefile"],
			ignoredDirectories: ["vendor"],
		});

		expect(files.map((file) => file.relPath.split("\\").join("/")).sort()).toEqual([
			"apps/web/package.json",
			"package.json",
			"tools/Makefile",
		]);
	});

	it("still lists every file when no filter is given", async () => {
		await touch("a.txt");
		await touch("src/b.ts");
		const files = await listFilesystemFilesRecursive(projectRoot);
		expect(files.map((file) => file.name).sort()).toEqual(["a.txt", "b.ts"]);
	});
});

describe("createFilesystemEntry", () => {
	let projectRoot = "";

	beforeEach(async () => {
		projectRoot = await mkdtemp(join(tmpdir(), "astravia-create-entry-"));
		allowProjectRoot(projectRoot);
	});

	afterEach(async () => {
		if (projectRoot) await rm(projectRoot, { recursive: true, force: true });
	});

	it("creates an empty file and returns its metadata", async () => {
		const entry = await createFilesystemEntry(projectRoot, "notes.md", "file");

		expect(entry).toMatchObject({ name: "notes.md", isDirectory: false, size: 0 });
		expect((await stat(entry.path)).isFile()).toBe(true);
	});

	it("creates a directory", async () => {
		const entry = await createFilesystemEntry(projectRoot, "docs", "directory");

		expect(entry).toMatchObject({ name: "docs", isDirectory: true });
		expect((await stat(entry.path)).isDirectory()).toBe(true);
	});

	it("never overwrites an existing file", async () => {
		const filePath = join(projectRoot, "keep.txt");
		await writeFile(filePath, "keep this", "utf8");

		await expect(createFilesystemEntry(projectRoot, "keep.txt", "file")).rejects.toThrow(
			FILE_EXPLORER_ENTRY_EXISTS_ERROR,
		);
		expect(await readFile(filePath, "utf8")).toBe("keep this");
	});

	it("rejects names that escape the parent directory", async () => {
		await expect(createFilesystemEntry(projectRoot, "../outside.txt", "file")).rejects.toThrow(
			"FILE_EXPLORER_INVALID_ENTRY_NAME:path-separator",
		);
	});
});

describe("binary media files", () => {
	let projectRoot = "";

	beforeEach(async () => {
		projectRoot = await mkdtemp(join(tmpdir(), "astravia-binary-media-"));
		allowProjectRoot(projectRoot);
	});

	afterEach(async () => {
		if (projectRoot) await rm(projectRoot, { recursive: true, force: true });
	});

	it.each([
		["generated.mp4", "video/mp4"],
		["generated.webm", "video/webm"],
	] as const)("reports the playable MIME type for %s", async (name, mimeType) => {
		const filePath = join(projectRoot, name);
		await writeFile(filePath, Buffer.from("generated-video"));

		await expect(readFilesystemBinaryFile(filePath)).resolves.toMatchObject({ mimeType });
	});
});

describe("editable text files", () => {
	let projectRoot = "";

	beforeEach(async () => {
		projectRoot = await mkdtemp(join(tmpdir(), "astravia-editable-text-"));
		allowProjectRoot(projectRoot);
	});

	afterEach(async () => {
		if (projectRoot) await rm(projectRoot, { recursive: true, force: true });
	});

	it("preserves BOM and CRLF while saving", async () => {
		const filePath = join(projectRoot, "notes.txt");
		await writeFile(filePath, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("one\r\ntwo\r\n")]));

		const snapshot = await readEditableTextFile(filePath);
		expect(snapshot).toMatchObject({
			content: "one\r\ntwo\r\n",
			encoding: "utf8-bom",
			lineEnding: "crlf",
		});

		const result = await saveEditableTextFile(filePath, "one\r\ntwo updated\r\n", {
			expectedRevision: snapshot.revision,
			encoding: snapshot.encoding,
		});

		expect(result.status).toBe("saved");
		const written = await readFile(filePath);
		expect(written.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
		expect(written.subarray(3).toString("utf8")).toBe("one\r\ntwo updated\r\n");
	});

	it("saves a UTF-16 file back as UTF-16 instead of silently converting it to UTF-8", async () => {
		const filePath = join(projectRoot, "dev.log");
		await writeFile(filePath, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("start\r\n", "utf16le")]));

		const snapshot = await readEditableTextFile(filePath);
		expect(snapshot).toMatchObject({ content: "start\r\n", encoding: "utf16le" });

		const result = await saveEditableTextFile(filePath, "start\r\ndone\r\n", {
			expectedRevision: snapshot.revision,
			encoding: snapshot.encoding,
		});

		expect(result.status).toBe("saved");
		const written = await readFile(filePath);
		expect(written.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xfe]));
		expect(written.subarray(2).toString("utf16le")).toBe("start\r\ndone\r\n");
	});

	it("does not overwrite a file changed after it was read", async () => {
		const filePath = join(projectRoot, "notes.txt");
		await writeFile(filePath, "original", "utf8");
		const snapshot = await readEditableTextFile(filePath);
		await writeFile(filePath, "external change", "utf8");

		const result = await saveEditableTextFile(filePath, "editor change", {
			expectedRevision: snapshot.revision,
		});

		expect(result.status).toBe("conflict");
		expect(await readFile(filePath, "utf8")).toBe("external change");
	});

	it("allows an explicit force save after a conflict", async () => {
		const filePath = join(projectRoot, "notes.txt");
		await writeFile(filePath, "original", "utf8");
		const snapshot = await readEditableTextFile(filePath);
		await writeFile(filePath, "external change", "utf8");

		const result = await saveEditableTextFile(filePath, "editor change", {
			expectedRevision: snapshot.revision,
			force: true,
		});

		expect(result.status).toBe("saved");
		expect(await readFile(filePath, "utf8")).toBe("editor change");
	});

	it("rejects encodings it cannot represent instead of decoding them into mojibake", async () => {
		const filePath = join(projectRoot, "binary.txt");
		// UTF-32LE 的 BOM 以 UTF-16LE 开头，必须识别为不支持，而不是半截当 UTF-16 解。
		await writeFile(filePath, Buffer.from([0xff, 0xfe, 0x00, 0x00, 0x41, 0x00, 0x00, 0x00]));

		await expect(readEditableTextFile(filePath)).rejects.toThrow(FS_EDITABLE_TEXT_ERROR.UNSUPPORTED_ENCODING);
	});
});

describe("text preview fallback", () => {
	let projectRoot = "";

	beforeEach(async () => {
		projectRoot = await mkdtemp(join(tmpdir(), "astravia-text-preview-"));
		allowProjectRoot(projectRoot);
	});

	afterEach(async () => {
		if (projectRoot) await rm(projectRoot, { recursive: true, force: true });
	});

	it("returns UTF-8 text without relying on the file extension", async () => {
		const filePath = join(projectRoot, "notes.unknown-format");
		await writeFile(filePath, "first line\n第二行\n", "utf8");

		await expect(readTextPreviewFile(filePath)).resolves.toEqual({
			status: "text",
			content: "first line\n第二行\n",
			size: Buffer.byteLength("first line\n第二行\n"),
		});
	});

	it("strips an UTF-8 BOM from fallback preview content", async () => {
		const filePath = join(projectRoot, "bom.custom");
		await writeFile(filePath, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("content")]));

		await expect(readTextPreviewFile(filePath)).resolves.toMatchObject({
			status: "text",
			content: "content",
		});
	});

	it("classifies invalid UTF-8 as binary instead of returning replacement characters", async () => {
		const filePath = join(projectRoot, "payload.custom");
		// 注意不能拿 [0xff, 0xfe, 0x00, 0x61] 当样本：那是合法的 UTF-16LE（“愀”），
		// 现在会被当成文本正确解码。要测的是「既不是 UTF-8、也没有可识别 BOM」的字节。
		await writeFile(filePath, Buffer.from([0x41, 0xff, 0xfe, 0x00, 0x61]));

		await expect(readTextPreviewFile(filePath)).resolves.toEqual({
			status: "binary",
			size: 5,
		});
	});

	it("reads a UTF-16LE log written by Windows PowerShell as text", async () => {
		const filePath = join(projectRoot, "desktop-dev.log");
		const text = "bun.exe : 启动失败\r\n  at main.ts:1:1\r\n";
		await writeFile(filePath, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]));

		await expect(readTextPreviewFile(filePath)).resolves.toEqual({
			status: "text",
			content: text,
			size: 2 + Buffer.byteLength(text, "utf16le"),
		});
	});

	it("classifies control-character-heavy UTF-8 as binary", async () => {
		const filePath = join(projectRoot, "payload.custom");
		await writeFile(filePath, Buffer.from([0x01, 0x02, 0x03, 0x04, 0x41]));

		await expect(readTextPreviewFile(filePath)).resolves.toEqual({
			status: "binary",
			size: 5,
		});
	});

	it("classifies an obviously binary file before applying the text preview size limit", async () => {
		const filePath = join(projectRoot, "large.custom");
		const binarySize = 10 * 1024 * 1024 + 1;
		await writeFile(filePath, Buffer.alloc(binarySize));

		await expect(readTextPreviewFile(filePath)).resolves.toEqual({
			status: "binary",
			size: binarySize,
		});
	});
});
