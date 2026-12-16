import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CodemodeSandboxAssets } from "@astravia/coding-agent/codemode";

const HOST_DIR = dirname(fileURLToPath(import.meta.url));

/** 两个文件都由 vite.main.config.ts 输出到 dist/main，与 index.js 同目录；开发与打包产物布局一致。 */
export const CODEMODE_WORKER_FILE = "codemode-worker.js";
export const CODEMODE_WASM_FILE = "quickjs.wasm";

export function resolveCodemodeSandboxAssets(hostDir: string = HOST_DIR): CodemodeSandboxAssets {
	return { workerUrl: join(hostDir, CODEMODE_WORKER_FILE), wasmPath: join(hostDir, CODEMODE_WASM_FILE) };
}
