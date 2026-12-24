import { afterEach, describe, expect, it, vi } from "vitest";

const spawnSync = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", async (importOriginal) => {
	const actual = await importOriginal<typeof import("node:child_process")>();
	return { ...actual, spawnSync };
});

const { createLocalCodingToolExecutableResolver } = await import("../../../src/coding/index.js");

const originalPath = process.env.PATH;

afterEach(() => {
	if (originalPath === undefined) delete process.env.PATH;
	else process.env.PATH = originalPath;
	spawnSync.mockReset();
});

function resolverWithoutInjectedProbe() {
	return createLocalCodingToolExecutableResolver({
		binDirectory: "C:/astravia/bin",
		platform: "win32",
		fileExists: () => false,
	});
}

describe("coding tool executable resolver default probe cache", () => {
	it("caches the synchronous version probe for repeated resolutions on the same PATH", async () => {
		process.env.PATH = `C:\\astravia-cache-test-${process.pid}-a`;
		spawnSync.mockReturnValue({ error: undefined });
		const resolver = resolverWithoutInjectedProbe();

		await expect(resolver.resolve("rg")).resolves.toBe("rg");
		await expect(resolver.resolve("rg")).resolves.toBe("rg");
		expect(spawnSync).toHaveBeenCalledTimes(1);
	});

	it("probes again when PATH changes", async () => {
		process.env.PATH = `C:\\astravia-cache-test-${process.pid}-b`;
		spawnSync.mockReturnValue({ error: undefined });
		const resolver = resolverWithoutInjectedProbe();

		await expect(resolver.resolve("fd")).resolves.toBe("fd");
		expect(spawnSync).toHaveBeenCalledTimes(1);

		process.env.PATH = `C:\\astravia-cache-test-${process.pid}-c`;
		spawnSync.mockReturnValue({ error: new Error("not found") });
		await expect(resolver.resolve("fd")).resolves.toBeUndefined();
		expect(spawnSync).toHaveBeenCalledTimes(2);
	});

	it("caches a negative probe result as well", async () => {
		process.env.PATH = `C:\\astravia-cache-test-${process.pid}-d`;
		spawnSync.mockReturnValue({ error: new Error("not found") });
		const resolver = resolverWithoutInjectedProbe();

		await expect(resolver.resolve("rg")).resolves.toBeUndefined();
		await expect(resolver.resolve("rg")).resolves.toBeUndefined();
		expect(spawnSync).toHaveBeenCalledTimes(1);
	});
});
