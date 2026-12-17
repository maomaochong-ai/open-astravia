import { mkdtempSync, rmSync } from "node:fs";
import * as os from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runAutomationPrecheck } from "./precheck-runner.js";

let directory: string | undefined;

afterEach(() => {
	if (directory) rmSync(directory, { recursive: true, force: true });
	directory = undefined;
});

function cwd(): string {
	directory = mkdtempSync(join(os.tmpdir(), "astravia-precheck-"));
	return directory;
}

describe("runAutomationPrecheck", () => {
	it("passes when the command exits with code 0", async () => {
		await expect(runAutomationPrecheck({ command: "exit 0" }, cwd())).resolves.toEqual({ kind: "passed" });
	});

	it("skips with the output when the command exits non-zero", async () => {
		const result = await runAutomationPrecheck({ command: "echo not-ready && exit 2" }, cwd());
		expect(result).toMatchObject({ kind: "skip", exitCode: 2 });
		if (result.kind === "skip") expect(result.output).toContain("not-ready");
	});

	it("fails with timeout details when the command runs too long", async () => {
		const result = await runAutomationPrecheck(
			{ command: 'node -e "setTimeout(() => {}, 2500)"', timeoutSeconds: 1 },
			process.cwd(),
		);
		expect(result).toMatchObject({ kind: "timeout", timeoutSeconds: 1 });
	}, 10_000);

	it("reports launch failures when the working directory is missing", async () => {
		const result = await runAutomationPrecheck({ command: "exit 0" }, join(os.tmpdir(), "astravia-missing-cwd-xyz"));
		expect(result.kind).toBe("launch-failed");
	});
});
