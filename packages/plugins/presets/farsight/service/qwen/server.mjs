import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import http from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// 参考项目做法：不在安装包里携带数百 MB 的运行时/二进制，而是在首次启动时按需创建本机
// Python venv（优先 uv）并安装 mlx-vlm，再启动随插件分发的小型 OpenAI 兼容服务脚本；
// 权重目录由主进程写入 config.json。当前仅 Apple Silicon macOS 支持 MLX。
const args = process.argv.slice(2);
function arg(name) {
	const index = args.indexOf(name);
	return index >= 0 ? args[index + 1] : undefined;
}
const dataDir = arg("--data-dir") ?? process.cwd();
const port = Number(arg("--port") ?? 0) || 8086;
const internalPort = 8086;
const healthHost = "127.0.0.1";
const isMlxPlatform = process.platform === "darwin";
const OLLAMA_PORT = 11434;
const OLLAMA_MODEL = "qwen2.5vl:7b";
const scriptDir = dirname(fileURLToPath(import.meta.url));
const serverScript = join(scriptDir, "mlx_vlm_server.py");

let python = null;
let lastError = "";
let provisioning = false;

function readModelDir() {
	try {
		const config = JSON.parse(readFileSync(join(dataDir, "config.json"), "utf8"));
		return typeof config.modelDir === "string" ? config.modelDir : "";
	} catch {
		return "";
	}
}

