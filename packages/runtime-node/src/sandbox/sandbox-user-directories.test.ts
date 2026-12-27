import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, parse } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createNodeSandboxHost } from "./node-sandbox-host.js";
import { checkSandboxUserDirectory, setSandboxUserDirectoriesResolver } from "./sandbox-user-directories.js";

describe("directories the user allows for sandboxed sessions", () => {
	let root: string;
	let home: string;
	let data: string;

	beforeEach(async () => {
		root = await realpath(await mkdtemp(join(tmpdir(), "astravia-user-dirs-")));
		home = join(root, "home");
		data = join(root, "data");
		await mkdir(join(home, ".ssh"), { recursive: true });
		await mkdir(join(home, ".astravia", "plugins"), { recursive: true });
		await mkdir(join(home, "notes"));
		await mkdir(data);
		vi.stubEnv("HOME", home);
		vi.stubEnv("USERPROFILE", home);
		vi.stubEnv("ASTRAVIA_HOME", "");
		vi.stubEnv("ASTRAVIA_CONFIG_DIR", "");
	});

	afterEach(async () => {
		setSandboxUserDirectoriesResolver(undefined);
		vi.unstubAllEnvs();
		await rm(root, { recursive: true, force: true });
	});

	const host = (scope?: { writableRoots: () => readonly string[] }) => {
		const created = createNodeSandboxHost({
			platform: "linux",
			commandOperations: { exec: async () => ({ exitCode: 0 }) },
			...(scope ? { scope } : {}),
		});
		if (!created) throw new Error("expected a sandbox host");
		return created;
	};

	it("accepts an ordinary folder, also given under ~", async () => {
		expect(await checkSandboxUserDirectory(data)).toBeUndefined();
		expect(await checkSandboxUserDirectory("~/notes")).toBeUndefined();
	});

	it("says why a location cannot be allowed", async () => {
		await writeFile(join(data, "file.txt"), "x");
		await symlink(join(home, ".ssh"), join(data, "keys"));
		const problems = await Promise.all(
			[
				"relative/dir",
				join(data, "gone"),
				join(data, "file.txt"),
				parse(root).root,
				home,
				root,
				join(home, ".ssh"),
				join(home, ".astravia", "plugins"),
				join(data, "keys"),
			].map(checkSandboxUserDirectory),
		);

		expect(problems).toEqual([
			"invalid",
			"missing",
			"not-directory",
			"too-broad",
			"too-broad",
			"too-broad",
			"sensitive",
			"sensitive",
			"sensitive",
		]);
	});

	it("leaves out unsafe entries even when the stored settings contain them", async () => {
		setSandboxUserDirectoriesResolver(() => ({ readable: [home, "~/notes"], writable: [join(home, ".ssh"), data] }));

		expect(await host().resolveUserDirectories()).toEqual({ readable: [join(home, "notes")], writable: [data] });
	});

	it("allows nothing when the settings cannot be read", async () => {
		setSandboxUserDirectoriesResolver(() => Promise.reject(new Error("unreadable")));

		expect(await host().resolveUserDirectories()).toEqual({ readable: [], writable: [] });
	});

	it("makes writable folders read-only for a session whose writes are narrowed", async () => {
		setSandboxUserDirectoriesResolver(() => ({ readable: [], writable: [data] }));

		expect(await host({ writableRoots: () => [] }).resolveUserDirectories()).toEqual({
			readable: [data],
			writable: [],
		});
	});
});
