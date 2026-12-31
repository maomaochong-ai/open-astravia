import { execFileSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { gunzipSync } from "node:zlib";
import { getAstraviaHomePath } from "@astravia/action-rpc";
import AdmZip from "adm-zip";
import type { AbilityInstallOrigin } from "../../preload/api-types/abilities.js";
import { recordAbilityInstall } from "../abilities/ability-ledger.js";
import { mainT } from "../i18n/index.js";
import { parseFrontmatter, rewriteFrontmatterDescription } from "./skill-frontmatter.js";
import { getSkillBaseDir, readSkillsManifest, recordSkillResourceEvent, writeSkillsManifest } from "./skill-service.js";

const tmpBaseDir = join(getAstraviaHomePath(), "tmp");

const MAX_ARCHIVE_ENTRIES = 10_000;
const MAX_SINGLE_ENTRY_BYTES = 16 * 1024 * 1024;
const MAX_UNCOMPRESSED_BYTES = 64 * 1024 * 1024;
const MAX_COMPRESSION_RATIO = 200;
const MIN_RATIO_CHECK_BYTES = 1024 * 1024;
/** tar 的 512 字节块头会额外增加少量体积；解压后的 tar 流允许这点余量，文件总大小仍受上面上限约束。 */
const MAX_TAR_STREAM_BYTES = MAX_UNCOMPRESSED_BYTES + 8 * 1024 * 1024;
const TAR_TIMEOUT_MS = 30_000;

function archiveTooLargeError(): Error {
	return new Error(mainT("skillImport.archiveTooLarge"));
}

function unsafeArchiveError(): Error {
	return new Error(mainT("skillImport.unsafeArchive"));
}

function isWithinOrEqual(root: string, candidate: string): boolean {
	const rel = relative(resolve(root), resolve(candidate));
	return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function isWithin(root: string, candidate: string): boolean {
	return isWithinOrEqual(root, candidate) && resolve(root) !== resolve(candidate);
}

/** 压缩包里的相对路径：拒绝绝对路径、盘符、`..`、`.` 段与反斜杠/空字节。 */
function isSafeEntryName(rawName: string): boolean {
	if (!rawName || rawName.includes("\0") || rawName.includes("\\")) return false;
	if (rawName.startsWith("/") || /^[A-Za-z]:/u.test(rawName)) return false;
	const segments = rawName.split("/");
	return segments.every((segment, index) => {
		if (segment === ".." || segment === ".") return false;
		// 目录条目以 `/` 结尾时允许最后一个空段。
		return segment !== "" || index === segments.length - 1;
	});
}

function isSymlinkEntry(entry: AdmZip.IZipEntry): boolean {
	return ((entry.attr >>> 16) & 0o170000) === 0o120000;
}

/** 解压后的真实目录树复核：拒绝符号链接/特殊文件，并校验条目数与实际字节数。 */
function inspectExtractedTree(root: string): void {
	let entries = 0;
	let total = 0;
	const walk = (dir: string): void => {
		for (const name of readdirSync(dir)) {
			const full = join(dir, name);
			const stats = lstatSync(full);
			if (stats.isSymbolicLink()) throw unsafeArchiveError();
			if (stats.isDirectory()) {
				walk(full);
				continue;
			}
			if (!stats.isFile()) throw unsafeArchiveError();
			entries += 1;
			if (entries > MAX_ARCHIVE_ENTRIES || stats.size > MAX_SINGLE_ENTRY_BYTES) throw archiveTooLargeError();
			total += stats.size;
			if (total > MAX_UNCOMPRESSED_BYTES) throw archiveTooLargeError();
		}
	};
	walk(root);
}

function extractZipSafely(buffer: Buffer, extractDir: string): void {
	const zip = new AdmZip(buffer);
	const entries = zip.getEntries();
	if (entries.length > MAX_ARCHIVE_ENTRIES) throw archiveTooLargeError();
	const root = resolve(extractDir);
	let declaredTotal = 0;
	const files: Array<{ readonly entry: AdmZip.IZipEntry; readonly target: string }> = [];
	for (const entry of entries) {
		if ((entry.header.flags & 1) !== 0) throw unsafeArchiveError();
		if (isSymlinkEntry(entry)) throw unsafeArchiveError();
		if (!isSafeEntryName(entry.entryName)) throw unsafeArchiveError();
		const target = resolve(root, entry.entryName);
		if (!isWithin(root, target)) throw unsafeArchiveError();
		if (entry.isDirectory) continue;
		const declared = entry.header.size;
		const compressed = entry.header.compressedSize;
		if (!Number.isSafeInteger(declared) || declared < 0 || declared > MAX_SINGLE_ENTRY_BYTES) {
			throw archiveTooLargeError();
		}
		declaredTotal += declared;
		if (declaredTotal > MAX_UNCOMPRESSED_BYTES) throw archiveTooLargeError();
		if (declared >= MIN_RATIO_CHECK_BYTES && compressed > 0 && declared / compressed > MAX_COMPRESSION_RATIO) {
			throw archiveTooLargeError();
		}
		files.push({ entry, target });
	}
	let actualTotal = 0;
	for (const { entry, target } of files) {
		const data = entry.getData();
		if (data.byteLength > MAX_SINGLE_ENTRY_BYTES || data.byteLength > entry.header.size) {
			throw archiveTooLargeError();
		}
		actualTotal += data.byteLength;
		if (actualTotal > MAX_UNCOMPRESSED_BYTES) throw archiveTooLargeError();
		mkdirSync(dirname(target), { recursive: true });
		writeFileSync(target, data);
	}
}

function readTarString(header: Buffer, offset: number, length: number): string {
	const slice = header.subarray(offset, offset + length);
	const end = slice.indexOf(0);
	return slice.subarray(0, end === -1 ? slice.length : end).toString("utf8");
}

function parseTarSize(field: string): number {
	const trimmed = field.trim();
	if (!/^[0-7]+$/u.test(trimmed)) return Number.NaN;
	return Number.parseInt(trimmed, 8);
}

function paxPathFrom(data: Buffer): string | undefined {
	let offset = 0;
	let path: string | undefined;
	while (offset < data.length) {
		const space = data.indexOf(0x20, offset);
		if (space === -1) break;
		const length = Number.parseInt(data.subarray(offset, space).toString("ascii"), 10);
		if (!Number.isSafeInteger(length) || length <= 0) break;
		const record = data.subarray(space + 1, offset + length - 1).toString("utf8");
		const equals = record.indexOf("=");
		if (equals !== -1) {
			const key = record.slice(0, equals);
			const value = record.slice(equals + 1);
			if (key === "linkpath") throw unsafeArchiveError();
			if (key === "path") path = value;
		}
		offset += length;
	}
	return path;
}

/** 解压前解析 tar 头：拒绝符号链接/硬链接/特殊文件、越界路径，并校验条目数与未压缩字节上限。 */
function validateTarBuffer(tar: Buffer, compressedLength: number): void {
	let offset = 0;
	let entries = 0;
	let total = 0;
	let pendingName: string | undefined;
	while (offset + 512 <= tar.length) {
		const header = tar.subarray(offset, offset + 512);
		if (header.every((byte) => byte === 0)) break;
		entries += 1;
		if (entries > MAX_ARCHIVE_ENTRIES) throw archiveTooLargeError();
		const size = parseTarSize(readTarString(header, 124, 12));
		if (!Number.isSafeInteger(size) || size < 0) throw unsafeArchiveError();
		const dataOffset = offset + 512;
		const paddedSize = Math.ceil(size / 512) * 512;
		if (dataOffset + paddedSize > tar.length) throw unsafeArchiveError();
		const type = String.fromCharCode(header[156] ?? 0);
		if (type === "1" || type === "2" || type === "K") throw unsafeArchiveError();
		if (type === "L") {
			pendingName = tar
				.subarray(dataOffset, dataOffset + size)
				.toString("utf8")
				.replace(/\0+$/u, "");
			offset = dataOffset + paddedSize;
			continue;
		}
		if (type === "x") {
			const paxPath = paxPathFrom(tar.subarray(dataOffset, dataOffset + size));
			if (paxPath !== undefined) pendingName = paxPath;
			offset = dataOffset + paddedSize;
			continue;
		}
		if (type === "g") {
			offset = dataOffset + paddedSize;
			continue;
		}
		if (type !== "\0" && type !== "0" && type !== "5") throw unsafeArchiveError();
		const headerName = readTarString(header, 0, 100);
		const prefix = readTarString(header, 345, 155);
		const name = pendingName ?? (prefix ? `${prefix}/${headerName}` : headerName);
		pendingName = undefined;
		if (!isSafeEntryName(name)) throw unsafeArchiveError();
		if (type === "5") {
			if (size !== 0) throw unsafeArchiveError();
		} else {
			if (size > MAX_SINGLE_ENTRY_BYTES) throw archiveTooLargeError();
			total += size;
			if (total > MAX_UNCOMPRESSED_BYTES) throw archiveTooLargeError();
		}
		offset = dataOffset + paddedSize;
	}
	if (entries === 0) throw unsafeArchiveError();
	if (total >= MIN_RATIO_CHECK_BYTES && compressedLength > 0 && total / compressedLength > MAX_COMPRESSION_RATIO) {
		throw archiveTooLargeError();
	}
}

function findShallowestSkillMd(rootDir: string): string | null {
	const holder: { best: { path: string; depth: number } | null } = { best: null };
	const walk = (dir: string, depth: number): void => {
		let entries: string[];
		try {
			entries = readdirSync(dir);
		} catch {
			return;
		}
		for (const entry of entries) {
			const full = join(dir, entry);
			let st: ReturnType<typeof lstatSync>;
			try {
				st = lstatSync(full);
			} catch {
				continue;
			}
			// 不解引用符号链接：链接可能指向解压目录之外。
			if (st.isSymbolicLink()) continue;
			if (st.isFile() && entry === "SKILL.md") {
				if (!holder.best || depth < holder.best.depth) holder.best = { path: full, depth };
			} else if (st.isDirectory()) {
				walk(full, depth + 1);
			}
		}
	};
	walk(rootDir, 0);
	return holder.best?.path ?? null;
}

export interface SkillImportOptions {
	/** 覆盖已有的同名技能，保留启用状态与首次安装时间；缺省时遇到同名直接拒绝。 */
	replace?: boolean;
	origin?: AbilityInstallOrigin;
}

/** 从 zip 或 tar.gz 导入一个技能。 */
export async function importSkillArchive(
	buffer: Buffer,
	{ replace = false, origin }: SkillImportOptions = {},
): Promise<{ name: string; version: string }> {
	await mkdir(tmpBaseDir, { recursive: true });
	const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
	const extractDir = join(tmpBaseDir, `_import_${stamp}`);
	await mkdir(extractDir, { recursive: true });

	try {
		const isZip = buffer[0] === 0x50 && buffer[1] === 0x4b;
		const isGzip = buffer[0] === 0x1f && buffer[1] === 0x8b;

		if (isZip) {
			extractZipSafely(buffer, extractDir);
		} else if (isGzip) {
			let tar: Buffer;
			try {
				tar = gunzipSync(buffer, { maxOutputLength: MAX_TAR_STREAM_BYTES });
			} catch {
				throw archiveTooLargeError();
			}
			validateTarBuffer(tar, buffer.byteLength);
			const tmpFile = join(tmpBaseDir, `_import_${stamp}.tar.gz`);
			try {
				await writeFile(tmpFile, buffer);
				// 参数数组执行，不经过 shell；路径里有引号、空格或 $ 也不会被解释。
				execFileSync("tar", ["-xzf", tmpFile, "-C", extractDir], {
					timeout: TAR_TIMEOUT_MS,
					stdio: "ignore",
				});
			} finally {
				await rm(tmpFile, { force: true }).catch(() => {});
			}
		} else {
			throw new Error(mainT("skillImport.unsupportedFormat"));
		}
		// 落盘后统一复核实际文件：不允许符号链接或越界条目，实际总字节也必须在限制内。
		inspectExtractedTree(extractDir);

		const skillMdPath = findShallowestSkillMd(extractDir);
		if (!skillMdPath) throw new Error(mainT("skillImport.skillMdNotFound"));
		if (!isWithin(extractDir, skillMdPath)) throw unsafeArchiveError();
		const sourceDir = dirname(skillMdPath);
		if (!isWithinOrEqual(extractDir, sourceDir)) throw unsafeArchiveError();

		const fm = parseFrontmatter(readFileSync(skillMdPath, "utf-8"));
		if (!fm.name) throw new Error(mainT("skillImport.missingName"));
		if (!fm.description) throw new Error(mainT("skillImport.missingDescription"));
		if (!/^[a-z0-9-]{1,64}$/.test(fm.name)) {
			throw new Error(mainT("skillImport.invalidName"));
		}

		const version = fm.version || "0.0.0";
		const skillsBaseDir = getSkillBaseDir();
		const targetDir = join(skillsBaseDir, fm.name);
		const manifest = readSkillsManifest();
		const previous = manifest[fm.name];
		if (!replace && (previous || existsSync(targetDir))) {
			throw new Error(mainT("skillImport.alreadyExists", { name: fm.name }));
		}

		await mkdir(skillsBaseDir, { recursive: true });
		if (replace) await rm(targetDir, { recursive: true, force: true });
		cpSync(sourceDir, targetDir, { recursive: true });

		// 规范化落盘后的 SKILL.md：将 description 重写为 double-quoted，避免内含 `:` 等字符
		// 触发 agent 端 YAML 解析失败导致技能加载不出来。
		try {
			const targetSkillMd = join(targetDir, "SKILL.md");
			const original = readFileSync(targetSkillMd, "utf-8");
			const normalized = rewriteFrontmatterDescription(original, fm.description);
			if (normalized !== original) {
				writeFileSync(targetSkillMd, normalized, "utf-8");
			}
		} catch {
			// 规范化失败不阻塞导入，保留原始文件
		}

		manifest[fm.name] = {
			name: fm.name,
			version,
			installedAt: previous?.installedAt ?? new Date().toISOString(),
			source: "custom",
			enabled: previous?.enabled ?? true,
			type: "skill",
			alias: fm.alias,
			description: fm.description,
		};
		writeSkillsManifest(manifest);
		recordAbilityInstall("skill", fm.name, version, origin ? { origin } : undefined);
		recordSkillResourceEvent({
			name: fm.name,
			type: "skill",
			source: "custom",
			operation: previous ? "updated" : "imported",
		});

		return { name: fm.name, version };
	} finally {
		await rm(extractDir, { recursive: true, force: true }).catch(() => {});
	}
}
