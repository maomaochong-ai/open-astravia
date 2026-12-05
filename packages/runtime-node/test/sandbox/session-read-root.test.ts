import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { findSessionReadRoot, setSandboxSessionReadRootResolver } from "../../src/sandbox/sandbox-permissions.js";

afterEach(() => {
	setSandboxSessionReadRootResolver(undefined);
});

async function makeRoots() {
	const root = await mkdtemp(join(tmpdir(), "astravia-read-root-"));
	const sibling = join(root, "sibling");
	await mkdir(join(sibling, "nested"), { recursive: true });
	await writeFile(join(sibling, "nested", "file.md"), "x", "utf8");
	return { root, sibling, cleanup: () => rm(root, { recursive: true, force: true }) };
}

describe("findSessionReadRoot", () => {
	it("returns the root a target falls inside", async () => {
		const ctx = await makeRoots();
		try {
			setSandboxSessionReadRootResolver((sessionId) => (sessionId === "s1" ? [ctx.sibling] : []));
			expect(await findSessionReadRoot("s1", join(ctx.sibling, "nested", "file.md"))).toBe(ctx.sibling);
			expect(await findSessionReadRoot("s1", ctx.sibling)).toBe(ctx.sibling);
		} finally {
			await ctx.cleanup();
		}
	});

	it("returns undefined for a target outside every root", async () => {
		const ctx = await makeRoots();
		try {
			setSandboxSessionReadRootResolver(() => [ctx.sibling]);
			expect(await findSessionReadRoot("s1", join(ctx.root, "elsewhere.md"))).toBeUndefined();
		} finally {
			await ctx.cleanup();
		}
	});

	it("returns undefined for an empty session id", async () => {
		const ctx = await makeRoots();
		try {
			setSandboxSessionReadRootResolver(() => [ctx.sibling]);
			expect(await findSessionReadRoot("", join(ctx.sibling, "nested", "file.md"))).toBeUndefined();
		} finally {
			await ctx.cleanup();
		}
	});

	it("returns undefined when no resolver is installed", async () => {
		const ctx = await makeRoots();
		try {
			expect(await findSessionReadRoot("s1", join(ctx.sibling, "nested", "file.md"))).toBeUndefined();
		} finally {
			await ctx.cleanup();
		}
	});

	it("treats a throwing resolver as no access", async () => {
		const ctx = await makeRoots();
		try {
			setSandboxSessionReadRootResolver(() => {
				throw new Error("boom");
			});
			expect(await findSessionReadRoot("s1", join(ctx.sibling, "nested", "file.md"))).toBeUndefined();
		} finally {
			await ctx.cleanup();
		}
	});

	it("skips relative roots instead of resolving them against cwd", async () => {
		const ctx = await makeRoots();
		try {
			setSandboxSessionReadRootResolver(() => ["relative/sibling"]);
			expect(await findSessionReadRoot("s1", join(ctx.sibling, "nested", "file.md"))).toBeUndefined();
		} finally {
			await ctx.cleanup();
		}
	});

	it("never allows a path under a sandbox deny root, even inside a declared read root", async () => {
		const home = process.env.HOME ?? process.env.USERPROFILE;
		if (!home) return;
		// 用户主目录下的 `.ssh` 属于 deny 列表；把它当作「声明过的额外可读根」也不能放行。
		const denied = join(home, ".ssh");
		setSandboxSessionReadRootResolver(() => [denied]);
		expect(await findSessionReadRoot("s1", join(denied, "id_ed25519"))).toBeUndefined();
	});
});
