import { crc32, inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { encodeOpaqueBgraToPng } from "./png-encode.js";

interface DecodedPng {
	width: number;
	height: number;
	bitDepth: number;
	colorType: number;
	interlace: number;
	/** 每像素 3 字节，R G B 顺序。 */
	rgb: Uint8Array;
	chunkTypes: string[];
}

function paeth(a: number, b: number, c: number): number {
	const p = a + b - c;
	const pa = Math.abs(p - a);
	const pb = Math.abs(p - b);
	const pc = Math.abs(p - c);
	return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** 按 PNG 规范独立解码 8 位 RGB 图，五种行过滤都认，不假设编码器选了哪一种。 */
function decodeRgbPng(png: Uint8Array): DecodedPng {
	const bytes = Buffer.from(png);
	expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
	const chunkTypes: string[] = [];
	const idat: Buffer[] = [];
	let header: Buffer | undefined;
	let offset = 8;
	while (offset < bytes.length) {
		const length = bytes.readUInt32BE(offset);
		const type = bytes.toString("latin1", offset + 4, offset + 8);
		const data = bytes.subarray(offset + 8, offset + 8 + length);
		expect(bytes.readUInt32BE(offset + 8 + length), `${type} CRC`).toBe(
			crc32(bytes.subarray(offset + 4, offset + 8 + length)),
		);
		chunkTypes.push(type);
		if (type === "IHDR") header = data;
		if (type === "IDAT") idat.push(data);
		offset += 12 + length;
	}
	expect(offset).toBe(bytes.length);
	if (!header) throw new Error("missing IHDR");
	const width = header.readUInt32BE(0);
	const height = header.readUInt32BE(4);
	expect(header[10], "compression method").toBe(0);
	expect(header[11], "filter method").toBe(0);
	const raw = inflateSync(Buffer.concat(idat));
	const stride = width * 3;
	expect(raw.length).toBe((stride + 1) * height);
	const rgb = new Uint8Array(stride * height);
	for (let y = 0; y < height; y++) {
		const filter = raw[y * (stride + 1)];
		for (let i = 0; i < stride; i++) {
			const at = y * stride + i;
			const a = i >= 3 ? rgb[at - 3] : 0;
			const b = y > 0 ? rgb[at - stride] : 0;
			const c = i >= 3 && y > 0 ? rgb[at - stride - 3] : 0;
			const predictor = [0, a, b, (a + b) >> 1, paeth(a, b, c)][filter];
			if (predictor === undefined) throw new Error(`bad filter ${filter} on row ${y}`);
			rgb[at] = (raw[y * (stride + 1) + 1 + i] + predictor) & 0xff;
		}
	}
	return { width, height, bitDepth: header[8], colorType: header[9], interlace: header[12], rgb, chunkTypes };
}

/** 给定 RGB 像素，拼出 toBitmap 那样的 BGRA 字节。 */
function bgraOf(pixels: Array<[number, number, number]>): Uint8Array {
	return Uint8Array.from(pixels.flatMap(([r, g, b]) => [b, g, r, 255]));
}

describe("encodeOpaqueBgraToPng", () => {
	it("把 BGRA 位图编成像素一致的 RGB PNG", () => {
		// 3×2：纯色通道能看出 BGRA→RGB 换序对不对，0/255 相邻能看出差分回绕对不对。
		const rgb: Array<[number, number, number]> = [
			[255, 0, 0],
			[0, 255, 0],
			[0, 0, 255],
			[255, 255, 255],
			[0, 0, 0],
			[18, 52, 86],
		];
		const decoded = decodeRgbPng(encodeOpaqueBgraToPng(bgraOf(rgb), 3, 2));
		expect(decoded).toMatchObject({ width: 3, height: 2, bitDepth: 8, colorType: 2, interlace: 0 });
		expect(decoded.chunkTypes).toEqual(["IHDR", "IDAT", "IEND"]);
		expect([...decoded.rgb]).toEqual(rgb.flat());
	});

	it("较大的随机位图也逐像素一致", () => {
		const width = 97;
		const height = 41;
		let seed = 7;
		const rgb = Array.from({ length: width * height }, (): [number, number, number] => {
			seed = (seed * 1103515245 + 12345) >>> 0;
			return [seed & 0xff, (seed >>> 8) & 0xff, (seed >>> 16) & 0xff];
		});
		const decoded = decodeRgbPng(encodeOpaqueBgraToPng(bgraOf(rgb), width, height));
		expect([...decoded.rgb]).toEqual(rgb.flat());
	});

	it("像素字节数与尺寸对不上时拒绝编码", () => {
		expect(() => encodeOpaqueBgraToPng(new Uint8Array(4 * 5), 2, 3)).toThrow(/expected 24/);
		expect(() => encodeOpaqueBgraToPng(new Uint8Array(0), 0, 0)).toThrow(/Invalid PNG size/);
	});
});
