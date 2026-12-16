import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const electron = vi.hoisted(() => ({
	paths: new Map<string, string>(),
	reporterOptions: [] as unknown[],
}));

vi.mock("electron", () => ({
	app: { setPath: (name: string, path: string) => electron.paths.set(name, path) },
	crashReporter: { start: (options: unknown) => electron.reporterOptions.push(options) },
}));

import { CRASH_DUMP_DIR, listRecentCrashDumps, startLocalCrashReporter } from "./crash-dumps.js";

const scratchDirs: string[] = [];

function scratch(): string {
	const dir = mkdtempSync(join(tmpdir(), "astravia-crash-dumps-"));
	scratchDirs.push(dir);
	return dir;
}

function writeFile(path: string, content: string, mtimeSeconds: number): void {
	mkdirSync(join(path, ".."), { recursive: true });
	writeFileSync(path, content);
	utimesSync(path, mtimeSeconds, mtimeSeconds);
}

afterEach(() => {
	for (const dir of scratchDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("startLocalCrashReporter", () => {
	it("keeps dumps on this machine and never uploads them", () => {
		startLocalCrashReporter();

		expect(electron.paths.get("crashDumps")).toBe(CRASH_DUMP_DIR);
		expect(electron.reporterOptions).toEqual([{ uploadToServer: false }]);
	});
});

describe("listRecentCrashDumps", () => {
	it("finds dumps in both the Windows and macOS Crashpad layouts, newest first", () => {
		const dir = scratch();
		writeFile(join(dir, "reports", "old.dmp"), "a", 1_000);
		writeFile(join(dir, "pending", "new.dmp"), "bb", 3_000);
		writeFile(join(dir, "reports", "middle.dmp"), "ccc", 2_000);
		writeFile(join(dir, "settings.dat"), "not a dump", 4_000);

		const dumps = listRecentCrashDumps(dir, 2);

		expect(dumps.map((dump) => [dump.path, dump.size])).toEqual([
			[join(dir, "pending", "new.dmp"), 2],
			[join(dir, "reports", "middle.dmp"), 3],
		]);
	});

	it("returns nothing when no crash has been recorded yet", () => {
		expect(listRecentCrashDumps(join(scratch(), "missing"), 5)).toEqual([]);
	});
});
