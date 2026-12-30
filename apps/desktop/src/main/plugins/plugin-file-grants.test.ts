import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	assertFilesystemRealPathWithinProject,
	deleteFilesystemPath,
	readFilesystemFile,
	withFilesystemGrants,
	writeFilesystemFile,
} from "../filesystem/filesystem-service.js";
import { PluginFileGrants } from "./plugin-file-grants.js";

let root = "";
let stateFile = "";
let repo = "";

beforeEach(async () => {
	// Windows 的临时目录位于用户主目录内，而主目录整片可预览；测试需要一片真正的项目外目录。
	const base = process.platform === "win32" ? (process.env.PUBLIC ?? join(homedir(), "..")) : tmpdir();
	root = await realpath(await mkdtemp(join(base, "astravia-file-grants-")));
	stateFile = join(root, "state", "grants.json");
	repo = join(root, "repo");
	await mkdir(repo);
	await writeFile(join(repo, "robots.txt"), "User-agent: *");
	await writeFile(join(root, "secret.txt"), "secret");
});

afterEach(async () => {
	await rm(root, { recursive: true, force: true });
});

/** 与文件能力的提供方同样的顺序：先核对真实路径，再执行。 */
async function readAs(grants: PluginFileGrants, pluginId: string, path: string): Promise<string> {
	return withFilesystemGrants(grants.roots(pluginId, "read"), async () => {
		await assertFilesystemRealPathWithinProject(path);
		return (await readFilesystemFile(path)).content;
	});
}

async function writeAs(grants: PluginFileGrants, pluginId: string, path: string): Promise<void> {
	await withFilesystemGrants(grants.roots(pluginId, "write"), async () => {
		await assertFilesystemRealPathWithinProject(path);
		await writeFilesystemFile(path, "changed");
	});
}

describe("PluginFileGrants", () => {
	it("lets only the granted plugin read the folder, also after a restart, until it is revoked", async () => {
		const grant = new PluginFileGrants(stateFile).add("seo", { kind: "directory", path: repo, access: "read" });
		const restarted = new PluginFileGrants(stateFile);

		expect(restarted.list("seo")).toEqual([
			{ grantId: grant.grantId, kind: "directory", path: repo, name: "repo", access: "read", available: true },
		]);
		await expect(readAs(restarted, "seo", join(repo, "robots.txt"))).resolves.toBe("User-agent: *");
		await expect(readAs(restarted, "other", join(repo, "robots.txt"))).rejects.toThrow("outside any known project");
		await expect(readFilesystemFile(join(repo, "robots.txt"))).rejects.toThrow("outside any previewable");

		restarted.remove("seo", grant.grantId);
		await expect(readAs(restarted, "seo", join(repo, "robots.txt"))).rejects.toThrow("outside any known project");
	});

	it("keeps read grants read-only and never deletes the granted folder itself", async () => {
		const grants = new PluginFileGrants(stateFile);
		grants.add("seo", { kind: "directory", path: repo, access: "read" });
		await expect(writeAs(grants, "seo", join(repo, "robots.txt"))).rejects.toThrow("outside any known project");

		grants.add("seo", { kind: "directory", path: repo, access: "write" });
		await writeAs(grants, "seo", join(repo, "robots.txt"));
		await expect(readFile(join(repo, "robots.txt"), "utf8")).resolves.toBe("changed");
		await expect(
			withFilesystemGrants(grants.roots("seo", "write"), () => deleteFilesystemPath(repo)),
		).rejects.toThrow("project root");
	});

	it("does not follow links or parent segments out of the granted folder", async () => {
		const grants = new PluginFileGrants(stateFile);
		grants.add("seo", { kind: "directory", path: repo, access: "read" });
		await symlink(join(root, "secret.txt"), join(repo, "link.txt"));

		await expect(readAs(grants, "seo", join(repo, "link.txt"))).rejects.toThrow("outside any known project");
		await expect(readAs(grants, "seo", `${repo}/../secret.txt`)).rejects.toThrow("outside any known project");
	});

	it("limits a file grant to that file", async () => {
		const grants = new PluginFileGrants(stateFile);
		grants.add("seo", { kind: "file", path: join(repo, "robots.txt"), access: "read" });
		await writeFile(join(repo, "other.txt"), "other");

		await expect(readAs(grants, "seo", join(repo, "robots.txt"))).resolves.toBe("User-agent: *");
		await expect(readAs(grants, "seo", join(repo, "other.txt"))).rejects.toThrow("outside any known project");
	});

	it("returns the same id when the path is picked again and never downgrades access", () => {
		const grants = new PluginFileGrants(stateFile);
		const first = grants.add("seo", { kind: "directory", path: repo, access: "write" });
		const again = grants.add("seo", { kind: "directory", path: `${repo}/`, access: "read" });
		expect(again).toEqual(first);
		expect(grants.list("seo")).toHaveLength(1);
	});

	it("marks a moved folder unavailable and clears everything on uninstall", async () => {
		const changed: string[] = [];
		const grants = new PluginFileGrants(stateFile, (pluginId) => changed.push(pluginId));
		grants.add("seo", { kind: "directory", path: repo, access: "read" });
		await rm(repo, { recursive: true });
		expect(grants.list("seo")[0]?.available).toBe(false);

		grants.clear("seo");
		expect(grants.list("seo")).toEqual([]);
		expect(changed).toEqual(["seo", "seo"]);
	});

	it("ignores a damaged state file and picks up changes made by another running app", async () => {
		const grants = new PluginFileGrants(stateFile);
		await mkdir(join(root, "state"));
		await writeFile(stateFile, "{ broken");
		expect(grants.list("seo")).toEqual([]);

		new PluginFileGrants(stateFile).add("seo", { kind: "directory", path: repo, access: "read" });
		expect(grants.list("seo")).toHaveLength(1);
	});
});
