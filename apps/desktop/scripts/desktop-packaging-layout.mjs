import { existsSync } from "node:fs";
import { join } from "node:path";

/**
 * Desktop production staging layout.
 *
 * The pack step copies build output to these top-level directories inside the
 * Electron app archive. Runtime code in packaged mode must resolve resources
 * relative to this layout, not the development dist/ directory.
 */
export const DESKTOP_BUILD_OUTPUTS = Object.freeze([
	{ source: "dist/main", target: "main" },
	{ source: "dist/preload", target: "preload" },
	{ source: "dist/renderer", target: "renderer" },
	{ source: "dist/plugin-view-host", target: "plugin-view-host" },
	{ source: "dist/ocr-preload", target: "ocr-preload" },
	{ source: "dist/ocr-runner", target: "ocr-runner" },
]);

export const DESKTOP_MAIN_REQUIRED_OUTPUTS = Object.freeze(["codemode-worker.js", "quickjs.wasm"]);

export function findMissingMainOutputs(mainOutputDir) {
	return DESKTOP_MAIN_REQUIRED_OUTPUTS.filter((fileName) => !existsSync(join(mainOutputDir, fileName)));
}

export const ASTRAVIA_PLUGIN_FILE_ASSOCIATION = Object.freeze({
	ext: "astraviapkg",
	name: "Astravia Plugin Package",
	description: "Installable Astravia plugin package",
	mimeType: "application/vnd.astravia.plugin+zip",
	role: "Editor",
});

export const DESKTOP_REQUIRED_SOURCE_FILES = Object.freeze([
	"src/main/main.ts",
	"src/main/codemode-worker.ts",
	"src/preload/index.ts",
	"src/preload/remote-desktop.ts",
	"src/renderer/index.html",
	"src/renderer/remote-desktop-host.html",
	"src/plugin-view-host/index.html",
]);
