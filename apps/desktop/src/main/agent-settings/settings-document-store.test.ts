import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readAgentSettingsDocument, updateAgentSettingsDocument } from "./settings-document-store.js";

/**
 * 读取侧加了 stat 缓存，这里覆盖两个必须成立的边界：
 * 同一文件重复读不改变结果；外部改写文件后必须读到新值。
 */
describe("settings-document-store", () => {
	let agentDirectory: string;
	let previousAgentDirectory: string | undefined;

	beforeEach(() => {
		previousAgentDirectory = process.env.ASTRAVIA_CODING_AGENT_DIR;
		agentDirectory = mkdtempSync(join(tmpdir(), "astravia-settings-"));
		process.env.ASTRAVIA_CODING_AGENT_DIR = agentDirectory;
	});

	afterEach(() => {
		if (previousAgentDirectory === undefined) delete process.env.ASTRAVIA_CODING_AGENT_DIR;
		else process.env.ASTRAVIA_CODING_AGENT_DIR = previousAgentDirectory;
		rmSync(agentDirectory, { recursive: true, force: true });
	});

	it("文件不存在时返回空对象", () => {
		expect(readAgentSettingsDocument()).toEqual({});
	});

	it("外部改写文件后读到新值，而不是缓存里的旧值", () => {
		const path = join(agentDirectory, "settings.json");
		writeFileSync(path, JSON.stringify({ transport: "http" }));
		expect(readAgentSettingsDocument()).toEqual({ transport: "http" });

		writeFileSync(path, JSON.stringify({ transport: "sse", ocr: { provider: "pp-ocrv5" } }));
		expect(readAgentSettingsDocument()).toEqual({ transport: "sse", ocr: { provider: "pp-ocrv5" } });
	});

	it("改写走的是副本，缓存不会被调用方的 mutate 污染", () => {
		writeFileSync(join(agentDirectory, "settings.json"), JSON.stringify({ transport: "http" }));
		expect(readAgentSettingsDocument()).toEqual({ transport: "http" });

		updateAgentSettingsDocument((settings) => {
			settings.transport = "sse";
		});

		expect(readAgentSettingsDocument()).toEqual({ transport: "sse" });
	});
});
