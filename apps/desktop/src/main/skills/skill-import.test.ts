import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import AdmZip from "adm-zip";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const testHome = vi.hoisted(() => ({ path: "" }));
const recorded = vi.hoisted(() => ({ installs: [] as unknown[], manifest: {} as Record<string, unknown> }));

vi.mock("@astravia/action-rpc", () => ({ getAstraviaHomePath: () => testHome.path }));
vi.mock("../i18n/index.js", () => ({
	mainT: (key: string, options?: Record<string, unknown>) => (options ? `${key}:${JSON.stringify(options)}` : key),
}));
vi.mock("../abilities/ability-ledger.js", () => ({
	recordAbilityInstall: (...args: unknown[]) => recorded.installs.push(args),
}));
vi.mock("./skill-service.js", () => ({
	getSkillBaseDir: () => join(testHome.path, "skills"),
	readSkillsManifest: () => recorded.manifest,
	writeSkillsManifest: (manifest: Record<string, unknown>) => {
		recorded.manifest = manifest;
	},
	recordSkillResourceEvent: vi.fn(),
}));

const { importSkillArchive } = await import("./skill-import.js");

const SKILL_MD = "---\nname: demo-skill\ndescription: Demo skill\nversion: 1.2.0\n---\n\n# Demo\n";

function patchExternalAttr(buffer: Buffer, fileName: string, attr: number): Buffer {
	const out = Buffer.from(buffer);
	const target = Buffer.from(fileName, "utf8");
	const centralSig = Buffer.from([0x50, 0x4b, 0x01, 0x02]);
	let offset = 0;
	for (;;) {
		offset = out.indexOf(centralSig, offset);
		if (offset === -1) break;
		if (offset + 46 > out.length) break;
		const nameLength = out.readUInt16LE(offset + 28);
		const extraLength = out.readUInt16LE(offset + 30);
		const commentLength = out.readUInt16LE(offset + 32);
		if (out.subarray(offset + 46, offset + 46 + nameLength).equals(target)) {
			out.writeUInt32LE(attr >>> 0, offset + 38);
		}
		offset += 46 + nameLength + extraLength + commentLength;
	}
	return out;
}

function zipOf(entries: Array<{ name: string; data: Buffer; attr?: number }>): Buffer {
	const zip = new AdmZip();
	for (const entry of entries) {
		// addFile 会清洗路径，这里写回原始条目名以便构造恶意压缩包。
		const added = zip.addFile(entry.name, entry.data);
		added.entryName = entry.name;
	}
	let buffer: Buffer = zip.toBuffer();
	for (const entry of entries) {
		if (entry.attr !== undefined) buffer = patchExternalAttr(buffer, entry.name, entry.attr);
	}
	return buffer;
}

function patchUncompressedSize(buffer: Buffer, fileName: string, size: number): Buffer {
	const out = Buffer.from(buffer);
	const target = Buffer.from(fileName, "utf8");
	const localSig = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
	const centralSig = Buffer.from([0x50, 0x4b, 0x01, 0x02]);
	let offset = 0;
	for (;;) {
		offset = out.indexOf(localSig, offset);
		if (offset === -1) break;
		if (offset + 30 > out.length) break;
		const nameLength = out.readUInt16LE(offset + 26);
		const extraLength = out.readUInt16LE(offset + 28);
		if (out.subarray(offset + 30, offset + 30 + nameLength).equals(target)) {
			out.writeUInt32LE(size, offset + 22);
		}
		const compressed = out.readUInt32LE(offset + 18);
		offset += 30 + nameLength + extraLength + compressed;
	}
	offset = 0;
	for (;;) {
		offset = out.indexOf(centralSig, offset);
		if (offset === -1) break;
		if (offset + 46 > out.length) break;
		const nameLength = out.readUInt16LE(offset + 28);
		const extraLength = out.readUInt16LE(offset + 30);
		const commentLength = out.readUInt16LE(offset + 32);
		if (out.subarray(offset + 46, offset + 46 + nameLength).equals(target)) {
			out.writeUInt32LE(size, offset + 24);
		}
		offset += 46 + nameLength + extraLength + commentLength;
	}
	return out;
}

/** 构造一个最小 ustar 条目，避免测试依赖系统 tar 创建压缩包。 */
function tarHeader(name: string, size: number, type: string): Buffer {
	const header = Buffer.alloc(512);
	header.write(name, 0, Math.min(100, Buffer.byteLength(name)), "utf8");
	header.write("0000644\0", 100, 8, "ascii");
	header.write("0000000\0", 108, 8, "ascii");
	header.write("0000000\0", 116, 8, "ascii");
	header.write(`${size.toString(8).padStart(11, "0")}\0`, 124, 12, "ascii");
	header.write("00000000000\0", 136, 12, "ascii");
	header.write("        ", 148, 8, "ascii");
	header.write(type, 156, 1, "ascii");
	header.write("ustar\0", 257, 6, "ascii");
	header.write("00", 263, 2, "ascii");
	let sum = 0;
	for (const byte of header) sum += byte;
	header.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, 8, "ascii");
	return header;
}

