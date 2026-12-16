/** 编辑器/预览认识的文本编码。BOM 是唯一判据：不猜字符集，猜错会把二进制读成乱码文本。 */
export type TextEncoding = "utf8" | "utf8-bom" | "utf16le" | "utf16be";

export interface DecodedText {
	content: string;
	encoding: TextEncoding;
}

const UTF8_BOM = [0xef, 0xbb, 0xbf] as const;
const UTF16LE_BOM = [0xff, 0xfe] as const;
const UTF16BE_BOM = [0xfe, 0xff] as const;
const MAX_SUSPICIOUS_CONTROL_CHARACTER_RATIO = 0.01;

function startsWith(bytes: Uint8Array, bom: readonly number[]): boolean {
	if (bytes.length < bom.length) return false;
	for (let index = 0; index < bom.length; index += 1) {
		if (bytes[index] !== bom[index]) return false;
	}
	return true;
}

/**
 * UTF-32 的 BOM 是 UTF-16LE/BE 的 BOM 后面再跟两个 0 字节。
 * 它不在支持范围内，但必须先认出来，否则会被当成 UTF-16 解成夹着 NUL 的乱码。
 */
function isUtf32Bom(bytes: Uint8Array, littleEndian: boolean): boolean {
	if (bytes.length < 4) return false;
	return littleEndian ? bytes[2] === 0x00 && bytes[3] === 0x00 : bytes[2] === 0x00 && bytes[3] === 0x00;
}

const DECODER_LABEL: Record<TextEncoding, string> = {
	utf8: "utf-8",
	"utf8-bom": "utf-8",
	utf16le: "utf-16le",
	utf16be: "utf-16be",
};

/** 按 BOM 摘下编码头；没有 BOM 时按严格 UTF-8 处理。返回 null 表示这种编码不支持。 */
function splitByBom(bytes: Uint8Array): { encoding: TextEncoding; body: Uint8Array } | null {
	if (startsWith(bytes, UTF8_BOM)) {
		return { encoding: "utf8-bom", body: bytes.subarray(UTF8_BOM.length) };
	}
	if (startsWith(bytes, UTF16LE_BOM)) {
		if (isUtf32Bom(bytes, true)) return null;
		return { encoding: "utf16le", body: bytes.subarray(UTF16LE_BOM.length) };
	}
	if (startsWith(bytes, UTF16BE_BOM)) {
		if (isUtf32Bom(bytes, false)) return null;
		return { encoding: "utf16be", body: bytes.subarray(UTF16BE_BOM.length) };
	}
	return { encoding: "utf8", body: bytes };
}

/**
 * 严格解码整段文本。UTF-8 用 fatal 模式，坏字节直接失败而不是变成 U+FFFD；
 * UTF-16 没有等价开关，解析不出配对时由 isProbablyTextContent 兜住。
 */
export function decodeText(bytes: Uint8Array): DecodedText | null {
	const split = splitByBom(bytes);
	if (!split) return null;
	try {
		const content = new TextDecoder(DECODER_LABEL[split.encoding], { fatal: true }).decode(split.body);
		return { content, encoding: split.encoding };
	} catch {
		return null;
	}
}

/** 严格校验一段有界前缀，允许它在最后一个码点中间被切断。 */
export function decodeTextPrefix(bytes: Uint8Array): DecodedText | null {
	const split = splitByBom(bytes);
	if (!split) return null;
	// UTF-16 的前缀可能停在半个码单元上，先丢掉末字节再按流式解码。
	const body =
		split.encoding === "utf16le" || split.encoding === "utf16be"
			? split.body.subarray(0, split.body.length - (split.body.length % 2))
			: split.body;
	try {
		const content = new TextDecoder(DECODER_LABEL[split.encoding], { fatal: true }).decode(body, { stream: true });
		return { content, encoding: split.encoding };
	} catch {
		return null;
	}
}

/**
 * Reject valid text that still looks like binary data. Tabs, line endings,
 * form feeds and ANSI escape sequences are normal in source files and logs.
 */
export function isProbablyTextContent(content: string): boolean {
	if (!content) return true;
	let totalCharacters = 0;
	let suspiciousControlCharacters = 0;
	for (const character of content) {
		totalCharacters++;
		const codePoint = character.codePointAt(0) ?? 0;
		if (codePoint === 0) return false;
		const isAllowedControl =
			codePoint === 0x09 || codePoint === 0x0a || codePoint === 0x0c || codePoint === 0x0d || codePoint === 0x1b;
		if (!isAllowedControl && (codePoint < 0x20 || (codePoint >= 0x7f && codePoint <= 0x9f))) {
			suspiciousControlCharacters++;
		}
	}
	return suspiciousControlCharacters / totalCharacters <= MAX_SUSPICIOUS_CONTROL_CHARACTER_RATIO;
}

export function decodeProbableText(bytes: Uint8Array): DecodedText | null {
	const decoded = decodeText(bytes);
	return decoded && isProbablyTextContent(decoded.content) ? decoded : null;
}

export function decodeProbableTextPrefix(bytes: Uint8Array): DecodedText | null {
	const decoded = decodeTextPrefix(bytes);
	return decoded && isProbablyTextContent(decoded.content) ? decoded : null;
}
