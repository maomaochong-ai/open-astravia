import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { stageLocalAttachments } from "./attachment-staging";

function setup() {
	const root = mkdtempSync(join(tmpdir(), "astravia-attachment-staging-"));
	const cacheRoot = join(root, "image-cache");
	const desktop = join(root, "Desktop");
	mkdirSync(desktop);
	return { cacheRoot, desktop };
}

describe("stageLocalAttachments", () => {
	it("把本机文件复制进该会话的缓存目录，保留原文件名，原文件不动", async () => {
		const { cacheRoot, desktop } = setup();
		const source = join(desktop, "crash report.log");
		writeFileSync(source, "panic at line 3\n");

		const [result] = await stageLocalAttachments("session/1", [source], { cacheRoot });

		expect(result).toMatchObject({ sourcePath: source, status: "staged", sizeBytes: 16 });
		const staged = result?.status === "staged" ? result.path : "";
		expect(basename(staged)).toBe("crash report.log");
		expect(relative(join(cacheRoot, "session_1"), staged).startsWith("..")).toBe(false);
		expect(readFileSync(staged, "utf8")).toBe("panic at line 3\n");
		expect(readFileSync(source, "utf8")).toBe("panic at line 3\n");
	});

	it("同名文件各自落在独立目录，不会互相覆盖", async () => {
		const { cacheRoot, desktop } = setup();
		const first = join(desktop, "a", "notes.md");
		const second = join(desktop, "b", "notes.md");
		mkdirSync(dirname(first));
		mkdirSync(dirname(second));
		writeFileSync(first, "one");
		writeFileSync(second, "two");

		const results = await stageLocalAttachments("s", [first, second], { cacheRoot });

		const paths = results.map((result) => (result.status === "staged" ? result.path : ""));
		expect(paths[0]).not.toBe(paths[1]);
		expect(paths.map((path) => readFileSync(path, "utf8"))).toEqual(["one", "two"]);
	});

	it("文件夹、超过上限的文件和读不到的路径逐个拒绝，不影响同批其他文件", async () => {
		const { cacheRoot, desktop } = setup();
		const big = join(desktop, "dump.bin");
		const ok = join(desktop, "ok.txt");
		writeFileSync(big, Buffer.alloc(11));
		writeFileSync(ok, "fine");
		const missing = join(desktop, "gone.pdf");

		const results = await stageLocalAttachments("s", [desktop, big, missing, ok], { cacheRoot, maxBytes: 10 });

		expect(results.map((result) => (result.status === "rejected" ? result.reason : result.status))).toEqual([
			"directory",
			"too-large",
			"unreadable",
			"staged",
		]);
		expect(results.map((result) => result.sourcePath)).toEqual([desktop, big, missing, ok]);
	});
});
