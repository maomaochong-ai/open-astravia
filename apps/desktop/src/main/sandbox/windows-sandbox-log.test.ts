import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readWindowsSandboxLogs, windowsSandboxStateDir, withoutCommandEntries } from "./windows-sandbox-log.js";

const dirs: string[] = [];

function scratch(): string {
	const dir = mkdtempSync(join(tmpdir(), "astravia-sandbox-log-"));
	dirs.push(dir);
	return dir;
}

afterEach(() => {
	vi.unstubAllEnvs();
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("Windows sandbox logs for the diagnostics bundle", () => {
	it("reads Astravia's sandbox state even when Codex's home is configured", () => {
		vi.stubEnv("CODEX_HOME", join(tmpdir(), "codex-home"));
		expect(windowsSandboxStateDir()).toBe(join(homedir(), ".vetta", "windows-sandbox", ".sandbox"));
	});

	it("keeps setup errors with their causes and drops every command, including its extra lines", () => {
		const log = [
			"[2026-12-25 09:30:57.100 host.exe] START: cmd /c curl -H token=first",
			"second line token=second",
			"[2026-12-25T01:30:58.000+00:00] setup error: lock sandbox bin dir failed",
			"Caused by: LookupAccountNameW failed for someone: 1789",
			"[2026-12-25 09:30:59.000 host.exe] FAILURE: git push token=third (exit code 1)",
			"[2026-12-25 09:31:00.000 host.exe] setup refresh: exited with status ExitStatus(1)",
		].join("\r\n");

		expect(withoutCommandEntries(log).split("\n")).toEqual([
			"[2026-12-25T01:30:58.000+00:00] setup error: lock sandbox bin dir failed",
			"Caused by: LookupAccountNameW failed for someone: 1789",
			"[2026-12-25 09:31:00.000 host.exe] setup refresh: exited with status ExitStatus(1)",
		]);
	});

	it("takes only the end of a large log and never starts in the middle of a command", () => {
		const dir = scratch();
		const last = "[2026-12-25 09:31:00.000 host.exe] setup refresh: exited";
		writeFileSync(
			join(dir, "sandbox.log"),
			`[2026-12-25 09:30:00.000 host.exe] START: ${"secret ".repeat(100_000)}\n${last}`,
		);
		expect(readWindowsSandboxLogs(dir)).toEqual([{ name: "sandbox.log", content: last }]);
	});

	it("includes the last setup failure report, and nothing when the sandbox never ran", () => {
		const dir = scratch();
		expect(readWindowsSandboxLogs(dir)).toEqual([]);
		writeFileSync(join(dir, "setup_error.json"), '{"code":"helper_sandbox_lock_failed"}');
		expect(readWindowsSandboxLogs(dir)).toEqual([
			{ name: "setup_error.json", content: '{"code":"helper_sandbox_lock_failed"}' },
		]);
	});
});
