import { createHash } from "node:crypto";
import { FS_EDITABLE_TEXT_ERROR, type FsTextEncoding } from "../../preload/fs-types.js";
import { decodeText } from "./text-content.js";

export const MAX_EDITABLE_TEXT_FILE_SIZE = 2 * 1024 * 1024;

const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const UTF16LE_BOM = Buffer.from([0xff, 0xfe]);
const UTF16BE_BOM = Buffer.from([0xfe, 0xff]);

/**
 * 编辑器保存时的乐观并发标记。
 *
 * 本地与远程必须用同一份实现：修订号是「保存前文件有没有被别人动过」的唯一依据，
 * 两边算法一旦不同，远程文件要么永远冲突、要么永远不冲突。
 */
export function getFileRevision(buffer: Buffer): string {
	return createHash("sha256").update(buffer).digest("hex");
}

export function decodeEditableText(buffer: Buffer): {
	content: string;
	encoding: FsTextEncoding;
	lineEnding: "lf" | "crlf";
} {
	const decoded = decodeText(buffer);
	if (!decoded) throw new Error(FS_EDITABLE_TEXT_ERROR.UNSUPPORTED_ENCODING);
	const { content, encoding } = decoded;
	return {
		content,
		encoding,
		lineEnding: content.includes("\r\n") ? "crlf" : "lf",
	};
}

function toUtf16BE(content: string): Buffer {
	const littleEndian = Buffer.from(content, "utf16le");
	littleEndian.swap16();
	return littleEndian;
}

/**
 * 按编辑器约定拼回要落盘的字节：编码原样保留。
 *
 * 打开的是什么编码就写回什么编码——把 UTF-16 的日志顺手存成 UTF-8，
 * 对调用它的 Windows 工具就是一次静默损坏。
 */
export function encodeEditableText(content: string, encoding: FsTextEncoding | undefined): Buffer {
	switch (encoding) {
		case "utf8-bom":
			return Buffer.concat([UTF8_BOM, Buffer.from(content, "utf8")]);
		case "utf16le":
			return Buffer.concat([UTF16LE_BOM, Buffer.from(content, "utf16le")]);
		case "utf16be":
			return Buffer.concat([UTF16BE_BOM, toUtf16BE(content)]);
		default:
			return Buffer.from(content, "utf8");
	}
}
