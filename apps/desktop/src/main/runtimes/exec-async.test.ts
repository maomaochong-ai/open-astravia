import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

interface RecordedExecCall {
	command: string;
	args: string[];
	options: Record<string, unknown>;
}

interface RecordedSpawnCall {
	command: string;
	args: string[];
	options: Record<string, unknown>;
}

const childProcessState = vi.hoisted(() => ({
	execCalls: [] as RecordedExecCall[],
	spawnCalls: [] as RecordedSpawnCall[],
	nextExecHandler: null as
		| ((
				command: string,
				args: string[],
				options: Record<string, unknown>,
				cb: (error: (Error & { code?: number | string }) | null, stdout: string, stderr: string) => void,
		  ) => void)
		| null,
	nextSpawnFactory: null as (() => unknown) | null,
}));

vi.mock("node:child_process", () => ({
	execFile: (
		command: string,
		args: string[],
		options: Record<string, unknown>,
		cb: (error: (Error & { code?: number | string }) | null, stdout: string, stderr: string) => void,
	) => {
		childProcessState.execCalls.push({ command, args, options });
		childProcessState.nextExecHandler?.(command, args, options, cb);
	},
	spawn: (command: string, args: string[], options: Record<string, unknown>) => {
		childProcessState.spawnCalls.push({ command, args, options });
		return childProcessState.nextSpawnFactory?.();
	},
}));

import { execCommandAsync } from "./exec-async.js";
import { installRuntimeArchive } from "./runtime-archive-installer.js";

describe("execCommandAsync", () => {
	beforeEach(() => {
		childProcessState.execCalls = [];
		childProcessState.spawnCalls = [];
		childProcessState.nextExecHandler = null;
		childProcessState.nextSpawnFactory = null;
	});

	it("always passes windowsHide: true and returns stdout/stderr on success", async () => {
		childProcessState.nextExecHandler = (_command, _args, _options, cb) => {
			cb(null, "v22.22.2\n", "");
		};

		const result = await execCommandAsync("node", ["--version"], { timeout: 5000 });
		expect(result).toEqual({ status: 0, stdout: "v22.22.2\n", stderr: "" });
		expect(childProcessState.execCalls).toEqual([
			{
				command: "node",
				args: ["--version"],
				options: { encoding: "utf-8", timeout: 5000, env: undefined, windowsHide: true },
			},
		]);
	});

	it("preserves numeric exit codes and maps ENOENT to null status", async () => {
		childProcessState.nextExecHandler = (_command, _args, _options, cb) => {
			const err = Object.assign(new Error("exit 2"), { code: 2 });
			cb(err, "", "missing tools");
		};

		const exitResult = await execCommandAsync("xcode-select", ["-p"]);
		expect(exitResult.status).toBe(2);
		expect(exitResult.stderr).toBe("missing tools");

		childProcessState.nextExecHandler = (_command, _args, _options, cb) => {
			const err = Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" });
			cb(err, "", "");
		};

		const missingResult = await execCommandAsync("missing-bin", ["--version"]);
		expect(missingResult.status).toBeNull();
		expect(missingResult.error?.message).toContain("ENOENT");
	});
});

describe("installRuntimeArchive async tar spawn", () => {
	beforeEach(() => {
		childProcessState.spawnCalls = [];
		childProcessState.nextSpawnFactory = null;
	});

	it("spawns tar asynchronously with windowsHide: true and enforces timeout", async () => {
		let killed = false;
		childProcessState.nextSpawnFactory = () =>
			Object.assign(new EventEmitter(), {
				stdout: Object.assign(new EventEmitter(), { setEncoding: () => undefined }),
				stderr: Object.assign(new EventEmitter(), { setEncoding: () => undefined }),
				kill: () => {
					killed = true;
				},
			});

		const root = await mkdtemp(join(tmpdir(), "astravia-archive-timeout-"));
		try {
			await expect(
				installRuntimeArchive({
					archivePath: join(root, "node.zip"),
					archiveType: "zip",
					innerDirectory: "node",
					targetDirectory: join(root, "managed", "22"),
					timeoutMs: 25,
				}),
			).rejects.toThrow("zip extract failed: timed out after 25ms");

			expect(childProcessState.spawnCalls).toHaveLength(1);
			expect(childProcessState.spawnCalls[0]?.command).toBe("tar");
			expect(childProcessState.spawnCalls[0]?.args.slice(0, 3)).toEqual(["-xf", join(root, "node.zip"), "-C"]);
			expect(childProcessState.spawnCalls[0]?.options).toEqual({
				windowsHide: true,
				stdio: ["ignore", "pipe", "pipe"],
			});
			expect(killed).toBe(true);
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});
});
