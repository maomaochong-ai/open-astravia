/**
 * 把多档 PNG 打成 Windows ICO 容器。
 *
 * 为什么不用 `app-builder icon`：它固定只输出 256×256 单尺寸。Windows 任务栏按
 * 16/24/32px 取图，从 256 缩下来会发糊，而出厂 icon.ico 带全套尺寸，于是「默认图标清晰、
 * 选自定义图标就糊」——这正是图标显示不一致的来源。
 *
 * ICO 格式（ICONDIR + ICONDIRENTRY + 数据）本身很简单，这里直接写：
 * - 每档用 PNG 载荷（Vista 起支持，无需 BMP + 掩码）；
 * - 宽高写 0 表示 256（ICO 的字段是 1 字节）。
 */

/** @typedef {{ width: number; height: number; png: Buffer }} IconFrame */

/**
 * @param {readonly IconFrame[]} frames 由小到大或任意顺序，内部按宽排序
 * @returns {Buffer}
 */
export function buildIco(frames) {
	if (frames.length === 0) throw new Error("buildIco requires at least one frame");
	if (frames.length > 255) throw new Error("ICO supports at most 255 frames");

	const sorted = [...frames].sort((a, b) => a.width - b.width);
	const header = Buffer.alloc(6);
	header.writeUInt16LE(0, 0); // reserved
	header.writeUInt16LE(1, 2); // type = icon
	header.writeUInt16LE(sorted.length, 4);

	const entries = Buffer.alloc(16 * sorted.length);
	let offset = 6 + entries.length;
	const payloads = [];

	sorted.forEach((frame, index) => {
		const entryOffset = index * 16;
		// 256 在 ICO 里编码为 0。
		entries.writeUInt8(frame.width >= 256 ? 0 : frame.width, entryOffset);
		entries.writeUInt8(frame.height >= 256 ? 0 : frame.height, entryOffset + 1);
		entries.writeUInt8(0, entryOffset + 2); // palette size
		entries.writeUInt8(0, entryOffset + 3); // reserved
		entries.writeUInt16LE(1, entryOffset + 4); // color planes
		entries.writeUInt16LE(32, entryOffset + 6); // bits per pixel
		entries.writeUInt32LE(frame.png.length, entryOffset + 8);
		entries.writeUInt32LE(offset, entryOffset + 12);
		offset += frame.png.length;
		payloads.push(frame.png);
	});

	return Buffer.concat([header, entries, ...payloads]);
}

/** 读 PNG 的 IHDR 宽高（不引入图像库）。 */
export function pngSize(buffer) {
	if (buffer.length < 24 || buffer.readUInt32BE(0) !== 0x89504e47) return null;
	return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}
