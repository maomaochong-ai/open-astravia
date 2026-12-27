import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildLinuxSandboxArgs } from "./linux-bubblewrap.js";

const SHELL = { executable: "/bin/sh", args: ["-c"] };

/** The `[flag, source, target]` mounts in a bubblewrap argument list. */
function mounts(args: readonly string[]): string[][] {
	const found: string[][] = [];
	args.forEach((arg, index) => {
		if (arg === "--bind" || arg === "--ro-bind") found.push([arg, args[index + 1] ?? "", args[index + 2] ?? ""]);
	});
	return found;
}

describe("Linux bubblewrap sandbox scope", () => {
	let home: string;
	let cwd: string;

	beforeEach(async () => {
		home = await realpath(await mkdtemp(join(tmpdir(), "astravia-bwrap-home-")));
		cwd = join(home, "project");
		await mkdir(join(cwd, "claimed"), { recursive: true });
		await mkdir(join(home, ".tool-login"));
		vi.stubEnv("HOME", home);
		vi.stubEnv("USERPROFILE", home);
	});

	afterEach(async () => {
		vi.unstubAllEnvs();
		await rm(home, { recursive: true, force: true });
	});

	it("binds the working directory writable by default", () => {
		expect(mounts(buildLinuxSandboxArgs("true", cwd, SHELL, {}, undefined, undefined))).toContainEqual([
			"--bind",
			cwd,
			cwd,
		]);
	});

	it("makes the working directory read-only and only the narrowed roots writable", () => {
		const args = mounts(
			buildLinuxSandboxArgs("true", cwd, SHELL, {}, undefined, undefined, {
				writableRoots: [join(cwd, "claimed")],
			}),
		);

		expect(args).toContainEqual(["--ro-bind", cwd, cwd]);
		expect(args).toContainEqual(["--bind", join(cwd, "claimed"), join(cwd, "claimed")]);
		expect(args).not.toContainEqual(["--bind", cwd, cwd]);
	});

	it("mounts read-only paths in place and under the sandbox home", () => {
		const args = mounts(
			buildLinuxSandboxArgs("true", cwd, SHELL, {}, undefined, undefined, { readOnlyPaths: ["~/.tool-login"] }),
		);

		expect(args).toContainEqual(["--ro-bind", join(home, ".tool-login"), join(home, ".tool-login")]);
		expect(args).toContainEqual(["--ro-bind", join(home, ".tool-login"), join("/tmp/astravia-home", ".tool-login")]);
	});

	it("mounts allowed folders beside the working directory, which stays writable inside a read-only one", async () => {
		const data = join(home, "data");
		await mkdir(data);
		const args = mounts(
			buildLinuxSandboxArgs(
				"true",
				cwd,
				SHELL,
				{},
				{ allowReadRoots: [data, home], allowWriteRoots: [data] },
				undefined,
			),
		);

		const at = (mount: string[]) => args.findIndex((found) => found.join() === mount.join());
		expect(at(["--ro-bind", home, home])).toBeGreaterThanOrEqual(0);
		expect(at(["--bind", cwd, cwd])).toBeGreaterThan(at(["--ro-bind", home, home]));
		expect(at(["--bind", data, data])).toBeGreaterThan(at(["--ro-bind", home, home]));
		expect(at(["--ro-bind", data, data])).toBe(-1);
	});
});
