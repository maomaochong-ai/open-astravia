import { describe, expect, it } from "vitest";
import { decodeProbableText, decodeText, decodeTextPrefix, isProbablyTextContent } from "./text-content";

const utf16le = (text: string): Buffer => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]);

const utf16be = (text: string): Buffer => {
	const littleEndian = Buffer.from(text, "utf16le");
	littleEndian.swap16();
	return Buffer.concat([Buffer.from([0xfe, 0xff]), littleEndian]);
};

describe("decodeText", () => {
	it("decodes Unicode and reports a BOM", () => {
		const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("你好")]);

		expect(decodeText(bytes)).toEqual({ content: "你好", encoding: "utf8-bom" });
	});

	it("decodes UTF-16LE with a BOM, which is what Windows PowerShell redirection writes", () => {
		expect(decodeText(utf16le("hello 世界"))).toEqual({ content: "hello 世界", encoding: "utf16le" });
	});

	it("decodes UTF-16BE with a BOM", () => {
		expect(decodeText(utf16be("hello"))).toEqual({ content: "hello", encoding: "utf16be" });
	});

	it("rejects invalid UTF-8", () => {
		expect(decodeText(Buffer.from([0xff, 0x41]))).toBeNull();
	});

	// UTF-32 的 BOM 以 UTF-16LE/BE 的 BOM 开头：认不出来就会被解成夹着 NUL 的乱码。
	it("refuses UTF-32 instead of half-reading it as UTF-16", () => {
		expect(decodeText(Buffer.from([0xff, 0xfe, 0x00, 0x00, 0x41, 0x00, 0x00, 0x00]))).toBeNull();
	});

	it("allows a bounded prefix to end inside a valid multi-byte character", () => {
		const partialCharacter = Buffer.from("你").subarray(0, 2);

		expect(decodeTextPrefix(partialCharacter)).toEqual({ content: "", encoding: "utf8" });
		expect(decodeText(partialCharacter)).toBeNull();
	});

	it("allows a bounded UTF-16 prefix to end inside a code unit", () => {
		const partial = utf16le("你好").subarray(0, 5);

		expect(decodeTextPrefix(partial)).toEqual({ content: "你", encoding: "utf16le" });
	});
});

describe("isProbablyTextContent", () => {
	it("accepts source text, line endings and ANSI log escapes", () => {
		expect(isProbablyTextContent("const answer = 42;\r\n\u001b[31merror\u001b[0m")).toBe(true);
	});

	it("rejects NUL bytes and control-character-heavy content", () => {
		expect(isProbablyTextContent("header\0payload")).toBe(false);
		expect(isProbablyTextContent("\u0001\u0002\u0003value")).toBe(false);
	});

	it("allows an occasional control character without rejecting a long text file", () => {
		expect(isProbablyTextContent(`${"a".repeat(200)}\u0001`)).toBe(true);
	});
});

describe("decodeProbableText", () => {
	it("combines strict decoding with the content heuristic", () => {
		expect(decodeProbableText(Buffer.from("plain text"))?.content).toBe("plain text");
		expect(decodeProbableText(Buffer.from([0x00, 0x01]))).toBeNull();
	});

	it("treats a UTF-16 log written by PowerShell as text, not as binary", () => {
		const log = utf16le("bun.exe : 启动失败\r\n  at main.ts:1:1\r\n");

		expect(decodeProbableText(log)).toEqual({
			content: "bun.exe : 启动失败\r\n  at main.ts:1:1\r\n",
			encoding: "utf16le",
		});
	});
});
