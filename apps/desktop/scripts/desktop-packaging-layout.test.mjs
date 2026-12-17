import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
	DESKTOP_BUILD_OUTPUTS,
	DESKTOP_MAIN_REQUIRED_OUTPUTS,
	DESKTOP_REQUIRED_SOURCE_FILES,
	findMissingMainOutputs,
	ASTRAVIA_PLUGIN_FILE_ASSOCIATION,
} from "./desktop-packaging-layout.mjs";

const desktopRoot = join(import.meta.dirname, "..");

test("production build outputs have stable staging destinations", () => {
	assert.deepEqual(
		DESKTOP_BUILD_OUTPUTS,
		[
			{ source: "dist/main", target: "main" },
			{ source: "dist/preload", target: "preload" },
			{ source: "dist/renderer", target: "renderer" },
			{ source: "dist/plugin-view-host", target: "plugin-view-host" },
			{ source: "dist/ocr-preload", target: "ocr-preload" },
			{ source: "dist/ocr-runner", target: "ocr-runner" },
		],
	);
});

test("required source entry points exist", () => {
	for (const relativePath of DESKTOP_REQUIRED_SOURCE_FILES) {
		assert.ok(existsSync(join(desktopRoot, relativePath)), `missing Desktop source entry: ${relativePath}`);
	}
});

test("packaged Desktop registers the dedicated Astravia plugin package type", () => {
	assert.deepEqual(ASTRAVIA_PLUGIN_FILE_ASSOCIATION, {
		ext: "astraviapkg",
		name: "Astravia Plugin Package",
		description: "Installable Astravia plugin package",
		mimeType: "application/vnd.astravia.plugin+zip",
		role: "Editor",
	});
});

test("a main output without the codemode worker or wasm is reported", () => {
	const dir = mkdtempSync(join(tmpdir(), "astravia-main-output-"));
	try {
		assert.deepEqual(findMissingMainOutputs(dir), [...DESKTOP_MAIN_REQUIRED_OUTPUTS]);
		writeFileSync(join(dir, "codemode-worker.js"), "");
		assert.deepEqual(findMissingMainOutputs(dir), ["quickjs.wasm"]);
		writeFileSync(join(dir, "quickjs.wasm"), "");
		assert.deepEqual(findMissingMainOutputs(dir), []);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("the codemode asset names the runtime resolves are the ones the pack step requires", () => {
	const source = readFileSync(join(desktopRoot, "src/main/agent-runtime/codemode-assets.ts"), "utf8");
	for (const fileName of DESKTOP_MAIN_REQUIRED_OUTPUTS) assert.ok(source.includes(`"${fileName}"`), fileName);
});