function run(cmd, cmdArgs, timeoutMs = 300_000) {
	return new Promise((resolve) => {
		const child = spawn(cmd, cmdArgs, { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
		let stderr = "";
		let settled = false;
		const finish = (ok) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve({ ok, stderr: stderr.trim() });
		};
		const timer = setTimeout(() => {
			child.kill();
			finish(false);
		}, timeoutMs);
		child.stderr?.on("data", (chunk) => {
			stderr = (stderr + chunk.toString("utf8")).slice(-1200);
		});
		child.on("error", (error) => {
			stderr = error.message;
			finish(false);
		});
		child.on("exit", (code) => finish(code === 0));
	});
}

async function ollamaHasVisionModel() {
	try {
		const res = await fetch(`http://${healthHost}:${OLLAMA_PORT}/api/tags`, {
			signal: AbortSignal.timeout(1500),
		});
		if (!res.ok) return false;
		const payload = await res.json();
		const names = (Array.isArray(payload?.models) ? payload.models : [])
			.map((model) => String(model?.name ?? model?.model ?? ""))
			.filter(Boolean);
		return names.some((name) => /^qwen2\.5vl(?::|$)/i.test(name));
	} catch {
		return false;
	}
}

async function modelsHealthy() {
	if (!isMlxPlatform) return ollamaHasVisionModel();
	try {
		const res = await fetch(`http://${healthHost}:${internalPort}/v1/models`, {
			signal: AbortSignal.timeout(1500),
		});
		return res.ok;
	} catch {
		return false;
	}
}

async function ensurePythonEnv() {
	const venvDir = join(dataDir, "venv");
	const pythonBin = process.platform === "win32" ? join(venvDir, "Scripts", "python.exe") : join(venvDir, "bin", "python");
	if (existsSync(pythonBin)) {
		const check = await run(pythonBin, ["-c", "import mlx_vlm"], 20_000);
		if (check.ok) return { ok: true, python: pythonBin };
	}
	mkdirSync(dataDir, { recursive: true });
	const candidates = [
		join(process.env.HOME ?? "", ".local", "bin", "uv"),
		"/opt/homebrew/bin/uv",
		"/usr/local/bin/uv",
		"uv",
	];
	let uv = null;
	for (const candidate of candidates) {
		if (candidate === "uv" || existsSync(candidate)) {
			const probe = await run(candidate, ["--version"], 5000);
			if (probe.ok) {
				uv = candidate;
				break;
			}
		}
	}
	if (uv) {
		if (!existsSync(pythonBin)) {
			const make = await run(uv, ["venv", venvDir], 60_000);
			if (!make.ok) return { ok: false, error: make.stderr.split("\n").pop() || "无法创建 MLX-VLM 虚拟环境" };
		}
		const install = await run(uv, ["pip", "install", "--python", pythonBin, "mlx-vlm", "pillow"], 300_000);
		if (!install.ok) return { ok: false, error: install.stderr.split("\n").pop() || "自动安装 mlx-vlm 失败" };
		return { ok: true, python: pythonBin };
	}
	const pyCandidates = ["/opt/homebrew/bin/python3", "/usr/local/bin/python3", "/usr/bin/python3", "python3"];
	let python3 = null;
	for (const candidate of pyCandidates) {
		if (candidate === "python3" || existsSync(candidate)) {
			const probe = await run(candidate, ["--version"], 5000);
			if (probe.ok) {
				python3 = candidate;
				break;
			}
		}
	}
	if (!python3) return { ok: false, error: "未检测到 Python 3 或 uv，请先安装后再启动本地视觉模型" };
	if (!existsSync(pythonBin)) {
		const make = await run(python3, ["-m", "venv", venvDir], 60_000);
		if (!make.ok) return { ok: false, error: make.stderr.split("\n").pop() || "无法创建 Python 虚拟环境" };
	}
	const install = await run(pythonBin, ["-m", "pip", "install", "--upgrade", "mlx-vlm", "pillow"], 300_000);
	if (!install.ok) return { ok: false, error: install.stderr.split("\n").pop() || "自动安装 mlx-vlm 失败" };
	return { ok: true, python: pythonBin };
}

async function launch() {
	if (!isMlxPlatform) {
		// Windows/Linux 复用本机 Ollama 的 qwen2.5vl:7b：只要本机已有该模型即可看屏。
		if (await ollamaHasVisionModel()) {
			lastError = "";
			return;
		}
		lastError = `未检测到本机 Ollama 或模型 ${OLLAMA_MODEL}，请安装 Ollama 后执行 ollama pull ${OLLAMA_MODEL}`;
		return;
	}
	if (await modelsHealthy()) return;
	const modelDir = readModelDir();
	if (!modelDir) {
		lastError = "尚未配置模型目录，请先下载 Qwen2.5-VL 权重";
		return;
	}
	if (!existsSync(serverScript)) {
		lastError = "缺少 mlx_vlm_server.py 启动脚本";
		return;
	}
	provisioning = true;
	try {
		const env = await ensurePythonEnv();
		if (!env.ok) {
			lastError = env.error ?? "MLX-VLM 运行环境初始化失败";
			return;
		}
		lastError = "";
		python = spawn(
			env.python,
			[serverScript, "--model", modelDir, "--model-id", "qwen2.5-vl-7b-4bit", "--host", healthHost, "--port", String(internalPort)],
			{ env: { ...process.env, HF_HUB_OFFLINE: "1", PYTHONUNBUFFERED: "1" }, stdio: ["ignore", "pipe", "pipe"] },
		);
		python.stdout?.on("data", (chunk) => process.stdout.write(chunk));
		python.stderr?.on("data", (chunk) => {
			lastError = chunk.toString("utf8").trim().split("\n").pop() || lastError;
			process.stderr.write(chunk);
		});
		python.on("exit", (code) => {
			python = null;
			if (code && code !== 0) lastError = lastError || `本地视觉引擎退出 (code ${code})`;
		});
	} finally {
		provisioning = false;
	}
}

void launch();

function proxy(req, res) {
	const upstreamPort = isMlxPlatform ? internalPort : OLLAMA_PORT;
	const upstream = http.request(
		{ host: healthHost, port: upstreamPort, path: req.url, method: req.method, headers: req.headers },
		(response) => {
			res.writeHead(response.statusCode ?? 502, response.headers);
			response.pipe(res);
		},
	);
	upstream.on("error", () => {
		res.writeHead(503, { "content-type": "application/json" });
		res.end(JSON.stringify({ ok: false, error: lastError || "local VLM unavailable" }));
	});
	req.pipe(upstream);
}

function handler(req, res) {
	if (req.url === "/health") {
		void modelsHealthy().then((healthy) => {
			res.writeHead(healthy ? 200 : 503, { "content-type": "application/json" });
			res.end(JSON.stringify({ ok: healthy, starting: provisioning, error: healthy ? undefined : lastError || undefined }));
		});
		return;
	}
	proxy(req, res);
}

const servers = [];
function listen(p) {
	const server = http.createServer(handler);
	server.listen(p, healthHost, () => {
		process.stdout.write(`[farsight-qwen] listening on http://${healthHost}:${p}\n`);
	});
	servers.push(server);
}
listen(port);
// Windows/Linux 的 Ollama 代理同时占用 8086，插件与设置页按既有端点探测即可看到运行状态。
if (!isMlxPlatform && port !== internalPort) listen(internalPort);

function shutdown() {
	try {
		python?.kill();
	} catch {
		// ignore
	}
	for (const server of servers) server.close(() => undefined);
	process.exit(0);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
