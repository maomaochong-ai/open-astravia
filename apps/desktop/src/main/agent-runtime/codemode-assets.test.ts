import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveCodemodeSandboxAssets } from "./codemode-assets.js";

describe("resolveCodemodeSandboxAssets", () => {
	it("points the worker and the wasm at files next to the main bundle", () => {
		const hostDir = join("app", "main");
		expect(resolveCodemodeSandboxAssets(hostDir)).toEqual({
			workerUrl: join(hostDir, "codemode-worker.js"),
			wasmPath: join(hostDir, "quickjs.wasm"),
		});
	});
});
