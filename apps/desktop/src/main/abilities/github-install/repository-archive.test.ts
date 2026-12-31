import { randomBytes } from "node:crypto";
import AdmZip from "adm-zip";
import { describe, expect, it } from "vitest";
import { GitHubInstallError } from "./github-client.js";
import { RepositoryArchive } from "./repository-archive.js";

const PLUGIN_MANIFEST = JSON.stringify({
	id: "demo-plugin",
	name: "Demo",
	version: "1.0.0",
	pluginApiVersion: "^2.0.0",
	entry: "dist/index.js",
	moduleFederation: { remoteName: "demo", expose: "./plugin" },
});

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

/** 篡改 zip 中指定条目的“未压缩大小”字段，模拟声明大小与实际内容不一致的恶意包。 */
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
		const name = out.subarray(offset + 30, offset + 30 + nameLength);
		if (name.equals(target)) out.writeUInt32LE(size, offset + 22);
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
		const name = out.subarray(offset + 46, offset + 46 + nameLength);
		if (name.equals(target)) out.writeUInt32LE(size, offset + 24);
		offset += 46 + nameLength + extraLength + commentLength;
	}
	return out;
}

describe("RepositoryArchive", () => {
	it("finds a valid plugin and skips traversal, absolute and symlink entries", () => {
		const archive = new RepositoryArchive(
			zipOf([
				{ name: "repo-main/good/plugin.json", data: Buffer.from(PLUGIN_MANIFEST) },
				{ name: "repo-main/good/dist/index.js", data: Buffer.from("export {}") },
				{ name: "repo-main/../escape/plugin.json", data: Buffer.from(PLUGIN_MANIFEST) },
				{ name: "repo-main//abs/plugin.json", data: Buffer.from(PLUGIN_MANIFEST) },
				{
					name: "repo-main/link/plugin.json",
					data: Buffer.from(PLUGIN_MANIFEST),
					attr: (0o120000 << 16) >>> 0,
				},
			]),
		);
		expect(archive.findPlugins().map((plugin) => plugin.directory)).toEqual(["good"]);
		expect(archive.findPlugins().map((plugin) => plugin.manifest.id)).toEqual(["demo-plugin"]);
	});

	it("rejects an archive whose header declares an oversized single entry", () => {
		const buffer = zipOf([{ name: "repo-main/plugin.json", data: Buffer.from(PLUGIN_MANIFEST) }]);
		const bomb = patchUncompressedSize(buffer, "repo-main/plugin.json", 64 * 1024 * 1024);
		expect(() => new RepositoryArchive(bomb)).toThrowError(GitHubInstallError);
	});

	it("rejects an archive whose declared entries together exceed the total limit", () => {
		const entries = Array.from({ length: 8 }, (_, index) => ({
			name: `repo-main/file-${index}.bin`,
			data: Buffer.from(`file-${index}`),
		}));
		let buffer = zipOf(entries);
		for (const entry of entries) {
			buffer = patchUncompressedSize(buffer, entry.name, 30 * 1024 * 1024);
		}
		expect(() => new RepositoryArchive(buffer)).toThrowError(GitHubInstallError);
	});

	it("rejects a highly compressed zip bomb by compression ratio before extracting it", () => {
		const buffer = zipOf([{ name: "repo-main/zeros.bin", data: Buffer.alloc(2 * 1024 * 1024, 0) }]);
		expect(() => new RepositoryArchive(buffer)).toThrowError(GitHubInstallError);
	});

	it("packs regular files and validates actual decompressed length", () => {
		const archive = new RepositoryArchive(
			zipOf([
				{ name: "repo-main/good/plugin.json", data: Buffer.from(PLUGIN_MANIFEST) },
				{ name: "repo-main/good/dist/index.js", data: Buffer.from("export {}") },
			]),
		);
		const plugin = archive.findPlugins()[0];
		if (!plugin) throw new Error("Missing plugin");
		const packed = new AdmZip(archive.pack(plugin.directory));
		expect(
			packed
				.getEntries()
				.map((entry) => entry.entryName)
				.sort(),
		).toEqual(["dist/index.js", "plugin.json"]);
	});

	it("ignores oversized metadata instead of decompressing it", () => {
		const hugeManifest = randomBytes(1024 * 1024 + 16);
		const archive = new RepositoryArchive(zipOf([{ name: "repo-main/huge/plugin.json", data: hugeManifest }]));
		expect(archive.findPlugins()).toEqual([]);
	});
});
