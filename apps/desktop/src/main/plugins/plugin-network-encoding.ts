/** `<meta charset>` 按规范要写在文档开头 1024 字节内，多看一点以容忍靠后的写法。 */
const HTML_SNIFF_BYTES = 4096;

export function isSupportedEncoding(label: unknown): label is string {
	if (typeof label !== "string") return false;
	try {
		new TextDecoder(label);
		return true;
	} catch {
		return false;
	}
}

function byteOrderMark(bytes: Buffer): string | undefined {
	if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return "utf-8";
	if (bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be";
	if (bytes[0] === 0xff && bytes[1] === 0xfe) return "utf-16le";
	return undefined;
}

function detectEncoding(bytes: Buffer, contentType: string | null): string {
	const declared = contentType?.match(/charset\s*=\s*["']?([^\s;"']+)/i)?.[1];
	const meta = bytes
		.subarray(0, HTML_SNIFF_BYTES)
		.toString("latin1")
		.match(/<meta[^>]+charset\s*=\s*["']?([^\s;"'/>]+)/i)?.[1];
	return [byteOrderMark(bytes), declared, meta].find(isSupportedEncoding) ?? "utf-8";
}

/** 非法字节替换成 U+FFFD，不抛错：抓来的网页常有零星坏字节，截断也可能切在字符中间。 */
export function decodeNetworkText(bytes: Buffer, encoding: string, contentType: string | null): string {
	if (encoding === "utf-8") return bytes.toString("utf8");
	return new TextDecoder(encoding === "auto" ? detectEncoding(bytes, contentType) : encoding).decode(bytes);
}
