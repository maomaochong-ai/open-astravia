import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { EouRunner } from "./runner.mjs";

const DEFAULT_HOST = "127.0.0.1";
const MAX_BODY_BYTES = 1024 * 1024;

function sendJson(response, status, body) {
	const payload = Buffer.from(JSON.stringify(body), "utf8");
	response.writeHead(status, {
		"content-type": "application/json; charset=utf-8",
		"content-length": payload.length,
		"cache-control": "no-store",
		"access-control-allow-origin": "*",
		"access-control-allow-headers": "content-type",
		"access-control-allow-methods": "GET, POST, OPTIONS",
	});
	response.end(payload);
}

async function readJsonBody(request) {
	const chunks = [];
	let size = 0;
	for await (const chunk of request) {
		size += chunk.length;
		if (size > MAX_BODY_BYTES) throw new Error("请求体过大");
		chunks.push(chunk);
	}
	if (chunks.length === 0) return {};
	try {
		const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8").replace(/^\uFEFF/, ""));
		return parsed && typeof parsed === "object" ? parsed : {};
	} catch {
		throw new Error("请求体不是合法 JSON");
	}
}

/**
 * 创建 EOU HTTP 服务：`GET /health`（或 `/`）返回模型就绪状态，
 * `POST /eou` 接收 `{ text, history?, lang? }` 并返回 EOU 概率与断句结论。
 */
export function createEouServer({ runner, host = DEFAULT_HOST, port = 0 } = {}) {
	const server = createServer(async (request, response) => {
		const url = new URL(request.url ?? "/", "http://127.0.0.1");
		if (request.method === "OPTIONS") {
			response.writeHead(204, {
				"access-control-allow-origin": "*",
				"access-control-allow-headers": "content-type",
				"access-control-allow-methods": "GET, POST, OPTIONS",
			});
			response.end();
			return;
		}
		if (request.method === "GET" && (url.pathname === "/health" || url.pathname === "/")) {
			const health = runner?.health ? runner.health() : { ok: false, error: "runner 未初始化" };
			sendJson(response, health.ok ? 200 : 503, health);
			return;
		}
		if (request.method === "POST" && url.pathname === "/eou") {
			try {
				const body = await readJsonBody(request);
				if (!runner || typeof runner.predict !== "function") {
					sendJson(response, 503, { error: "EOU 服务尚未就绪" });
					return;
				}
				const result = await runner.predict(
					typeof body.text === "string" ? body.text : "",
					Array.isArray(body.history) ? body.history : [],
					typeof body.lang === "string" ? body.lang : "zh",
				);
				sendJson(response, 200, result);
			} catch (error) {
				sendJson(response, 503, { error: error instanceof Error ? error.message : String(error) });
			}
			return;
		}
		sendJson(response, 404, { error: "not found" });
	});
	return {
		server,
		listen: () =>
			new Promise((resolveListen, reject) => {
				server.once("error", reject);
				server.listen(port, host, () => {
					const address = server.address();
					const actualPort = typeof address === "object" && address ? address.port : port;
					resolveListen({ host, port: actualPort });
				});
			}),
		close: () =>
			new Promise((resolveClose) => {
				server.closeAllConnections?.();
				server.close(() => resolveClose());
			}),
	};
}

function parseArgs(argv) {
	const values = {};
	for (let index = 0; index < argv.length; index++) {
		const key = argv[index];
		if (key === "--port") values.port = Number(argv[++index]);
		else if (key === "--data-dir") values.dataDir = argv[++index];
		else if (key === "--host") values.host = argv[++index];
	}
	return values;
}

async function readConfig(dataDir) {
	if (!dataDir) return {};
	try {
		const raw = (await readFile(join(dataDir, "config.json"), "utf8")).replace(/^\uFEFF/, "");
		const parsed = JSON.parse(raw);
		return parsed && typeof parsed === "object" ? parsed : {};
	} catch {
		return {};
	}
}

function resolveModelDir(config, dataDir) {
	const configured = typeof config.modelDir === "string" && config.modelDir.trim() ? config.modelDir.trim() : "";
	if (configured) return configured;
	const fromEnv = process.env.FARSIGHT_EOU_MODEL_DIR?.trim();
	if (fromEnv) return fromEnv;
	// 默认按插件下载目录布局：saveDir 下保留 onnx/model_q8.onnx、tokenizer.json 与 languages.json。
	return dataDir ? join(dataDir, "model") : "";
}

async function main() {
	const args = parseArgs(process.argv.slice(2));
	const port = Number.isFinite(args.port) && args.port > 0 ? args.port : Number(process.env.PORT) || 8085;
	const config = await readConfig(args.dataDir);
	const modelDir = resolveModelDir(config, args.dataDir);
	const runner = new EouRunner(modelDir, {
		modelPath: typeof config.modelPath === "string" && config.modelPath ? config.modelPath : undefined,
	});
	// 先监听端口，模型在后台加载；/health 在加载完成前返回 503，宿主健康轮询会等待。
	const instance = createEouServer({ runner, host: args.host ?? process.env.HOST ?? DEFAULT_HOST, port });
	const address = await instance.listen();
	console.error(`[farsight-eou] listening on http://${address.host}:${address.port} modelDir=${modelDir || "(unset)"}`);
	void runner
		.initialize()
		.then(() => console.error("[farsight-eou] model ready"))
		.catch((error) => console.error(`[farsight-eou] model load failed: ${error instanceof Error ? error.message : String(error)}`));
	let closing = false;
	const shutdown = () => {
		if (closing) return;
		closing = true;
		void instance.close().finally(() => process.exit(0));
	};
	process.on("SIGTERM", shutdown);
	process.on("SIGINT", shutdown);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
	main().catch((error) => {
		console.error(`[farsight-eou] fatal: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
		process.exit(1);
	});
}
