import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import http from "node:http";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// 不在安装包里携带数百 MB 的运行时/二进制，而是在首次启动时按需在用户目录创建独立
// Python venv：macOS 使用 MLX（~/.astravia/farsight/mlx-vlm/.venv），Windows/Linux 使用
// Transformers（~/.astravia/farsight/transformers-vlm/.venv），均不依赖 Ollama。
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
const scriptDir = dirname(fileURLToPath(import.meta.url));
const serverScript = join(scriptDir, isMlxPlatform ? "mlx_vlm_server.py" : "transformers_vlm_server.py");
const runtimeName = isMlxPlatform ? "mlx-vlm" : "transformers-vlm";
const runtimeHome =
	process.env.ASTRAVIA_FARSIGHT_VLM_HOME?.trim() || join(homedir(), ".astravia", "farsight", runtimeName);
const venvDir = join(runtimeHome, ".venv");
const modelId = isMlxPlatform ? "qwen2.5-vl-7b-4bit" : "qwen2.5-vl-3b-instruct";
const requiredModule = isMlxPlatform ? "mlx_vlm" : "transformers";
const packages = isMlxPlatform
	? ["mlx-vlm", "pillow"]
	: ["torch", "transformers>=4.51", "accelerate", "pillow"];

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
			stderr = (stderr + chunk.toString("utf8")).slice(-1600);
		});
		child.on("error", (error) => {
			stderr = error.message;
			finish(false);
		});
		child.on("exit", (code) => finish(code === 0));
	});
}

async function modelsHealthy() {
	try {
		const res = await fetch(`http://${healthHost}:${internalPort}/v1/models`, {
			signal: AbortSignal.timeout(1500),
		});
		return res.ok;
	} catch {
		return false;
	}
}

function pythonBinaryInVenv() {
	return process.platform === "win32"
		? join(venvDir, "Scripts", "python.exe")
		: join(venvDir, "bin", "python");
}

async function findPython() {
	const candidates =
		process.platform === "win32"
			? [
					{ cmd: "py", prefix: ["-3"] },
					{ cmd: "python", prefix: [] },
					{ cmd: "python3", prefix: [] },
				]
			: [
					{ cmd: "/opt/homebrew/bin/python3", prefix: [] },
					{ cmd: "/usr/local/bin/python3", prefix: [] },
					{ cmd: "/usr/bin/python3", prefix: [] },
					{ cmd: "python3", prefix: [] },
				];
	for (const candidate of candidates) {
		if (candidate.cmd !== "py" && candidate.cmd !== "python" && candidate.cmd !== "python3" && !existsSync(candidate.cmd)) {
			continue;
		}
		const probe = await run(candidate.cmd, [...candidate.prefix, "--version"], 5000);
		if (probe.ok) return candidate;
	}
	return null;
}

async function findUv() {
	const candidates = [
		join(process.env.LOCALAPPDATA ?? "", "Programs", "uv", "uv.exe"),
		join(homedir(), ".local", "bin", "uv"),
		"/opt/homebrew/bin/uv",
		"/usr/local/bin/uv",
		"uv",
	];
	for (const candidate of candidates) {
		if (!candidate) continue;
		if (candidate !== "uv" && !existsSync(candidate)) continue;
		const probe = await run(candidate, ["--version"], 5000);
		if (probe.ok) return candidate;
	}
	return null;
}

async function ensurePythonEnv() {
	const pythonBin = pythonBinaryInVenv();
	if (existsSync(pythonBin)) {
		const check = await run(pythonBin, ["-c", `import ${requiredModule}`], 20_000);
		if (check.ok) return { ok: true, python: pythonBin };
	}
	mkdirSync(runtimeHome, { recursive: true });
	const uv = await findUv();
	if (uv) {
		if (!existsSync(pythonBin)) {
			const make = await run(uv, ["venv", venvDir], 60_000);
			if (!make.ok) return { ok: false, error: make.stderr.split("\n").pop() || "无法创建本地视觉虚拟环境" };
		}
		const install = await run(uv, ["pip", "install", "--python", pythonBin, ...packages], 600_000);
		if (!install.ok) return { ok: false, error: install.stderr.split("\n").pop() || "自动安装本地视觉依赖失败" };
		return { ok: true, python: pythonBin };
	}
	const py = await findPython();
	if (!py) return { ok: false, error: "未检测到 Python 3 或 uv，请先安装 Python 3 后再启动本地视觉模型" };
	if (!existsSync(pythonBin)) {
		const make = await run(py.cmd, [...py.prefix, "-m", "venv", venvDir], 60_000);
		if (!make.ok) return { ok: false, error: make.stderr.split("\n").pop() || "无法创建 Python 虚拟环境" };
	}
	const install = await run(pythonBin, ["-m", "pip", "install", "--upgrade", ...packages], 600_000);
	if (!install.ok) return { ok: false, error: install.stderr.split("\n").pop() || "自动安装本地视觉依赖失败" };
	return { ok: true, python: pythonBin };
}

async function launch() {
	if (await modelsHealthy()) return;
	const modelDir = readModelDir();
	if (!modelDir) {
		lastError = "尚未配置模型目录，请先下载本地视觉模型权重";
		return;
	}
	if (!existsSync(serverScript)) {
		lastError = `缺少 ${isMlxPlatform ? "mlx_vlm_server.py" : "transformers_vlm_server.py"} 启动脚本`;
		return;
	}
	provisioning = true;
	try {
		const env = await ensurePythonEnv();
		if (!env.ok) {
			lastError = env.error ?? "本地视觉运行环境初始化失败";
			return;
		}
		lastError = "";
		python = spawn(
			env.python,
			[
				serverScript,
				"--model",
				modelDir,
				"--model-id",
				modelId,
				"--host",
				healthHost,
				"--port",
				String(internalPort),
			],
			{
				env: { ...process.env, HF_HUB_OFFLINE: "1", PYTHONUNBUFFERED: "1" },
				stdio: ["ignore", "pipe", "pipe"],
			},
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
	const upstream = http.request(
		{ host: healthHost, port: internalPort, path: req.url, method: req.method, headers: req.headers },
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
			res.end(
				JSON.stringify({
					ok: healthy,
					starting: provisioning,
					error: healthy ? undefined : lastError || undefined,
				}),
			);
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
