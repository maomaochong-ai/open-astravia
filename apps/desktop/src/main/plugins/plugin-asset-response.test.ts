import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	contentTypeForPluginAsset,
	createPluginAssetResponse,
	parsePluginAssetRange,
} from "./plugin-asset-response.js";

const dirs: string[] = [];
function tempFile(name: string, bytes: Uint8Array): string {
	const dir = mkdtempSync(join(tmpdir(), "astravia-plugin-asset-"));
	dirs.push(dir);
	const path = join(dir, name);
	writeFileSync(path, bytes);
	return path;
}

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("plugin asset response", () => {
	it("serves bundled video with its real MIME type and byte ranges", async () => {
		const bytes = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
		const file = tempFile("sample.mp4", bytes);

		expect(contentTypeForPluginAsset("sample.mp4")).toBe("video/mp4");
		expect(contentTypeForPluginAsset("voice.mp3")).toBe("audio/mpeg");
		expect(contentTypeForPluginAsset("remoteEntry.js")).toBe("text/javascript; charset=utf-8");

		const full = createPluginAssetResponse(file, new Request("astravia-plugin://p/sample.mp4"));
		expect(full.status).toBe(200);
		expect(full.headers.get("content-type")).toBe("video/mp4");
		expect(full.headers.get("accept-ranges")).toBe("bytes");
		expect(full.headers.get("content-length")).toBe("10");
		expect([...new Uint8Array(await full.arrayBuffer())]).toEqual([...bytes]);

		const partial = createPluginAssetResponse(
			file,
			new Request("astravia-plugin://p/sample.mp4", { headers: { Range: "bytes=2-5" } }),
		);
		expect(partial.status).toBe(206);
		expect(partial.headers.get("content-range")).toBe("bytes 2-5/10");
		expect(partial.headers.get("content-length")).toBe("4");
		expect([...new Uint8Array(await partial.arrayBuffer())]).toEqual([2, 3, 4, 5]);

		const tail = createPluginAssetResponse(
			file,
			new Request("astravia-plugin://p/sample.mp4", { headers: { Range: "bytes=7-" } }),
		);
		expect(tail.status).toBe(206);
		expect([...new Uint8Array(await tail.arrayBuffer())]).toEqual([7, 8, 9]);
	});

	it("rejects unsatisfiable ranges instead of returning a full 200 response", async () => {
		const file = tempFile("sample.mp4", new Uint8Array(4));
		expect(parsePluginAssetRange("bytes=9-", 4)).toBe("invalid");
		expect(parsePluginAssetRange("bytes=0-1, 2-3", 4)).toBeNull();
		expect(parsePluginAssetRange("bytes=-2", 4)).toEqual({ start: 2, end: 3 });
		const response = createPluginAssetResponse(
			file,
			new Request("astravia-plugin://p/sample.mp4", { headers: { Range: "bytes=9-" } }),
		);
		expect(response.status).toBe(416);
		expect(response.headers.get("content-range")).toBe("bytes */4");
	});
});