function createTarGz(entries: Array<{ name: string; data: Buffer; type?: string }>): Buffer {
	const blocks: Buffer[] = [];
	for (const entry of entries) {
		blocks.push(tarHeader(entry.name, entry.data.byteLength, entry.type ?? "0"));
		if (entry.data.byteLength > 0) {
			blocks.push(entry.data);
			const padding = (512 - (entry.data.byteLength % 512)) % 512;
			if (padding > 0) blocks.push(Buffer.alloc(padding));
		}
	}
	blocks.push(Buffer.alloc(1024));
	return gzipSync(Buffer.concat(blocks));
}

let root = "";
let skillsDir = "";

beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), "astravia-skill-import-"));
	// 路径里刻意包含空格、单双引号；旧实现的 shell 拼接会在这里出错或被注入。
	testHome.path = join(root, "home with space 'quote' $target");
	skillsDir = join(testHome.path, "skills");
	recorded.installs = [];
	recorded.manifest = {};
});

afterEach(async () => {
	await rm(root, { recursive: true, force: true });
});

describe("importSkillArchive", () => {
	it("imports a zip skill from a home path containing quotes and spaces", async () => {
		const buffer = zipOf([
			{ name: "demo-skill/SKILL.md", data: Buffer.from(SKILL_MD) },
			{ name: "demo-skill/scripts/run.sh", data: Buffer.from("echo hi") },
		]);
		await expect(importSkillArchive(buffer)).resolves.toEqual({ name: "demo-skill", version: "1.2.0" });
		expect(await readFile(join(skillsDir, "demo-skill", "SKILL.md"), "utf8")).toContain("name: demo-skill");
		expect(await readFile(join(skillsDir, "demo-skill", "scripts", "run.sh"), "utf8")).toBe("echo hi");
	});

	it("imports a tar.gz skill from a home path containing quotes and spaces", async () => {
		const buffer = createTarGz([
			{ name: "demo-skill/SKILL.md", data: Buffer.from(SKILL_MD) },
			{ name: "demo-skill/assets/note.txt", data: Buffer.from("hello") },
		]);
		await expect(importSkillArchive(buffer)).resolves.toEqual({ name: "demo-skill", version: "1.2.0" });
		expect(await readFile(join(skillsDir, "demo-skill", "assets", "note.txt"), "utf8")).toBe("hello");
	});

	it("rejects a zip entry whose header declares an oversized file before extracting", async () => {
		const buffer = zipOf([{ name: "demo-skill/SKILL.md", data: Buffer.from(SKILL_MD) }]);
		const bomb = patchUncompressedSize(buffer, "demo-skill/SKILL.md", 32 * 1024 * 1024);
		await expect(importSkillArchive(bomb)).rejects.toThrow("skillImport.archiveTooLarge");
		expect(existsSync(skillsDir)).toBe(false);
	});

	it("rejects a highly compressed zip bomb", async () => {
		const buffer = zipOf([{ name: "demo-skill/SKILL.md", data: Buffer.alloc(2 * 1024 * 1024, 0) }]);
		await expect(importSkillArchive(buffer)).rejects.toThrow("skillImport.archiveTooLarge");
	});

	it("rejects a gzip bomb before running tar", async () => {
		const bomb = gzipSync(Buffer.alloc(80 * 1024 * 1024, 0));
		await expect(importSkillArchive(bomb)).rejects.toThrow("skillImport.archiveTooLarge");
	});

	it.each([
		["parent traversal", "../escape/SKILL.md"],
		["absolute path", "/abs/SKILL.md"],
		["Windows drive path", "C:/abs/SKILL.md"],
		["backslash path", "..\\escape\\SKILL.md"],
	])("rejects a zip with %s", async (_label, entryName) => {
		const buffer = zipOf([{ name: entryName, data: Buffer.from(SKILL_MD) }]);
		await expect(importSkillArchive(buffer)).rejects.toThrow("skillImport.unsafeArchive");
	});

	it("rejects a zip with a symlink entry", async () => {
		const buffer = zipOf([
			{ name: "demo-skill/SKILL.md", data: Buffer.from(SKILL_MD) },
			{ name: "demo-skill/link", data: Buffer.from("/etc/passwd"), attr: (0o120000 << 16) >>> 0 },
		]);
		await expect(importSkillArchive(buffer)).rejects.toThrow("skillImport.unsafeArchive");
	});

	it.each([
		["parent traversal", "../escape/SKILL.md", "0"],
		["absolute path", "/abs/SKILL.md", "0"],
		["symlink", "demo-skill/link", "2"],
		["hardlink", "demo-skill/hard", "1"],
	])("rejects a tar.gz with %s", async (_label, entryName, type) => {
		const buffer = createTarGz([
			{ name: "demo-skill/SKILL.md", data: Buffer.from(SKILL_MD) },
			{ name: entryName, data: type === "0" ? Buffer.from(SKILL_MD) : Buffer.alloc(0), type },
		]);
		await expect(importSkillArchive(buffer)).rejects.toThrow("skillImport.unsafeArchive");
	});
});
