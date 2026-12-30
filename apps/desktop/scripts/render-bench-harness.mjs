/**
 * 渲染压测的公用部分：用真实组件源码构建压测页，在无头 Chromium 里打开，并提供 CPU / GPU 计量。
 * ASTRAVIA_BENCH_REF=<git 版本> 时用那个版本的产品源码构建，得到改动前的对照数字。
 */
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { build } from "vite";

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repository = resolve(desktop, "../..");
const localRequire = createRequire(join(desktop, "package.json"));
const repoRequire = createRequire(join(desktop, "../../package.json"));
const { chromium } = createRequire(repoRequire.resolve("@playwright/cli/package.json"))("playwright");

const MIME = { ".css": "text/css", ".js": "text/javascript" };
export const round = (value) => Number(value.toFixed(1));
export const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

/** 页面脚本之前执行：渲染端只会读到空数据，事件一律不触发。 */
function stubHost() {
	const api = (path) =>
		new Proxy(() => {}, {
			get: (_target, key) => {
				if (typeof key === "symbol" || key === "then" || key === "hostAccess") return undefined;
				if (key === "initialState") return { preference: "zh", language: "zh" };
				if (key === "initialLanguage") return "zh";
				return api([...path, key]);
			},
			apply: () => {
				const name = path.at(-1) ?? "";
				if (/^on[A-Z]|^subscribe/.test(name)) return () => {};
				if (/^list|^get.*s$/.test(name)) return Promise.resolve([]);
				if (path.join(".") === "models.get") return Promise.resolve({ providers: {} });
				if (path.join(".") === "config.get") return Promise.resolve({});
				if (path.join(".") === "project.readMeta") return Promise.resolve(null);
				return new Promise(() => {});
			},
		});
	window.astravia = api([]);
	document.hasFocus = () => true;
}

/** 从某个 git 版本读取产品源码，不动工作区就能量出改动前后的差别；那个版本里没有的文件用当前的。 */
function sourcesAt(ref) {
	const changed = ref
		? new Set(
				execFileSync("git", ["diff", "--name-only", "--diff-filter=MD", ref], {
					cwd: repository,
					encoding: "utf8",
				}).split("\n"),
			)
		: new Set();
	return {
		name: "astravia-bench-sources-at",
		enforce: "pre",
		load(id) {
			const path = relative(repository, id.split("?")[0]);
			if (!changed.has(path) || path.includes("/scripts/")) return null;
			return execFileSync("git", ["show", `${ref}:${path}`], { cwd: repository, encoding: "utf8" });
		},
	};
}

/** 构建 entry、打开浏览器，把 { browser, open, metrics, gpuTime } 交给 use；结束后清理。 */
export async function withBench(entry, use) {
	const directory = await mkdtemp(join(tmpdir(), "astravia-render-bench-"));
	let browser;
	let server;
	try {
		await build({
			configFile: false,
			root: join(desktop, "src/renderer"),
			base: "./",
			logLevel: "error",
			plugins: [sourcesAt(process.env.ASTRAVIA_BENCH_REF), tailwindcss()],
			esbuild: { jsx: "automatic", target: "chrome138" },
			define: {
				"process.env.NODE_ENV": '"production"',
				"process.env.ASTRAVIA_CLOUD_ENABLED": '"false"',
				"process.env.ASTRAVIA_SHOW_UI_THEME": '""',
				"process.env.ASTRAVIA_SPEECH_INPUT_ENABLED": '"false"',
				"process.env.ASTRAVIA_SENTRY_ENABLED": '"false"',
				"process.env.ASTRAVIA_POSTHOG_KEY": '""',
				"process.env.ASTRAVIA_POSTHOG_HOST": '""',
				"process.env.ASTRAVIA_POSTHOG_REPLAY_ENABLED": '""',
				"process.env.ASTRAVIA_POSTHOG_REPLAY_SAMPLE_RATE": '""',
			},
			resolve: {
				alias: [
					{ find: "react-dom/client", replacement: localRequire.resolve("react-dom/profiling") },
					{ find: "@shared", replacement: join(desktop, "src/renderer/shared") },
					{ find: "@domains", replacement: join(desktop, "src/renderer/domains") },
					{ find: "@cloud", replacement: join(desktop, "src/renderer/cloud") },
					{ find: "@astravia/remote-desktop", replacement: join(repository, "packages/remote-desktop/src/index.ts") },
					{ find: /^@\//, replacement: `${join(desktop, "src")}/` },
				],
				dedupe: [
					"react",
					"react-dom",
					"lexical",
					"@lexical/clipboard",
					"@lexical/html",
					"@lexical/link",
					"@lexical/list",
					"@lexical/markdown",
					"@lexical/react",
					"@lexical/rich-text",
					"@lexical/selection",
					"@lexical/table",
					"@lexical/text",
					"@lexical/utils",
				],
			},
			worker: { format: "es" },
			build: {
				target: "chrome138",
				minify: false,
				outDir: directory,
				emptyOutDir: false,
				cssCodeSplit: false,
				lib: { entry: join(desktop, entry), formats: ["es"], fileName: "bench", cssFileName: "bench" },
			},
		});
		server = createServer(async (request, response) => {
			const { pathname } = new URL(request.url, "http://localhost");
			if (pathname === "/") {
				response.setHeader("Content-Type", "text/html");
				response.end('<!doctype html><link rel="stylesheet" href="/bench.css"><body style="background:#fff">');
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
		const gpuTime = async () => {
			const { processInfo } = await system.send("SystemInfo.getProcessInfo");
			return processInfo.filter(({ type }) => type === "GPU").reduce((sum, { cpuTime }) => sum + cpuTime, 0);
		};

		/** 打开压测页并调用它导出的 mount(options)；prepare 在页面脚本之前执行。 */
		const open = async (options, prepare) => {
			const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
			page.on("pageerror", (error) => console.error("[page]", error.message));
			await page.route("**/*", (route) =>
				route.request().url().startsWith(origin) ? route.continue() : route.abort(),
			);
			await page.addInitScript(stubHost);
			await prepare?.(page);
			await page.goto(origin);
			await page.evaluate(async (value) => {
				window.bench = await import("/bench.js");
				await window.bench.mount(value);
			}, options);
			const session = await page.context().newCDPSession(page);
			await session.send("Performance.enable");
			return { page, session };
		};
		const metrics = async (session) =>
			Object.fromEntries(
				(await session.send("Performance.getMetrics")).metrics.map(({ name, value }) => [name, value]),
			);
		return await use({ browser, open, metrics, gpuTime });
	} finally {
		await browser?.close();
		if (server) await new Promise((closed) => server.close(closed));
		await rm(directory, { recursive: true, force: true });
	}
}
