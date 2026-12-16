// Windows 的快捷方式和任务栏固定项只认图标文件，不认内存里的图片。这里把选中的应用图标
// 写成多尺寸 .ico，供 windows-taskbar-identity.ts 引用。

import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { NativeImage } from "electron";

// 与 build/icon.ico 相同，覆盖任务栏、桌面与资源管理器的各档缩放。
const ICO_SIZES = [16, 32, 48, 64, 128, 256];

export interface WriteIconFileOptions {
	/** 源图标文件路径；当目标 `.ico` 已存在且不早于源文件时直接复用，跳过 6 次同步缩放与 PNG 编码。 */
	readonly sourcePath?: string;
}

function isIconFileUpToDate(targetPath: string, sourcePath: string): boolean {
	try {
		const targetStat = statSync(targetPath);
		if (!targetStat.isFile() || targetStat.size <= 0) return false;
		const sourceStat = statSync(sourcePath);
		return targetStat.mtimeMs >= sourceStat.mtimeMs;
	} catch {
		return false;
	}
}

/** 把各尺寸 PNG 装进一个 .ico 容器。 */
export function encodeIco(images: ReadonlyArray<{ size: number; png: Buffer }>): Buffer {
	const header = Buffer.alloc(6 + 16 * images.length);
	header.writeUInt16LE(1, 2); // 类型：图标
	header.writeUInt16LE(images.length, 4);
	let offset = header.length;
	images.forEach(({ size, png }, index) => {
		const entry = 6 + 16 * index;
		// 尺寸字段只有一个字节，256 按规范写成 0。
		header.writeUInt8(size % 256, entry);
		header.writeUInt8(size % 256, entry + 1);
		header.writeUInt16LE(1, entry + 4); // 色彩平面
		header.writeUInt16LE(32, entry + 6); // 位深
		header.writeUInt32LE(png.length, entry + 8);
		header.writeUInt32LE(offset, entry + 12);
		offset += png.length;
	});
	return Buffer.concat([header, ...images.map(({ png }) => png)]);
}

/** 内容没变就不写，避免每次启动都让系统重新读取图标。 */
export function writeIconFile(path: string, image: NativeImage, options?: WriteIconFileOptions): void {
	if (options?.sourcePath && isIconFileUpToDate(path, options.sourcePath)) {
		return;
	}
	const ico = encodeIco(
		ICO_SIZES.map((size) => ({ size, png: image.resize({ width: size, height: size, quality: "best" }).toPNG() })),
	);
	try {
		if (readFileSync(path).equals(ico)) return;
	} catch {
		// 还没有这个文件。
	}
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, ico);
}
