import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readOrCreateInstallationId } from "./installation.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe("安装标识", () => {
	let home: string;
	const previous = process.env.ASTRAVIA_HOME;

	beforeEach(() => {
		home = mkdtempSync(join(tmpdir(), "astravia-device-"));
		process.env.ASTRAVIA_HOME = home;
	});

	afterEach(() => {
		rmSync(home, { force: true, recursive: true });
		if (previous === undefined) delete process.env.ASTRAVIA_HOME;
		else process.env.ASTRAVIA_HOME = previous;
	});

	it("首次调用生成 UUID 并落盘，之后稳定不变", () => {
		const first = readOrCreateInstallationId();
		expect(first).toMatch(UUID);
		expect(readOrCreateInstallationId()).toBe(first);

		const stored = JSON.parse(readFileSync(join(home, "device.json"), "utf8")) as { installationId: string };
		expect(stored.installationId).toBe(first);
	});

	it("文件损坏时重新生成，不抛——拿不到设备标识不该连累登录", () => {
		writeFileSync(join(home, "device.json"), "{not json");
		const id = readOrCreateInstallationId();
		expect(id).toMatch(UUID);
		expect(readOrCreateInstallationId()).toBe(id);
	});

	it("内容不是本模块写的（字段缺失/非法）时也重新生成", () => {
		writeFileSync(join(home, "device.json"), JSON.stringify({ version: 1, installationId: "not-a-uuid" }));
		expect(readOrCreateInstallationId()).toMatch(UUID);
	});
});
