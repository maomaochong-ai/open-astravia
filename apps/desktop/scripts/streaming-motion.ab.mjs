/**
 * 会话流动效 A/B：同一份构建里切换 classic（旧）与 smooth（新），按 ABBA 顺序交替跑，比较开销与连续性。
 * 用法：node apps/desktop/scripts/streaming-motion.ab.mjs [结果.json]
 * 数字只用于同机对比；无头浏览器不含系统窗口合成（macOS 毛玻璃、Windows DWM）的开销。
 */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { build } from "vite";

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRequire = createRequire(join(desktop, "../../package.json"));
const { chromium } = createRequire(repoRequire.resolve("@playwright/cli/package.json"))("playwright");

const COST_SCENARIOS = ["text-short", "text-long", "text-huge", "tools"];
// 内容要超过一屏才会滚动，短回复测不出跟随。
const SMOOTHNESS_SCENARIOS = ["text-long"];
const MIME = { ".css": "text/css", ".js": "text/javascript" };
const average = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
const round = (value) => (value === null ? null : Number(value.toFixed(1)));

const directory = await mkdtemp(join(tmpdir(), "astravia-streaming-ab-"));
let browser;
let server;
try {
	await build({
		configFile: false,
		root: join(desktop, "src/renderer"),
		base: "./",
		logLevel: "error",
		plugins: [tailwindcss()],
		esbuild: { jsx: "automatic" },
		define: {
			"process.env.NODE_ENV": '"production"',
			"process.env.ASTRAVIA_CLOUD_ENABLED": '"false"',
			"process.env.ASTRAVIA_SPEECH_INPUT_ENABLED": '"false"',
		},
		resolve: {
			alias: [
				{ find: "@shared", replacement: join(desktop, "src/renderer/shared") },
				{ find: "@domains", replacement: join(desktop, "src/renderer/domains") },
				{ find: /^@\//, replacement: `${join(desktop, "src")}/` },
			],
			dedupe: ["react", "react-dom"],
		},
		worker: { format: "es" },
		build: {
			outDir: directory,
			emptyOutDir: false,
			cssCodeSplit: false,
			lib: { entry: join(desktop, "scripts/streaming-motion.ab.tsx"), formats: ["es"], fileName: "ab", cssFileName: "ab" },
		},
	});
	server = createServer(async (request, response) => {
		const { pathname } = new URL(request.url, "http://localhost");
		if (pathname === "/") {
			response.setHeader("Content-Type", "text/html");
			response.end('<!doctype html><link rel="stylesheet" href="/ab.css"><body style="background:#fff">');
			return;
		}
		const path = resolve(directory, `.${pathname}`);
		if (!path.startsWith(directory + sep)) return response.writeHead(403).end();
		try {
			const body = await readFile(path);
			response.setHeader("Content-Type", MIME[extname(path)] ?? "application/octet-stream");
			response.end(body);
		} catch {
			response.writeHead(404).end();
		}
	});
	await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
	const origin = `http://127.0.0.1:${server.address().port}`;
	browser = await chromium.launch({
		channel: process.env.ASTRAVIA_TEST_BROWSER || undefined,
		args: ["--enable-gpu", ...(process.platform === "darwin" ? ["--use-angle=metal"] : [])],
	});
	const system = await browser.newBrowserCDPSession();
	const cpuTimes = async () => {
		const totals = { renderer: 0, GPU: 0 };
		for (const { type, cpuTime } of (await system.send("SystemInfo.getProcessInfo")).processInfo) {
			if (type in totals) totals[type] += cpuTime;
		}
		return totals;
	};

	const measure = async (motion, scenario, smoothness) => {
		const page = await browser.newPage({ viewport: { width: 860, height: 800 }, deviceScaleFactor: 2 });
		const errors = [];
		page.on("pageerror", (error) => errors.push(error));
		await page.route("**/*", (route) =>
			route.request().url().startsWith(origin) ? route.continue() : route.abort(),
		);
		await page.goto(origin);
		const session = await page.context().newCDPSession(page);
		await session.send("Performance.enable");
		const sample = async () => {
			const { metrics } = await session.send("Performance.getMetrics");
			const cpu = await cpuTimes();
			return { task: metrics.find(({ name }) => name === "TaskDuration").value, ...cpu, at: performance.now() / 1000 };
		};
		let before;
		let after;
		await page.exposeFunction("abBegin", async () => {
			before = await sample();
		});
		await page.exposeFunction("abEnd", async () => {
			after = await sample();
		});
		const frames = await page.evaluate(
			async ([variant, name, ink]) => {
				const { runVariant } = await import("/ab.js");
				return runVariant(variant, name, ink, { begin: window.abBegin, end: window.abEnd });
			},
			[motion, scenario, smoothness],
		);
		await page.close();
		if (errors.length > 0) throw errors[0];
		const seconds = after.at - before.at;
		const percent = (key) => ((after[key] - before[key]) / seconds) * 100;
		return { mainThread: percent("task"), renderer: percent("renderer"), gpuProcess: percent("GPU"), ...frames };
	};

	const runs = new Map();
	const record = async (motion, scenario, smoothness) => {
		const key = `${scenario}|${motion}|${smoothness ? "smoothness" : "cost"}`;
		runs.set(key, [...(runs.get(key) ?? []), await measure(motion, scenario, smoothness)]);
	};
	for (const scenario of COST_SCENARIOS) {
		for (const motion of ["classic", "smooth", "smooth", "classic"]) await record(motion, scenario, false);
	}
	// 连续性要逐帧读样式，会抬高开销，单独跑。
	for (const scenario of SMOOTHNESS_SCENARIOS) {
		for (const motion of ["classic", "smooth"]) await record(motion, scenario, true);
	}

	const results = [...runs].map(([key, samples]) => {
		const [scenario, motion, kind] = key.split("|");
		const mean = (field) => round(average(samples.map((run) => run[field])));
		return kind === "cost"
			? {
					scenario,
					motion,
					mainThread: mean("mainThread"),
					renderer: mean("renderer"),
					gpuProcess: mean("gpuProcess"),
					p95FrameMs: mean("p95FrameMs"),
					maxFrameMs: round(Math.max(...samples.map((run) => run.maxFrameMs))),
				}
			: { scenario, motion, movingFramesPercent: mean("movingFrames"), scrollUnevennessPercent: mean("scrollUnevenness"), scrollStillPercent: mean("scrollStill") };
	});
	console.log("开销：占单个 CPU 核心的百分比；帧间隔：毫秒");
	console.table(results.filter((row) => "mainThread" in row));
	console.log("连续性（150 字/秒）：有文字变化的帧占比；滚动速度的波动（标准差/均值，越小越匀速）；滚动停住的时间占比");
	console.table(results.filter((row) => "movingFramesPercent" in row));
	if (process.argv[2]) {
		await writeFile(resolve(process.argv[2]), `${JSON.stringify({ browser: browser.version(), results }, null, 2)}\n`);
	}
} finally {
	await browser?.close();
	if (server) await new Promise((closed) => server.close(closed));
	await rm(directory, { recursive: true, force: true });
}
