import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { app } from "electron";

const __dirname = dirname(fileURLToPath(import.meta.url));

let cachedAppVersion: string | undefined;

/** 读取应用版本；与 updater.ts 拆开，避免冷启动静态拉入自动更新依赖图。 */
export function getAppVersion(): string {
	cachedAppVersion ??= app.isPackaged
		? app.getVersion()
		: (JSON.parse(readFileSync(join(__dirname, "../../package.json"), "utf-8")).version as string);
	return cachedAppVersion;
}
