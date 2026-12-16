import { crc32, deflateSync } from "node:zlib";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** PNG 行过滤类型 Sub：每个字节减去左边同通道的字节。 */
const FILTER_SUB = 1;
/** IHDR 色彩类型 2 = 真彩色 RGB，无 alpha 通道。 */
const COLOR_TYPE_RGB = 2;
/**
 * 与 Chromium 的 toPNG 同为 zlib 默认档。实测 2880×1800 的界面截图配 Sub 过滤是
 * 805KB base64（toPNG 1101KB），降到 3 档省一半时间但体积反超 toPNG。
 */
const DEFLATE_LEVEL = 6;

function chunk(type: string, data: Uint8Array): Buffer {
	const out = Buffer.allocUnsafe(12 + data.length);
	out.writeUInt32BE(data.length, 0);
	out.write(type, 4, "latin1");
	out.set(data, 8);
	// CRC 覆盖类型码与数据，不含长度字段。
	out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
	return out;
}

/**
 * 把一张完全不透明的 BGRA 位图（NativeImage.toBitmap 的字节序）编码成 8 位 RGB PNG。
 *
 * 丢掉 alpha 是因为调用方只喂不透明位图：离屏截图窗口不是 transparent 窗口，页面背景
 * 透明时 Chromium 也会垫上窗口的白底，位图 alpha 恒为 255。同理不必关心预乘。
 *
 * 过滤固定用 Sub。实测（2880×1800，zlib 6 档）：卡片式界面 Sub 805KB、其余过滤
 * 1076–1134KB；文字为主的扁平界面 None 663KB、Sub 857KB、toPNG 895KB；整屏照片
 * Paeth 7.62MB 最好、Sub 8.24MB。按行挑最小绝对和的自适应在界面上反而不如 Sub，
 * 还要多算四遍。界面截图是主要负载，Sub 又只看同一行，最便宜。
 */
export function encodeOpaqueBgraToPng(bgra: Uint8Array, width: number, height: number): Buffer {
	if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
		throw new Error(`Invalid PNG size: ${width}x${height}`);
	}
	if (bgra.length !== width * height * 4) {
		throw new Error(`Bitmap is ${bgra.length} bytes, expected ${width * height * 4} for ${width}x${height} BGRA`);
	}
	const stride = width * 3 + 1;
	const filtered = Buffer.allocUnsafe(stride * height);
	for (let y = 0; y < height; y++) {
		let out = y * stride;
		let src = y * width * 4;
		filtered[out++] = FILTER_SUB;
		let r = 0;
		let g = 0;
		let b = 0;
		for (let x = 0; x < width; x++, src += 4) {
			const red = bgra[src + 2];
			const green = bgra[src + 1];
			const blue = bgra[src];
			filtered[out++] = (red - r) & 0xff;
			filtered[out++] = (green - g) & 0xff;
			filtered[out++] = (blue - b) & 0xff;
			r = red;
			g = green;
			b = blue;
		}
	}
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header[8] = 8;
	header[9] = COLOR_TYPE_RGB;
	// 压缩方法 0、过滤方法 0、不隔行，都是 alloc 出来的 0。
	return Buffer.concat([
		PNG_SIGNATURE,
		chunk("IHDR", header),
		chunk("IDAT", deflateSync(filtered, { level: DEFLATE_LEVEL })),
		chunk("IEND", new Uint8Array(0)),
	]);
}
