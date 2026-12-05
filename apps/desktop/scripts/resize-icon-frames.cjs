// Electron 子进程：把一张 PNG 缩成多档，按 base64 逐行输出到 stdout。
// 由 build-app-icon-icos.mjs 调用；必须跑在 Electron 下（需要 nativeImage）。
const { app, nativeImage } = require("electron");

const [sourcePath, ...sizes] = process.argv.slice(2);

app.whenReady().then(() => {
	const source = nativeImage.createFromPath(sourcePath);
	if (source.isEmpty()) {
		console.error(`[resize-icon-frames] empty source: ${sourcePath}`);
		app.exit(1);
		return;
	}
	const lines = [];
	for (const raw of sizes) {
		const size = Number.parseInt(raw, 10);
		if (!Number.isFinite(size) || size <= 0) {
			console.error(`[resize-icon-frames] invalid size: ${raw}`);
			app.exit(1);
			return;
		}
		lines.push(source.resize({ width: size, height: size, quality: "best" }).toPNG().toString("base64"));
	}
	process.stdout.write(`${lines.join("\n")}\n`);
	app.exit(0);
});
