import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { build } from "vite";
import { describe, expect, it } from "vitest";
import { encodeOpaqueBgraToPng } from "./png-encode.js";
import { PngEncodeWorkerClient } from "./png-encode-worker-client.js";

describe("PNG 编码线程", () => {
	it("打包后的线程入口编出与同步编码相同的 PNG，且主进程构建会产出它", async () => {
		const temporary = await mkdtemp(join(tmpdir(), "png-encode-worker-test-"));
		const client = new PngEncodeWorkerClient(() => new Worker(join(temporary, "worker.mjs")), 30_000);
		try {
			await build({
				configFile: false,
				logLevel: "silent",
				build: {
					lib: {
						entry: fileURLToPath(new URL("../png-encode-worker.ts", import.meta.url)),
						formats: ["es"],
						fileName: () => "worker.mjs",
					},
					outDir: temporary,
					minify: false,
					rollupOptions: { external: [/^node:/] },
				},
			});
			const width = 64;
			const height = 48;
			const pixels = new Uint8Array(width * height * 4);
			for (let i = 0; i < pixels.length; i++) pixels[i] = i % 4 === 3 ? 255 : (i * 31) & 0xff;
			const expected = encodeOpaqueBgraToPng(pixels, width, height).toString("base64");

			const [first, second] = await Promise.all([
				client.encode(pixels.slice(), width, height),
				client.encode(pixels.slice(), width, height),
			]);
			expect(first).toBe(expected);
			expect(second).toBe(expected);
			await expect(client.encode(new Uint8Array(8), width, height)).rejects.toThrow(/expected/);

			const config = await readFile(fileURLToPath(new URL("../../../vite.main.config.ts", import.meta.url)), "utf8");
			expect(config).toContain('"png-encode-worker": resolve(process.cwd(), "src/main/png-encode-worker.ts")');
		} finally {
			client.dispose();
			await rm(temporary, { recursive: true, force: true });
		}
	}, 30_000);
});
