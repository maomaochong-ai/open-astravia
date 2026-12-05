import { existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	computeInstallFingerprint,
	isInstallFresh,
	repairWorkspaceLinks,
	resolveInstallManifests,
	resolveStampPath,
} from "./ensure-workspace-install.mjs";

describe("Desktop dev workspace install check", () => {
	let repoRoot: string;

	beforeEach(() => {
		repoRoot = mkdtempSync(join(tmpdir(), "astravia-install-"));
		writeFileSync(
			join(repoRoot, "package.json"),
			JSON.stringify({ workspaces: ["apps/desktop", "packages/presets/*"] }),
		);
		writeFileSync(join(repoRoot, "bun.lock"), "lock-v1");
		for (const dir of ["apps/desktop", "packages/presets/a", "packages/presets/b"]) {
			mkdirSync(join(repoRoot, dir), { recursive: true });
			const name = `@t/${dir.split("/").pop()}`;
			writeFileSync(join(repoRoot, dir, "package.json"), JSON.stringify({ name }));
		}
	});

	afterEach(() => {
		rmSync(repoRoot, { recursive: true, force: true });
	});

	it("covers the lockfile and every workspace manifest, including globbed ones", async () => {
		const manifests = await resolveInstallManifests(repoRoot);

		expect(manifests).toEqual([
			join(repoRoot, "bun.lock"),
			join(repoRoot, "package.json"),
			join(repoRoot, "apps/desktop/package.json"),
			join(repoRoot, "packages/presets/a/package.json"),
			join(repoRoot, "packages/presets/b/package.json"),
		]);
	});

	it("requires an install until a matching stamp exists", async () => {
		expect(await isInstallFresh(repoRoot)).toBe(false);

		mkdirSync(join(repoRoot, "node_modules"));
		writeFileSync(resolveStampPath(repoRoot), `${await computeInstallFingerprint(repoRoot)}\n`);

		expect(await isInstallFresh(repoRoot)).toBe(true);
	});

	it("requires an install again after a pull changes the lockfile or a workspace dependency", async () => {
		mkdirSync(join(repoRoot, "node_modules"));
		writeFileSync(resolveStampPath(repoRoot), await computeInstallFingerprint(repoRoot));

		writeFileSync(join(repoRoot, "bun.lock"), "lock-v2");
		expect(await isInstallFresh(repoRoot)).toBe(false);

		writeFileSync(resolveStampPath(repoRoot), await computeInstallFingerprint(repoRoot));
		writeFileSync(
			join(repoRoot, "packages/presets/b/package.json"),
			JSON.stringify({ name: "b", dependencies: { zod: "^4" } }),
		);
		expect(await isInstallFresh(repoRoot)).toBe(false);
	});

	it("把被复制成实体目录的 workspace 包换回指向源码的链接", async () => {
		const atRoot = join(repoRoot, "node_modules/@t/a/stale.txt");
		const atApp = join(repoRoot, "apps/desktop/node_modules/@t/a/stale.txt");
		for (const file of [atRoot, atApp]) {
			mkdirSync(join(file, ".."), { recursive: true });
			writeFileSync(file, "snapshot of an older checkout");
		}

		const repaired = repairWorkspaceLinks(repoRoot);

		expect(repaired).toEqual([
			join(repoRoot, "node_modules/@t/a"),
			join(repoRoot, "apps/desktop/node_modules/@t/a"),
		]);
		for (const file of [atRoot, atApp]) {
			expect(lstatSync(join(file, "..")).isSymbolicLink()).toBe(true);
			expect(existsSync(file)).toBe(false);
		}
		// 已经是指向源码的链接时不再重复处理。
		expect(repairWorkspaceLinks(repoRoot)).toEqual([]);
	});
});
