// Electron 子进程：把源图按 Apple 图标网格留白后写成 1024×1024 的 Dock 图标。
//
// 为什么需要：Dock 不会给 `setApplicationIconImage:` 的图片补遮罩或留白，图片画多满
// 就显示多满。Apple 的网格是 1024 画布内 824 本体（四周各 100px），系统自带图标都按
// 这个比例绘制；源图满幅写进去就会比旁边的图标大一圈。
//
// 用法：electron build-dock-icon.mjs <source.png> <out.png> [canvas=1024] [content=824]
const { app, nativeImage } = require("electron");
const { readFileSync, writeFileSync } = require("node:fs");

const [sourcePath, outPath, rawCanvas = "1024", rawContent = "824"] = process.argv.slice(2);
const canvas = Number.parseInt(rawCanvas, 10);
const content = Number.parseInt(rawContent, 10);

app.whenReady().then(() => {
	const source = nativeImage.createFromPath(sourcePath);
	if (source.isEmpty()) {
		console.error(`[build-dock-icon] empty source: ${sourcePath}`);
		app.exit(1);
		return;
	}
	if (!Number.isFinite(canvas) || !Number.isFinite(content) || content > canvas || content <= 0) {
		console.error(`[build-dock-icon] invalid canvas/content: ${rawCanvas}/${rawContent}`);
		app.exit(1);
		return;
	}

	// 源图缩成 824 正方形，再居中贴到 1024 透明画布上。
	const art = source.resize({ width: content, height: content, quality: "best" });
	const artBitmap = art.toBitmap(); // BGRA
	const offset = Math.floor((canvas - content) / 2);
	const target = Buffer.alloc(canvas * canvas * 4); // 全透明
	for (let y = 0; y < content; y += 1) {
		const from = y * content * 4;
		const to = ((y + offset) * canvas + offset) * 4;
		artBitmap.copy(target, to, from, from + content * 4);
	}

	const composed = nativeImage.createFromBitmap(target, { width: canvas, height: canvas, scaleFactor: 1 });
	writeFileSync(outPath, composed.toPNG());
	const { width, height } = composed.getSize();
	console.log(`[build-dock-icon] wrote ${outPath} (${width}x${height}, content ${content}px)`);
	app.exit(0);
});
