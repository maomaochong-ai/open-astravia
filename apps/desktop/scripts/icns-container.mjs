/**
 * ICNS 容器：把一组 PNG 帧打成一个 macOS 图标文件。
 *
 * 为什么自己写：`.icns` 是「魔数 + 一串带类型标签的块」，每个块可以内嵌一张 PNG。
 * 系统不要求它是 Apple 工具产出的，只要求块类型与尺寸对得上。项目在 Windows 上开发，
 * 没有 `iconutil` 可用；为此引入一个依赖、或让图标只能由 macOS 生成，都不划算。
 *
 * 块类型与尺寸是 macOS 固定的对应关系（16/32/64 有旧的 icp? 系列，128 以上用 ic0?），
 * 缺哪一档，系统就会在那一档现场拿相邻尺寸缩放。
 */

/** macOS 认的块类型 → 边长。顺序即写入顺序，与系统自带图标一致（小到大）。 */
export const ICNS_ENTRY_TYPES = [
	{ type: "icp4", size: 16 },
	{ type: "icp5", size: 32 },
	{ type: "icp6", size: 64 },
	{ type: "ic07", size: 128 },
	{ type: "ic08", size: 256 },
	{ type: "ic09", size: 512 },
	{ type: "ic10", size: 1024 },
];

/**
 * @param {readonly { type: string, png: Buffer }[]} entries 按 ICNS_ENTRY_TYPES 顺序的帧
 * @returns {Buffer}
 */
export function buildIcns(entries) {
	const chunks = entries.map(({ type, png }) => {
		if (type.length !== 4) throw new Error(`ICNS 块类型必须是 4 个字符：${type}`);
		const header = Buffer.alloc(8);
		header.write(type, 0, 4, "ascii");
		header.writeUInt32BE(png.length + 8, 4);
		return Buffer.concat([header, png]);
	});
	const body = Buffer.concat(chunks);
	const header = Buffer.alloc(8);
	header.write("icns", 0, 4, "ascii");
	header.writeUInt32BE(body.length + 8, 4);
	return Buffer.concat([header, body]);
}
